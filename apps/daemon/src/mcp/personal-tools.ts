import { redact } from "@ctxmoor/core";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import type { DaemonDatabase } from "../db/client";
import type { Services } from "../services";
import { listCapabilities } from "../services/capability-registry";
import { newId } from "../services/ids";
import { OntologyService } from "../services/ontology-service";
import type { PersonalPrincipal } from "./auth";
import { McpError, toMcpError } from "./errors";

export interface PersonalToolRuntime {
	db: DaemonDatabase;
	services: Services;
	principal: PersonalPrincipal;
	now: () => number;
}

function actorOf(runtime: PersonalToolRuntime): string {
	return `personal:${runtime.principal.tokenId}`;
}

function success(
	data: Record<string, unknown>,
	traceId: string,
): CallToolResult {
	const body = { traceId, ...data };
	return {
		content: [{ type: "text", text: JSON.stringify(body) }],
		structuredContent: body,
	};
}

function failure(error: McpError, traceId: string): CallToolResult {
	const message = redact(error.message);
	return {
		content: [
			{ type: "text", text: `${error.code}: ${message} (trace ${traceId})` },
		],
		structuredContent: { traceId, error: { code: error.code, message } },
		isError: true,
	};
}

/**
 * Personal tokens are owner credentials, so reads use the owner-wide scope
 * (`null` = every row the ontology has indexed). Every call still writes
 * evidence; an audit failure fails closed exactly like agent calls.
 */
async function runPersonalTool(
	runtime: PersonalToolRuntime,
	body: () => Promise<{ data: Record<string, unknown>; ref: string }>,
): Promise<CallToolResult> {
	const traceId = newId("trace", runtime.now());
	let outcome: { data: Record<string, unknown>; ref: string };
	try {
		outcome = await body();
	} catch (error) {
		const wire = toMcpError(error);
		try {
			runtime.services.audit.record({
				traceId,
				actor: actorOf(runtime),
				kind: "deny",
				result: "denied",
				ref: `${wire.code}: ${redact(wire.message)}`,
				policy: { code: wire.code, token: runtime.principal.tokenId },
			});
		} catch {
			return failure(
				new McpError(
					"DENIED",
					"deny evidence could not be written; call refused",
					500,
				),
				traceId,
			);
		}
		return failure(wire, traceId);
	}

	try {
		runtime.services.audit.record({
			traceId,
			actor: actorOf(runtime),
			kind: "cite",
			result: "ok",
			ref: outcome.ref,
			policy: { token: runtime.principal.tokenId },
		});
	} catch (error) {
		return failure(toMcpError(error), traceId);
	}
	return success(outcome.data, traceId);
}

/**
 * Read-only tool surface for personal tokens. Write/govern scopes are stored on
 * the token for the M2 write path; M1 exposes only reads, matching the daemon's
 * lease-based write tools.
 */
export function registerPersonalTools(
	server: McpServer,
	runtime: PersonalToolRuntime,
): void {
	server.registerTool(
		"capability.search",
		{
			description:
				"Search registered capabilities (skills, MCP servers, credentials) as the owner. Read-only.",
			inputSchema: {
				query: z.string().optional(),
				limit: z.number().int().min(1).max(50).optional(),
			},
		},
		async ({ query, limit }) =>
			runPersonalTool(runtime, async () => {
				const needle = query?.trim().toLowerCase();
				const matches = listCapabilities(runtime.db).filter(
					(capability) =>
						!needle ||
						capability.id.toLowerCase().includes(needle) ||
						capability.name.toLowerCase().includes(needle) ||
						capability.type.toLowerCase().includes(needle),
				);
				const capabilities = matches
					.slice(0, limit ?? 20)
					.map((capability) => ({
						id: capability.id,
						type: capability.type,
						name: capability.name,
						version: capability.version,
						status: capability.status,
					}));
				return {
					data: { total: matches.length, capabilities },
					ref: `capability.search:${capabilities.length}/${matches.length}`,
				};
			}),
	);

	server.registerTool(
		"ontology.search",
		{
			description:
				"Search ontology entities as the owner (all indexed scopes). Read-only.",
			inputSchema: {
				query: z.string().optional(),
				type: z.string().optional(),
				limit: z.number().int().min(1).max(100).optional(),
			},
		},
		async ({ query, type, limit }) =>
			runPersonalTool(runtime, async () => {
				const entities = new OntologyService({ db: runtime.db }).search(
					{ query, type, limit },
					null,
				);
				return {
					data: { entities, total: entities.length },
					ref: `ontology.search:${entities.length}`,
				};
			}),
	);

	server.registerTool(
		"ontology.get",
		{
			description:
				"Read one ontology entity with its incoming/outgoing relations. Read-only.",
			inputSchema: { id: z.string().min(1) },
		},
		async ({ id }) =>
			runPersonalTool(runtime, async () => {
				const entity = new OntologyService({ db: runtime.db }).get(id, null);
				return { data: { entity }, ref: `ontology.get:${id}` };
			}),
	);

	server.registerTool(
		"ontology.neighbors",
		{
			description:
				"Walk the ontology graph from one entity (depth ≤ 3). Read-only.",
			inputSchema: {
				id: z.string().min(1),
				depth: z.number().int().min(1).max(3).optional(),
			},
		},
		async ({ id, depth }) =>
			runPersonalTool(runtime, async () => {
				const neighbors = new OntologyService({ db: runtime.db }).neighbors(
					id,
					null,
					depth,
				);
				return {
					data: { neighbors, total: neighbors.length },
					ref: `ontology.neighbors:${id}:${neighbors.length}`,
				};
			}),
	);

	server.registerTool(
		"ontology.stats",
		{
			description:
				"Counts of entities/relations visible to the owner, by type.",
			inputSchema: {},
		},
		async () =>
			runPersonalTool(runtime, async () => {
				const stats = new OntologyService({ db: runtime.db }).stats(null);
				return { data: { stats }, ref: "ontology.stats" };
			}),
	);
}
