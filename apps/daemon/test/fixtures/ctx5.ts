import type { Database } from "bun:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { DaemonDatabase } from "../../src/db/client";
import { openDatabase } from "../../src/db/client";
import { migrateDatabase } from "../../src/db/migrate";
import {
	agentClients,
	agentGrants,
	mcpServers,
	skillPacks,
	toolGrants,
} from "../../src/db/schema";
import { createServices, type Services } from "../../src/services";

export const START = 1_700_000_000_000;
export const QODER = "agent_01ARZ3NDEKTSV4RRFFQ69G5F01";
export const CODEX = "agent_01ARZ3NDEKTSV4RRFFQ69G5F02";
export const SERVER = "mcp_01ARZ3NDEKTSV4RRFFQ69G5F03";
export const SKILL = "skill_01ARZ3NDEKTSV4RRFFQ69G5F04";
export const GRANT = "grant_01ARZ3NDEKTSV4RRFFQ69G5F05";
export const TOOL_GRANT = "toolgrant_01ARZ3NDEKTSV4RRFFQ69G5F06";

export interface Clock {
	now(): number;
	advance(ms: number): void;
	set(at: number): void;
}

export interface Harness {
	db: DaemonDatabase;
	sqlite: Database;
	services: Services;
	clock: Clock;
	close(): void;
}

/**
 * Fresh migrated SQLite per test plus the minimum fixture graph: two agents, one
 * MCP server, one skill pack, and one allow grant whose tool grant narrows it to
 * `mcp:github:read`.
 */
export function createHarness(options: { withGrants?: boolean } = {}): Harness {
	const dir = mkdtempSync(join(tmpdir(), "ctxmoor-ctx5-"));
	const handle = openDatabase(join(dir, "ctxmoor.db"));
	migrateDatabase(handle.db);

	let now = START;
	const clock: Clock = {
		now: () => now,
		advance: (ms) => {
			now += ms;
		},
		set: (at) => {
			now = at;
		},
	};

	const base = { lastSeenAt: null, createdAt: START, updatedAt: START };
	handle.db
		.insert(agentClients)
		.values([
			{
				id: QODER,
				kind: "qoder",
				name: "Qoder",
				version: "1.0.0",
				configPath: null,
				apiKeyHash: null,
				status: "active",
				...base,
			},
			{
				id: CODEX,
				kind: "codex",
				name: "Codex",
				version: "1.0.0",
				configPath: null,
				apiKeyHash: null,
				status: "active",
				...base,
			},
		])
		.run();

	handle.db
		.insert(skillPacks)
		.values({
			id: SKILL,
			name: "weekly-brief",
			version: "1.0.0",
			sourcePath: "fixtures/skills/weekly-brief",
			manifestJson: JSON.stringify({ name: "weekly-brief", steps: 3 }),
			compatibleAgentsJson: JSON.stringify(["qoder"]),
			evalStatus: "passed",
			status: "active",
			createdAt: START,
			updatedAt: START,
		})
		.run();

	handle.db
		.insert(mcpServers)
		.values({
			id: SERVER,
			name: "github",
			version: "1.0.0",
			transport: "stdio",
			endpoint: null,
			commandJson: JSON.stringify({ command: "github-mcp" }),
			toolsJson: JSON.stringify([{ name: "list_issues" }]),
			health: "healthy",
			credentialId: null,
			ownerAgentId: null,
			status: "active",
			createdAt: START,
			updatedAt: START,
		})
		.run();

	if (options.withGrants !== false) {
		handle.db
			.insert(agentGrants)
			.values({
				id: GRANT,
				agentId: QODER,
				capabilityType: "mcp",
				capabilityId: SERVER,
				mode: "allow",
				scopesJson: JSON.stringify(["mcp:github:read", "mcp:github:write"]),
				expiresAt: null,
				status: "active",
				version: 1,
				createdAt: START,
				updatedAt: START,
			})
			.run();
		handle.db
			.insert(toolGrants)
			.values({
				id: TOOL_GRANT,
				grantId: GRANT,
				serverId: SERVER,
				toolName: "list_issues",
				mode: "readonly",
				scopesJson: JSON.stringify(["mcp:github:read"]),
				expiresAt: null,
				createdAt: START,
				updatedAt: START,
			})
			.run();
	}

	const services = createServices(handle.db, { now: clock.now });
	return {
		db: handle.db,
		sqlite: handle.sqlite,
		services,
		clock,
		close: () => {
			handle.close();
			rmSync(dir, { recursive: true, force: true });
		},
	};
}
