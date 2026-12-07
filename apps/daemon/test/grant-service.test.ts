import { afterEach, describe, expect, test } from "bun:test";
import type { Scope } from "@ctxmoor/core";
import { eq } from "drizzle-orm";
import type { DaemonDatabase } from "../src/db/client";
import {
	agentGrants,
	credentialBindings,
	mcpServers,
	skillPacks,
	sourceConnections,
	toolGrants,
} from "../src/db/schema";
import { DomainError } from "../src/errors";
import {
	registerMcp,
	registerSkill,
} from "../src/services/capability-registry";
import {
	diffGrant,
	type GrantMatrix,
	getGrant,
	grantMatrix,
	revokeGrant,
	upsertGrant,
} from "../src/services/grant-service";
import {
	CODEX,
	createHarness,
	GRANT,
	type Harness,
	QODER,
	SERVER,
	SKILL,
	START,
	TOOL_GRANT,
} from "./fixtures/ctx5";

const CRED = "cred_01ARZ3NDEKTSV4RRFFQ69G5F07";
const SOURCE = "src_01ARZ3NDEKTSV4RRFFQ69G5F08";
const READ = "mcp:github:read";
const WRITE = "mcp:github:write";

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

function grantRows(db: DaemonDatabase) {
	return db.select().from(agentGrants).all();
}

function toolRows(db: DaemonDatabase, grantId: string) {
	return db
		.select()
		.from(toolGrants)
		.where(eq(toolGrants.grantId, grantId))
		.all();
}

function grantRow(db: DaemonDatabase, id: string) {
	const row = db.select().from(agentGrants).where(eq(agentGrants.id, id)).get();
	if (!row) {
		throw new Error(`missing grant row ${id}`);
	}
	return row;
}

function cellOf(matrix: GrantMatrix, agentId: string, capabilityId: string) {
	const cell = matrix.cells.find(
		(entry) => entry.agentId === agentId && entry.capabilityId === capabilityId,
	);
	if (!cell) {
		throw new Error(`missing matrix cell ${agentId}/${capabilityId}`);
	}
	return cell;
}

/** Declared tool scopes become the capability ceiling; no scopes means uncapped. */
function registerMcpWith(
	db: DaemonDatabase,
	name: string,
	tools: Array<{ name: string; scopes?: Scope[] }>,
): string {
	return registerMcp(db, {
		name,
		version: "1.0.0",
		transport: "stdio",
		command: { command: `${name}-mcp` },
		tools,
	}).id;
}

function cappedMcp(db: DaemonDatabase, name = "capped"): string {
	return registerMcpWith(db, name, [
		{ name: "list_issues", scopes: [READ] },
		{ name: "create_issue", scopes: [WRITE] },
	]);
}

function uncappedMcp(db: DaemonDatabase, name = "uncapped"): string {
	return registerMcpWith(db, name, [{ name: "list_issues" }]);
}

function registerScopedSkill(
	db: DaemonDatabase,
	name: string,
	scopes: Scope[],
): string {
	return registerSkill(db, {
		name,
		version: "1.0.0",
		sourcePath: `fixtures/skills/${name}`,
		manifest: { scopes },
		compatibleAgents: ["qoder"],
		evalStatus: "passed",
	}).id;
}

function seedCredential(
	db: DaemonDatabase,
	options: { scopes?: Scope[]; status?: "active" | "revoked" } = {},
): void {
	db.insert(credentialBindings)
		.values({
			id: CRED,
			provider: "github",
			keychainService: "ctxmoor",
			keychainAccount: "github",
			handlePrefix: "ctx_live_",
			scopesJson: JSON.stringify(options.scopes ?? ["cred:github:read"]),
			ttlSeconds: 300,
			rotationDueAt: null,
			status: options.status ?? "active",
			createdAt: START,
			updatedAt: START,
		})
		.run();
}

function seedSource(
	db: DaemonDatabase,
	options: {
		id?: string;
		name?: string;
		scopes?: Scope[];
		status?: "active" | "paused" | "error" | "deleted";
	} = {},
): void {
	db.insert(sourceConnections)
		.values({
			id: options.id ?? SOURCE,
			kind: "local_file",
			name: options.name ?? "notes",
			configJson: JSON.stringify({ path: "/tmp/notes" }),
			credentialId: null,
			scopesJson: JSON.stringify(options.scopes ?? ["source:local:notes"]),
			status: options.status ?? "active",
			lastSyncedAt: null,
			lastError: null,
			deletedAt: null,
			createdAt: START,
			updatedAt: START,
		})
		.run();
}

function expectBetween(value: number, before: number, after: number): void {
	expect(value).toBeGreaterThanOrEqual(before);
	expect(value).toBeLessThanOrEqual(after);
}

