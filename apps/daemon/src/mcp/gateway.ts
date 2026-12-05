import {
	ContextPackSchema,
	effectiveGrant,
	narrowScopes,
	PRODUCT_VERSION,
	redact,
	type Scope,
	ScopesSchema,
} from "@ctxmoor/core";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import {
	CallToolRequestSchema,
	type CallToolResult,
	InitializeRequestSchema,
	JSONRPCMessageSchema,
	ListToolsRequestSchema,
	SUPPORTED_PROTOCOL_VERSIONS,
	type Tool,
} from "@modelcontextprotocol/sdk/types.js";
import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import type { DaemonDatabase } from "../db";
import {
	actionRequests,
	auditEvents,
	type contextPacks,
	mcpServers,
	ownerBindings,
} from "../db/schema";
import type { Services } from "../services";
import type { ActionDTO } from "../services/actions";
import {
	type AuditInput,
	safeIdentifier,
	safeMetadata,
	serviceTime,
} from "../services/audit";
import { newId } from "../services/ids";
import {
	activatedPreviewMatches,
	evaluatePack,
	intersectScopes,
	packExpiry,
	readPack,
} from "../services/packs";
import {
	type CapabilityRecord,
	getCapability,
	listCapabilities,
} from "../services/registry";

const PLATFORM = "ctxmoor-platform";
const BODY_LIMIT = 1024 * 1024;
const TOOL_NAMES = [
	"capability.search",
	"capability.request",
	"context.pack",
	"action.request",
	"action.status",
] as const;
type ToolName = (typeof TOOL_NAMES)[number];
type Principal =
	| { type: "agent"; agentId: string }
	| ReturnType<Services["personalTokens"]["authenticate"]>;
const platformScopes: Scope[] = [
	{ resourceType: "context", resourceIds: ["*"], actions: ["read", "request"] },
];
const Id = z
	.string()
	.min(1)
	.max(128)
	.regex(/^[A-Za-z0-9*_.:/-]+$/)
	.refine((value) => safeIdentifier(value) !== null);
const Text = z
	.string()
	.trim()
	.min(1)
	.max(4096)
	.refine(
		(value) =>
			!/\p{Cc}/u.test(value) &&
			redact(value) === value &&
			!/ctxmcp_live_/i.test(value),
	);
const Scopes = ScopesSchema.min(1)
	.max(32)
	.refine((scopes) =>
		scopes.every(
			(scope) =>
				Id.safeParse(scope.resourceType).success &&
				scope.resourceIds.length <= 128 &&
				scope.resourceIds.every((id) => Id.safeParse(id).success) &&
				scope.actions.length <= 6 &&
				[scope.from, scope.to].every(
					(at) => at === undefined || Number.isSafeInteger(at),
				),
		),
	);
const Refs = ContextPackSchema.shape.capabilityRefs
	.min(1)
	.max(32)
	.refine((refs) =>
		refs.every(
			(ref) =>
				Id.safeParse(ref.id).success &&
				(typeof ref.version === "number"
					? Number.isSafeInteger(ref.version)
					: Text.max(128).safeParse(ref.version).success),
		),
	);
const requestFields = {
	capabilityType: z.enum(["skill", "mcp", "credential"]),
	capabilityId: Id,
	mode: z.enum(["allow", "readonly", "draft", "deny"]),
	scopes: Scopes,
	expiresAt: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
	reason: Text.max(1000).optional(),
	idempotencyKey: Id.optional(),
};
const schemas = {
	"capability.search": z
		.object({
			query: Text.max(256).optional(),
			type: z.enum(["skill", "mcp", "credential"]).optional(),
			limit: z.number().int().min(1).max(100).optional(),
		})
		.strict(),
	"capability.request": z.object(requestFields).strict(),
	"context.pack": z
		.object({
			packId: Id.optional(),
			task: Text.optional(),
			persona: Text.optional(),
			scopes: Scopes.optional(),
			capabilityRefs: Refs.optional(),
			ttlSeconds: z.number().int().min(1).max(86400).optional(),
			tokenBudget: z.number().int().min(1).max(128000).optional(),
		})
		.strict(),
	"action.request": z
		.object({
			...requestFields,
			actionType: Text.max(128),
			external: z.boolean().optional(),
			systemWrite: z.boolean().optional(),
		})
		.strict(),
	"action.status": z.object({ requestId: Id }).strict(),
};
class GatewayError extends Error {}
function refuse(code = "forbidden"): never {
	throw new GatewayError(code);
}
function hasTarget(
	scopes: Scope[],
	id: string,
	action: "read" | "request",
): boolean {
	// from/to constrain resource data, NOT the wall-clock lifetime of authorization.
	return scopes.some(
		(scope) =>
			["*", "context"].includes(scope.resourceType) &&
			scope.actions.includes(action) &&
			(scope.resourceIds.includes("*") || scope.resourceIds.includes(id)),
	);
}
function evaluated(record: CapabilityRecord): boolean {
	return (
		record.type !== "credential" &&
		record.status === "registered" &&
		record.evalStatus === "passed" &&
		record.evalReport?.passed === true &&
		record.evalReport.version === record.version &&
		record.evalReport.capabilityId === record.id &&
		record.evalReport.type === record.type
	);
}
function platform(database: DaemonDatabase): CapabilityRecord {
	const row = database
		.select({ id: mcpServers.id })
		.from(mcpServers)
		.where(
			and(
				eq(mcpServers.name, PLATFORM),
				eq(mcpServers.version, PRODUCT_VERSION),
			),
		)
		.get();
	if (!row) refuse();
	return getCapability(database, "mcp", row.id);
}

