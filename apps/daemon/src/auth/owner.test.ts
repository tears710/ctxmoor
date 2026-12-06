import { afterEach, describe, expect, test } from "bun:test";
import { type DaemonDatabase, openDatabase } from "../db/client";
import { auditEvents, ownerBindings } from "../db/schema";
import { OwnerAuthService } from "./owner";
import {
	AuthError,
	type AuthSession,
	createSessionVerifier,
	type SessionVerifier,
} from "./session";

const NOW = Date.parse("2026-12-01T12:00:00.000Z");
const CODE = "synthetic-local-confirmation";
const databases: DaemonDatabase[] = [];
const human = (userId = "human-1"): AuthSession => ({
	userId,
	sessionId: `session-${userId}`,
	expiresAt: NOW + 3_600_000,
});

function database() {
	const db = openDatabase(":memory:");
	databases.push(db.db);
	db.sqlite.exec(`
		CREATE TABLE owner_bindings (
			id TEXT PRIMARY KEY NOT NULL CHECK (id = 'owner'),
			user_id TEXT NOT NULL CHECK (length(trim(user_id)) > 0),
			created_at INTEGER NOT NULL,
			updated_at INTEGER NOT NULL
		);
		CREATE TABLE audit_events (
			id TEXT PRIMARY KEY NOT NULL,
			created_at INTEGER NOT NULL,
			updated_at INTEGER NOT NULL,
			request_id TEXT,
			actor TEXT NOT NULL,
			policy_json TEXT NOT NULL CHECK (json_valid(policy_json) AND json_type(policy_json) = 'object'),
			authorization_snapshot_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(authorization_snapshot_json) AND json_type(authorization_snapshot_json) = 'object'),
			evidence_ref TEXT,
			result TEXT NOT NULL,
			trace_id TEXT NOT NULL,
			occurred_at INTEGER NOT NULL
		);
		CREATE TRIGGER audit_no_update BEFORE UPDATE ON audit_events BEGIN SELECT RAISE(ABORT, 'append only'); END;
		CREATE TRIGGER audit_no_delete BEFORE DELETE ON audit_events BEGIN SELECT RAISE(ABORT, 'append only'); END;
	`);
	return db.db;
}

function service(
	db: DaemonDatabase,
	userId = "human-1",
	now: () => number = () => NOW,
) {
	return new OwnerAuthService(db, async () => human(userId), {
		now,
		confirmationCode: CODE,
	});
}

function expectAuthError(action: () => unknown, code: AuthError["code"]) {
	try {
		action();
		throw new Error("Expected authentication failure");
	} catch (error) {
		expect(error).toBeInstanceOf(AuthError);
		if (!(error instanceof AuthError)) throw error;
		expect(error.code).toBe(code);
		expect(error.cause).toBeUndefined();
		expect(`${error.message} ${JSON.stringify(error)}`).not.toContain(
			"synthetic",
		);
	}
}

afterEach(() => {
	for (const db of databases.splice(0)) db.$client.close();
});