describe("upsertGrant registration gating", () => {
	test("rejects an unknown agent and writes nothing", () => {
		const h = harness();
		expectDomainError(
			() =>
				upsertGrant(h.db, {
					agentId: "agent_01ARZ3NDEKTSV4RRFFQ69G5F99",
					capabilityType: "mcp",
					capabilityId: SERVER,
					mode: "allow",
					scopes: [READ],
				}),
			"AGENT_NOT_FOUND",
		);
		expect(grantRows(h.db)).toHaveLength(1);
	});

	test("rejects an unregistered MCP capability", () => {
		const h = harness();
		expectDomainError(
			() =>
				upsertGrant(h.db, {
					agentId: QODER,
					capabilityType: "mcp",
					capabilityId: "mcp_01ARZ3NDEKTSV4RRFFQ69G5F99",
					mode: "allow",
					scopes: [READ],
				}),
			"CAPABILITY_NOT_REGISTERED",
		);
	});

	test("rejects a deprecated skill", () => {
		const h = harness();
		h.db
			.update(skillPacks)
			.set({ status: "deprecated" })
			.where(eq(skillPacks.id, SKILL))
			.run();
		expectDomainError(
			() =>
				upsertGrant(h.db, {
					agentId: QODER,
					capabilityType: "skill",
					capabilityId: SKILL,
					mode: "allow",
					scopes: ["skill:brief"],
				}),
			"CAPABILITY_DEPRECATED",
		);
	});

	test("rejects a skill that has not been evaluated", () => {
		const h = harness();
		h.db
			.update(skillPacks)
			.set({ evalStatus: "untested" })
			.where(eq(skillPacks.id, SKILL))
			.run();
		expectDomainError(
			() =>
				upsertGrant(h.db, {
					agentId: QODER,
					capabilityType: "skill",
					capabilityId: SKILL,
					mode: "allow",
					scopes: ["skill:brief"],
				}),
			"CAPABILITY_NOT_EVALUATED",
		);
	});

	test("rejects a skill whose evaluation failed", () => {
		const h = harness();
		h.db
			.update(skillPacks)
			.set({ evalStatus: "failed" })
			.where(eq(skillPacks.id, SKILL))
			.run();
		expectDomainError(
			() =>
				upsertGrant(h.db, {
					agentId: QODER,
					capabilityType: "skill",
					capabilityId: SKILL,
					mode: "allow",
					scopes: ["skill:brief"],
				}),
			"CAPABILITY_NOT_EVALUATED",
		);
	});

	test("rejects an unhealthy MCP server", () => {
		const h = harness();
		h.db
			.update(mcpServers)
			.set({ health: "unhealthy" })
			.where(eq(mcpServers.id, SERVER))
			.run();
		expectDomainError(
			() =>
				upsertGrant(h.db, {
					agentId: QODER,
					capabilityType: "mcp",
					capabilityId: SERVER,
					mode: "allow",
					scopes: [READ],
				}),
			"CAPABILITY_UNHEALTHY",
		);
	});

	test("accepts an MCP server whose health is still unknown", () => {
		const h = harness({ withGrants: false });
		h.db
			.update(mcpServers)
			.set({ health: "unknown" })
			.where(eq(mcpServers.id, SERVER))
			.run();
		const grant = upsertGrant(h.db, {
			agentId: QODER,
			capabilityType: "mcp",
			capabilityId: SERVER,
			mode: "allow",
			scopes: [READ],
		});
		expect(grant.status).toBe("active");
	});

	test("rejects a missing source connection", () => {
		const h = harness();
		expectDomainError(
			() =>
				upsertGrant(h.db, {
					agentId: QODER,
					capabilityType: "source",
					capabilityId: SOURCE,
					mode: "allow",
					scopes: ["source:local:notes"],
				}),
			"SOURCE_NOT_FOUND",
		);
	});

	test("rejects a paused source connection", () => {
		const h = harness();
		seedSource(h.db, { status: "paused" });
		expectDomainError(
			() =>
				upsertGrant(h.db, {
					agentId: QODER,
					capabilityType: "source",
					capabilityId: SOURCE,
					mode: "allow",
					scopes: ["source:local:notes"],
				}),
			"SOURCE_PAUSED",
		);
	});

	test("rejects a source connection in error", () => {
		const h = harness();
		seedSource(h.db, { status: "error" });
		expectDomainError(
			() =>
				upsertGrant(h.db, {
					agentId: QODER,
					capabilityType: "source",
					capabilityId: SOURCE,
					mode: "allow",
					scopes: ["source:local:notes"],
				}),
			"SOURCE_SYNC_FAILED",
		);
	});

	test("accepts an active source within its declared scopes", () => {
		const h = harness();
		seedSource(h.db);
		const grant = upsertGrant(h.db, {
			agentId: QODER,
			capabilityType: "source",
			capabilityId: SOURCE,
			mode: "readonly",
			scopes: ["source:local:notes"],
		});
		expect(grant.capabilityType).toBe("source");
		expect(grant.scopes).toEqual(["source:local:notes"]);
	});

	test("enforces the declared source scope ceiling", () => {
		const h = harness();
		seedSource(h.db);
		expectDomainError(
			() =>
				upsertGrant(h.db, {
					agentId: QODER,
					capabilityType: "source",
					capabilityId: SOURCE,
					mode: "allow",
					scopes: ["source:local:other"],
				}),
			"SCOPE_WIDENED",
		);
	});

	test("rejects an unregistered credential binding", () => {
		const h = harness();
		expectDomainError(
			() =>
				upsertGrant(h.db, {
					agentId: QODER,
					capabilityType: "credential",
					capabilityId: CRED,
					mode: "allow",
					scopes: ["cred:github:read"],
				}),
			"CAPABILITY_NOT_REGISTERED",
		);
	});

	test("rejects a revoked credential binding", () => {
		const h = harness();
		seedCredential(h.db, { status: "revoked" });
		expectDomainError(
			() =>
				upsertGrant(h.db, {
					agentId: QODER,
					capabilityType: "credential",
					capabilityId: CRED,
					mode: "allow",
					scopes: ["cred:github:read"],
				}),
			"CREDENTIAL_REVOKED",
		);
	});

	test("accepts an active credential within its declared scopes", () => {
		const h = harness();
		seedCredential(h.db);
		const grant = upsertGrant(h.db, {
			agentId: QODER,
			capabilityType: "credential",
			capabilityId: CRED,
			mode: "allow",
			scopes: ["cred:github:read"],
		});
		expect(grant.scopes).toEqual(["cred:github:read"]);
		expectDomainError(
			() =>
				upsertGrant(h.db, {
					agentId: QODER,
					capabilityType: "credential",
					capabilityId: CRED,
					mode: "allow",
					scopes: ["cred:github:admin"],
				}),
			"SCOPE_WIDENED",
		);
	});
});

