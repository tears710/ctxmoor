import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import type { Scope } from "@ctxmoor/core";
import { eq } from "drizzle-orm";
import { createDatabase, type DaemonDatabase } from "../db";
import { migrateDatabase } from "../db/migrate";
import { auditEvents, ownerBindings, personalMcpTokens } from "../db/schema";
import { PersonalTokenService } from "./personal-tokens";

let db: DaemonDatabase;
let service: PersonalTokenService;
let clock: number;
const userId = "user-a";
const scopes: Scope[] = [
	{ resourceType: "docs", resourceIds: ["a"], actions: ["read"] },
];
beforeEach(async () => {
	db = createDatabase(":memory:");
	await migrateDatabase(db);
	clock = 1000;
	db.insert(ownerBindings).values({ id: "owner", userId }).run();
	service = new PersonalTokenService(db, { now: () => clock });
});
afterEach(() => db.$client.close());
function create(ttlSeconds?: number) {
	return service.create({ name: "Synthetic", scopes, ttlSeconds }, userId);
}
function rejectAudits() {
	db.$client.exec(
		"CREATE TRIGGER synthetic_fail BEFORE INSERT ON audit_events BEGIN SELECT RAISE(ABORT, 'synthetic failure'); END",
	);
}

describe("Owner-bound read-only personal tokens", () => {
	test("one-time plaintext response, safe DTO and hash-only persistence", () => {
		const issued = create();
		expect(issued.secret).toMatch(/^ctxmcp_live_[a-f0-9]{64}$/);
		const stored = db.select().from(personalMcpTokens).get()!;
		expect(stored.userId).toBe(userId);
		expect(stored.tokenHash).toBe(
			createHash("sha256").update(issued.secret).digest("hex"),
		);
		expect(issued.token.expiresAt).toBe(clock + 1800_000);
		expect(issued.token.scopes).toEqual(scopes);
		for (const data of [
			issued.token,
			service.list(userId),
			db.select().from(auditEvents).all(),
		]) {
			expect(JSON.stringify(data)).not.toContain(issued.secret);
			expect(JSON.stringify(data)).not.toContain(stored.tokenHash);
		}
		expect(Object.keys(issued.token).sort()).toEqual(
			[
				"id",
				"name",
				"prefix",
				"scopes",
				"expiresAt",
				"status",
				"lastUsedAt",
			].sort(),
		);
		clock++;
		expect(service.authenticate(issued.secret)).toEqual({
			type: "personal",
			userId,
			tokenId: issued.token.id,
			scopes,
			expiresAt: issued.token.expiresAt,
		});
		expect(service.list(userId)[0]?.lastUsedAt).toBe(clock);
	});
	test("all non-read actions, legacy/empty scopes, body userId and invalid TTLs are rejected", () => {
		for (const action of [
			"write",
			"delete",
			"send",
			"request",
			"draft",
		] as const) {
			expect(() =>
				service.create(
					{
						name: "Synthetic",
						scopes: [{ ...scopes[0]!, actions: ["read", action] }],
					},
					userId,
				),
			).toThrow();
		}
		for (const ttlSeconds of [0, -1, 86401, 1.2])
			expect(() => create(ttlSeconds)).toThrow();
		expect(() =>
			service.create({ name: "Synthetic", scopes: [] }, userId),
		).toThrow();
		expect(() =>
			service.create(
				{ name: "Synthetic", scopes: ["read"] as unknown as Scope[] },
				userId,
			),
		).toThrow();
		expect(() =>
			service.create(
				{ name: "Synthetic", scopes, userId: "user-b" } as {
					name: string;
					scopes: Scope[];
				},
				userId,
			),
		).toThrow();
		expect(service.list(userId)).toEqual([]);
		expect(create(86400).token.expiresAt).toBe(clock + 86400_000);
	});
	test("authentication checks current Owner binding, not a global owner permission", () => {
		const issued = create();
		expect(() =>
			service.create({ name: "Synthetic", scopes }, "user-b"),
		).toThrow();
		expect(() => service.list("user-b")).toThrow();
		db.update(ownerBindings)
			.set({ userId: "user-b" })
			.where(eq(ownerBindings.id, "owner"))
			.run();
		expect(() => service.authenticate(issued.secret)).toThrow();
		db.delete(ownerBindings).where(eq(ownerBindings.id, "owner")).run();
		expect(() => service.authenticate(issued.secret)).toThrow();
	});
	test("expiry is exclusive, revocation immediate and Scope time windows respected", () => {
		const issued = create(1);
		clock = issued.token.expiresAt;
		expect(() => service.authenticate(issued.secret)).toThrow();
		clock = 1000;
		const second = create();
		service.revoke(second.token.id, userId);
		expect(() => service.authenticate(second.secret)).toThrow();
		const future = service.create(
			{ name: "Future", scopes: [{ ...scopes[0]!, from: clock + 10 }] },
			userId,
		);
		expect(service.authenticate(future.secret).scopes[0]?.from).toBe(
			clock + 10,
		);
		clock += 10;
		expect(service.authenticate(future.secret).scopes[0]?.from).toBe(clock);
	});
	test("cross-user revoke is refused; logout revokes only the caller's tokens", () => {
		const first = create();
		const second = create();
		db.insert(personalMcpTokens)
			.values({
				id: "foreign",
				userId: "user-b",
				name: "Foreign",
				prefix: "ctxmcp_fixture",
				scopesJson: scopes,
				tokenHash: "a".repeat(64),
				expiresAt: 100_000,
			})
			.run();
		expect(() => service.revoke(first.token.id, "user-b")).toThrow();
		expect(() => service.revoke("foreign", userId)).toThrow();
		expect(service.list(userId)).toHaveLength(2);
		expect(service.revokeAll(userId).revokedCount).toBe(2);
		expect(() => service.authenticate(first.secret)).toThrow();
		expect(() => service.authenticate(second.secret)).toThrow();
		expect(
			db
				.select()
				.from(personalMcpTokens)
				.where(eq(personalMcpTokens.id, "foreign"))
				.get()?.status,
		).toBe("active");
	});
	test("invalid tokens and unsafe stored Scope never authenticate or leak raw tokens to audit", () => {
		const issued = create();
		db.update(personalMcpTokens)
			.set({ scopesJson: [{ ...scopes[0]!, actions: ["write"] }] })
			.where(eq(personalMcpTokens.id, issued.token.id))
			.run();
		for (const token of [
			issued.secret,
			"ctxmcp_live_fixture-secret",
			"Bearer " + issued.secret,
			"wrong",
		])
			expect(() => service.authenticate(token)).toThrow();
		expect(JSON.stringify(db.select().from(auditEvents).all())).not.toContain(
			issued.secret,
		);
	});
	test("audit failure rolls back create, revokeAll, revoke and lastUsedAt", () => {
		const issued = create();
		rejectAudits();
		expect(() => create()).toThrow();
		expect(service.list(userId)).toHaveLength(1);
		expect(() => service.revoke(issued.token.id, userId)).toThrow();
		expect(service.list(userId)[0]?.status).toBe("active");
		expect(() => service.revokeAll(userId)).toThrow();
		expect(service.list(userId)[0]?.status).toBe("active");
		expect(() => service.authenticate(issued.secret)).toThrow();
		expect(service.list(userId)[0]?.lastUsedAt).toBeNull();
	});
});
