import { createHash, randomBytes } from "node:crypto";
import { redact, type Scope, ScopesSchema } from "@ctxmoor/core";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { ownerBindings, personalMcpTokens } from "../db/schema";
import { AuditService, type ServiceDatabase, serviceTime } from "./audit";
import { newId } from "./ids";

type TokenRow = typeof personalMcpTokens.$inferSelect;
export type PersonalTokenDTO = {
	id: string;
	name: string;
	prefix: string;
	scopes: Scope[];
	expiresAt: number;
	status: "active" | "revoked";
	lastUsedAt: number | null;
};
const ReadScopes = ScopesSchema.nonempty().refine((scopes) =>
	scopes.every((scope) => scope.actions.every((action) => action === "read")),
);
const InputSchema = z
	.object({
		name: z
			.string()
			.trim()
			.min(1)
			.max(256)
			.refine(
				(name) =>
					!/\p{Cc}/u.test(name) &&
					redact(name) === name &&
					!/ctxmcp_live_/i.test(name),
			),
		scopes: ReadScopes,
		ttlSeconds: z.number().int().min(1).max(86400).default(1800),
	})
	.strict();
function hash(value: string): string {
	return createHash("sha256").update(value).digest("hex");
}
function dto(row: TokenRow): PersonalTokenDTO {
	return {
		id: row.id,
		name: row.name,
		prefix: row.prefix,
		scopes: ReadScopes.parse(row.scopesJson),
		expiresAt: row.expiresAt,
		status: row.status,
		lastUsedAt: row.lastUsedAt,
	};
}
function requireOwner(db: ServiceDatabase, userId: string): void {
	const binding = db
		.select({ userId: ownerBindings.userId })
		.from(ownerBindings)
		.where(eq(ownerBindings.id, "owner"))
		.get();
	if (
		typeof userId !== "string" ||
		!userId.trim() ||
		binding?.userId !== userId
	)
		throw new Error("Owner binding required");
}

export class PersonalTokenService {
	private readonly now: () => number;
	constructor(
		private readonly db: ServiceDatabase,
		options: { now?: () => number } = {},
	) {
		this.now = options.now ?? Date.now;
	}
	create(
		input: { name: string; scopes: Scope[]; ttlSeconds?: number },
		userId: string,
	): { token: PersonalTokenDTO; secret: string } {
		const parsed = InputSchema.safeParse(input);
		if (!parsed.success)
			throw new Error(
				"Personal token requires read-only scopes and TTL 1..86400",
			);
		const now = serviceTime(this.now);
		return this.db.transaction((tx) => {
			requireOwner(tx, userId);
			const secret = `ctxmcp_live_${randomBytes(32).toString("hex")}`;
			const row = tx
				.insert(personalMcpTokens)
				.values({
					id: newId("personal", now),
					userId,
					name: parsed.data.name,
					prefix: `ctxmcp_${secret.slice(12, 20)}`,
					tokenHash: hash(secret),
					scopesJson: parsed.data.scopes,
					expiresAt: now + parsed.data.ttlSeconds * 1000,
					status: "active",
					createdAt: now,
					updatedAt: now,
				})
				.returning()
				.get();
			if (!row) throw new Error("Personal token creation failed");
			new AuditService(tx, { now: () => now }).record({
				actor: userId,
				kind: "writeback",
				result: "succeeded",
				ref: row.id,
				policy: { operation: "personal.create", expiresAt: row.expiresAt },
			});
			return { token: dto(row), secret };
		});
	}
	list(userId: string): PersonalTokenDTO[] {
		requireOwner(this.db, userId);
		return this.db
			.select()
			.from(personalMcpTokens)
			.where(eq(personalMcpTokens.userId, userId))
			.all()
			.map(dto);
	}
	revoke(id: string, userId: string): PersonalTokenDTO {
		const now = serviceTime(this.now);
		return this.db.transaction((tx) => {
			requireOwner(tx, userId);
			const row = tx
				.update(personalMcpTokens)
				.set({ status: "revoked", updatedAt: now })
				.where(
					and(
						eq(personalMcpTokens.id, id),
						eq(personalMcpTokens.userId, userId),
					),
				)
				.returning()
				.get();
			if (!row) throw new Error("Personal token not found for user");
			new AuditService(tx, { now: () => now }).record({
				actor: userId,
				kind: "writeback",
				result: "succeeded",
				ref: id,
				policy: { operation: "personal.revoke" },
			});
			return dto(row);
		});
	}
	revokeAll(userId: string): { revokedCount: number } {
		const now = serviceTime(this.now);
		return this.db.transaction((tx) => {
			requireOwner(tx, userId);
			const rows = tx
				.update(personalMcpTokens)
				.set({ status: "revoked", updatedAt: now })
				.where(
					and(
						eq(personalMcpTokens.userId, userId),
						eq(personalMcpTokens.status, "active"),
					),
				)
				.returning({ id: personalMcpTokens.id })
				.all();
			new AuditService(tx, { now: () => now }).record({
				actor: userId,
				kind: "writeback",
				result: "succeeded",
				policy: { operation: "personal.revokeAll", count: rows.length },
			});
			return { revokedCount: rows.length };
		});
	}
	authenticate(token: string): {
		type: "personal";
		userId: string;
		tokenId: string;
		scopes: Scope[];
		expiresAt: number;
	} {
		const now = serviceTime(this.now);
		const result = this.db.transaction((tx) => {
			const row =
				typeof token === "string" && /^ctxmcp_live_[a-f0-9]{64}$/.test(token)
					? tx
							.select()
							.from(personalMcpTokens)
							.where(eq(personalMcpTokens.tokenHash, hash(token)))
							.get()
					: undefined;
			const owner = tx
				.select({ userId: ownerBindings.userId })
				.from(ownerBindings)
				.where(eq(ownerBindings.id, "owner"))
				.get();
			const parsed = ReadScopes.safeParse(row?.scopesJson);
			const scopes = parsed.success ? parsed.data : [];
			if (
				!row ||
				row.status !== "active" ||
				row.expiresAt <= now ||
				owner?.userId !== row.userId ||
				!scopes.length
			) {
				new AuditService(tx, { now: () => now }).record({
					actor: "anonymous",
					kind: "deny",
					result: "denied",
					policy: {
						operation: "personal.authenticate",
						code: "invalid_personal_authorization",
					},
				});
				return null;
			}
			tx.update(personalMcpTokens)
				.set({ lastUsedAt: now, updatedAt: now })
				.where(eq(personalMcpTokens.id, row.id))
				.run();
			new AuditService(tx, { now: () => now }).record({
				actor: row.userId,
				kind: "load",
				result: "allowed",
				ref: row.id,
				policy: { operation: "personal.authenticate" },
			});
			return {
				type: "personal" as const,
				userId: row.userId,
				tokenId: row.id,
				scopes,
				expiresAt: row.expiresAt,
			};
		});
		if (!result) throw new Error("Personal token authentication denied");
		return result;
	}
}