describe("upsertGrant scope rules", () => {
	test("rejects an empty scope list for every non-deny mode", () => {
		const h = harness();
		for (const mode of ["allow", "readonly", "draft"] as const) {
			expectDomainError(
				() =>
					upsertGrant(h.db, {
						agentId: QODER,
						capabilityType: "mcp",
						capabilityId: SERVER,
						mode,
						scopes: [],
					}),
				"INVALID_INPUT",
			);
		}
	});

	test("stores no scopes for a deny grant even when scopes are supplied", () => {
		const h = harness();
		const grant = upsertGrant(h.db, {
			agentId: QODER,
			capabilityType: "mcp",
			capabilityId: SERVER,
			mode: "deny",
			scopes: [READ, WRITE],
		});
		expect(grant.mode).toBe("deny");
		expect(grant.scopes).toEqual([]);
	});

	test("deduplicates scopes preserving first-seen order", () => {
		const h = harness();
		const grant = upsertGrant(h.db, {
			agentId: QODER,
			capabilityType: "mcp",
			capabilityId: SERVER,
			mode: "allow",
			scopes: [WRITE, READ, WRITE],
		});
		expect(grant.scopes).toEqual([WRITE, READ]);
	});

	test("enforces the ceiling declared by MCP tool scopes", () => {
		const h = harness({ withGrants: false });
		const serverId = cappedMcp(h.db);
		expectDomainError(
			() =>
				upsertGrant(h.db, {
					agentId: QODER,
					capabilityType: "mcp",
					capabilityId: serverId,
					mode: "allow",
					scopes: ["mcp:github:admin"],
				}),
			"SCOPE_WIDENED",
		);
		expect(grantRows(h.db)).toHaveLength(0);
	});

	test("accepts a child of a declared ceiling scope", () => {
		const h = harness({ withGrants: false });
		const serverId = registerMcpWith(h.db, "broad", [
			{ name: "list_issues", scopes: ["mcp:github"] },
		]);
		const grant = upsertGrant(h.db, {
			agentId: QODER,
			capabilityType: "mcp",
			capabilityId: serverId,
			mode: "allow",
			scopes: [READ],
		});
		expect(grant.scopes).toEqual([READ]);
	});

	test("enforces the ceiling declared in a skill manifest", () => {
		const h = harness({ withGrants: false });
		const skillId = registerScopedSkill(h.db, "brief", ["skill:brief:read"]);
		expectDomainError(
			() =>
				upsertGrant(h.db, {
					agentId: QODER,
					capabilityType: "skill",
					capabilityId: skillId,
					mode: "allow",
					scopes: ["skill:brief:write"],
				}),
			"SCOPE_WIDENED",
		);
	});

	test("treats a capability with no declared scopes as uncapped", () => {
		const h = harness({ withGrants: false });
		const serverId = uncappedMcp(h.db);
		const grant = upsertGrant(h.db, {
			agentId: QODER,
			capabilityType: "mcp",
			capabilityId: serverId,
			mode: "allow",
			scopes: ["mcp:other:read"],
		});
		expect(grant.scopes).toEqual(["mcp:other:read"]);
	});

	test("treats an empty declared ceiling as uncapped", () => {
		const h = harness();
		seedCredential(h.db, { scopes: [] });
		const grant = upsertGrant(h.db, {
			agentId: QODER,
			capabilityType: "credential",
			capabilityId: CRED,
			mode: "allow",
			scopes: ["cred:github:admin"],
		});
		expect(grant.scopes).toEqual(["cred:github:admin"]);
	});

	test("narrows an existing grant and bumps its version", () => {
		const h = harness();
		const grant = upsertGrant(h.db, {
			agentId: QODER,
			capabilityType: "mcp",
			capabilityId: SERVER,
			mode: "allow",
			scopes: [READ],
		});
		expect(grant.id).toBe(GRANT);
		expect(grant.scopes).toEqual([READ]);
		expect(grant.version).toBe(2);
	});

	test("rejects widening an existing grant even inside the capability ceiling", () => {
		const h = harness({ withGrants: false });
		const serverId = cappedMcp(h.db);
		upsertGrant(h.db, {
			agentId: QODER,
			capabilityType: "mcp",
			capabilityId: serverId,
			mode: "allow",
			scopes: [READ],
		});
		expectDomainError(
			() =>
				upsertGrant(h.db, {
					agentId: QODER,
					capabilityType: "mcp",
					capabilityId: serverId,
					mode: "allow",
					scopes: [READ, WRITE],
				}),
			"SCOPE_WIDENED",
		);
		expect(getGrant(h.db, grantRows(h.db)[0]?.id ?? "").scopes).toEqual([READ]);
	});

	test("lets a deny grant be replaced by a wider allow grant", () => {
		const h = harness({ withGrants: false });
		const serverId = cappedMcp(h.db);
		upsertGrant(h.db, {
			agentId: QODER,
			capabilityType: "mcp",
			capabilityId: serverId,
			mode: "deny",
			scopes: [],
		});
		const grant = upsertGrant(h.db, {
			agentId: QODER,
			capabilityType: "mcp",
			capabilityId: serverId,
			mode: "allow",
			scopes: [READ, WRITE],
		});
		expect(grant.mode).toBe("allow");
		expect(grant.scopes).toEqual([READ, WRITE]);
		expect(grant.version).toBe(2);
	});

	test("lets an allow grant be narrowed to deny", () => {
		const h = harness();
		const grant = upsertGrant(h.db, {
			agentId: QODER,
			capabilityType: "mcp",
			capabilityId: SERVER,
			mode: "deny",
			scopes: [],
		});
		expect(grant.id).toBe(GRANT);
		expect(grant.mode).toBe("deny");
		expect(grant.scopes).toEqual([]);
		expect(grant.version).toBe(2);
	});

	test("ignores an existing grant with no stored scopes when narrowing", () => {
		const h = harness({ withGrants: false });
		h.db
			.insert(agentGrants)
			.values({
				id: GRANT,
				agentId: QODER,
				capabilityType: "mcp",
				capabilityId: SERVER,
				mode: "allow",
				scopesJson: "[]",
				expiresAt: null,
				status: "active",
				version: 1,
				createdAt: START,
				updatedAt: START,
			})
			.run();
		const grant = upsertGrant(h.db, {
			agentId: QODER,
			capabilityType: "mcp",
			capabilityId: SERVER,
			mode: "allow",
			scopes: [READ, WRITE],
		});
		expect(grant.id).toBe(GRANT);
		expect(grant.scopes).toEqual([READ, WRITE]);
	});

	test("creates a new row when the previous grant was revoked", () => {
		const h = harness();
		revokeGrant(h.db, GRANT);
		const grant = upsertGrant(h.db, {
			agentId: QODER,
			capabilityType: "mcp",
			capabilityId: SERVER,
			mode: "allow",
			scopes: [READ],
		});
		expect(grant.id).not.toBe(GRANT);
		expect(grant.version).toBe(1);
		expect(grantRow(h.db, GRANT).status).toBe("revoked");
		expect(grantRows(h.db)).toHaveLength(2);
	});

	test("creates a new row when the previous grant carries expired status", () => {
		const h = harness();
		h.db
			.update(agentGrants)
			.set({ status: "expired" })
			.where(eq(agentGrants.id, GRANT))
			.run();
		const grant = upsertGrant(h.db, {
			agentId: QODER,
			capabilityType: "mcp",
			capabilityId: SERVER,
			mode: "allow",
			scopes: [READ],
		});
		expect(grant.id).not.toBe(GRANT);
		expect(grantRow(h.db, GRANT).status).toBe("expired");
	});

	test("reactivates a pending grant instead of creating a second row", () => {
		const h = harness();
		h.db
			.update(agentGrants)
			.set({ status: "pending" })
			.where(eq(agentGrants.id, GRANT))
			.run();
		const grant = upsertGrant(h.db, {
			agentId: QODER,
			capabilityType: "mcp",
			capabilityId: SERVER,
			mode: "allow",
			scopes: [READ],
		});
		expect(grant.id).toBe(GRANT);
		expect(grant.status).toBe("active");
		expect(grant.version).toBe(2);
		expect(grantRows(h.db)).toHaveLength(1);
	});

	test("does not validate scope syntax at the service layer", () => {
		const h = harness({ withGrants: false });
		const serverId = uncappedMcp(h.db);
		const grant = upsertGrant(h.db, {
			agentId: QODER,
			capabilityType: "mcp",
			capabilityId: serverId,
			mode: "allow",
			scopes: ["MCP:GitHub:READ"] as Scope[],
		});
		expect(grant.scopes).toEqual(["MCP:GitHub:READ"]);
	});
});

