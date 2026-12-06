import type { AgentKind } from "@ctxmoor/core";
import type { DaemonDatabase } from "../db/client";
import { findAgentByAuthorization } from "../services/agent-service";
import {
	findPersonalTokenByAuthorization,
	type PersonalTokenScope,
} from "../services/personal-token-service";
import { McpError } from "./errors";

export interface AgentPrincipal {
	agentId: string;
	kind: AgentKind;
	name: string;
}

/** Owner identity presented by a personal MCP token (`ctxmcp_live_…`). */
export interface PersonalPrincipal {
	tokenId: string;
	name: string;
	scopes: PersonalTokenScope[];
}

export type McpPrincipal = AgentPrincipal | PersonalPrincipal;

export function isAgentPrincipal(
	principal: McpPrincipal,
): principal is AgentPrincipal {
	return "agentId" in principal;
}

/**
 * Bearer `ctx_agent_…` authentication for `/mcp`. A missing or unknown key is
 * UNAUTHENTICATED; a paused agent is DENIED before any tool logic runs.
 */
export function authenticateAgent(
	db: DaemonDatabase,
	authorization: string | null,
): AgentPrincipal {
	const header = requireAuthorization(authorization);
	const agent = findAgentByAuthorization(db, header);
	if (!agent) {
		throw new McpError("UNAUTHENTICATED", "invalid Agent Key", 401);
	}
	if (agent.status === "paused") {
		throw new McpError("DENIED", "agent is paused", 403);
	}
	return { agentId: agent.id, kind: agent.kind, name: agent.name };
}

/**
 * Personal token authentication. Revoked and expired tokens are rejected after
 * a hash match; the message never echoes any part of the secret.
 */
export function authenticatePersonalToken(
	db: DaemonDatabase,
	authorization: string | null,
	now: () => number = Date.now,
): PersonalPrincipal {
	const header = requireAuthorization(authorization);
	const found = findPersonalTokenByAuthorization(db, header);
	if (!found) {
		throw new McpError("UNAUTHENTICATED", "invalid personal token", 401);
	}
	const { token } = found;
	if (token.status === "revoked") {
		throw new McpError("DENIED", "personal token revoked", 403);
	}
	if (token.expiresAt <= now()) {
		throw new McpError("DENIED", "personal token expired", 403);
	}
	return { tokenId: token.id, name: token.name, scopes: token.scopes };
}

/**
 * Resolves either credential family so `/mcp` keeps one entry point. The
 * prefix decides which store is consulted; the other store is never queried.
 */
export function authenticateMcp(
	db: DaemonDatabase,
	authorization: string | null,
	now: () => number = Date.now,
): McpPrincipal {
	if (authorization?.includes("ctxmcp_live_")) {
		return authenticatePersonalToken(db, authorization, now);
	}
	return authenticateAgent(db, authorization);
}

function requireAuthorization(authorization: string | null): string {
	if (!authorization) {
		throw new McpError("UNAUTHENTICATED", "missing Authorization header", 401);
	}
	return authorization;
}
