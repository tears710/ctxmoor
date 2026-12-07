import { afterEach, describe, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { agentGrants, sourceConnections, twins } from "../src/db/schema";
import { DomainError } from "../src/errors";
import { ContextError } from "../src/services/errors";
import type { CreatePackInput } from "../src/services/pack-compiler";
import { toTwinDto } from "../src/services/twin-service";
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

const SOURCE = "source_01ARZ3NDEKTSV4RRFFQ69G5F20";
const SOURCE_GRANT = "grant_01ARZ3NDEKTSV4RRFFQ69G5F21";
const SKILL_GRANT = "grant_01ARZ3NDEKTSV4RRFFQ69G5F22";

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

function expectDomainError(
	run: () => unknown,
	code: DomainError["code"],
): DomainError {
	try {
		run();
	} catch (error) {
		expect(error).toBeInstanceOf(DomainError);
		expect((error as DomainError).code).toBe(code);
		return error as DomainError;
	}
	throw new Error(`expected DomainError ${code}`);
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

function activePack(
	h: Harness,
	overrides: Partial<CreatePackInput> = {},
): string {
	const pack = h.services.compiler.create({
		task: "twin review",
		scopes: ["mcp:github"],
		grantIds: [GRANT],
		...overrides,
	});
	h.services.compiler.preview(pack.id);
	h.services.compiler.activate(pack.id);
	return pack.id;
}

function addSkillGrant(h: Harness): void {
	h.db
		.insert(agentGrants)
		.values({
			id: SKILL_GRANT,
			agentId: QODER,
			capabilityType: "skill",
			capabilityId: SKILL,
			mode: "allow",
			scopesJson: JSON.stringify(["skill:weekly-brief"]),
			expiresAt: null,
			status: "active",
			version: 1,
			createdAt: START,
			updatedAt: START,
		})
		.run();
}

/** A synced-looking local source plus its source grant, inserted directly. */
function addSourceGrant(h: Harness): void {
	h.db
		.insert(sourceConnections)
		.values({
			id: SOURCE,
			kind: "local_file",
			name: "twin-source",
			configJson: JSON.stringify({
				path: "/tmp/twin-source",
				entryCount: 2,
				totalBytes: 120,
			}),
			credentialId: null,
			scopesJson: JSON.stringify(["source:local:twin"]),
			status: "active",
			lastSyncedAt: START,
			lastError: null,
			deletedAt: null,
			createdAt: START,
			updatedAt: START,
		})
		.run();
	h.db
		.insert(agentGrants)
		.values({
			id: SOURCE_GRANT,
			agentId: QODER,
			capabilityType: "source",
			capabilityId: SOURCE,
			mode: "allow",
			scopesJson: JSON.stringify(["source:local:twin"]),
			expiresAt: null,
			status: "active",
			version: 1,
			createdAt: START,
			updatedAt: START,
		})
		.run();
}

describe("twin creation", () => {
	test("trims the name and defaults persona, scopes and grants to empty", () => {
		const h = harness();
		const packId = activePack(h);
		const twin = h.services.twins.create({ name: "  reviewer  ", packId });
		expect(twin).toEqual({
			id: twin.id,
			name: "reviewer",
			persona: null,
			packId,
			scopes: [],
			grantIds: [],
			status: "active",
			createdAt: START,
			updatedAt: START,
		});
		expect(twin.id.startsWith("twin_")).toBe(true);
	});

	test("rejects a blank name", () => {
		const h = harness();
		const packId = activePack(h);
		expectDomainError(
			() => h.services.twins.create({ name: "   ", packId }),
			"INVALID_INPUT",
		);
		expect(h.services.twins.list()).toHaveLength(0);
	});

	test("rejects a duplicate name, including one that only differs by whitespace", () => {
		const h = harness();
		const packId = activePack(h);
		h.services.twins.create({ name: "reviewer", packId });
		expectDomainError(
			() => h.services.twins.create({ name: "reviewer", packId }),
			"TWIN_EXISTS",
		);
		expectDomainError(
			() => h.services.twins.create({ name: " reviewer ", packId }),
			"TWIN_EXISTS",
		);
		expect(h.services.twins.list()).toHaveLength(1);
	});

	test("rejects grants the pack does not carry", () => {
		const h = harness();
		addSkillGrant(h);
		const packId = activePack(h);
		expectDomainError(
			() =>
				h.services.twins.create({
					name: "reviewer",
					packId,
					grantIds: [SKILL_GRANT],
				}),
			"INVALID_INPUT",
		);
	});

	test("rejects a scope ceiling that widens the pack", () => {
		const h = harness();
		const packId = activePack(h, { scopes: ["mcp:github:read"] });
		expectDomainError(
			() =>
				h.services.twins.create({
					name: "reviewer",
					packId,
					scopes: ["mcp:github"],
				}),
			"INVALID_INPUT",
		);
	});

	test("deduplicates the narrowed scope ceiling", () => {
		const h = harness();
		const packId = activePack(h);
		const twin = h.services.twins.create({
			name: "reviewer",
			packId,
			scopes: ["mcp:github:read", "mcp:github:read"],
		});
		expect(twin.scopes).toEqual(["mcp:github:read"]);
	});

	test("accepts a draft pack; only resolution demands an active one", () => {
		const h = harness();
		const pack = h.services.compiler.create({
			task: "draft",
			scopes: ["mcp:github"],
			grantIds: [GRANT],
		});
		const twin = h.services.twins.create({ name: "reviewer", packId: pack.id });
		expect(twin.packId).toBe(pack.id);
		expect(h.services.compiler.get(pack.id).status).toBe("draft");
	});

	test("propagates a missing pack as NOT_FOUND", () => {
		const h = harness();
		expectContextError(
			() =>
				h.services.twins.create({
					name: "reviewer",
					packId: "pack_01ARZ3NDEKTSV4RRFFQ69G5F99",
				}),
			"NOT_FOUND",
		);
	});
});

describe("twin lookup and status", () => {
	test("lists twins as DTOs with parsed scope and grant arrays", () => {
		const h = harness();
		const packId = activePack(h);
		h.services.twins.create({
			name: "reviewer",
			persona: "read-only reviewer",
			packId,
			scopes: ["mcp:github:read"],
			grantIds: [GRANT],
		});
		h.services.twins.create({ name: "planner", packId });
		const listed = h.services.twins.list();
		expect(listed.map((twin) => twin.name).sort()).toEqual([
			"planner",
			"reviewer",
		]);
		expect(listed.find((twin) => twin.name === "reviewer")).toMatchObject({
			persona: "read-only reviewer",
			scopes: ["mcp:github:read"],
			grantIds: [GRANT],
		});
		expect(listed.find((twin) => twin.name === "planner")).toMatchObject({
			persona: null,
			scopes: [],
			grantIds: [],
		});
	});

	test("resolves by id and by name, and denies an unknown key", () => {
		const h = harness();
		const packId = activePack(h);
		const twin = h.services.twins.create({ name: "reviewer", packId });
		expect(h.services.twins.get(twin.id).name).toBe("reviewer");
		expect(h.services.twins.get("reviewer").id).toBe(twin.id);
		expect(toTwinDto(h.services.twins.get(twin.id))).toEqual(twin);
		expectDomainError(
			() => h.services.twins.get("twin_01ARZ3NDEKTSV4RRFFQ69G5F99"),
			"TWIN_NOT_FOUND",
		);
	});

	test("pausing blocks resolution and unpausing restores it", () => {
		const h = harness();
		const packId = activePack(h);
		const twin = h.services.twins.create({
			name: "reviewer",
			packId,
			scopes: ["mcp:github:read"],
		});
		h.clock.advance(5_000);
		const paused = h.services.twins.setStatus("reviewer", "paused");
		expect(paused.status).toBe("paused");
		expect(paused.updatedAt).toBe(START + 5_000);
		expectDomainError(
			() => h.services.twins.resolve("reviewer", QODER),
			"INVALID_INPUT",
		);
		h.services.twins.setStatus(twin.id, "active");
		expect(h.services.twins.resolve("reviewer", QODER).scopes).toEqual([
			"mcp:github:read",
		]);
	});
});

describe("twin resolution", () => {
	test("projects only allowed capabilities with their narrowed scopes and tools", () => {
		const h = harness();
		const packId = activePack(h);
		h.services.twins.create({
			name: "reviewer",
			packId,
			scopes: ["mcp:github:read"],
			grantIds: [GRANT],
		});
		const resolved = h.services.twins.resolve("reviewer", QODER);
		expect(resolved.capabilities).toEqual([
			{
				id: SERVER,
				type: "mcp",
				mode: "allow",
				scopes: ["mcp:github:read"],
				tools: ["list_issues"],
			},
		]);
		expect(resolved.grantIds).toEqual([GRANT]);
		expect(resolved.pack.id).toBe(packId);
		expect(resolved.twin.name).toBe("reviewer");
	});

	test("an empty twin ceiling inherits the live effective scopes", () => {
		const h = harness();
		const packId = activePack(h);
		h.services.twins.create({ name: "reviewer", packId });
		const resolved = h.services.twins.resolve("reviewer", QODER);
		expect(resolved.scopes).toEqual(["mcp:github:read"]);
		expect(resolved.summary.effectiveScopes).toEqual(["mcp:github:read"]);
	});

	test("denies an agent that owns none of the pack grants", () => {
		const h = harness();
		const packId = activePack(h);
		h.services.twins.create({
			name: "reviewer",
			packId,
			scopes: ["mcp:github:read"],
		});
		for (const agentId of [CODEX, "agent_01ARZ3NDEKTSV4RRFFQ69G5F98"]) {
			const error = expectContextError(
				() => h.services.twins.resolve("reviewer", agentId),
				"DENIED",
			);
			expect(error.message).toContain("no scope");
		}
	});

	test("binds only the twin's grant subset of the pack", () => {
		const h = harness();
		addSkillGrant(h);
		const packId = activePack(h, {
			scopes: ["mcp:github", "skill:weekly-brief"],
			grantIds: [GRANT, SKILL_GRANT],
		});
		h.services.twins.create({
			name: "reviewer",
			packId,
			grantIds: [GRANT],
		});
		h.services.twins.create({ name: "planner", packId });
		expect(h.services.twins.resolve("reviewer", QODER).grantIds).toEqual([
			GRANT,
		]);
		expect(h.services.twins.resolve("planner", QODER).grantIds.sort()).toEqual(
			[GRANT, SKILL_GRANT].sort(),
		);
	});

	test("drops capabilities outside the twin ceiling but keeps their grant ids", () => {
		const h = harness();
		addSkillGrant(h);
		const packId = activePack(h, {
			scopes: ["mcp:github", "skill:weekly-brief"],
			grantIds: [GRANT, SKILL_GRANT],
		});
		h.services.twins.create({
			name: "reviewer",
			packId,
			scopes: ["mcp:github:read"],
		});
		const resolved = h.services.twins.resolve("reviewer", QODER);
		expect(resolved.capabilities.map((cap) => cap.id)).toEqual([SERVER]);
		expect(resolved.scopes).toEqual(["mcp:github:read"]);
		// grantIds filters on the live grant intersection, not the twin ceiling;
		// leases.issue re-intersects scopes, so the ceiling still holds downstream.
		expect(resolved.grantIds.sort()).toEqual([GRANT, SKILL_GRANT].sort());
		expect(resolved.summary.capabilities).toHaveLength(2);
	});

	test("requires an active pack at resolution time", () => {
		const h = harness();
		const pack = h.services.compiler.create({
			task: "draft",
			scopes: ["mcp:github"],
			grantIds: [GRANT],
		});
		h.services.twins.create({ name: "reviewer", packId: pack.id });
		const error = expectContextError(
			() => h.services.twins.resolve("reviewer", QODER),
			"INVALID_STATE",
		);
		expect(error.message).toContain("draft");
	});

	test("reports a revoked pack as PACK_REVOKED", () => {
		const h = harness();
		const packId = activePack(h);
		h.services.twins.create({ name: "reviewer", packId });
		h.services.compiler.revoke(packId);
		expectContextError(
			() => h.services.twins.resolve("reviewer", QODER),
			"PACK_REVOKED",
		);
	});

	test("reports a pack past its TTL as expired, not as a live pack", () => {
		const h = harness();
		const packId = activePack(h, { ttlSeconds: 60 });
		h.services.twins.create({ name: "reviewer", packId });
		h.clock.advance(61_000);
		const error = expectContextError(
			() => h.services.twins.resolve("reviewer", QODER),
			"INVALID_STATE",
		);
		expect(error.message).toContain("expired");
		expect(h.services.compiler.get(packId).status).toBe("expired");
	});

	test("denies once the backing grant expires, and surfaces the reason", () => {
		const h = harness();
		const packId = activePack(h);
		h.services.twins.create({
			name: "reviewer",
			packId,
			scopes: ["mcp:github:read"],
		});
		h.db
			.update(agentGrants)
			.set({ expiresAt: START - 1 })
			.where(eq(agentGrants.id, GRANT))
			.run();
		const error = expectContextError(
			() => h.services.twins.resolve("reviewer", QODER),
			"DENIED",
		);
		expect(error.details?.reasons).toContain("grant_expired");
	});

	test("rejects a twin row that carries no pack", () => {
		const h = harness();
		h.db
			.insert(twins)
			.values({
				id: "twin_01ARZ3NDEKTSV4RRFFQ69G5F30",
				name: "orphan",
				persona: null,
				packId: null,
				scopesJson: "[]",
				grantIdsJson: "[]",
				status: "active",
				createdAt: START,
				updatedAt: START,
			})
			.run();
		const error = expectContextError(
			() => h.services.twins.resolve("orphan", QODER),
			"INVALID_STATE",
		);
		expect(error.message).toContain("no pack");
	});

	test("denies a source-only pack because no capability is authorized", () => {
		const h = harness();
		addSourceGrant(h);
		const packId = activePack(h, {
			scopes: ["source:local:twin"],
			grantIds: [SOURCE_GRANT],
			sourceRefs: [SOURCE],
		});
		h.services.twins.create({
			name: "reader",
			packId,
			scopes: ["source:local:twin"],
			grantIds: [SOURCE_GRANT],
		});
		const error = expectContextError(
			() => h.services.twins.resolve("reader", QODER),
			"DENIED",
		);
		expect(error.message).toContain("no capability");
	});

	test("passes the pack token estimate and budget through unchanged", () => {
		const h = harness();
		const packId = activePack(h, {
			capabilityRefs: [SERVER],
			tokenBudget: 1234,
		});
		h.services.twins.create({
			name: "reviewer",
			packId,
			scopes: ["mcp:github:read"],
		});
		const resolved = h.services.twins.resolve("reviewer", QODER);
		expect(resolved.summary.tokenBudget).toBe(1234);
		expect(resolved.summary.estimatedTokens).toBe(
			h.services.compiler.summaryOf(resolved.pack).estimatedTokens,
		);
		expect(resolved.summary.effectiveScopes).toEqual(["mcp:github:read"]);
		expect(resolved.summary.capabilities.map((cap) => cap.grantId)).toEqual([
			GRANT,
		]);
	});
});