describe("upsertGrant tool grants", () => {
	test("rejects tool grants on a non-MCP capability", () => {
		const h = harness();
		expectDomainError(
			() =>
				upsertGrant(h.db, {
					agentId: QODER,
					capabilityType: "skill",
					capabilityId: SKILL,
					mode: "allow",
					scopes: ["skill:brief"],
					toolGrants: [
						{
							serverId: SERVER,
							toolName: "list_issues",
							mode: "readonly",
							scopes: [READ],
						},
					],
				}),
			"INVALID_INPUT",
		);
	});

	test("rejects a tool grant bound to a different server", () => {
		const h = harness();
		const otherId = uncappedMcp(h.db, "gitlab");
		expectDomainError(
			() =>
				upsertGrant(h.db, {
					agentId: QODER,
					capabilityType: "mcp",
					capabilityId: SERVER,
					mode: "allow",
					scopes: [READ],
					toolGrants: [
						{
							serverId: otherId,
							toolName: "list_issues",
							mode: "readonly",
							scopes: [READ],
						},
					],
				}),
			"TOOL_NOT_FOUND",
		);
	});

	test("rejects a tool the server never declared", () => {
		const h = harness();
		expectDomainError(
			() =>
				upsertGrant(h.db, {
					agentId: QODER,
					capabilityType: "mcp",
					capabilityId: SERVER,
					mode: "allow",
					scopes: [READ],
					toolGrants: [
						{
							serverId: SERVER,
							toolName: "delete_repo",
							mode: "readonly",
							scopes: [READ],
						},
					],
				}),
			"TOOL_NOT_FOUND",
		);
	});

	test("rejects tool scopes wider than the grant scopes", () => {
		const h = harness();
		expectDomainError(
			() =>
				upsertGrant(h.db, {
					agentId: QODER,
					capabilityType: "mcp",
					capabilityId: SERVER,
					mode: "allow",
					scopes: [READ],
					toolGrants: [
						{
							serverId: SERVER,
							toolName: "list_issues",
							mode: "allow",
							scopes: [READ, WRITE],
						},
					],
				}),
			"TOOL_GRANT_WIDENED",
		);
	});

	test("accepts tool scopes narrower than the grant scopes", () => {
		const h = harness();
		const grant = upsertGrant(h.db, {
			agentId: QODER,
			capabilityType: "mcp",
			capabilityId: SERVER,
			mode: "allow",
			scopes: [READ, WRITE],
			toolGrants: [
				{
					serverId: SERVER,
					toolName: "list_issues",
					mode: "readonly",
					scopes: [READ],
				},
			],
		});
		expect(grant.toolGrants).toHaveLength(1);
		expect(grant.toolGrants[0]?.scopes).toEqual([READ]);
	});

	test("skips the narrowing check for a deny tool grant", () => {
		const h = harness();
		const grant = upsertGrant(h.db, {
			agentId: QODER,
			capabilityType: "mcp",
			capabilityId: SERVER,
			mode: "allow",
			scopes: [READ],
			toolGrants: [
				{
					serverId: SERVER,
					toolName: "list_issues",
					mode: "deny",
					scopes: [WRITE],
				},
			],
		});
		expect(grant.toolGrants[0]?.mode).toBe("deny");
		expect(grant.toolGrants[0]?.scopes).toEqual([WRITE]);
	});

	test("replaces the previous tool grant set", () => {
		const h = harness();
		const grant = upsertGrant(h.db, {
			agentId: QODER,
			capabilityType: "mcp",
			capabilityId: SERVER,
			mode: "allow",
			scopes: [READ],
			toolGrants: [
				{
					serverId: SERVER,
					toolName: "list_issues",
					mode: "allow",
					scopes: [READ],
				},
			],
		});
		const rows = toolRows(h.db, GRANT);
		expect(rows).toHaveLength(1);
		expect(rows[0]?.id).not.toBe(TOOL_GRANT);
		expect(rows[0]?.mode).toBe("allow");
		expect(grant.toolGrants[0]?.id).toBe(rows[0]?.id);
	});

	test("drops every tool grant when the grant mode is deny", () => {
		const h = harness();
		const grant = upsertGrant(h.db, {
			agentId: QODER,
			capabilityType: "mcp",
			capabilityId: SERVER,
			mode: "deny",
			scopes: [READ],
			toolGrants: [
				{
					serverId: SERVER,
					toolName: "list_issues",
					mode: "readonly",
					scopes: [READ],
				},
			],
		});
		expect(grant.toolGrants).toEqual([]);
		expect(toolRows(h.db, GRANT)).toHaveLength(0);
	});

	test("still validates tool grants when the grant mode is deny", () => {
		const h = harness();
		expectDomainError(
			() =>
				upsertGrant(h.db, {
					agentId: QODER,
					capabilityType: "mcp",
					capabilityId: SERVER,
					mode: "deny",
					scopes: [READ],
					toolGrants: [
						{
							serverId: SERVER,
							toolName: "delete_repo",
							mode: "readonly",
							scopes: [READ],
						},
					],
				}),
			"TOOL_NOT_FOUND",
		);
	});

	test("defaults tool expiry to null and passes an explicit value through", () => {
		const h = harness();
		const base = {
			agentId: QODER,
			capabilityType: "mcp" as const,
			capabilityId: SERVER,
			mode: "allow" as const,
			scopes: [READ],
		};
		const implicit = upsertGrant(h.db, {
			...base,
			toolGrants: [
				{
					serverId: SERVER,
					toolName: "list_issues",
					mode: "readonly",
					scopes: [READ],
				},
			],
		});
		expect(implicit.toolGrants[0]?.expiresAt).toBeNull();
		const explicit = upsertGrant(h.db, {
			...base,
			toolGrants: [
				{
					serverId: SERVER,
					toolName: "list_issues",
					mode: "readonly",
					scopes: [READ],
					expiresAt: START + 5_000,
				},
			],
		});
		expect(explicit.toolGrants[0]?.expiresAt).toBe(START + 5_000);
	});

	test("projects every tool grant field onto the returned grant", () => {
		const h = harness();
		const grant = upsertGrant(h.db, {
			agentId: QODER,
			capabilityType: "mcp",
			capabilityId: SERVER,
			mode: "allow",
			scopes: [READ],
			toolGrants: [
				{
					serverId: SERVER,
					toolName: "list_issues",
					mode: "readonly",
					scopes: [READ],
				},
			],
		});
		const tool = grant.toolGrants[0];
		expect(tool).toBeDefined();
		expect(Object.keys(tool ?? {}).sort()).toEqual([
			"expiresAt",
			"grantId",
			"id",
			"mode",
			"scopes",
			"serverId",
			"toolName",
		]);
		expect(tool?.grantId).toBe(GRANT);
		expect(tool?.serverId).toBe(SERVER);
		expect(tool?.toolName).toBe("list_issues");
		expect(tool?.id.startsWith("toolgrant_")).toBe(true);
	});
});

