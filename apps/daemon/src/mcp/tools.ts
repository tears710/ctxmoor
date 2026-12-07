import {
	LEASE_MAX_TTL_SECONDS,
	modeAllowsAction,
	redact,
	resolveMode,
	type Scope,
} from "@ctxmoor/core";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import type { DaemonDatabase } from "../db/client";
import { parseStringArray } from "../db/json";
import {
	agentGrants,
	memoryClaimEvidence,
	sourceSnapshots,
} from "../db/schema";
import type { Services } from "../services";
import {
	executeActionRequest,
	supportsActionType,
} from "../services/action-executor";
import {
	classifyRequest,
	createActionRequest,
	getActionRequest,
	resolveActionFacts,
} from "../services/action-service";
import {
	AnswerabilityService,
	PARTIAL_COVERAGE,
} from "../services/answerability";
import { listCapabilities } from "../services/capability-registry";
import { recordCitationFeedback } from "../services/citation-feedback";
import type { ContentCipher } from "../services/content-cipher";
import { ContextError } from "../services/errors";
import { newId } from "../services/ids";
import { OntologyService } from "../services/ontology-service";
import { blockedDerivedSourceIds } from "../services/pack-evaluation";
import { SourceService } from "../services/source-service";
import type { AgentPrincipal } from "./auth";
import {
	resolveLease,
	resolvePackForAgent,
	type UsableLease,
} from "./authorization";
import { McpError, toMcpError } from "./errors";

export interface ToolRuntime {
	db: DaemonDatabase;
	services: Services;
	cipher?: ContentCipher;
	principal: AgentPrincipal;
	now: () => number;
}

export interface ToolRefs {
	packId?: string | null;
	leaseId?: string | null;
}

interface ToolOutcome {
	data: Record<string, unknown>;
	ref?: string;
	packId?: string;
	leaseId?: string;
	requestId?: string;
	policy?: Record<string, unknown>;
}

function successResult(
	data: Record<string, unknown>,
	traceId: string,
): CallToolResult {
	const body = { traceId, ...data };
	return {
		content: [{ type: "text", text: JSON.stringify(body) }],
		structuredContent: body,
	};
}

function failureResult(error: McpError, traceId: string): CallToolResult {
	const message = redact(error.message);
	return {
		content: [
			{ type: "text", text: `${error.code}: ${message} (trace ${traceId})` },
		],
		structuredContent: {
			traceId,
			error: { code: error.code, message },
		},
		isError: true,
	};
}

/**
 * Wraps one tool call: fresh trace id, per-call authorization, synchronous
 * evidence write, and deny evidence on every refusal (spec §6.3, §7.1). An
 * audit failure fails closed — the call is refused.
 */
async function runTool(
	runtime: ToolRuntime,
	kind: "load" | "cite" | "call",
	body: (refs: ToolRefs) => Promise<ToolOutcome>,
): Promise<CallToolResult> {
	const traceId = newId("trace", runtime.now());
	const refs: ToolRefs = {};
	let outcome: ToolOutcome;
	try {
		outcome = await body(refs);
	} catch (error) {
		return refuse(runtime, traceId, toMcpError(error), refs);
	}

	try {
		runtime.services.audit.record({
			traceId,
			actor: runtime.principal.agentId,
			kind,
			result: "ok",
			ref: outcome.ref ?? `${kind}:ok`,
			packId: outcome.packId ?? refs.packId ?? null,
			leaseId: outcome.leaseId ?? refs.leaseId ?? null,
			requestId: outcome.requestId ?? null,
			policy: outcome.policy,
		});
	} catch (error) {
		return refuse(runtime, traceId, toMcpError(error), refs);
	}
	return successResult(outcome.data, traceId);
}

function refuse(
	runtime: ToolRuntime,
	traceId: string,
	error: McpError,
	refs: ToolRefs,
): CallToolResult {
	try {
		runtime.services.audit.record({
			traceId,
			actor: runtime.principal.agentId,
			kind: "deny",
			result: "denied",
			ref: `${error.code}: ${redact(error.message)}`,
			packId: refs.packId ?? null,
			leaseId: refs.leaseId ?? null,
			policy: { code: error.code, message: redact(error.message) },
		});
	} catch {
		return failureResult(
			new McpError(
				"DENIED",
				"deny evidence could not be written; call refused",
				500,
			),
			traceId,
		);
	}
	return failureResult(error, traceId);
}