/** Register/evaluate metadata locally; never contact the declared endpoint or grant an Agent. */
export function ensurePlatformCapability(
	database: DaemonDatabase,
	services: Services,
	actorUserId: string,
	endpointURL: string,
): CapabilityRecord {
	const binding = database
		.select({ userId: ownerBindings.userId })
		.from(ownerBindings)
		.where(eq(ownerBindings.id, "owner"))
		.get();
	if (
		!binding ||
		binding.userId !== actorUserId ||
		safeIdentifier(actorUserId) === null
	)
		refuse();
	const existing = database
		.select({ id: mcpServers.id })
		.from(mcpServers)
		.where(
			and(
				eq(mcpServers.name, PLATFORM),
				eq(mcpServers.version, PRODUCT_VERSION),
			),
		)
		.get();
	if (existing) return getCapability(database, "mcp", existing.id);
	let endpoint: URL;
	try {
		endpoint = new URL(endpointURL);
	} catch {
		return refuse("invalid_arguments");
	}
	if (
		!loopback(endpoint.hostname) ||
		endpoint.protocol !== "http:" ||
		endpoint.username ||
		endpoint.password ||
		endpoint.search ||
		endpoint.hash
	)
		refuse("invalid_arguments");
	return database.transaction(() => {
		const registered = services.registry.registerMcp(
			{
				name: PLATFORM,
				version: PRODUCT_VERSION,
				transport: "http",
				endpoint: endpoint.href,
				tools: TOOL_NAMES.map((name) => ({
					name,
					scopes: platformScopes,
					dependencies: { toolRequired: true, credentialRequired: false },
				})),
			},
			actorUserId,
		);
		const checked = services.registry.evaluate(
			"mcp",
			registered.id,
			actorUserId,
		);
		if (!evaluated(checked)) refuse("unavailable");
		return checked;
	});
}
function loopback(host: string): boolean {
	return ["localhost", "127.0.0.1", "[::1]"].includes(host.toLowerCase());
}
function localRequest(request: Request): boolean {
	try {
		const url = new URL(request.url);
		if (!loopback(url.hostname)) return false;
		const host = request.headers.get("host");
		if (host !== null) {
			if (!/^(?:localhost|127\.0\.0\.1|\[::1\])(?::[0-9]{1,5})?$/i.test(host))
				return false;
			const authority = new URL(`http://${host}`);
			if (
				!loopback(authority.hostname) ||
				authority.port !== url.port ||
				authority.hostname.toLowerCase() !== url.hostname.toLowerCase()
			)
				return false;
		}
		const origin = request.headers.get("origin");
		if (origin !== null && new URL(origin).origin !== url.origin) return false;
		return true;
	} catch {
		return false;
	}
}
function httpError(
	status: number,
	message: string,
	headers?: Record<string, string>,
): Response {
	return Response.json(
		{ jsonrpc: "2.0", error: { code: -32000, message }, id: null },
		{ status, headers: { "Cache-Control": "no-store", ...headers } },
	);
}
function result(
	data: Record<string, unknown>,
	isError = false,
): CallToolResult {
	return { isError, content: [{ type: "text", text: JSON.stringify(data) }] };
}
function capabilityMetadata(
	record: CapabilityRecord,
	scopes: Scope[],
	tools: { name: string; scopes: Scope[] }[],
) {
	return safeMetadata({
		id: record.id,
		type: record.type,
		name: record.name,
		version: record.version,
		scopes,
		tools,
		status: record.status,
		passed: record.evalStatus === "passed",
	});
}
function actionMetadata(
	action: ActionDTO,
	scopes: Scope[],
	receipt?: Record<string, unknown> | null,
) {
	return safeMetadata({
		id: action.id,
		type: "capability.request",
		capabilityType: action.capabilityType,
		capabilityId: action.capabilityId,
		mode: action.mode,
		status: action.status,
		scopes,
		expiresAt: action.expiresAt,
		...(receipt ? { result: receipt } : {}),
	});
}