describe("upsertGrant persistence", () => {
	test("writes a new grant with active status and version 1", () => {
		const h = harness({ withGrants: false });
		const before = Date.now();
		const grant = upsertGrant(h.db, {
			agentId: QODER,
			capabilityType: "mcp",
			capabilityId: SERVER,
			mode: "allow",
			scopes: [READ],
		});
		const after = Date.now();
		expect(grant.id.startsWith("grant_")).toBe(true);
		expect(grant.status).toBe("active");
		expect(grant.version).toBe(1);
		const row = grantRow(h.db, grant.id);
		expect(row.createdAt).toBe(row.updatedAt);
		expectBetween(row.createdAt, before, after);
	});

	test("keeps id and createdAt while bumping version on update", () => {
		const h = harness();
		const before = Date.now();
		const grant = upsertGrant(h.db, {
			agentId: QODER,
			capabilityType: "mcp",
			capabilityId: SERVER,
			mode: "readonly",
			scopes: [READ],
		});
		const after = Date.now();
		const row = grantRow(h.db, GRANT);
		expect(grant.id).toBe(GRANT);
		expect(row.createdAt).toBe(START);
		expect(row.version).toBe(2);
		expectBetween(row.updatedAt, before, after);
	});

	test("clears a previous expiry when expiresAt is omitted", () => {
		const h = harness();
		h.db
			.update(agentGrants)
			.set({ expiresAt: START + 5_000 })
			.where(eq(agentGrants.id, GRANT))
			.run();
		const grant = upsertGrant(h.db, {
			agentId: QODER,
			capabilityType: "mcp",
			capabilityId: SERVER,
			mode: "allow",
			scopes: [READ],
		});
		expect(grant.expiresAt).toBeNull();
	});

	test("stores an explicit expiry and an explicit null", () => {
		const h = harness();
		const base = {
			agentId: QODER,
			capabilityType: "mcp" as const,
			capabilityId: SERVER,
			mode: "allow" as const,
			scopes: [READ],
		};
		expect(
			upsertGrant(h.db, { ...base, expiresAt: START + 9_000 }).expiresAt,
		).toBe(START + 9_000);
		expect(
			upsertGrant(h.db, { ...base, expiresAt: null }).expiresAt,
		).toBeNull();
	});

	test("leaves other agents' grants untouched", () => {
		const h = harness();
		const grant = upsertGrant(h.db, {
			agentId: CODEX,
			capabilityType: "mcp",
			capabilityId: SERVER,
			mode: "readonly",
			scopes: [READ],
		});
		expect(grant.agentId).toBe(CODEX);
		expect(grant.id).not.toBe(GRANT);
		expect(grantRow(h.db, GRANT).version).toBe(1);
		expect(grantRows(h.db)).toHaveLength(2);
	});
});

