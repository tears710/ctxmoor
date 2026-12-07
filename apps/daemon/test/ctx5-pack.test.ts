import { afterEach, describe, expect, test } from "bun:test";
import { TRPCError } from "@trpc/server";
import { activationEvidence } from "../src/db/schema";
import { appRouter } from "../src/routers";
import { ContextError, type CreatePackInput } from "../src/services";
import { upsertGrant } from "../src/services/grant-service";
import { SourceService } from "../src/services/source-service";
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

function harness(options: { withGrants?: boolean } = {}): Harness {
	const created = createHarness(options);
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

describe("pack state machine", () => {
	test("draft → preview → active with effective intersection and token estimate", () => {
		const h = harness();
		const created = h.services.compiler.create(packInput());
		expect(created.status).toBe("draft");

		const preview = h.services.compiler.preview(created.id);
		expect(preview.status).toBe("preview");
		expect(preview.allowed).toBe(true);
		expect(preview.effectiveScopes).toEqual(["mcp:github:read"]);
		expect(preview.estimatedTokens).toBeGreaterThan(0);
		expect(preview.capabilities).toHaveLength(1);
		expect(preview.capabilities[0]?.tools[0]?.allowed).toBe(true);

		const active = h.services.compiler.activate(created.id);
		expect(active.status).toBe("active");
		const policy = JSON.parse(active.policyJson) as {
			activatedAt: number;
			expiresAt: number;
		};
		expect(policy.activatedAt).toBe(START);
		expect(policy.expiresAt).toBe(START + 3600 * 1000);
		expect(h.services.compiler.get(created.id).status).toBe("active");
	});

	test("activation before preview is rejected", () => {
		const h = harness();
		const created = h.services.compiler.create(packInput());
		expectContextError(
			() => h.services.compiler.activate(created.id),
			"INVALID_STATE",
		);
	});

	test("empty grant intersection cannot be activated", () => {
		const h = harness();
		const created = h.services.compiler.create(packInput({ grantIds: [] }));
		const preview = h.services.compiler.preview(created.id);
		expect(preview.allowed).toBe(false);
		expect(preview.effectiveScopes).toEqual([]);
		expectContextError(
			() => h.services.compiler.activate(created.id),
			"DENIED",
		);
	});

	test("an active pack expires lazily after its TTL", () => {
		const h = harness();
		const created = h.services.compiler.create(packInput({ ttlSeconds: 1 }));
		h.services.compiler.preview(created.id);
		h.services.compiler.activate(created.id);

		h.clock.advance(1000);
		expect(h.services.compiler.get(created.id).status).toBe("expired");

		const error = expectContextError(
			() => h.services.leases.issue({ packId: created.id, agentId: QODER }),
			"PACK_EXPIRED",
		);
		expect(error.message).toContain("expired");

		const denials = h.db
			.select()
			.from(activationEvidence)
			.all()
			.filter((row) => row.kind === "deny" && row.packId === created.id);
		expect(denials.length).toBeGreaterThan(0);
	});

	test("a revoked pack is terminal and cannot issue leases", () => {
		const h = harness();
		const created = h.services.compiler.create(packInput());
		h.services.compiler.preview(created.id);
		h.services.compiler.activate(created.id);

		const revoked = h.services.compiler.revoke(created.id);
		expect(revoked.status).toBe("revoked");
		expectContextError(
			() => h.services.leases.issue({ packId: created.id, agentId: QODER }),
			"PACK_REVOKED",
		);
	});

	test("rejects TTL and token budget outside their bounds", () => {
		const h = harness();
		expectContextError(
			() => h.services.compiler.create(packInput({ ttlSeconds: 0 })),
			"INVALID_INPUT",
		);
		expectContextError(
			() => h.services.compiler.create(packInput({ ttlSeconds: 86_401 })),
			"INVALID_INPUT",
		);
		expectContextError(
			() => h.services.compiler.create(packInput({ tokenBudget: -1 })),
			"INVALID_INPUT",
		);
		expectContextError(
			() => h.services.compiler.create(packInput({ scopes: [] })),
			"INVALID_INPUT",
		);
	});
});

describe("packs router", () => {
	function caller(h: Harness) {
		return appRouter.createCaller({
			db: h.db,
			sqlite: h.sqlite,
			services: h.services,
		});
	}

	test("drives create → preview → activate → get over tRPC", async () => {
		const h = harness();
		const trpc = caller(h);

		const created = await trpc.packs.create(packInput());
		expect(created.status).toBe("draft");
		expect(created.id.startsWith("pack_")).toBe(true);

		const preview = await trpc.packs.preview({ packId: created.id });
		expect(preview.effectiveScopes).toEqual(["mcp:github:read"]);

		const active = await trpc.packs.activate({ packId: created.id });
		expect(active.status).toBe("active");
		expect(active.expiresAt).toBe(START + 3600 * 1000);

		h.clock.advance(3600 * 1000);
		const expired = await trpc.packs.get({ packId: created.id });
		expect(expired.status).toBe("expired");
	});

	test("maps domain errors onto TRPCError codes", async () => {
		const h = harness();
		const trpc = caller(h);
		const created = await trpc.packs.create(packInput({ ttlSeconds: 1 }));
		await trpc.packs.preview({ packId: created.id });
		await trpc.packs.activate({ packId: created.id });
		h.clock.advance(2000);

		try {
			await trpc.packs.activate({ packId: created.id });
			throw new Error("expected TRPCError");
		} catch (error) {
			expect(error).toBeInstanceOf(TRPCError);
			expect((error as TRPCError).code).toBe("PRECONDITION_FAILED");
		}

		try {
			await trpc.packs.revoke({ packId: created.id });
			throw new Error("expected TRPCError");
		} catch (error) {
			expect((error as TRPCError).code).toBe("CONFLICT");
		}
	});
});

describe("manifest sources in packs", () => {
	test("source refs ride the grant intersection and revoke on pause", () => {
		const h = harness();
		const sources = new SourceService({ db: h.db });
		const manifest = sources.createManifest({
			kind: "agent_knowledge",
			name: "qoder:kb",
			config: {
				root: "/tmp/kb",
				scope: "user",
				client: "qoder",
				entryCount: 3,
				totalBytes: 300,
				entries: [],
				contentIngested: false,
			},
			scopes: ["knowledge:read"],
		});
		sources.setStatus(manifest.id, "active");
		const grant = upsertGrant(h.db, {
			agentId: QODER,
			capabilityType: "source",
			capabilityId: manifest.id,
			mode: "readonly",
			scopes: ["knowledge:read"],
		});
		const pack = h.services.compiler.create({
			task: "kb-brief",
			scopes: ["knowledge:read"],
			grantIds: [grant.id],
			sourceRefs: [manifest.id],
		});
		const preview = h.services.compiler.preview(pack.id);
		expect(preview.sources[0]).toMatchObject({
			allowed: true,
			entryCount: 3,
			contentIngested: false,
		});
		expect(preview.effectiveScopes).toContain("knowledge:read");
		expect(preview.estimatedTokens).toBeGreaterThan(0);
		h.services.compiler.activate(pack.id);

		const other = h.services.compiler.summaryForAgent(
			h.services.compiler.get(pack.id),
			CODEX,
		);
		expect(other.sources[0]?.allowed).toBe(false);
		expect(other.sources[0]?.reasons).toContain("grant_not_found");

		sources.setStatus(manifest.id, "paused");
		const after = h.services.compiler.preview(pack.id);
		expect(after.sources[0]?.allowed).toBe(false);
		expect(after.sources[0]?.reasons).toContain("source_paused");
		expect(after.effectiveScopes).toEqual([]);
	});

	test("a source without a grant never becomes effective", () => {
		const h = harness();
		const sources = new SourceService({ db: h.db });
		const manifest = sources.createManifest({
			kind: "agent_memory",
			name: "qoder:ungranted",
			config: {
				root: "/tmp/m",
				scope: "user",
				client: "qoder",
				entryCount: 1,
				totalBytes: 10,
				entries: [],
				contentIngested: false,
			},
			scopes: ["memory:read"],
		});
		sources.setStatus(manifest.id, "active");
		const pack = h.services.compiler.create({
			task: "no-grant",
			scopes: ["memory:read"],
			sourceRefs: [manifest.id],
		});
		const preview = h.services.compiler.preview(pack.id);
		expect(preview.sources[0]?.allowed).toBe(false);
		expect(preview.sources[0]?.reasons).toContain("grant_not_found");
		expect(preview.allowed).toBe(false);
	});
});
