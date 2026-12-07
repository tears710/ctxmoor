import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { DAEMON_VERSION } from "../daemon-env";
import type { DaemonDatabase } from "../db/client";
import type { Services } from "../services";
import { touchAgent } from "../services/agent-service";
import type { ContentCipher } from "../services/content-cipher";
import { newId } from "../services/ids";
import { touchPersonalToken } from "../services/personal-token-service";
import { authenticateMcp, isAgentPrincipal, type McpPrincipal } from "./auth";
import { httpErrorResponse, McpError, toMcpError } from "./errors";
import { registerPersonalTools } from "./personal-tools";
import {
	AgentRateLimiter,
	MCP_DEFAULT_RATE_LIMIT_PER_MINUTE,
} from "./rate-limit";
import { registerGatewayTools } from "./tools";

export interface McpGatewayOptions {
	db: DaemonDatabase;
	services: Services;
	/** AEAD used by `context.memory` to decrypt authorized document bodies. */
	contentCipher?: ContentCipher;
	/** Per-agent requests per minute (spec §7.1 default: 60). */
	rateLimitPerMinute?: number;
	rateLimiter?: AgentRateLimiter;
	now?: () => number;
}

export interface McpGateway {
	handle(request: Request): Promise<Response>;
	readonly rateLimiter: AgentRateLimiter;
}

/**
 * Stateless Streamable HTTP MCP endpoint (spec §7). Every POST authenticates the
 * Agent Key, consumes one rate-limit slot and builds a fresh server whose tools
 * re-read authorization from the database — nothing per-call is cached.
 */
export function createMcpGateway(options: McpGatewayOptions): McpGateway {
	const { db, services } = options;
	const now = options.now ?? Date.now;
	const limit = options.rateLimitPerMinute ?? MCP_DEFAULT_RATE_LIMIT_PER_MINUTE;
	const rateLimiter =
		options.rateLimiter ??
		new AgentRateLimiter({ limit, windowMs: 60_000, now });

	async function handle(request: Request): Promise<Response> {
		const traceId = newId("trace", now());
		if (request.method !== "POST") {
			return httpErrorResponse(
				new McpError(
					"DENIED",
					`method ${request.method} is not allowed on /mcp`,
					405,
				),
				traceId,
			);
		}

		let principal: McpPrincipal;
		try {
			principal = authenticateMcp(
				db,
				request.headers.get("authorization"),
				now,
			);
		} catch (error) {
			// Unauthenticated calls carry no trustworthy actor; no evidence row.
			return httpErrorResponse(toMcpError(error), traceId);
		}

		const rateKey = isAgentPrincipal(principal)
			? principal.agentId
			: `personal:${principal.tokenId}`;
		if (!rateLimiter.take(rateKey)) {
			try {
				services.audit.record({
					traceId,
					actor: rateKey,
					kind: "deny",
					result: "denied",
					ref: "RATE_LIMITED",
					policy: { code: "RATE_LIMITED", limitPerMinute: limit },
				});
			} catch {
				return httpErrorResponse(
					new McpError(
						"DENIED",
						"deny evidence could not be written; call refused",
						500,
					),
					traceId,
				);
			}
			return httpErrorResponse(
				new McpError(
					"RATE_LIMITED",
					`rate limit exceeded (${limit}/min per credential)`,
					429,
				),
				traceId,
			);
		}

		if (isAgentPrincipal(principal)) {
			touchAgent(db, principal.agentId, now());
		} else {
			touchPersonalToken(db, principal.tokenId, now());
		}

		const server = new McpServer({ name: "ctxmoor", version: DAEMON_VERSION });
		if (isAgentPrincipal(principal)) {
			registerGatewayTools(server, {
				db,
				services,
				cipher: options.contentCipher,
				principal,
				now,
			});
		} else {
			registerPersonalTools(server, { db, services, principal, now });
		}
		const transport = new WebStandardStreamableHTTPServerTransport({
			sessionIdGenerator: undefined,
			enableJsonResponse: true,
		});

		try {
			await server.connect(transport);
			return await transport.handleRequest(request);
		} catch (error) {
			return httpErrorResponse(toMcpError(error), traceId);
		} finally {
			await server.close().catch(() => undefined);
		}
	}

	return { handle, rateLimiter };
}