describe("getGrant", () => {
	test("throws GRANT_NOT_FOUND for an unknown id", () => {
		const h = harness();
		expectDomainError(
			() => getGrant(h.db, "grant_01ARZ3NDEKTSV4RRFFQ69G5F99"),
			"GRANT_NOT_FOUND",
		);
	});

	test("projects the row without exposing raw JSON columns", () => {
		const h = harness();
		const grant = getGrant(h.db, GRANT);
		expect(Object.keys(grant).sort()).toEqual([
			"agentId",
			"capabilityId",
			"capabilityType",
			"expiresAt",
			"id",
			"mode",
			"scopes",
			"status",
			"toolGrants",
			"version",
		]);
		expect(grant.scopes).toEqual([READ, WRITE]);
		expect(grant.toolGrants).toHaveLength(1);
	});

	test("degrades malformed scopes JSON to an empty list", () => {
		const h = harness();
		h.db
			.update(agentGrants)
			.set({ scopesJson: "not-json" })
			.where(eq(agentGrants.id, GRANT))
			.run();
		expect(getGrant(h.db, GRANT).scopes).toEqual([]);
	});

	test("only returns tool grants belonging to the requested grant", () => {
		const h = harness();
		const other = upsertGrant(h.db, {
			agentId: CODEX,
			capabilityType: "mcp",
			capabilityId: SERVER,
			mode: "allow",
			scopes: [READ],
			toolGrants: [
				{
					serverId: SERVER,
					toolName: "list_issues",
					mode: "readonly",
					scopes: [READ],
				},
			],
		});
		const mine = getGrant(h.db, GRANT);
		expect(mine.toolGrants).toHaveLength(1);
		expect(mine.toolGrants[0]?.id).toBe(TOOL_GRANT);
		expect(other.toolGrants[0]?.grantId).toBe(other.id);
	});
});

describe("revokeGrant", () => {
	test("throws GRANT_NOT_FOUND for an unknown id", () => {
		const h = harness();
		expectDomainError(
			() => revokeGrant(h.db, "grant_01ARZ3NDEKTSV4RRFFQ69G5F99"),
			"GRANT_NOT_FOUND",
		);
	});

	test("flips status and bumps version while keeping mode, scopes and expiry", () => {
		const h = harness();
		h.db
			.update(agentGrants)
			.set({ expiresAt: START + 5_000 })
			.where(eq(agentGrants.id, GRANT))
			.run();
		const before = Date.now();
		const grant = revokeGrant(h.db, GRANT);
		const after = Date.now();
		expect(grant.status).toBe("revoked");
		expect(grant.version).toBe(2);
		expect(grant.mode).toBe("allow");
		expect(grant.scopes).toEqual([READ, WRITE]);
		expect(grant.expiresAt).toBe(START + 5_000);
		expectBetween(grantRow(h.db, GRANT).updatedAt, before, after);
	});

	test("is repeatable and keeps bumping the version", () => {
		const h = harness();
		expect(revokeGrant(h.db, GRANT).version).toBe(2);
		const again = revokeGrant(h.db, GRANT);
		expect(again.version).toBe(3);
		expect(again.status).toBe("revoked");
		expect(grantRows(h.db)).toHaveLength(1);
	});

	test("keeps tool grant rows so gating stays a read-time decision", () => {
		const h = harness();
		revokeGrant(h.db, GRANT);
		expect(toolRows(h.db, GRANT)).toHaveLength(1);
		expect(getGrant(h.db, GRANT).toolGrants).toHaveLength(1);
	});
});

