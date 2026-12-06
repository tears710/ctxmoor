import { afterEach, describe, expect, test } from "bun:test";
import { TRPCError } from "@trpc/server";
import { eq } from "drizzle-orm";
import {
	activationEvidence,
	agentGrants,
	runtimeLeases,
} from "../src/db/schema";
import { appRouter } from "../src/routers";
import { ContextError, type CreatePackInput } from "../src/services";
import {
	CODEX,
	createHarness,
	GRANT,
	type Harness,
	QODER,
	SERVER,
	SKILL,
	START,
} from "./fixtures/ctx5";

const harnesses: Harness[] = [];

function harness(): Harness {
	const created = createHarness();
	harnesses.push(created);
	return created;
}

afterEach(() => {
	for (const current of harnesses.splice(0)) {
		current.close();
	}
});

function packInput(overrides: Partial<CreatePackInput> = {}): CreatePackInput {
	return {
		task: "准备周三客户会",
		scopes: ["mcp:github"],
		grantIds: [GRANT],
		capabilityRefs: [SERVER, SKILL],
		ttlSeconds: 3600,
		tokenBudget: 4000,
		...overrides,
	};
}

function activePack(h: Harness, overrides: Partial<CreatePackInput> = {}) {
	const pack = h.services.compiler.create(packInput(overrides));
	h.services.compiler.preview(pack.id);
	return h.services.compiler.activate(pack.id);
}

function expectContextError(
	run: () => unknown,
	code: ContextError["code"],
): ContextError {
	try {
		run();
	} catch (error) {
		expect(error).toBeInstanceOf(ContextError);
		expect((error as ContextError).code).toBe(code);
		return error as ContextError;
	}
	throw new Error(`expected ContextError ${code}`);
}

describe("lease issuance", () => {
	test("defaults to 30 minutes and returns the token only once", () => {
		const h = harness();
		const pack = activePack(h);
		const { lease, token } = h.services.leases.issue({
			packId: pack.id,
			agentId: QODER,
		});

		expect(lease.expiresAt).toBe(START + 30 * 60 * 1000);
		expect(lease.status).toBe("active");
		expect(lease.usedAt).toBeNull();
		expect(token.startsWith("ctx_lease_")).toBe(true);
		expect(token.length).toBeGreaterThan(20);
		expect(lease.tokenHash).not.toBe(token);
		expect(JSON.parse(lease.grantIdsJson)).toEqual([GRANT]);
		expect(JSON.parse(lease.toolGrantIdsJson)).toEqual([
			"toolgrant_01ARZ3NDEKTSV4RRFFQ69G5F06",
		]);
		expect(JSON.parse(lease.scopesJson)).toEqual(["mcp:github:read"]);
	});

	test("rejects TTL outside [1, 24h]", () => {
		const h = harness();
		const pack = activePack(h);
		expectContextError(
			() =>
				h.services.leases.issue({
					packId: pack.id,
					agentId: QODER,
					ttlSeconds: 0,
				}),
			"INVALID_INPUT",
		);
		expectContextError(
			() =>
				h.services.leases.issue({
					packId: pack.id,
					agentId: QODER,
					ttlSeconds: 24 * 60 * 60 + 1,
				}),
			"INVALID_INPUT",
		);
	});

	test("a lease never outlives its pack", () => {
		const h = harness();
		const pack = activePack(h, { ttlSeconds: 60 });
		const { lease } = h.services.leases.issue({
			packId: pack.id,
			agentId: QODER,
			ttlSeconds: 3600,
		});
		expect(lease.expiresAt).toBe(START + 60 * 1000);
	});

	test("rejects an unknown agent", () => {
		const h = harness();
		const pack = activePack(h);
		expectContextError(
			() =>
				h.services.leases.issue({
					packId: pack.id,
					agentId: "agent_01ARZ3NDEKTSV4RRFFQ69G5FZZ",
				}),
			"NOT_FOUND",
		);
	});
});