export function createMcpGateway(
	database: DaemonDatabase,
	services: Services,
	options: { now?: () => number; rateLimitPerMinute?: number } = {},
) {
	const now = options.now ?? Date.now;
	const limit = options.rateLimitPerMinute ?? 60;
	if (!Number.isInteger(limit) || limit < 1 || limit > 60)
		throw new Error("Rate limit must be within 1..60");
	const buckets = new Map<string, { start: number; count: number }>();
	function owner() {
		const binding = database
			.select()
			.from(ownerBindings)
			.where(eq(ownerBindings.id, "owner"))
			.get();
		if (!binding) refuse();
		return binding;
	}
	function platformAuthorization(
		principal: Principal,
		name: ToolName,
		target?: string,
	): Scope[] {
		if (principal.type !== "agent") refuse();
		const record = platform(database);
		const agent = services.agents.get(principal.agentId);
		const server = database
			.select({ health: mcpServers.health })
			.from(mcpServers)
			.where(eq(mcpServers.id, record.id))
			.get();
		if (
			agent.status !== "active" ||
			!evaluated(record) ||
			server?.health === "unavailable" ||
			record.tools.length !== TOOL_NAMES.length ||
			!TOOL_NAMES.every((name) =>
				record.tools.some(
					(tool) =>
						tool.name === name &&
						tool.dependencies.toolRequired &&
						!tool.dependencies.credentialRequired &&
						tool.scopes.length === 1 &&
						tool.scopes[0]!.resourceType === "context" &&
						tool.scopes[0]!.resourceIds.length === 1 &&
						tool.scopes[0]!.resourceIds[0] === "*" &&
						tool.scopes[0]!.actions.length === 2 &&
						["read", "request"].every((action) =>
							tool.scopes[0]!.actions.includes(action as "read" | "request"),
						) &&
						tool.scopes[0]!.from === undefined &&
						tool.scopes[0]!.to === undefined,
				),
			)
		)
			refuse();
		const parents = services.grants
			.list(principal.agentId)
			.filter(
				(grant) =>
					grant.capabilityType === "mcp" && grant.capabilityId === record.id,
			);
		if (parents.length !== 1) refuse();
		const grant = parents[0]!;
		const declaration = record.tools.find((tool) => tool.name === name);
		const tool = grant.toolGrants.find(
			(tool) =>
				tool.grantId === grant.id &&
				tool.serverId === record.id &&
				tool.toolName === name,
		);
		if (!declaration) refuse();
		const action =
			name === "capability.request" || name === "action.request"
				? "request"
				: "read";
		const effective = effectiveGrant({
			now: serviceTime(now),
			packScopes: intersectScopes(
				record.scopes,
				declaration.scopes,
				serviceTime(now),
			),
			capabilityGrant: {
				id: grant.id,
				agentId: grant.agentId,
				capabilityType: grant.capabilityType,
				capabilityId: grant.capabilityId,
				mode: grant.mode,
				scopes: grant.scopes,
				expiresAt: grant.expiresAt,
				status: grant.status,
				version: grant.version,
			},
			toolRequired: true,
			credentialRequired: false,
			toolGrant: tool
				? {
						mode: tool.mode,
						scopes: tool.scopes,
						expiresAt: tool.expiresAt,
						status: tool.status,
						version: tool.version,
					}
				: undefined,
			actionPolicy: { allowedActions: [action] },
		});
		if (
			!effective.allowed ||
			(target !== undefined && !hasTarget(effective.scopes, target, action))
		)
			refuse();
		return effective.scopes;
	}
	function ownAuthorization(
		agentId: string,
		scopes?: Scope[],
		refs?: z.infer<typeof Refs>,
	) {
		const grants = services.grants.list(agentId);
		const records = grants.flatMap((grant) => {
			try {
				return [
					getCapability(database, grant.capabilityType, grant.capabilityId),
				];
			} catch {
				return [];
			}
		});
		// Evaluate a nonpersisted Pack using the SAME Core/runtime checks, including Skill dependencies.
		const at = serviceTime(now);
		const row: typeof contextPacks.$inferSelect = {
			id: "gateway-authorization",
			taskId: "gateway-authorization",
			task: "Authorization",
			persona: "Assistant",
			revision: 1,
			previewFingerprint: null,
			templateId: null,
			scopesJson: scopes ?? records.flatMap((record) => record.scopes),
			capabilityRefsJson: refs ?? [
				...new Map(
					records.map((record) => [
						`${record.type}:${record.id}`,
						{ type: record.type, id: record.id, version: record.version },
					]),
				).values(),
			],
			grantIdsJson: grants.map((grant) => grant.id),
			policyJson: {
				allowedActions: ["read", "draft", "request", "write", "delete", "send"],
			},
			ttlSeconds: 1800,
			tokenBudget: Number.MAX_SAFE_INTEGER,
			status: "draft",
			createdAt: at,
			updatedAt: at,
		};
		return {
			summary: evaluatePack(database, row, at, agentId),
			records,
			grants,
		};
	}
	function readPersonal(principal: Principal, scopes: Scope[]): Scope[] {
		if (
			principal.type !== "personal" ||
			principal.userId !== owner().userId ||
			principal.expiresAt <= serviceTime(now)
		)
			refuse();
		return intersectScopes(
			principal.scopes,
			scopes
				.map((scope) => ({
					...scope,
					actions: scope.actions.filter((action) => action === "read"),
				}))
				.filter((scope) => scope.actions.length),
			serviceTime(now),
		);
	}
	function search(
		principal: Principal,
		input: z.infer<(typeof schemas)["capability.search"]>,
	) {
		const boundary =
			principal.type === "agent"
				? platformAuthorization(principal, "capability.search")
				: undefined;
		const own =
			principal.type === "agent"
				? ownAuthorization(principal.agentId)
				: undefined;
		const records = own?.records ?? listCapabilities(database, input.type);
		const seen = new Set<string>();
		const capabilities = records
			.flatMap((record) => {
				const key = `${record.type}:${record.id}`;
				if (
					seen.has(key) ||
					(input.type && input.type !== record.type) ||
					(input.query &&
						!record.name.toLowerCase().includes(input.query.toLowerCase()))
				)
					return [];
				seen.add(key);
				if (boundary && !hasTarget(boundary, record.id, "read")) return [];
				let scopes: Scope[];
				let tools: { name: string; scopes: Scope[] }[];
				if (own) {
					const effective = own.summary.capabilities.find(
						(cap) => cap.type === record.type && cap.id === record.id,
					);
					if (!effective) return [];
					tools = effective.tools
						.filter((tool) => tool.allowed)
						.map(({ name, scopes }) => ({ name, scopes }));
					scopes =
						record.type === "mcp"
							? tools.flatMap((tool) => tool.scopes)
							: effective.allowed
								? effective.scopes
								: [];
				} else {
					if (!evaluated(record)) return [];
					if (
						record.type === "mcp" &&
						database
							.select({ health: mcpServers.health })
							.from(mcpServers)
							.where(eq(mcpServers.id, record.id))
							.get()?.health === "unavailable"
					)
						return [];
					scopes = readPersonal(principal, record.scopes);
					tools = record.tools.flatMap((tool) => {
						const scopes = readPersonal(principal, tool.scopes);
						return scopes.length ? [{ name: tool.name, scopes }] : [];
					});
				}
				return scopes.length ? [capabilityMetadata(record, scopes, tools)] : [];
			})
			.slice(0, input.limit ?? 100);
		return { capabilities };
	}
	type Chain = {
		taskId: string;
		packId: string;
		traceId: string;
		leaseId?: string;
		requestId?: string;
	};
	function pack(
		principal: Principal,
		input: z.infer<(typeof schemas)["context.pack"]>,
		chain: Chain,
	) {
		let id = input.packId;
		if (!id) {
			if (principal.type !== "agent") refuse();
			platformAuthorization(principal, "context.pack", "*");
			if (!input.task || !input.scopes || !input.capabilityRefs)
				refuse("invalid_arguments");
			const own = ownAuthorization(
				principal.agentId,
				input.scopes,
				input.capabilityRefs,
			);
			if (
				!own.summary.allowed ||
				own.summary.capabilities.length !== input.capabilityRefs.length
			)
				refuse();
			try {
				narrowScopes(own.summary.effectiveScopes, input.scopes);
			} catch {
				refuse();
			}
			const grantIds = own.summary.grantIds;
			const created = services.packs.create(
				{
					task: input.task,
					persona: input.persona ?? "Assistant",
					scopes: input.scopes,
					capabilityRefs: input.capabilityRefs,
					grantIds,
					taskId: chain.taskId,
					allowedActions: [
						...new Set(input.scopes.flatMap((scope) => scope.actions)),
					],
					ttlSeconds: input.ttlSeconds,
					tokenBudget: input.tokenBudget,
				},
				principal.agentId,
			);
			id = created.id;
			chain.packId = id;
			const preview = services.packs.preview(id);
			services.packs.activate(
				id,
				preview.previewFingerprint,
				principal.agentId,
			);
		}
		const row = readPack(database, id);
		const at = serviceTime(now);
		if (row.status !== "active" || packExpiry(row) <= at) refuse();
		let summary: ReturnType<typeof evaluatePack>;
		if (principal.type === "agent") {
			platformAuthorization(principal, "context.pack", id);
			summary = services.packs.preview(id, principal.agentId);
			if (
				!summary.allowed ||
				!activatedPreviewMatches(row, summary, principal.agentId)
			)
				refuse();
		} else {
			summary = evaluatePack(database, row, at);
			const activation = row.policyJson.activation as
				| { previewFingerprint?: string }
				| undefined;
			if (
				!summary.allowed ||
				row.previewFingerprint !== activation?.previewFingerprint
			)
				refuse();
			// Verify the active per-Agent snapshot rather than exposing the all-Agent authorization DTO.
			for (const agentId of new Set(
				summary.capabilities.flatMap((cap) =>
					cap.agentId ? [cap.agentId] : [],
				),
			)) {
				const own = evaluatePack(database, row, at, agentId);
				if (!own.allowed || !activatedPreviewMatches(row, own, agentId))
					refuse();
			}
		}
		const scopes =
			principal.type === "agent"
				? summary.effectiveScopes
				: readPersonal(principal, summary.effectiveScopes);
		if (!scopes.length) refuse();
		chain.taskId = row.taskId;
		chain.packId = id;
		const capabilities = summary.capabilities.flatMap((cap) => {
			if (!cap.allowed) return [];
			const visible = intersectScopes(cap.scopes, scopes, at);
			if (!visible.length) return [];
			const record = getCapability(database, cap.type, cap.id);
			return [
				capabilityMetadata(
					record,
					visible,
					cap.tools
						.filter((tool) => tool.allowed)
						.flatMap((tool) => {
							const scopes = intersectScopes(tool.scopes, visible, at);
							return scopes.length ? [{ name: tool.name, scopes }] : [];
						}),
				),
			];
		});
		const metadata = safeMetadata({
			id,
			taskId: row.taskId,
			revision: row.revision,
			status: "active",
			scopes,
			...(principal.type === "agent" ? { grantIds: summary.grantIds } : {}),
		});
		if (principal.type === "personal")
			return { pack: metadata, capabilities, scopes };
		const issued = services.leases.issue(
			{ packId: id, agentId: principal.agentId, ttlSeconds: input.ttlSeconds },
			principal.agentId,
		);
		chain.leaseId = issued.lease.id;
		// This is the only raw credential output. It is delivered once, only to the bound Agent.
		return {
			pack: metadata,
			capabilities,
			scopes,
			lease: safeMetadata({
				id: issued.lease.id,
				agentId: principal.agentId,
				packId: id,
				packRevision: issued.lease.packRevision,
				scopes: issued.lease.scopes,
				status: issued.lease.status,
				expiresAt: issued.lease.expiresAt,
			}),
			leaseToken: issued.token,
		};
	}
	function requestAction(
		principal: Principal,
		name: "capability.request" | "action.request",
		input: z.infer<(typeof schemas)["capability.request"]> & {
			actionType?: string;
			external?: boolean;
			systemWrite?: boolean;
		},
		chain: Chain,
	) {
		platformAuthorization(principal, name, input.capabilityId);
		if (principal.type !== "agent") refuse();
		if (
			name === "action.request" &&
			(input.actionType !== "capability.request" ||
				input.external === true ||
				input.systemWrite === true)
		)
			refuse("not_available_in_phase");
		const at = serviceTime(now);
		if (input.expiresAt <= at || input.expiresAt > at + 86400_000)
			refuse("invalid_arguments");
		const capability = getCapability(
			database,
			input.capabilityType,
			input.capabilityId,
		);
		try {
			narrowScopes(capability.scopes, input.scopes);
		} catch {
			refuse("invalid_arguments");
		}
		const action = services.actions.create(
			{
				agentId: principal.agentId,
				capabilityType: input.capabilityType,
				capabilityId: input.capabilityId,
				mode: input.mode,
				scopes: input.scopes,
				expiresAt: input.expiresAt,
				reason: input.reason,
				idempotencyKey: input.idempotencyKey,
			},
			principal.agentId,
		);
		chain.requestId = action.id;
		return { action: actionMetadata(action, action.scopes) };
	}
	function status(
		principal: Principal,
		input: z.infer<(typeof schemas)["action.status"]>,
		chain: Chain,
	) {
		if (principal.type === "agent")
			platformAuthorization(principal, "action.status", input.requestId);
		const action = services.actions.get(input.requestId);
		if (principal.type === "agent" && action.agentId !== principal.agentId)
			refuse();
		if (principal.type === "personal") {
			const binding = owner();
			const row = database
				.select({ createdAt: actionRequests.createdAt })
				.from(actionRequests)
				.where(eq(actionRequests.id, action.id))
				.get();
			if (
				principal.userId !== binding.userId ||
				!row ||
				row.createdAt < binding.createdAt
			)
				refuse();
			// Actions have no userId column: prove the Agent was registered by this bound user.
			// A newly bound user/token must not inherit historical Agents' requests merely by holding a read scope.
			const ownedAgent = database
				.select({ id: auditEvents.id })
				.from(auditEvents)
				.where(
					and(
						eq(auditEvents.actor, principal.userId),
						eq(auditEvents.result, "succeeded"),
						sql`json_extract(${auditEvents.policyJson}, '$.operation') = 'agent.register'`,
						sql`json_extract(${auditEvents.policyJson}, '$.ref') = ${action.agentId}`,
						sql`${auditEvents.occurredAt} >= ${binding.createdAt} AND ${auditEvents.occurredAt} <= ${row.createdAt}`,
					),
				)
				.get();
			if (!ownedAgent) refuse();
		}
		const scopes =
			principal.type === "agent"
				? action.scopes
				: readPersonal(principal, action.scopes);
		if (!scopes.length) refuse();
		chain.requestId = action.id;
		return {
			action: actionMetadata(
				action,
				scopes,
				principal.type === "agent" ? action.result : undefined,
			),
		};
	}
	function call(
		initialPrincipal: Principal,
		name: string,
		args: unknown,
		authenticate: () => Principal,
	): CallToolResult {
		let principal = initialPrincipal;
		const chain: Chain = {
			taskId: newId("mcp-task", serviceTime(now)),
			packId: newId("mcp-call", serviceTime(now)),
			traceId: newId("trace", serviceTime(now)),
		};
		const actor =
			principal.type === "agent" ? principal.agentId : principal.userId;
		const operation = TOOL_NAMES.includes(name as ToolName)
			? name
			: "unknown_tool";
		const record = (
			kind: AuditInput["kind"],
			outcome: AuditInput["result"],
			code?: string,
		) =>
			services.audit.record({
				actor,
				kind,
				result: outcome,
				...chain,
				policy: { operation: `mcp.${operation}`, ...(code ? { code } : {}) },
			});
		try {
			// Reauthenticate after body consumption: a paused/rekeyed Agent or revoked personal token cannot ride an in-flight request.
			try {
				principal = authenticate();
			} catch {
				refuse();
			}
			owner();
			if (!TOOL_NAMES.includes(name as ToolName)) refuse("invalid_arguments");
			if (
				principal.type === "personal" &&
				["capability.request", "action.request"].includes(name)
			)
				refuse();
			if (JSON.stringify(args ?? {}).length > 65536)
				refuse("invalid_arguments");
			const parsed = schemas[name as ToolName].safeParse(args ?? {});
			if (!parsed.success) refuse("invalid_arguments");
			// Attach only an owned and platform-authorized Pack, never an arbitrary caller-supplied task.
			if (
				name === "context.pack" &&
				"packId" in parsed.data &&
				parsed.data.packId
			) {
				const id = parsed.data.packId;
				if (principal.type === "agent") {
					platformAuthorization(principal, "context.pack", id);
					const own = services.packs.preview(id, principal.agentId);
					if (!own.pack.grantIds.length) refuse();
				} else if (
					!readPersonal(
						principal,
						evaluatePack(database, readPack(database, id), serviceTime(now))
							.effectiveScopes,
					).length
				)
					refuse();
				chain.taskId = readPack(database, id).taskId;
				chain.packId = id;
			}
			try {
				record("call", "allowed");
			} catch {
				return result(
					{ code: "audit_unavailable", traceId: chain.traceId },
					true,
				);
			}
			// All Services are synchronous in M1. Roll back side effects if the terminal evidence cannot be persisted.
			const data = database.transaction(() => {
				let output: Record<string, unknown>;
				switch (name as ToolName) {
					case "capability.search":
						output = search(
							principal,
							parsed.data as z.infer<(typeof schemas)["capability.search"]>,
						);
						break;
					case "capability.request":
						output = requestAction(
							principal,
							"capability.request",
							parsed.data as z.infer<(typeof schemas)["capability.request"]>,
							chain,
						);
						break;
					case "action.request":
						output = requestAction(
							principal,
							"action.request",
							parsed.data as z.infer<(typeof schemas)["action.request"]>,
							chain,
						);
						break;
					case "context.pack":
						output = pack(
							principal,
							parsed.data as z.infer<(typeof schemas)["context.pack"]>,
							chain,
						);
						break;
					case "action.status":
						output = status(
							principal,
							parsed.data as z.infer<(typeof schemas)["action.status"]>,
							chain,
						);
						break;
				}
				if (name === "context.pack") record("load", "succeeded");
				record("call", "succeeded");
				return output;
			});
			return result({ ...data, traceId: chain.traceId });
		} catch (error) {
			const code =
				error instanceof GatewayError ? error.message : "unavailable";
			try {
				record(
					error instanceof GatewayError ? "deny" : "call",
					error instanceof GatewayError ? "denied" : "failed",
					code,
				);
			} catch {
				return result(
					{ code: "audit_unavailable", traceId: chain.traceId },
					true,
				);
			}
			return result({ code, traceId: chain.traceId }, true);
		}
	}
	return {
		async handle(request: Request): Promise<Response> {
			if (!localRequest(request))
				return httpError(403, "Forbidden host or origin");
			let principal: Principal;
			let bearer: string;
			const authenticate = (): Principal => {
				owner();
				return bearer.startsWith("ctx_agent_")
					? { type: "agent", agentId: services.agents.authenticate(bearer).id }
					: services.personalTokens.authenticate(bearer);
			};
			try {
				owner();
				const header = request.headers.get("authorization") ?? "";
				const token =
					/^Bearer (ctx_agent_[a-f0-9]{64}|ctxmcp_live_[a-f0-9]{64})$/.exec(
						header,
					)?.[1];
				if (!token) return httpError(401, "Bearer authorization required");
				bearer = token;
				principal = authenticate();
			} catch {
				return httpError(401, "Authorization denied");
			}
			let at: number;
			try {
				at = serviceTime(now);
			} catch {
				return httpError(500, "MCP request unavailable");
			}
			const key =
				principal.type === "agent"
					? `agent:${principal.agentId}`
					: `personal:${principal.userId}`;
			for (const [key, value] of buckets)
				if (at < value.start || at - value.start >= 60000) buckets.delete(key);
			const bucket = buckets.get(key) ?? { start: at, count: 0 };
			buckets.set(key, bucket);
			if (++bucket.count > limit)
				return httpError(429, "Rate limit exceeded", {
					"Retry-After": String(
						Math.max(1, Math.ceil((bucket.start + 60000 - at) / 1000)),
					),
				});
			if (!["POST", "DELETE"].includes(request.method))
				return httpError(405, "Method not allowed", { Allow: "POST, DELETE" });
			const version = request.headers.get("mcp-protocol-version");
			if (version !== null && !SUPPORTED_PROTOCOL_VERSIONS.includes(version))
				return httpError(400, "Unsupported protocol version");
			let parsedBody: unknown;
			if (request.method === "POST") {
				const length = request.headers.get("content-length");
				if (
					length !== null &&
					(!/^\d+$/.test(length) || Number(length) > BODY_LIMIT)
				)
					return httpError(413, "Request body too large");
				const reader = request.body?.getReader();
				try {
					const chunks: Uint8Array[] = [];
					let size = 0;
					if (reader)
						while (true) {
							const chunk = await reader.read();
							if (chunk.done) break;
							size += chunk.value.byteLength;
							if (size > BODY_LIMIT) {
								await reader.cancel();
								return httpError(413, "Request body too large");
							}
							chunks.push(chunk.value);
						}
					parsedBody = JSON.parse(Buffer.concat(chunks).toString("utf8"));
					// No batches: a single HTTP rate-limit slot cannot contain arbitrary tool invocations.
					const message = JSONRPCMessageSchema.safeParse(parsedBody);
					if (!message.success || Array.isArray(parsedBody))
						return httpError(400, "Invalid request");
					if (
						"id" in message.data &&
						typeof message.data.id === "string" &&
						!Id.safeParse(message.data.id).success
					)
						return httpError(400, "Invalid request identifier");
					if (!("method" in message.data))
						return httpError(400, "Invalid request");
					if (
						message.data.method === "initialize" &&
						!InitializeRequestSchema.safeParse(message.data).success
					)
						return httpError(400, "Invalid initialization");
					if (
						message.data.method === "tools/call" &&
						!CallToolRequestSchema.safeParse(message.data).success
					)
						return httpError(400, "Invalid tool request");
					if (
						message.data.method === "tools/list" &&
						!ListToolsRequestSchema.safeParse(message.data).success
					)
						return httpError(400, "Invalid tool list request");
					if (
						![
							"initialize",
							"notifications/initialized",
							"notifications/cancelled",
							"ping",
							"tools/list",
							"tools/call",
						].includes(message.data.method)
					)
						return httpError(400, "Unsupported method");
					if (
						["initialize", "ping", "tools/list", "tools/call"].includes(
							message.data.method,
						) &&
						!("id" in message.data)
					)
						return httpError(400, "Request identifier required");
				} catch {
					return httpError(400, "Invalid request");
				} finally {
					reader?.releaseLock();
				}
			}
			try {
				principal = authenticate();
			} catch {
				return httpError(401, "Authorization denied");
			}
			// SDK 1.32.2 explicitly forbids reuse of a stateless transport. Server is also request-local.
			const server = new Server(
				{ name: PLATFORM, version: PRODUCT_VERSION },
				{ capabilities: { tools: {} } },
			);
			const transport = new WebStandardStreamableHTTPServerTransport({
				sessionIdGenerator: undefined,
				enableJsonResponse: true,
				maxRequestBodySize: BODY_LIMIT,
			});
			server.onerror = () => {};
			transport.onerror = () => {};
			server.setRequestHandler(ListToolsRequestSchema, () => {
				try {
					principal = authenticate();
				} catch {
					refuse();
				}
				return {
					tools: TOOL_NAMES.filter(
						(name) =>
							principal.type === "agent" ||
							!["capability.request", "action.request"].includes(name),
					).map(
						(name): Tool => ({
							name,
							description: `M1 ${name}`,
							inputSchema: z.toJSONSchema(schemas[name], {
								unrepresentable: "any",
							}) as Tool["inputSchema"],
							annotations: {
								readOnlyHint:
									principal.type === "personal" ||
									["capability.search", "action.status"].includes(name),
								openWorldHint: false,
							},
						}),
					),
				};
			});
			server.setRequestHandler(CallToolRequestSchema, (message) =>
				call(
					principal,
					message.params.name,
					message.params.arguments,
					authenticate,
				),
			);
			let closed = false;
			const close = async () => {
				if (!closed) {
					closed = true;
					await server.close();
					await transport.close();
				}
			};
			try {
				await server.connect(transport);
				const response = await transport.handleRequest(request, { parsedBody });
				if (response.status >= 400) {
					await response.body?.cancel();
					await close();
					return httpError(response.status, "MCP request rejected");
				}
				if (!response.body) {
					await close();
					return response;
				}
				const reader = response.body.getReader();
				const body = new ReadableStream<Uint8Array>({
					async pull(controller) {
						try {
							const chunk = await reader.read();
							if (chunk.done) {
								controller.close();
								reader.releaseLock();
								await close();
							} else controller.enqueue(chunk.value);
						} catch {
							controller.error(new Error("Response unavailable"));
							await close();
						}
					},
					async cancel(reason) {
						try {
							await reader.cancel(reason);
						} finally {
							reader.releaseLock();
							await close();
						}
					},
				});
				const headers = new Headers(response.headers);
				headers.set("Cache-Control", "no-store");
				return new Response(body, { status: response.status, headers });
			} catch {
				await close();
				return httpError(500, "MCP request unavailable");
			}
		},
	};
}