describe("grantMatrix", () => {
	test("returns one cell per agent and capability", () => {
		const h = harness();
		const matrix = grantMatrix(h.db, {}, START);
		expect(matrix.agents.map((agent) => agent.id)).toEqual([QODER, CODEX]);
		expect(matrix.capabilities.map((capability) => capability.id)).toEqual([
			SKILL,
			SERVER,
		]);
		expect(matrix.cells).toHaveLength(4);
		expect(cellOf(matrix, QODER, SERVER).state).toBe("allow");
		expect(cellOf(matrix, CODEX, SERVER).state).toBe("none");
	});

	test("filters by agent ids", () => {
		const h = harness();
		const matrix = grantMatrix(h.db, { agentIds: [CODEX] }, START);
		expect(matrix.agents.map((agent) => agent.id)).toEqual([CODEX]);
		expect(matrix.cells).toHaveLength(2);
		expect(matrix.cells.every((cell) => cell.agentId === CODEX)).toBe(true);
	});

	test("filters by capability type", () => {
		const h = harness();
		const matrix = grantMatrix(h.db, { capabilityType: "skill" }, START);
		expect(matrix.capabilities.map((capability) => capability.id)).toEqual([
			SKILL,
		]);
		expect(matrix.cells).toHaveLength(2);
		expect(matrix.cells.every((cell) => cell.capabilityType === "skill")).toBe(
			true,
		);
	});

	test("maps readonly and draft modes to their own states", () => {
		const h = harness({ withGrants: false });
		upsertGrant(h.db, {
			agentId: QODER,
			capabilityType: "mcp",
			capabilityId: SERVER,
			mode: "readonly",
			scopes: [READ],
		});
		upsertGrant(h.db, {
			agentId: CODEX,
			capabilityType: "mcp",
			capabilityId: SERVER,
			mode: "draft",
			scopes: [READ],
		});
		const matrix = grantMatrix(h.db, {}, START);
		expect(cellOf(matrix, QODER, SERVER).state).toBe("readonly");
		expect(cellOf(matrix, CODEX, SERVER).state).toBe("draft");
		expect(cellOf(matrix, QODER, SKILL).state).toBe("none");
	});

	test("collapses deny, missing and revoked grants to none", () => {
		const h = harness();
		upsertGrant(h.db, {
			agentId: CODEX,
			capabilityType: "mcp",
			capabilityId: SERVER,
			mode: "deny",
			scopes: [],
		});
		const denied = grantMatrix(h.db, {}, START);
		expect(cellOf(denied, CODEX, SERVER).state).toBe("none");
		expect(cellOf(denied, CODEX, SERVER).mode).toBe("deny");
		expect(cellOf(denied, QODER, SKILL).grantId).toBeNull();

		revokeGrant(h.db, GRANT);
		const revoked = grantMatrix(h.db, {}, START);
		expect(cellOf(revoked, QODER, SERVER).state).toBe("none");
		expect(cellOf(revoked, QODER, SERVER).grantId).toBeNull();
		expect(cellOf(revoked, QODER, SERVER).scopes).toEqual([]);
	});

	test("collapses an expired grant to none at the exact expiry instant", () => {
		const h = harness();
		upsertGrant(h.db, {
			agentId: QODER,
			capabilityType: "mcp",
			capabilityId: SERVER,
			mode: "allow",
			scopes: [READ],
			expiresAt: START + 1_000,
		});
		const live = grantMatrix(h.db, {}, START + 999);
		expect(cellOf(live, QODER, SERVER).state).toBe("allow");
		expect(cellOf(live, QODER, SERVER).expiresAt).toBe(START + 1_000);
		const expired = grantMatrix(h.db, {}, START + 1_000);
		expect(cellOf(expired, QODER, SERVER).state).toBe("none");
		expect(cellOf(expired, QODER, SERVER).mode).toBe("allow");
	});

	test("includes credential bindings but never source connections", () => {
		const h = harness();
		seedCredential(h.db);
		seedSource(h.db);
		upsertGrant(h.db, {
			agentId: QODER,
			capabilityType: "source",
			capabilityId: SOURCE,
			mode: "readonly",
			scopes: ["source:local:notes"],
		});
		const matrix = grantMatrix(h.db, {}, START);
		expect(matrix.capabilities.map((capability) => capability.id)).toContain(
			CRED,
		);
		expect(
			matrix.capabilities.map((capability) => capability.id),
		).not.toContain(SOURCE);
		expect(matrix.cells.some((cell) => cell.capabilityType === "source")).toBe(
			false,
		);
	});

	test("shows a revoked credential binding as deprecated", () => {
		const h = harness();
		seedCredential(h.db, { status: "revoked" });
		const matrix = grantMatrix(h.db, { capabilityType: "credential" }, START);
		expect(matrix.capabilities[0]?.status).toBe("deprecated");
		expect(matrix.capabilities[0]?.name).toBe("github");
	});

	test("keeps the last open row when duplicates exist for one key", () => {
		const h = harness();
		const second = "grant_01ARZ3NDEKTSV4RRFFQ69G5F09";
		h.db
			.insert(agentGrants)
			.values({
				id: second,
				agentId: QODER,
				capabilityType: "mcp",
				capabilityId: SERVER,
				mode: "readonly",
				scopesJson: JSON.stringify([READ]),
				expiresAt: null,
				status: "active",
				version: 1,
				createdAt: START,
				updatedAt: START,
			})
			.run();
		const matrix = grantMatrix(h.db, {}, START);
		expect(cellOf(matrix, QODER, SERVER).grantId).toBe(second);
		// findOpenGrant picks the first open row, so upsert targets the other one.
		expect(
			upsertGrant(h.db, {
				agentId: QODER,
				capabilityType: "mcp",
				capabilityId: SERVER,
				mode: "allow",
				scopes: [READ],
			}).id,
		).toBe(GRANT);
	});
});