describe("lease use", () => {
	test("expired leases are refused, marked expired, and leave deny evidence", () => {
		const h = harness();
		const pack = activePack(h);
		const { lease } = h.services.leases.issue({
			packId: pack.id,
			agentId: QODER,
			ttlSeconds: 5,
		});
		h.clock.advance(5000);

		expectContextError(
			() =>
				h.services.leases.assertUsable({ leaseId: lease.id, agentId: QODER }),
			"LEASE_EXPIRED",
		);

		const [row] = h.db
			.select()
			.from(runtimeLeases)
			.where(eq(runtimeLeases.id, lease.id))
			.all();
		expect(row?.status).toBe("expired");
		const denials = h.db
			.select()
			.from(activationEvidence)
			.all()
			.filter((entry) => entry.kind === "deny" && entry.leaseId === lease.id);
		expect(denials.length).toBe(1);
	});

	test("leases are bound to one agent and cannot be transferred", () => {
		const h = harness();
		const pack = activePack(h);
		const { lease } = h.services.leases.issue({
			packId: pack.id,
			agentId: QODER,
		});

		expectContextError(
			() =>
				h.services.leases.assertUsable({ leaseId: lease.id, agentId: CODEX }),
			"LEASE_AGENT_MISMATCH",
		);

		const usable = h.services.leases.assertUsable({
			leaseId: lease.id,
			agentId: QODER,
		});
		expect(usable.scopes).toEqual(["mcp:github:read"]);
		expect(usable.lease.usedAt).toBe(START);
	});

	test("revoked leases are refused; revocation is idempotent", () => {
		const h = harness();
		const pack = activePack(h);
		const { lease } = h.services.leases.issue({
			packId: pack.id,
			agentId: QODER,
		});
		h.services.leases.revoke(lease.id);
		expect(h.services.leases.revoke(lease.id).status).toBe("revoked");

		expectContextError(
			() => h.services.leases.assertUsable({ leaseId: lease.id }),
			"LEASE_REVOKED",
		);
	});

	test("revoking the agent grant makes issued leases unusable", () => {
		const h = harness();
		const pack = activePack(h);
		const { lease } = h.services.leases.issue({
			packId: pack.id,
			agentId: QODER,
		});

		h.db
			.update(agentGrants)
			.set({ status: "revoked", updatedAt: START })
			.where(eq(agentGrants.id, GRANT))
			.run();

		expectContextError(
			() => h.services.leases.assertUsable({ leaseId: lease.id }),
			"DENIED",
		);
		expectContextError(
			() => h.services.leases.issue({ packId: pack.id, agentId: QODER }),
			"DENIED",
		);
	});

	test("revoking the pack makes issued leases unusable", () => {
		const h = harness();
		const pack = activePack(h);
		const { lease } = h.services.leases.issue({
			packId: pack.id,
			agentId: QODER,
		});
		h.services.compiler.revoke(pack.id);

		expectContextError(
			() => h.services.leases.assertUsable({ leaseId: lease.id }),
			"PACK_REVOKED",
		);
	});
});

describe("leases router", () => {
	function caller(h: Harness) {
		return appRouter.createCaller({
			db: h.db,
			sqlite: h.sqlite,
			services: h.services,
		});
	}

	test("issues, lists and revalidates a lease over tRPC", async () => {
		const h = harness();
		const trpc = caller(h);
		const pack = activePack(h);

		const issued = await trpc.leases.issue({
			packId: pack.id,
			agentId: QODER,
		});
		expect(issued.token.startsWith("ctx_lease_")).toBe(true);
		expect("tokenHash" in issued.lease).toBe(false);

		const usable = await trpc.leases.assertUsable({
			leaseId: issued.lease.id,
			agentId: QODER,
		});
		expect(usable.scopes).toEqual(["mcp:github:read"]);

		const listed = await trpc.leases.list({ agentId: QODER });
		expect(listed).toHaveLength(1);
		expect(listed[0]?.id).toBe(issued.lease.id);
	});

	test("maps LEASE_EXPIRED and LEASE_AGENT_MISMATCH errors", async () => {
		const h = harness();
		const trpc = caller(h);
		const pack = activePack(h);
		const issued = await trpc.leases.issue({
			packId: pack.id,
			agentId: QODER,
			ttlSeconds: 1,
		});

		try {
			await trpc.leases.assertUsable({
				leaseId: issued.lease.id,
				agentId: CODEX,
			});
			throw new Error("expected TRPCError");
		} catch (error) {
			expect((error as TRPCError).code).toBe("FORBIDDEN");
		}

		h.clock.advance(2000);
		try {
			await trpc.leases.assertUsable({ leaseId: issued.lease.id });
			throw new Error("expected TRPCError");
		} catch (error) {
			expect(error).toBeInstanceOf(TRPCError);
			expect((error as TRPCError).code).toBe("PRECONDITION_FAILED");
		}
	});
});
