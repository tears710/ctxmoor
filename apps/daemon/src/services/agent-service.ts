import { createHash, randomBytes } from "node:crypto";
import type { AgentKind, AgentStatus } from "@ctxmoor/core";
import { and, eq } from "drizzle-orm";
import type { DaemonDatabase } from "../db/client";
import { agentClients } from "../db/schema";
import { DAEMON_HOST, DEFAULT_DAEMON_PORT } from "../daemon-env";
import { DomainError } from "../errors";
import { createId } from "../ids";

/** Agent Key material is `ctx_agent_<64 hex>`; only its SHA-256 is persisted. */
export const AGENT_KEY_PREFIX = "ctx_agent_";
const AGENT_KEY_BYTES = 32;
const KEY_HASH_PREFIX = "sha256:";

const DEFAULT_CONFIG_PATH: Record<AgentKind, string> = {
	// Qoder loads MCP servers from the user-level settings.json, not mcp.json.
	qoder: "~/.qoder/settings.json",
	claude_code: ".mcp.json",
	codex: "~/.codex/config.toml",
};

export interface AgentDto {
	id: string;
	kind: AgentKind;
	name: string;
	version: string | null;
	configPath: string | null;
	status: AgentStatus;
	lastSeenAt: number | null;
	createdAt: number;
	hasKey: boolean;
}

export interface AgentSnippet {
	agentId: string;
	kind: AgentKind;
	configPath: string;
	endpoint: string;
	/** JSON MCP server block; Codex's TOML adapter is a CTX-8 concern. */
	snippet: string;
	/** Always masked here; the plaintext key is returned once by `issueAgentKey`. */
	maskedKey: string;
}

export function generateAgentKey(): string {
	return `${AGENT_KEY_PREFIX}${randomBytes(AGENT_KEY_BYTES).toString("hex")}`;
}

export function hashAgentKey(key: string): string {
	return `${KEY_HASH_PREFIX}${createHash("sha256").update(key).digest("hex")}`;
}

type AgentRow = typeof agentClients.$inferSelect;

function toDto(row: AgentRow): AgentDto {
	return {
		id: row.id,
		kind: row.kind,
		name: row.name,
		version: row.version,
		configPath: row.configPath,
		status: row.status,
		lastSeenAt: row.lastSeenAt,
		createdAt: row.createdAt,
		hasKey: row.apiKeyHash !== null,
	};
}

export function listAgents(db: DaemonDatabase): AgentDto[] {
	return db.select().from(agentClients).all().map(toDto);
}

export function getAgent(db: DaemonDatabase, agentId: string): AgentRow {
	const row = db
		.select()
		.from(agentClients)
		.where(eq(agentClients.id, agentId))
		.get();
	if (!row) {
		throw new DomainError("AGENT_NOT_FOUND");
	}
	return row;
}

export function getAgentDto(db: DaemonDatabase, agentId: string): AgentDto {
	return toDto(getAgent(db, agentId));
}

export interface RegisterAgentInput {
	kind: AgentKind;
	name: string;
	version?: string | null;
	configPath?: string | null;
}

/** Idempotent by (kind, name); repeated onboarding refreshes metadata only. */
export function registerAgent(
	db: DaemonDatabase,
	input: RegisterAgentInput,
	now: () => number = Date.now,
): AgentDto {
	const existing = db
		.select()
		.from(agentClients)
		.where(
			and(eq(agentClients.kind, input.kind), eq(agentClients.name, input.name)),
		)
		.get();
	const at = now();
	if (existing) {
		db.update(agentClients)
			.set({
				version: input.version ?? existing.version,
				configPath: input.configPath ?? existing.configPath,
				updatedAt: at,
			})
			.where(eq(agentClients.id, existing.id))
			.run();
		return toDto(getAgent(db, existing.id));
	}

	const id = createId("agent");
	db.insert(agentClients)
		.values({
			id,
			kind: input.kind,
			name: input.name,
			version: input.version ?? null,
			configPath: input.configPath ?? null,
			apiKeyHash: null,
			status: "active",
			lastSeenAt: null,
			createdAt: at,
			updatedAt: at,
		})
		.run();
	return toDto(getAgent(db, id));
}

/**
 * Issues (or rotates) the Agent Key. The plaintext leaves only through this
 * return value; the row stores the hash so a DB dump cannot impersonate agents.
 */
export function issueAgentKey(
	db: DaemonDatabase,
	agentId: string,
	now: () => number = Date.now,
): { agent: AgentDto; key: string } {
	const existing = getAgent(db, agentId);
	const key = generateAgentKey();
	db.update(agentClients)
		.set({ apiKeyHash: hashAgentKey(key), updatedAt: now() })
		.where(eq(agentClients.id, existing.id))
		.run();
	return { agent: toDto(getAgent(db, agentId)), key };
}

export function setAgentStatus(
	db: DaemonDatabase,
	agentId: string,
	status: AgentStatus,
	now: () => number = Date.now,
): AgentDto {
	getAgent(db, agentId);
	db.update(agentClients)
		.set({ status, updatedAt: now() })
		.where(eq(agentClients.id, agentId))
		.run();
	return toDto(getAgent(db, agentId));
}

export function touchAgent(
	db: DaemonDatabase,
	agentId: string,
	at: number,
): void {
	db.update(agentClients)
		.set({ lastSeenAt: at, updatedAt: at })
		.where(eq(agentClients.id, agentId))
		.run();
}

/**
 * Resolves an `Authorization: Bearer ctx_agent_…` header to an agent row. Key
 * format and status are checked by the caller so the MCP surface controls the
 * wire error; a malformed header never touches the database.
 */
export function findAgentByAuthorization(
	db: DaemonDatabase,
	authorization: string | null,
): AgentRow | null {
	const match = authorization?.match(/^Bearer\s+(\S+)$/i);
	const key = match?.[1];
	if (!key?.startsWith(AGENT_KEY_PREFIX)) {
		return null;
	}
	return (
		db
			.select()
			.from(agentClients)
			.where(eq(agentClients.apiKeyHash, hashAgentKey(key)))
			.get() ?? null
	);
}

function buildSnippet(
	kind: AgentKind,
	endpoint: string,
	maskedKey: string,
): string {
	if (kind === "codex") {
		return [
			"[mcp_servers.ctxmoor]",
			`url = "${endpoint}"`,
			"",
			"[mcp_servers.ctxmoor.headers]",
			`Authorization = "Bearer ${maskedKey}"`,
			"",
		].join("\n");
	}
	return JSON.stringify(
		{
			mcpServers: {
				ctxmoor: {
					type: "http",
					url: endpoint,
					headers: { Authorization: `Bearer ${maskedKey}` },
				},
			},
		},
		null,
		2,
	);
}

export function buildConnectSnippet(
	agent: AgentDto,
	key: string | null,
	endpoint = `http://${DAEMON_HOST}:${DEFAULT_DAEMON_PORT}/mcp`,
): AgentSnippet {
	const maskedKey = key ?? `${AGENT_KEY_PREFIX}***`;
	return {
		agentId: agent.id,
		kind: agent.kind,
		configPath: agent.configPath ?? DEFAULT_CONFIG_PATH[agent.kind],
		endpoint,
		snippet: buildSnippet(agent.kind, endpoint, maskedKey),
		maskedKey: `${AGENT_KEY_PREFIX}***`,
	};
}