describe("diffGrant", () => {
	test("reports every proposed scope as added when no grant exists", () => {
		const h = harness({ withGrants: false });
		const diff = diffGrant(h.db, {
			agentId: QODER,
			capabilityType: "mcp",
			capabilityId: SERVER,
			scopes: [READ],
		});
		expect(diff).toEqual({
			grantId: null,
			current: [],
			proposed: [READ],
			added: [READ],
			removed: [],
			widened: [READ],
			unchanged: [],
			exceedsCeiling: false,
		});
	});

	test("flags proposals that exceed the capability ceiling", () => {
		const h = harness({ withGrants: false });
		const serverId = cappedMcp(h.db);
		const diff = diffGrant(h.db, {
			agentId: QODER,
			capabilityType: "mcp",
			capabilityId: serverId,
			scopes: ["mcp:github:admin"],
		});
		expect(diff.exceedsCeiling).toBe(true);
		expect(diff.widened).toEqual(["mcp:github:admin"]);
	});

	test("does not flag ceiling overflow once a grant exists", () => {
		const h = harness({ withGrants: false });
		const serverId = cappedMcp(h.db);
		const created = upsertGrant(h.db, {
			agentId: QODER,
			capabilityType: "mcp",
			capabilityId: serverId,
			mode: "allow",
			scopes: [READ],
		});
		const diff = diffGrant(h.db, {
			agentId: QODER,
			capabilityType: "mcp",
			capabilityId: serverId,
			scopes: [READ, WRITE],
		});
		expect(diff.grantId).toBe(created.id);
		expect(diff.exceedsCeiling).toBe(false);
		expect(diff.widened).toEqual([WRITE]);
	});

	test("separates added, removed, widened and unchanged", () => {
		const h = harness();
		const narrowed = diffGrant(h.db, {
			agentId: QODER,
			capabilityType: "mcp",
			capabilityId: SERVER,
			scopes: [READ],
		});
		expect(narrowed.grantId).toBe(GRANT);
		expect(narrowed.current).toEqual([READ, WRITE]);
		expect(narrowed.added).toEqual([]);
		expect(narrowed.removed).toEqual([WRITE]);
		expect(narrowed.widened).toEqual([]);
		expect(narrowed.unchanged).toEqual([READ]);
	});

	test("treats a covered child as added but not widened", () => {
		const h = harness({ withGrants: false });
		const serverId = uncappedMcp(h.db);
		upsertGrant(h.db, {
			agentId: QODER,
			capabilityType: "mcp",
			capabilityId: serverId,
			mode: "allow",
			scopes: ["mcp:github"],
		});
		const diff = diffGrant(h.db, {
			agentId: QODER,
			capabilityType: "mcp",
			capabilityId: serverId,
			scopes: [READ],
		});
		expect(diff.added).toEqual([READ]);
		expect(diff.widened).toEqual([]);
		expect(diff.removed).toEqual(["mcp:github"]);
	});

	test("treats a parent proposal as widened", () => {
		const h = harness({ withGrants: false });
		const serverId = uncappedMcp(h.db);
		upsertGrant(h.db, {
			agentId: QODER,
			capabilityType: "mcp",
			capabilityId: serverId,
			mode: "allow",
			scopes: [READ],
		});
		const diff = diffGrant(h.db, {
			agentId: QODER,
			capabilityType: "mcp",
			capabilityId: serverId,
			scopes: ["mcp:github"],
		});
		expect(diff.added).toEqual(["mcp:github"]);
		expect(diff.widened).toEqual(["mcp:github"]);
		expect(diff.unchanged).toEqual([]);
	});

	test("deduplicates the proposed set", () => {
		const h = harness({ withGrants: false });
		const diff = diffGrant(h.db, {
			agentId: QODER,
			capabilityType: "mcp",
			capabilityId: SERVER,
			scopes: [READ, READ],
		});
		expect(diff.proposed).toEqual([READ]);
		expect(diff.added).toEqual([READ]);
	});

	test("returns an empty diff for an identical proposal", () => {
		const h = harness();
		const diff = diffGrant(h.db, {
			agentId: QODER,
			capabilityType: "mcp",
			capabilityId: SERVER,
			scopes: [READ, WRITE],
		});
		expect(diff.added).toEqual([]);
		expect(diff.removed).toEqual([]);
		expect(diff.widened).toEqual([]);
		expect(diff.unchanged).toEqual([READ, WRITE]);
		expect(diff.exceedsCeiling).toBe(false);
	});

	test("does not throw for an unknown capability", () => {
		const h = harness();
		const diff = diffGrant(h.db, {
			agentId: QODER,
			capabilityType: "mcp",
			capabilityId: "mcp_01ARZ3NDEKTSV4RRFFQ69G5F99",
			scopes: [READ],
		});
		expect(diff.grantId).toBeNull();
		expect(diff.exceedsCeiling).toBe(false);
	});

	test("does not check that the agent exists", () => {
		const h = harness();
		const diff = diffGrant(h.db, {
			agentId: "agent_01ARZ3NDEKTSV4RRFFQ69G5F99",
			capabilityType: "mcp",
			capabilityId: SERVER,
			scopes: [READ],
		});
		expect(diff.grantId).toBeNull();
		expect(diff.added).toEqual([READ]);
	});
});