describe("OwnerAuthService (in-memory SQLite only)", () => {
	test("resolveSession calls the trusted verifier with the original headers and strips extra fields", async () => {
		const input = new Headers({
			cookie: "better-auth.session_token=synthetic-cookie",
		});
		let received: Headers | undefined;
		const upstream = { ...human(), token: "synthetic-upstream-token" };
		const owner = new OwnerAuthService(
			database(),
			async (headers) => {
				received = headers;
				return upstream;
			},
			{ now: () => NOW, confirmationCode: CODE },
		);
		const session = await owner.resolveSession(input);
		expect(received).toBe(input);
		expect(session).toEqual(human());
		expect(session).not.toBe(upstream);
		expect(Object.isFrozen(session)).toBe(true);
		upstream.userId = "attacker";
		expect(session?.userId).toBe("human-1");
	});

	test("Agent/Owner tokens cannot replace a Better Auth human session, even after binding", async () => {
		const db = database();
		const setup = service(db);
		setup.bind(await setup.resolveSession(new Headers()), CODE);
		let calls = 0;
		const verifier = createSessionVerifier("https://auth.invalid", {
			fetch: async () => {
				calls++;
				throw new Error("Network forbidden");
			},
		});
		const owner = new OwnerAuthService(db, verifier, {
			now: () => NOW,
			confirmationCode: CODE,
		});
		const session = await owner.resolveSession(
			new Headers({
				authorization: "Bearer synthetic-owner-token",
				"x-agent-token": "synthetic-agent-token",
				"x-owner-token": "synthetic-owner-token",
			}),
		);
		expect(session).toBeNull();
		expectAuthError(() => owner.status(session), "AUTH_REQUIRED");
		expectAuthError(() => owner.requireOwner(session), "AUTH_REQUIRED");
		expectAuthError(() => owner.bind(session, CODE), "AUTH_REQUIRED");
		expect(calls).toBe(0);
		expect(db.select().from(auditEvents).all()).toHaveLength(1);
	});

	test("null or forged sessions cannot access status, ownership, or binding", async () => {
		const db = database();
		const owner = service(db);
		const verified = await owner.resolveSession(new Headers());
		for (const session of [null, human(), { ...verified } as AuthSession]) {
			expectAuthError(() => owner.status(session), "AUTH_REQUIRED");
			expectAuthError(() => owner.requireOwner(session), "AUTH_REQUIRED");
			expectAuthError(() => owner.bind(session, CODE), "AUTH_REQUIRED");
		}
		expect(db.select().from(ownerBindings).all()).toHaveLength(0);
		expect(db.select().from(auditEvents).all()).toHaveLength(0);
		expect(owner.localConfirmationCode).toBe(CODE);
	});

	test("sessions verified by a different service must be resolved again", async () => {
		const db = database();
		const first = service(db);
		const second = service(db);
		const awaitedSession = await first.resolveSession(new Headers());
		expectAuthError(() => second.bind(awaitedSession, CODE), "AUTH_REQUIRED");
		expectAuthError(() => second.status(awaitedSession), "AUTH_REQUIRED");
	});

	test("authenticated unbound status is minimal and does not reveal local confirmation", async () => {
		const owner = service(database());
		const session = await owner.resolveSession(new Headers());
		expect(owner.status(session)).toEqual({
			bound: false,
			isOwner: false,
			requiresConfirmation: true,
		});
		expectAuthError(() => owner.requireOwner(session), "OWNER_REQUIRED");
		expect(JSON.stringify(owner)).toBe("{}");
		expect(JSON.stringify(owner.status(session))).not.toContain(CODE);
		expect(owner.localConfirmationCode).toBe(CODE);
		expect(owner.localConfirmationCode).toBeNull();
		owner.bind(session, CODE);
	});

	test("production confirmation is random, local-only, and read once", () => {
		const db = database();
		const first = new OwnerAuthService(db, async () => null, {
			now: () => NOW,
		});
		const second = new OwnerAuthService(db, async () => null, {
			now: () => NOW,
		});
		const code = first.localConfirmationCode;
		expect(code).toMatch(/^[A-Za-z0-9_-]{43}$/);
		expect(code).not.toBe(second.localConfirmationCode);
		expect(first.localConfirmationCode).toBeNull();
		expect(Object.keys(first)).toEqual([]);
	});

	test("wrong confirmation denies and audits without consuming the valid code", async () => {
		const db = database();
		const owner = service(db);
		const session = await owner.resolveSession(new Headers());
		expectAuthError(
			() => owner.bind(session, "synthetic-wrong-code"),
			"OWNER_REQUIRED",
		);
		expect(db.select().from(ownerBindings).all()).toHaveLength(0);
		expect(owner.localConfirmationCode).toBe(CODE);
		expect(owner.bind(session, CODE)).toEqual({
			bound: true,
			isOwner: true,
			requiresConfirmation: false,
		});
		expect(
			db
				.select()
				.from(auditEvents)
				.all()
				.map((event) => event.result),
		).toEqual(["denied", "succeeded"]);
	});

	test.each([299_999, 300_000, 300_001])(
		"default confirmation expiry is exactly five minutes: %i ms",
		async (elapsed) => {
			let now = NOW;
			const db = database();
			const owner = service(db, "human-1", () => now);
			const session = await owner.resolveSession(new Headers());
			now += elapsed;
			if (elapsed < 300_000) {
				expect(owner.bind(session, CODE).isOwner).toBe(true);
			} else {
				expectAuthError(() => owner.bind(session, CODE), "OWNER_REQUIRED");
				expect(db.select().from(ownerBindings).all()).toHaveLength(0);
			}
		},
	);

	test("expired verified human session cannot bind or authorize even with correct confirmation", async () => {
		let now = NOW;
		const db = database();
		const owner = service(db, "human-1", () => now);
		const session = await owner.resolveSession(new Headers());
		now = NOW + 3_600_000;
		expectAuthError(() => owner.status(session), "AUTH_REQUIRED");
		expectAuthError(() => owner.requireOwner(session), "AUTH_REQUIRED");
		expectAuthError(() => owner.bind(session, CODE), "AUTH_REQUIRED");
		expect(db.select().from(auditEvents).all()).toHaveLength(0);
		expect(owner.localConfirmationCode).toBe(CODE);
	});

	test("first bind uses verified user, atomically stores singleton and safe append-only audit", async () => {
		const db = database();
		const owner = service(db);
		const session = await owner.resolveSession(
			new Headers({
				"x-user-id": "attacker",
				"x-trace-id": "synthetic-untrusted-trace",
			}),
		);
		expect(owner.bind(session, CODE)).toEqual({
			bound: true,
			isOwner: true,
			requiresConfirmation: false,
		});
		expect(owner.localConfirmationCode).toBeNull();
		expect(session).toBe(owner.requireOwner(session));
		expect(db.select().from(ownerBindings).all()).toEqual([
			{ id: "owner", userId: "human-1", createdAt: NOW, updatedAt: NOW },
		]);
		const events = db.select().from(auditEvents).all();
		expect(events).toHaveLength(1);
		const event = events[0];
		expect(event?.actor).toBe("human-1");
		expect(event?.id).toMatch(/^audit_[0-9A-HJKMNP-TV-Z]{26}$/);
		expect(event?.traceId).toMatch(/^trace_[0-9A-HJKMNP-TV-Z]{26}$/);
		expect(event?.result).toBe("succeeded");
		expect(event?.occurredAt).toBe(NOW);
		expect(event?.createdAt).toBe(NOW);
		expect(event?.updatedAt).toBe(NOW);
		expect(JSON.parse(event?.policyJson ?? "null")).toEqual({
			action: "owner.bind",
			version: 1,
			humanSessionRequired: true,
			localConfirmationRequired: true,
			immutableBinding: true,
		});
		expect(JSON.parse(event?.authorizationSnapshotJson ?? "null")).toEqual({
			authenticated: true,
			isOwner: true,
		});
		expect(JSON.stringify(event)).not.toContain(CODE);
		expect(JSON.stringify(event)).not.toContain(
			session?.sessionId ?? "missing-session",
		);
		expect(JSON.stringify(event)).not.toContain("synthetic");
		expect(() =>
			db.$client.exec("UPDATE audit_events SET result = 'tampered'"),
		).toThrow();
		expect(() => db.$client.exec("DELETE FROM audit_events")).toThrow();
		expect(db.select().from(auditEvents).all()).toEqual(events);
	});

	test("same verified owner bind is idempotent without confirmation or timestamp updates", async () => {
		let now = NOW;
		const db = database();
		const owner = service(db, "human-1", () => now);
		const session = await owner.resolveSession(new Headers());
		owner.bind(session, CODE);
		const binding = db.select().from(ownerBindings).all();
		const firstAudit = db.select().from(auditEvents).all()[0];
		now += 600_000;
		expect(owner.bind(session, "synthetic-no-longer-needed").isOwner).toBe(
			true,
		);
		expect(db.select().from(ownerBindings).all()).toEqual(binding);
		const events = db.select().from(auditEvents).all();
		expect(events).toHaveLength(2);
		expect(events[0]).toEqual(firstAudit);
		expect(
			JSON.parse(events[1]?.policyJson ?? "null").localConfirmationRequired,
		).toBe(false);
		expect(events[1]?.id).not.toBe(firstAudit?.id);
		expect(events[1]?.traceId).not.toBe(firstAudit?.traceId);
	});

	test("different human permanently denied, fresh local confirmation never permits rebind", async () => {
		const db = database();
		const owner = service(db);
		owner.bind(await owner.resolveSession(new Headers()), CODE);
		const other = new OwnerAuthService(db, async () => human("human-2"), {
			now: () => NOW,
			confirmationCode: "synthetic-new-local-code",
		});
		const session = await other.resolveSession(new Headers());
		expect(other.status(session)).toEqual({
			bound: true,
			isOwner: false,
			requiresConfirmation: false,
		});
		expect(Object.keys(other.status(session)).sort()).toEqual([
			"bound",
			"isOwner",
			"requiresConfirmation",
		]);
		expectAuthError(() => other.requireOwner(session), "OWNER_REQUIRED");
		expectAuthError(
			() => other.bind(session, "synthetic-new-local-code"),
			"OWNER_REQUIRED",
		);
		expectAuthError(() => other.bind(session, CODE), "OWNER_REQUIRED");
		expect(db.select().from(ownerBindings).all()[0]?.userId).toBe("human-1");
		expect(
			db
				.select()
				.from(auditEvents)
				.all()
				.map((event) => [event.actor, event.result]),
		).toEqual([
			["human-1", "succeeded"],
			["human-2", "denied"],
			["human-2", "denied"],
		]);
	});

	test("audit failure rolls back binding and leaves confirmation available for retry", async () => {
		const db = database();
		const owner = service(db);
		const session = await owner.resolveSession(new Headers());
		db.$client.exec(
			"CREATE TRIGGER audit_failure BEFORE INSERT ON audit_events BEGIN SELECT RAISE(ABORT, 'synthetic-sensitive-db-error'); END",
		);
		expectAuthError(() => owner.bind(session, CODE), "AUTH_UNAVAILABLE");
		expect(db.select().from(ownerBindings).all()).toHaveLength(0);
		expect(db.select().from(auditEvents).all()).toHaveLength(0);
		expect(owner.localConfirmationCode).toBe(CODE);
		db.$client.exec("DROP TRIGGER audit_failure");
		expect(owner.bind(session, CODE).isOwner).toBe(true);
		expect(db.select().from(auditEvents).all()).toHaveLength(1);
	});

	test("competing first bindings across service instances allow only one user", async () => {
		const db = database();
		const first = service(db, "human-1");
		const second = service(db, "human-2");
		const sessions = await Promise.all([
			first.resolveSession(new Headers()),
			second.resolveSession(new Headers()),
		]);
		const outcomes = await Promise.allSettled([
			Promise.resolve().then(() => first.bind(sessions[0] ?? null, CODE)),
			Promise.resolve().then(() => second.bind(sessions[1] ?? null, CODE)),
		]);
		expect(
			outcomes.filter((outcome) => outcome.status === "fulfilled"),
		).toHaveLength(1);
		const rejected = outcomes.find((outcome) => outcome.status === "rejected");
		if (rejected?.status !== "rejected")
			throw new Error("Expected competing bind rejection");
		expect(rejected.reason).toBeInstanceOf(AuthError);
		expect(rejected.reason.code).toBe("OWNER_REQUIRED");
		expect(db.select().from(ownerBindings).all()).toHaveLength(1);
		expect(
			db
				.select()
				.from(auditEvents)
				.all()
				.filter((event) => event.result === "succeeded"),
		).toHaveLength(1);
		expect(first.status(sessions[0] ?? null).isOwner).toBe(true);
		expect(second.status(sessions[1] ?? null).isOwner).toBe(false);
		expect(second.localConfirmationCode).toBe(CODE);
	});

	test("persisted owner authorizes only a newly verified session for that same human", async () => {
		const db = database();
		const first = service(db);
		first.bind(await first.resolveSession(new Headers()), CODE);
		const restarted = service(db);
		const session = await restarted.resolveSession(new Headers());
		expect(session).toBe(restarted.requireOwner(session));
		expect(restarted.bind(session, "").isOwner).toBe(true);
	});

	test.each([
		{ userId: "", sessionId: "session", expiresAt: NOW + 1 },
		{ userId: "human", sessionId: "", expiresAt: NOW + 1 },
		{ userId: "human", sessionId: "session", expiresAt: NOW },
		{ userId: "human", sessionId: "session", expiresAt: Number.NaN },
	])("malformed verifier result is not trusted: %j", async (session) => {
		const owner = new OwnerAuthService(database(), async () => session, {
			now: () => NOW,
			confirmationCode: CODE,
		});
		await expect(owner.resolveSession(new Headers())).rejects.toMatchObject({
			code: "AUTH_REQUIRED",
		});
	});

	test("verifier outages are sanitized and cannot change binding", async () => {
		const db = database();
		const verifier: SessionVerifier = async () => {
			throw new Error("synthetic-cookie synthetic-token");
		};
		const owner = new OwnerAuthService(db, verifier, {
			now: () => NOW,
			confirmationCode: CODE,
		});
		await expect(owner.resolveSession(new Headers())).rejects.toMatchObject({
			code: "AUTH_UNAVAILABLE",
			message: "Authentication unavailable",
		});
		expect(db.select().from(ownerBindings).all()).toHaveLength(0);
		expect(owner.localConfirmationCode).toBe(CODE);
	});
});