function requireLease(
	runtime: ToolRuntime,
	leaseToken: string,
	refs: ToolRefs,
): UsableLease {
	const usable = resolveLease(
		runtime.db,
		runtime.services,
		leaseToken,
		runtime.principal.agentId,
	);
	refs.packId = usable.pack.id;
	refs.leaseId = usable.lease.id;
	return usable;
}

interface ReadableLeaseSources {
	blocked: Set<string>;
	sources: UsableLease["summary"]["sources"];
}

/** Lease sources that stay readable after the quality gate, plus what it hid. */
function readableLeaseSources(
	runtime: ToolRuntime,
	usable: UsableLease,
	options: { requireContentIngested?: boolean; sourceId?: string } = {},
): ReadableLeaseSources {
	const candidates = usable.summary.sources
		.filter((source) => source.allowed)
		.filter(
			(source) => !options.requireContentIngested || source.contentIngested,
		);
	const blocked = blockedDerivedSourceIds(
		runtime.db,
		candidates.map((source) => source.sourceId),
	);
	return {
		blocked,
		sources: candidates.filter(
			(source) =>
				(!options.sourceId || source.sourceId === options.sourceId) &&
				!blocked.has(source.sourceId),
		),
	};
}

function withoutReservedPayload(
	payload: Record<string, unknown> | undefined,
): Record<string, unknown> | undefined {
	if (!payload || !("__answerability" in payload)) return payload;
	const next = { ...payload };
	delete next.__answerability;
	return next;
}

function packContent(
	runtime: ToolRuntime,
	scopes: Scope[],
): Array<{
	id: string;
	type: string;
	name: string;
	attributes: Record<string, unknown>;
	evidenceRef: string | null;
}> {
	return new OntologyService({ db: runtime.db })
		.search({ limit: 12 }, scopes)
		.map((entity) => ({
			id: entity.id,
			type: entity.type,
			name: entity.name,
			attributes: Object.fromEntries(
				Object.entries(entity.attributes).map(([key, value]) => [
					key,
					typeof value === "string" && value.length > 280
						? `${value.slice(0, 280)}…`
						: value,
				]),
			),
			evidenceRef: entity.evidenceRef,
		}));
}

/**
 * The registered gateway tools: spec §7.1 reads/writes plus the ontology and
 * answerability helpers. This list is the public contract; the gateway test
 * compares it against the live registration, so new tools must be added here.
 */
export const GATEWAY_TOOL_NAMES = [
	"capability.search",
	"capability.request",
	"context.pack",
	"context.sources",
	"context.memory",
	"context.search",
	"context.answerable",
	"context.feedback",
	"action.request",
	"action.status",
	"ontology.search",
	"ontology.get",
	"ontology.neighbors",
	"ontology.stats",
] as const;

export function registerGatewayTools(
	server: McpServer,
	runtime: ToolRuntime,
): void {
	server.registerTool(
		"capability.search",
		{
			description:
				"Search the capabilities this lease currently authorizes. Read-only; every call re-checks the lease and live grants.",
			inputSchema: {
				leaseToken: z.string().min(1),
				query: z.string().optional(),
				limit: z.number().int().min(1).max(50).optional(),
			},
		},
		async ({ leaseToken, query, limit }) =>
			runTool(runtime, "cite", async (refs) => {
				const usable = requireLease(runtime, leaseToken, refs);
				const needle = query?.trim().toLowerCase();
				const matches = usable.capabilities.filter(
					(capability) =>
						!needle ||
						capability.id.toLowerCase().includes(needle) ||
						capability.name.toLowerCase().includes(needle) ||
						capability.type.toLowerCase().includes(needle) ||
						capability.tools.some((tool) =>
							tool.toLowerCase().includes(needle),
						),
				);
				const capabilities = matches.slice(0, limit ?? 20);
				return {
					data: {
						leaseId: usable.lease.id,
						packId: usable.pack.id,
						packTask: usable.pack.task,
						scopes: usable.scopes,
						total: matches.length,
						capabilities,
					},
					ref: `capability.search:${capabilities.length}/${matches.length}`,
					leaseId: usable.lease.id,
					policy: { query: query ?? null },
				};
			}),
	);

	server.registerTool(
		"context.sources",
		{
			description:
				"List the memory/knowledge sources this lease authorizes, as inventory manifests (paths, counts, hashes). Bodies are available through context.memory once ingested. Read-only; re-checks the lease and live grants.",
			inputSchema: {
				leaseToken: z.string().min(1),
				kind: z.enum(["agent_memory", "agent_knowledge"]).optional(),
			},
		},
		async ({ leaseToken, kind }) =>
			runTool(runtime, "cite", async (refs) => {
				const usable = requireLease(runtime, leaseToken, refs);
				const sources = usable.summary.sources
					.filter((source) => source.allowed)
					.filter((source) => !kind || source.kind === kind)
					.map((source) => ({
						sourceId: source.sourceId,
						name: source.name,
						kind: source.kind,
						client: source.client,
						scope: source.scope,
						root: source.root,
						entryCount: source.entryCount,
						totalBytes: source.totalBytes,
						contentIngested: source.contentIngested,
						scopes: source.scopes,
					}));
				return {
					data: {
						leaseId: usable.lease.id,
						packId: usable.pack.id,
						packTask: usable.pack.task,
						contentIngestionGated: sources.every(
							(source) => !source.contentIngested,
						),
						total: sources.length,
						sources,
					},
					ref: `context.sources:${sources.length}`,
					leaseId: usable.lease.id,
					policy: { kind: kind ?? null },
				};
			}),
	);

	server.registerTool(
		"context.memory",
		{
			description:
				"Read decrypted document bodies from memory/knowledge sources this lease authorizes. Every call re-checks the lease and live grants; content is capped per call.",
			inputSchema: {
				leaseToken: z.string().min(1),
				sourceId: z.string().min(1).optional(),
				path: z.string().min(1).optional(),
				query: z.string().min(1).optional(),
				limit: z.number().int().min(1).max(20).optional(),
				maxChars: z.number().int().min(1_000).max(60_000).optional(),
				cursor: z.string().min(1).max(512).optional(),
			},
		},
		async ({ leaseToken, sourceId, path, query, limit, maxChars, cursor }) =>
			runTool(runtime, "load", async (refs) => {
				const usable = requireLease(runtime, leaseToken, refs);
				const { blocked, sources } = readableLeaseSources(runtime, usable, {
					sourceId,
				});
				if (sourceId && blocked.has(sourceId)) {
					throw new ContextError(
						"DENIED",
						"source is blocked by its quality evaluation",
					);
				}
				const source = sourceId
					? sources.find((item) => item.sourceId === sourceId)
					: (sources.find((item) => item.contentIngested) ?? sources[0]);
				if (!source) {
					throw new ContextError(
						"DENIED",
						sourceId
							? `source not authorized by this lease: ${sourceId}`
							: "lease authorizes no memory/knowledge source",
					);
				}
				if (!source.contentIngested) {
					throw new ContextError(
						"INVALID_STATE",
						`source content is not ingested yet: ${source.sourceId}`,
					);
				}
				const service = new SourceService({
					db: runtime.db,
					cipher: runtime.cipher,
				});
				let documents = service.documents(source.sourceId);
				if (path) {
					documents = documents.filter((doc) => doc.path === path);
				}
				if (query) {
					const needle = query.toLowerCase();
					documents = documents.filter((doc) =>
						doc.content.toLowerCase().includes(needle),
					);
				}
				// Path order is stable across edits, so the cursor survives restarts.
				documents = [...documents].sort((left, right) =>
					left.path.localeCompare(right.path),
				);
				const total = documents.length;
				if (cursor) {
					let after: string;
					try {
						after = Buffer.from(cursor, "base64url").toString("utf8");
					} catch {
						throw new ContextError("INVALID_INPUT", "invalid cursor");
					}
					if (!after) {
						throw new ContextError("INVALID_INPUT", "invalid cursor");
					}
					documents = documents.filter((doc) => doc.path > after);
				}
				const page = documents.slice(0, limit ?? 10);
				const last = page.at(-1);
				const nextCursor =
					last && page.length < documents.length
						? Buffer.from(last.path, "utf8").toString("base64url")
						: null;
				let remaining = maxChars ?? 20_000;
				let truncated = false;
				const files: Array<{
					path: string;
					hash: string;
					bytes: number;
					versionId: string | null;
					content: string;
				}> = [];
				for (const doc of page) {
					if (remaining <= 0 || doc.content.length === 0) {
						truncated = true;
						continue;
					}
					const content = doc.content.slice(0, remaining);
					if (content.length < doc.content.length) {
						truncated = true;
					}
					remaining -= content.length;
					files.push({
						path: doc.path,
						hash: doc.hash,
						bytes: doc.bytes,
						versionId: doc.currentVersionId,
						content,
					});
				}
				return {
					data: {
						leaseId: usable.lease.id,
						packId: usable.pack.id,
						packTask: usable.pack.task,
						sourceId: source.sourceId,
						name: source.name,
						kind: source.kind,
						contentIngested: source.contentIngested,
						total,
						returned: files.length,
						truncated,
						hasMore: nextCursor !== null,
						nextCursor,
						files,
					},
					ref: `context.memory:${source.sourceId}:${files.length}`,
					leaseId: usable.lease.id,
					policy: { sourceId: source.sourceId, path: path ?? null },
				};
			}),
	);

	server.registerTool(
		"context.search",
		{
			description:
				"Search decrypted bodies inside the sources this lease authorizes and return cited snippets. Read-only; re-checks the lease and live grants on every call. Use nextCursor to page.",
			inputSchema: {
				leaseToken: z.string().min(1),
				query: z.string().min(1),
				sourceId: z.string().min(1).optional(),
				limit: z.number().int().min(1).max(20).optional(),
				cursor: z.string().min(1).max(512).optional(),
			},
		},
		async ({ leaseToken, query, sourceId, limit, cursor }) =>
			runTool(runtime, "cite", async (refs) => {
				const usable = requireLease(runtime, leaseToken, refs);
				const needle = query.toLowerCase();
				const { blocked, sources } = readableLeaseSources(runtime, usable, {
					requireContentIngested: true,
					sourceId,
				});
				if (sourceId && blocked.has(sourceId)) {
					throw new ContextError(
						"DENIED",
						"source is blocked by its quality evaluation",
					);
				}
				const service = new SourceService({
					db: runtime.db,
					cipher: runtime.cipher,
				});
				const matches: Array<{
					sourceId: string;
					name: string;
					kind: string;
					path: string;
					hash: string;
					versionId: string | null;
					offset: number;
					snippet: string;
				}> = [];
				for (const source of sources) {
					const documents = service
						.documents(source.sourceId)
						.sort((left, right) => left.path.localeCompare(right.path));
					for (const doc of documents) {
						const haystack = doc.content.toLowerCase();
						let index = haystack.indexOf(needle);
						while (index >= 0) {
							const start = Math.max(0, index - 80);
							const end = Math.min(
								doc.content.length,
								index + needle.length + 120,
							);
							matches.push({
								sourceId: source.sourceId,
								name: source.name,
								kind: source.kind,
								path: doc.path,
								hash: doc.hash,
								versionId: doc.currentVersionId,
								offset: index,
								snippet: doc.content.slice(start, end),
							});
							index = haystack.indexOf(needle, index + needle.length);
						}
					}
				}
				const key = (match: (typeof matches)[number]) =>
					`${match.sourceId}|${match.path}|${match.offset}`;
				const total = matches.length;
				let candidates = matches;
				if (cursor) {
					let after: string;
					try {
						after = Buffer.from(cursor, "base64url").toString("utf8");
					} catch {
						throw new ContextError("INVALID_INPUT", "invalid cursor");
					}
					if (!after) {
						throw new ContextError("INVALID_INPUT", "invalid cursor");
					}
					candidates = matches.filter((match) => key(match) > after);
				}
				const page = candidates.slice(0, limit ?? 10);
				const last = page.at(-1);
				const nextCursor =
					last && page.length < candidates.length
						? Buffer.from(key(last), "utf8").toString("base64url")
						: null;
				return {
					data: {
						leaseId: usable.lease.id,
						packId: usable.pack.id,
						packTask: usable.pack.task,
						query,
						total,
						returned: page.length,
						hasMore: nextCursor !== null,
						nextCursor,
						matches: page,
					},
					ref: `context.search:${page.length}/${total}`,
					leaseId: usable.lease.id,
					policy: { query, sourceId: sourceId ?? null },
				};
			}),
	);

	server.registerTool(
		"context.answerable",
		{
			description:
				"Check whether the sources this lease authorizes cover a question, before answering or acting on it. Read-only; returns lexical coverage, matched ontology terms with certified/pending claim counts, and the concepts with no evidence.",
			inputSchema: {
				leaseToken: z.string().min(1),
				question: z.string().min(1).max(2000),
				sourceId: z.string().min(1).optional(),
			},
		},
		async ({ leaseToken, question, sourceId }) =>
			runTool(runtime, "cite", async (refs) => {
				const usable = requireLease(runtime, leaseToken, refs);
				const { sources } = readableLeaseSources(runtime, usable, {
					requireContentIngested: true,
					sourceId,
				});
				const result = new AnswerabilityService({
					db: runtime.db,
					cipher: runtime.cipher,
				}).assess({
					question,
					sourceIds: sources.map((source) => source.sourceId),
					scopes: usable.scopes,
				});
				return {
					data: {
						leaseId: usable.lease.id,
						packId: usable.pack.id,
						packTask: usable.pack.task,
						question,
						...result,
					},
					ref: `context.answerable:${result.verdict}:${result.coverage}`,
					leaseId: usable.lease.id,
					policy: { sourceId: sourceId ?? null, coverage: result.coverage },
				};
			}),
	);

	server.registerTool(
		"context.feedback",
		{
			description:
				"Report how an authorized citation was used: adopted, conflict or insufficient. This is the agent's self-report; it stays pending until the owner confirms or disputes it. Read-only against sources.",
			inputSchema: {
				leaseToken: z.string().min(1),
				outcome: z.enum(["adopted", "conflict", "insufficient"]),
				sourceId: z.string().min(1).optional(),
				snapshotId: z.string().min(1).optional(),
				claimId: z.string().min(1).optional(),
				path: z.string().min(1).optional(),
				query: z.string().min(1).optional(),
				note: z.string().max(500).optional(),
			},
		},
		async ({
			leaseToken,
			outcome,
			sourceId,
			snapshotId,
			claimId,
			path,
			query,
			note,
		}) =>
			runTool(runtime, "cite", async (refs) => {
				const usable = requireLease(runtime, leaseToken, refs);
				const allowed = new Set(
					usable.summary.sources
						.filter((source) => source.allowed)
						.map((source) => source.sourceId),
				);
				if (sourceId && !allowed.has(sourceId)) {
					throw new ContextError(
						"DENIED",
						`source not authorized: ${sourceId}`,
					);
				}
				if (snapshotId) {
					const snapshot = runtime.db
						.select()
						.from(sourceSnapshots)
						.where(eq(sourceSnapshots.id, snapshotId))
						.get();
					if (!snapshot || !allowed.has(snapshot.sourceId)) {
						throw new ContextError("DENIED", "snapshot not authorized");
					}
				}
				if (claimId) {
					const evidence = runtime.db
						.select()
						.from(memoryClaimEvidence)
						.where(eq(memoryClaimEvidence.claimId, claimId))
						.all();
					if (!evidence.some((row) => allowed.has(row.sourceId))) {
						throw new ContextError("DENIED", "claim evidence not authorized");
					}
				}
				const feedback = recordCitationFeedback(
					runtime.db,
					{
						agentId: runtime.principal.agentId,
						packId: usable.pack.id,
						leaseId: usable.lease.id,
						sourceId: sourceId ?? null,
						snapshotId: snapshotId ?? null,
						claimId: claimId ?? null,
						path: path ?? null,
						query: query ?? null,
						outcome,
						note: note ?? null,
					},
					runtime.now,
				);
				return {
					data: {
						feedbackId: feedback.id,
						outcome: feedback.outcome,
						status: feedback.status,
						claimId: feedback.claimId,
						sourceId: feedback.sourceId,
						leaseId: usable.lease.id,
						packId: usable.pack.id,
					},
					ref: `context.feedback:${feedback.id}`,
					leaseId: usable.lease.id,
					packId: usable.pack.id,
				};
			}),
	);

	server.registerTool(
		"context.pack",
		{
			description:
				"Load a context pack by id (or active task name), or a digital twin by name, and receive a short-lived lease token bound to this agent. Read-only; the lease only contains grants this agent owns.",
			inputSchema: {
				packId: z.string().min(1).optional(),
				task: z.string().min(1).optional(),
				twin: z.string().min(1).optional(),
				ttlSeconds: z
					.number()
					.int()
					.min(1)
					.max(LEASE_MAX_TTL_SECONDS)
					.optional(),
			},
		},
		async ({ packId, task, twin, ttlSeconds }) =>
			runTool(runtime, "load", async (refs) => {
				if (twin) {
					const resolved = runtime.services.twins.resolve(
						twin,
						runtime.principal.agentId,
					);
					refs.packId = resolved.pack.id;
					const issued = runtime.services.leases.issue({
						packId: resolved.pack.id,
						agentId: runtime.principal.agentId,
						ttlSeconds,
						grantIds: resolved.grantIds,
						scopes: resolved.scopes,
					});
					refs.leaseId = issued.lease.id;
					return {
						data: {
							twinId: resolved.twin.id,
							twinName: resolved.twin.name,
							persona: resolved.twin.persona,
							packId: resolved.pack.id,
							task: resolved.pack.task,
							leaseId: issued.lease.id,
							leaseToken: issued.token,
							expiresAt: issued.lease.expiresAt,
							scopes: resolved.scopes,
							credentialHandles: parseStringArray(
								issued.lease.credentialRefsJson,
							),
							content: packContent(runtime, resolved.scopes),
							tokenBudget: resolved.summary.tokenBudget,
							estimatedTokens: resolved.summary.estimatedTokens,
							capabilities: resolved.capabilities,
						},
						ref: `twin:${resolved.twin.id}`,
						packId: resolved.pack.id,
						leaseId: issued.lease.id,
						policy: {
							twin: resolved.twin.name,
							packStatus: resolved.pack.status,
						},
					};
				}
				const resolved = resolvePackForAgent(
					runtime.db,
					runtime.services,
					{ packId, task },
					runtime.principal.agentId,
				);
				refs.packId = resolved.pack.id;
				const grantIds = [
					...resolved.summary.capabilities
						.filter((capability) => capability.allowed)
						.map((capability) => capability.grantId),
					...resolved.summary.sources
						.filter((source) => source.allowed && source.grantId !== null)
						.map((source) => source.grantId as string),
				];
				const issued = runtime.services.leases.issue({
					packId: resolved.pack.id,
					agentId: runtime.principal.agentId,
					ttlSeconds,
					grantIds,
				});
				refs.leaseId = issued.lease.id;
				const tools = [
					...new Set(
						resolved.capabilities.flatMap((capability) => capability.tools),
					),
				];
				const scopes = parseStringArray(issued.lease.scopesJson) as Scope[];
				return {
					data: {
						packId: resolved.pack.id,
						task: resolved.pack.task,
						persona: resolved.pack.persona,
						leaseId: issued.lease.id,
						leaseToken: issued.token,
						expiresAt: issued.lease.expiresAt,
						scopes,
						credentialHandles: parseStringArray(
							issued.lease.credentialRefsJson,
						),
						content: packContent(runtime, scopes),
						tokenBudget: resolved.summary.tokenBudget,
						estimatedTokens: resolved.summary.estimatedTokens,
						capabilities: resolved.capabilities,
						tools,
					},
					ref: `context.pack:${resolved.pack.id}`,
					packId: resolved.pack.id,
					leaseId: issued.lease.id,
					policy: {
						task: resolved.pack.task,
						packStatus: resolved.pack.status,
					},
				};
			}),
	);

	server.registerTool(
		"capability.request",
		{
			description:
				"Request temporary authorization for a capability. Creates a pending G2/G3 owner decision; it never grants access by itself.",
			inputSchema: {
				capabilityId: z.string().min(1),
				scopes: z.array(z.string().min(1)).min(1),
				ttlSeconds: z
					.number()
					.int()
					.min(1)
					.max(LEASE_MAX_TTL_SECONDS)
					.optional(),
				reason: z.string().min(1),
			},
		},
		async ({ capabilityId, scopes, ttlSeconds, reason }) =>
			runTool(runtime, "call", async () => {
				const capability = listCapabilities(runtime.db).find(
					(candidate) => candidate.id === capabilityId,
				);
				if (!capability) {
					throw new ContextError(
						"NOT_FOUND",
						`capability not registered: ${capabilityId}`,
					);
				}
				const modes = runtime.db
					.select()
					.from(agentGrants)
					.where(
						and(
							eq(agentGrants.agentId, runtime.principal.agentId),
							eq(agentGrants.capabilityId, capabilityId),
						),
					)
					.all()
					.map((grant) => grant.mode);
				if (modes.length > 0 && resolveMode(modes) === "readonly") {
					throw new ContextError(
						"GRANT_MODE",
						"readonly grants cannot request new authorization",
					);
				}
				const request = createActionRequest(
					runtime.db,
					{
						agentId: runtime.principal.agentId,
						actionType: "capability.request",
						target: capabilityId,
						payload: { capabilityId, scopes, ttlSeconds, reason },
						sensitive: capability.type === "credential",
						writesSystem: true,
						approval: "always",
					},
					runtime.now,
				);
				return {
					data: {
						requestId: request.id,
						capabilityId,
						requestedScopes: scopes,
						ttlSeconds: ttlSeconds ?? null,
						riskLevel: request.riskLevel,
						status: request.status,
					},
					ref: `capability.request:${capabilityId}`,
					requestId: request.id,
					policy: { capabilityId, scopes, ttlSeconds: ttlSeconds ?? null },
				};
			}),
	);

	server.registerTool(
		"action.request",
		{
			description:
				"Ask to perform an action under this lease. G1/G2 are admitted with the trace; G3 stays pending for a human. Risk is computed by policy, never by the caller. Pass `question` to have low evidence coverage hold an external or write action for review.",
			inputSchema: {
				leaseToken: z.string().min(1),
				actionType: z.string().min(1),
				target: z.string().optional(),
				targetScope: z.enum(["internal", "system", "external"]).optional(),
				payload: z.record(z.string(), z.unknown()).optional(),
				writesSystem: z.boolean().optional(),
				reversible: z.boolean().optional(),
				externallyVisible: z.boolean().optional(),
				sensitive: z.boolean().optional(),
				reason: z.string().optional(),
				question: z.string().min(1).max(2000).optional(),
			},
		},
		async ({
			leaseToken,
			actionType,
			target,
			targetScope,
			payload,
			writesSystem,
			reversible,
			externallyVisible,
			sensitive,
			reason,
			question,
		}) =>
			runTool(runtime, "call", async (refs) => {
				const usable = requireLease(runtime, leaseToken, refs);
				const mode = resolveMode(
					usable.summary.capabilities
						.filter((capability) => capability.allowed)
						.map((capability) => capability.mode ?? "deny"),
				);
				if (mode === "readonly") {
					throw new ContextError(
						"GRANT_MODE",
						"readonly grants cannot request actions",
					);
				}
				const risk = classifyRequest(actionType, target ?? null, {
					targetScope,
					writesSystem,
					reversible,
					externallyVisible,
					sensitive,
				});
				const facts = resolveActionFacts(actionType, target ?? null, {
					targetScope,
					writesSystem,
					reversible,
					externallyVisible,
					sensitive,
				});
				// An external or write action on a question the authorized sources
				// do not cover waits for a human, even when the mode would allow it.
				const answerability = question
					? new AnswerabilityService({
							db: runtime.db,
							cipher: runtime.cipher,
						}).assess({
							question,
							sourceIds: usable.summary.sources
								.filter((source) => source.allowed && source.contentIngested)
								.map((source) => source.sourceId),
							scopes: usable.scopes,
						})
					: null;
				const evidenceGate =
					answerability !== null &&
					answerability.coverage < PARTIAL_COVERAGE &&
					(facts.externallyVisible || facts.writesSystem);
				const approval =
					evidenceGate || !(mode === "allow" || modeAllowsAction(mode, risk))
						? "always"
						: "auto";
				const callerPayload = withoutReservedPayload(payload);
				const request = createActionRequest(
					runtime.db,
					{
						agentId: runtime.principal.agentId,
						actionType,
						target: target ?? null,
						// Reserved key: owners see the evidence behind the gate in
						// the console; the agent reads it back via action.status.
						payload: answerability
							? {
									...(callerPayload ?? {}),
									__answerability: {
										question: question ?? null,
										coverage: answerability.coverage,
										verdict: answerability.verdict,
										missing: answerability.missing,
										suggestion: answerability.suggestion,
										basisSummary: answerability.basisSummary,
									},
								}
							: callerPayload,
						reason,
						targetScope,
						writesSystem,
						reversible,
						externallyVisible,
						sensitive,
						approval,
					},
					runtime.now,
				);
				const final =
					request.status === "approved" && supportsActionType(actionType)
						? await executeActionRequest(runtime.db, request.id, {
								now: runtime.now,
							})
						: request;
				return {
					data: {
						requestId: final.id,
						actionType,
						target: final.target,
						riskLevel: final.riskLevel,
						status: final.status,
						mode,
						requiresApproval: final.status === "pending",
						receipt: final.receipt,
						executedAt: final.executedAt,
						executionError: final.executionError,
						answerability,
						leaseId: usable.lease.id,
						packId: usable.pack.id,
					},
					ref: `action.request:${request.id}`,
					packId: usable.pack.id,
					leaseId: usable.lease.id,
					requestId: request.id,
					policy: {
						actionType,
						target: target ?? null,
						targetScope: targetScope ?? null,
						riskLevel: request.riskLevel,
						mode,
						coverage: answerability?.coverage ?? null,
						evidenceGate,
					},
				};
			}),
	);

	server.registerTool(
		"action.status",
		{
			description:
				"Read the status of an action request this agent created. Read-only.",
			inputSchema: {
				requestId: z.string().min(1),
			},
		},
		async ({ requestId }) =>
			runTool(runtime, "cite", async () => {
				const request = getActionRequest(
					runtime.db,
					runtime.principal.agentId,
					requestId,
				);
				return {
					data: {
						requestId: request.id,
						actionType: request.actionType,
						target: request.target,
						payload: request.payload,
						riskLevel: request.riskLevel,
						status: request.status,
						decidedBy: request.decidedBy,
						decidedAt: request.decidedAt,
						receipt: request.receipt,
						executedAt: request.executedAt,
						executionError: request.executionError,
						createdAt: request.createdAt,
					},
					ref: `action.status:${request.id}`,
					requestId: request.id,
				};
			}),
	);

	server.registerTool(
		"ontology.search",
		{
			description:
				"Search ontology entities visible to this lease (row-level scopes apply). Read-only.",
			inputSchema: {
				leaseToken: z.string().min(1),
				query: z.string().optional(),
				type: z.string().optional(),
				limit: z.number().int().min(1).max(100).optional(),
			},
		},
		async ({ leaseToken, query, type, limit }) =>
			runTool(runtime, "cite", async (refs) => {
				const usable = requireLease(runtime, leaseToken, refs);
				const entities = new OntologyService({ db: runtime.db }).search(
					{ query, type, limit },
					usable.scopes,
				);
				return {
					data: { entities, total: entities.length },
					ref: `ontology.search:${entities.length}`,
					leaseId: usable.lease.id,
					policy: { query: query ?? null, type: type ?? null },
				};
			}),
	);

	server.registerTool(
		"ontology.get",
		{
			description:
				"Read one ontology entity with its visible incoming/outgoing relations. Read-only.",
			inputSchema: {
				leaseToken: z.string().min(1),
				id: z.string().min(1),
			},
		},
		async ({ leaseToken, id }) =>
			runTool(runtime, "cite", async (refs) => {
				const usable = requireLease(runtime, leaseToken, refs);
				const entity = new OntologyService({ db: runtime.db }).get(
					id,
					usable.scopes,
				);
				return {
					data: { entity },
					ref: `ontology.get:${id}`,
					leaseId: usable.lease.id,
				};
			}),
	);

	server.registerTool(
		"ontology.neighbors",
		{
			description:
				"Walk the ontology graph from one entity (depth ≤ 3), filtered by this lease's scopes.",
			inputSchema: {
				leaseToken: z.string().min(1),
				id: z.string().min(1),
				depth: z.number().int().min(1).max(3).optional(),
			},
		},
		async ({ leaseToken, id, depth }) =>
			runTool(runtime, "cite", async (refs) => {
				const usable = requireLease(runtime, leaseToken, refs);
				const neighbors = new OntologyService({ db: runtime.db }).neighbors(
					id,
					usable.scopes,
					depth,
				);
				return {
					data: { neighbors, total: neighbors.length },
					ref: `ontology.neighbors:${id}:${neighbors.length}`,
					leaseId: usable.lease.id,
				};
			}),
	);

	server.registerTool(
		"ontology.stats",
		{
			description:
				"Counts of entities/relations visible to this lease, grouped by entity type.",
			inputSchema: {
				leaseToken: z.string().min(1),
			},
		},
		async ({ leaseToken }) =>
			runTool(runtime, "cite", async (refs) => {
				const usable = requireLease(runtime, leaseToken, refs);
				const stats = new OntologyService({ db: runtime.db }).stats(
					usable.scopes,
				);
				return {
					data: { stats },
					ref: "ontology.stats",
					leaseId: usable.lease.id,
				};
			}),
	);
}
