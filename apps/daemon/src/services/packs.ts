import { createHash } from "node:crypto";
import {
	type ContextPack,
	ContextPackSchema,
	effectiveGrant,
	type Grant,
	type Scope,
	type ScopeAction,
	ScopesSchema,
	type ToolGrant,
} from "@ctxmoor/core";
import { and, eq, inArray } from "drizzle-orm";
import {
	agentClients,
	agentGrants,
	contextPacks,
	credentialBindings,
	mcpServers,
	runtimeLeases,
	toolGrants,
} from "../db/schema";
import type { ServiceDatabase } from "./audit";
import { AuditService, serviceTime } from "./audit";
import { newId } from "./ids";
import { type CapabilityRecord, getCapability } from "./registry";

type PackRow = typeof contextPacks.$inferSelect;
type GrantRow = typeof agentGrants.$inferSelect;
export type PackInput = {
	task: string;
	persona: string;
	scopes: Scope[];
	capabilityRefs: ContextPack["capabilityRefs"];
	grantIds: string[];
	allowedActions: ScopeAction[];
	ttlSeconds?: number;
	tokenBudget?: number;
	taskId?: string;
};
export type CapabilityEffective = {
	type: ContextPack["capabilityRefs"][number]["type"];
	id: string;
	version: string | number;
	grantId: string | null;
	agentId?: string;
	allowed: boolean;
	scopes: Scope[];
	reasons: string[];
	tools: {
		name: string;
		toolGrantId: string | null;
		allowed: boolean;
		scopes: Scope[];
		reasons: string[];
	}[];
};
export function canonical(value: unknown): string {
	if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
	if (value !== null && typeof value === "object")
		return `{${Object.entries(value)
			.filter(([, v]) => v !== undefined)
			.sort(([a], [b]) => a.localeCompare(b))
			.map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`)
			.join(",")}}`;
	return JSON.stringify(value) ?? "null";
}
function fingerprint(value: unknown): string {
	return createHash("sha256").update(canonical(value)).digest("hex");
}
function uniqueScopes(scopes: Scope[]): Scope[] {
	return [
		...new Map(scopes.map((scope) => [canonical(scope), scope])).values(),
	];
}
function grantDTO(row: GrantRow): Grant {
	return {
		id: row.id,
		agentId: row.agentId,
		capabilityType: row.capabilityType,
		capabilityId: row.capabilityId,
		mode: row.mode,
		scopes: row.scopesJson,
		expiresAt: row.expiresAt,
		status: row.status,
		version: row.version,
	};
}
function toolDTO(row: typeof toolGrants.$inferSelect): ToolGrant {
	return {
		mode: row.mode,
		scopes: row.scopesJson,
		expiresAt: row.expiresAt,
		status: row.status,
		version: row.version,
	};
}
export function intersectScopes(
	left: Scope[],
	right: Scope[],
	now: number,
): Scope[] {
	return uniqueScopes(
		effectiveGrant({
			now,
			packScopes: left,
			capabilityGrant: {
				id: "intersection",
				agentId: "intersection",
				capabilityType: "skill",
				capabilityId: "intersection",
				mode: "allow",
				scopes: right,
				status: "active",
				version: 1,
				expiresAt: Number.MAX_SAFE_INTEGER,
			},
			toolRequired: false,
			credentialRequired: false,
			actionPolicy: {
				allowedActions: ["read", "draft", "request", "write", "delete", "send"],
			},
		}).scopes,
	);
}
export function packDTO(row: PackRow): ContextPack {
	return ContextPackSchema.parse({
		id: row.id,
		taskId: row.taskId,
		task: row.task,
		revision: row.revision,
		previewFingerprint: row.previewFingerprint,
		persona: row.persona,
		templateId: row.templateId,
		scopes: row.scopesJson,
		capabilityRefs: row.capabilityRefsJson,
		grantIds: row.grantIdsJson,
		policy: { allowedActions: row.policyJson.allowedActions },
		ttlSeconds: row.ttlSeconds,
		tokenBudget: row.tokenBudget,
		status: row.status,
	});
}
export function readPack(db: ServiceDatabase, id: string): PackRow {
	const row = db
		.select()
		.from(contextPacks)
		.where(eq(contextPacks.id, id))
		.get();
	if (!row) throw new Error("Pack not found");
	return row;
}
export function packExpiry(row: PackRow): number {
	const activation = row.policyJson.activation as
		| { activatedAt?: unknown }
		| undefined;
	const at =
		typeof activation?.activatedAt === "number"
			? activation.activatedAt
			: row.updatedAt;
	return at + row.ttlSeconds * 1000;
}

export function evaluatePack(
	db: ServiceDatabase,
	row: PackRow,
	now: number,
	agentId?: string,
) {
	const pack = packDTO(row);
	const selected = pack.grantIds
		.map((id) =>
			db.select().from(agentGrants).where(eq(agentGrants.id, id)).get(),
		)
		.filter(
			(grant): grant is GrantRow =>
				!!grant && (agentId === undefined || grant.agentId === agentId),
		);
	const snapshots: unknown[] = [];
	const declarations: CapabilityRecord[] = [];
	const versions: Record<string, number> = {};
	const grants = new Set<string>();
	const tools = new Set<string>();
	const credentials = new Set<string>();
	let minExpiresAt = Number.MAX_SAFE_INTEGER;
	const trackGrant = (grant: GrantRow) => {
		grants.add(grant.id);
		versions[`grant:${grant.id}`] = grant.version;
		minExpiresAt = Math.min(minExpiresAt, grant.expiresAt);
		snapshots.push({ grant: grantDTO(grant) });
	};
	const load = (
		type: ContextPack["capabilityRefs"][number]["type"],
		id: string,
		version?: string | number,
	): CapabilityRecord => {
		const capability = getCapability(db, type, id);
		snapshots.push({ capability });
		declarations.push(capability);
		if (version !== undefined && capability.version !== version)
			throw new Error("capability_version_changed");
		if (
			type !== "credential" &&
			(capability.status !== "registered" ||
				capability.evalStatus !== "passed" ||
				capability.evalReport?.passed !== true ||
				capability.evalReport.version !== capability.version ||
				capability.evalReport.capabilityId !== id ||
				capability.evalReport.type !== type)
		)
			throw new Error("capability_unregistered_or_untested");
		return capability;
	};
	const credential = (
		id: string | null | undefined,
		expectedVersion?: string | number,
	): Scope[] => {
		if (!id) throw new Error("missing_credential_dependency");
		const binding = db
			.select()
			.from(credentialBindings)
			.where(eq(credentialBindings.id, id))
			.get();
		if (!binding) throw new Error("missing_credential_dependency");
		credentials.add(id);
		versions[`credential:${id}`] = binding.version;
		snapshots.push({
			credential: {
				id,
				version: binding.version,
				scopes: binding.scopesJson,
				status: binding.status,
				rotationDueAt: binding.rotationDueAt,
			},
		});
		if (
			binding.status !== "active" ||
			binding.rotationDueAt === null ||
			binding.rotationDueAt <= now
		)
			throw new Error("credential_inactive_or_expired");
		if (expectedVersion !== undefined && expectedVersion !== binding.version)
			throw new Error("credential_version_changed");
		minExpiresAt = Math.min(minExpiresAt, binding.rotationDueAt);
		return ScopesSchema.parse(binding.scopesJson);
	};
	const evaluate = (
		capability: CapabilityRecord,
		grant: GrantRow,
	): CapabilityEffective => {
		trackGrant(grant);
		const result: CapabilityEffective = {
			type: capability.type,
			id: capability.id,
			version: capability.version,
			grantId: grant.id,
			agentId: grant.agentId,
			allowed: false,
			scopes: [],
			reasons: [],
			tools: [],
		};
		try {
			const agent = db
				.select({ id: agentClients.id, status: agentClients.status })
				.from(agentClients)
				.where(eq(agentClients.id, grant.agentId))
				.get();
			snapshots.push({ agent });
			if (!agent || agent.status !== "active")
				throw new Error("agent_inactive");
			const scope = intersectScopes(pack.scopes, capability.scopes, now);
			if (!scope.length) throw new Error("empty_or_inactive_declared_scopes");
			if (capability.type === "mcp") {
				const server = db
					.select({
						credentialId: mcpServers.credentialId,
						health: mcpServers.health,
					})
					.from(mcpServers)
					.where(eq(mcpServers.id, capability.id))
					.get();
				snapshots.push({ server });
				if (!server || server.health === "unavailable")
					throw new Error("mcp_unavailable");
				for (const declaration of capability.tools) {
					const requested = intersectScopes(scope, declaration.scopes, now);
					if (!requested.length) continue;
					const tool = db
						.select()
						.from(toolGrants)
						.where(
							and(
								eq(toolGrants.grantId, grant.id),
								eq(toolGrants.serverId, capability.id),
								eq(toolGrants.toolName, declaration.name),
							),
						)
						.get();
					snapshots.push({
						tool: tool
							? {
									id: tool.id,
									grantId: tool.grantId,
									serverId: tool.serverId,
									toolName: tool.toolName,
									...toolDTO(tool),
								}
							: null,
					});
					if (tool) {
						tools.add(tool.id);
						versions[`tool:${tool.id}`] = tool.version;
						minExpiresAt = Math.min(minExpiresAt, tool.expiresAt);
					}
					let credentialScope: Scope[] | undefined;
					let reasons: string[] = [];
					const required =
						capability.dependencies.credentialRequired ||
						declaration.dependencies.credentialRequired ||
						!!server.credentialId;
					try {
						if (required) credentialScope = credential(server.credentialId);
					} catch (error) {
						reasons = [reason(error)];
					}
					const effective = effectiveGrant({
						now,
						packScopes: requested,
						capabilityGrant: grantDTO(grant),
						toolRequired: true,
						credentialRequired: required,
						toolGrant: tool ? toolDTO(tool) : undefined,
						credentialScope,
						actionPolicy: pack.policy,
					});
					reasons.push(...effective.reasons);
					result.tools.push({
						name: declaration.name,
						toolGrantId: tool?.id ?? null,
						allowed: effective.allowed && !reasons.length,
						scopes: reasons.length ? [] : effective.scopes,
						reasons,
					});
				}
				result.scopes = uniqueScopes(
					result.tools.flatMap((tool) => tool.scopes),
				);
				result.reasons = [
					...new Set(result.tools.flatMap((tool) => tool.reasons)),
				];
				if (!result.tools.length) result.reasons.push("missing_declared_tool");
			} else {
				let toolGrant: ToolGrant | undefined;
				let credentialScope: Scope[] | undefined;
				if (capability.type === "credential")
					credentialScope = credential(capability.id, capability.version);
				if (
					capability.type === "skill" &&
					(capability.dependencies.toolRequired ||
						capability.dependencies.credentialRequired)
				) {
					const refs = capability.evalReport?.dependencyVersions;
					const dependencies = Array.isArray(refs) ? refs : [];
					if (capability.dependencies.toolRequired) {
						const servers = dependencies.filter(
							(ref) =>
								ref?.type === "mcp" &&
								typeof ref.id === "string" &&
								(typeof ref.version === "string" ||
									typeof ref.version === "number"),
						);
						if (!servers.length) throw new Error("unresolved_skill_dependency");
						const scopes: Scope[] = [];
						for (const dependency of servers) {
							const server = load("mcp", dependency.id, dependency.version);
							const parents = selected.filter(
								(parent) =>
									parent.agentId === grant.agentId &&
									parent.capabilityType === "mcp" &&
									parent.capabilityId === server.id,
							);
							if (parents.length !== 1)
								throw new Error("missing_dependency_parent_grant");
							const effective = evaluate(server, parents[0]!);
							if (!effective.allowed)
								throw new Error("required_tool_dependency_denied");
							scopes.push(...effective.scopes);
						}
						toolGrant = {
							mode: "allow",
							scopes: uniqueScopes(scopes),
							status: "active",
							expiresAt: minExpiresAt,
							version: 1,
						};
					}
					if (capability.dependencies.credentialRequired) {
						const bindings = dependencies.filter(
							(ref) =>
								ref?.type === "credential" &&
								typeof ref.id === "string" &&
								(typeof ref.version === "string" ||
									typeof ref.version === "number"),
						);
						if (!bindings.length)
							throw new Error("missing_credential_dependency");
						for (const binding of bindings) {
							const scopes = credential(binding.id, binding.version);
							credentialScope =
								credentialScope === undefined
									? scopes
									: intersectScopes(credentialScope, scopes, now);
						}
					}
				}
				const effective = effectiveGrant({
					now,
					packScopes: scope,
					capabilityGrant: grantDTO(grant),
					toolRequired: capability.dependencies.toolRequired,
					credentialRequired:
						capability.dependencies.credentialRequired ||
						capability.type === "credential",
					toolGrant,
					credentialScope,
					actionPolicy: pack.policy,
				});
				result.scopes = effective.scopes;
				result.reasons = effective.reasons;
			}
			result.allowed = result.scopes.length > 0 && result.reasons.length === 0;
		} catch (error) {
			result.reasons.push(reason(error));
			result.scopes = [];
		}
		return result;
	};
	const capabilities: CapabilityEffective[] = [];
	for (const ref of pack.capabilityRefs) {
		const matching = selected.filter(
			(grant) =>
				grant.capabilityType === ref.type && grant.capabilityId === ref.id,
		);
		if (agentId !== undefined && !matching.length) continue;
		try {
			const capability = load(ref.type, ref.id, ref.version);
			if (!matching.length) throw new Error("missing_capability_grant");
			for (const grant of matching)
				capabilities.push(evaluate(capability, grant));
		} catch (error) {
			capabilities.push({
				...ref,
				grantId: null,
				allowed: false,
				scopes: [],
				reasons: [reason(error)],
				tools: [],
			});
		}
	}
	const effectiveScopes = uniqueScopes(
		capabilities.flatMap((item) => (item.allowed ? item.scopes : [])),
	);
	const deniedReasons = [
		...new Set(capabilities.flatMap((item) => item.reasons)),
	];
	if (!capabilities.length || !effectiveScopes.length)
		deniedReasons.push("no_effective_permission");
	if (agentId === undefined && selected.length !== pack.grantIds.length)
		deniedReasons.push("missing_grant");
	const estimatedTokens =
		Math.ceil(
			canonical({
				task: pack.task,
				persona: pack.persona,
				scopes: pack.scopes,
				capabilities: declarations,
			}).length / 4,
		) +
		pack.capabilityRefs.length * 200;
	if (estimatedTokens > pack.tokenBudget)
		deniedReasons.push("token_budget_exceeded");
	if (
		row.status === "revoked" ||
		row.status === "expired" ||
		(row.status === "active" && packExpiry(row) <= now)
	)
		deniedReasons.push("pack_inactive_or_expired");
	const input = {
		taskId: pack.taskId,
		task: pack.task,
		persona: pack.persona,
		scopes: pack.scopes,
		capabilityRefs: pack.capabilityRefs,
		grantIds: pack.grantIds,
		policy: pack.policy,
		ttlSeconds: pack.ttlSeconds,
		tokenBudget: pack.tokenBudget,
		id: pack.id,
		revision: pack.revision,
	};
	const previewFingerprint = fingerprint({
		input,
		agentId: agentId ?? null,
		snapshots,
		effectiveScopes,
		deniedReasons,
		estimatedTokens,
	});
	const visibleGrantIds = selected.map((grant) => grant.id);
	const visibleRefs = pack.capabilityRefs.filter((ref) =>
		selected.some(
			(grant) =>
				grant.capabilityType === ref.type && grant.capabilityId === ref.id,
		),
	);
	return {
		pack:
			agentId === undefined
				? pack
				: { ...pack, grantIds: visibleGrantIds, capabilityRefs: visibleRefs },
		capabilities,
		effectiveScopes,
		deniedReasons: [...new Set(deniedReasons)],
		previewFingerprint,
		estimatedTokens,
		tokenBudget: pack.tokenBudget,
		allowed: deniedReasons.length === 0 && effectiveScopes.length > 0,
		grantIds: [...grants],
		toolGrantIds: [...tools],
		credentialRefs: [...credentials],
		dependencyVersions: versions,
		minExpiresAt,
	};
}
function reason(error: unknown): string {
	const codes = new Set([
		"capability_version_changed",
		"capability_unregistered_or_untested",
		"missing_credential_dependency",
		"credential_inactive_or_expired",
		"credential_version_changed",
		"agent_inactive",
		"empty_or_inactive_declared_scopes",
		"mcp_unavailable",
		"unresolved_skill_dependency",
		"missing_dependency_parent_grant",
		"required_tool_dependency_denied",
		"missing_capability_grant",
	]);
	return error instanceof Error && codes.has(error.message)
		? error.message
		: "invalid_or_unavailable_declaration";
}
export function activatedPreviewMatches(
	row: PackRow,
	summary: ReturnType<typeof evaluatePack>,
	agentId: string,
): boolean {
	const activation = row.policyJson.activation as
		| {
				previewFingerprint?: string;
				agentFingerprints?: Record<string, string>;
		  }
		| undefined;
	return (
		!!row.previewFingerprint &&
		row.previewFingerprint === activation?.previewFingerprint &&
		activation.agentFingerprints?.[agentId] === summary.previewFingerprint
	);
}

export class PackService {
	private readonly now: () => number;
	constructor(
		private readonly db: ServiceDatabase,
		options: { now?: () => number } = {},
	) {
		this.now = options.now ?? Date.now;
	}
	create(input: PackInput, actor: string): ContextPack {
		const now = serviceTime(this.now);
		const parsed = ContextPackSchema.safeParse({
			id: newId("pack", now),
			taskId: input.taskId ?? newId("task", now),
			task: input.task,
			persona: input.persona,
			scopes: input.scopes,
			capabilityRefs: input.capabilityRefs,
			grantIds: input.grantIds,
			policy: { allowedActions: input.allowedActions },
			ttlSeconds: input.ttlSeconds ?? 1800,
			tokenBudget: input.tokenBudget ?? 32000,
			revision: 1,
			status: "draft",
		});
		if (!parsed.success) throw new Error("Invalid pack input");
		const pack = parsed.data;
		if (
			new Set(pack.grantIds).size !== pack.grantIds.length ||
			new Set(pack.capabilityRefs.map((ref) => `${ref.type}:${ref.id}`))
				.size !== pack.capabilityRefs.length
		)
			throw new Error("Duplicate pack references");
		return this.db.transaction((tx) => {
			tx.insert(contextPacks)
				.values({
					id: pack.id,
					taskId: pack.taskId,
					task: pack.task,
					persona: pack.persona,
					scopesJson: pack.scopes,
					capabilityRefsJson: pack.capabilityRefs,
					grantIdsJson: pack.grantIds,
					policyJson: pack.policy,
					ttlSeconds: pack.ttlSeconds,
					tokenBudget: pack.tokenBudget,
					revision: 1,
					status: "draft",
					createdAt: now,
					updatedAt: now,
				})
				.run();
			new AuditService(tx, { now: () => now }).record({
				actor,
				kind: "writeback",
				result: "succeeded",
				ref: pack.id,
				policy: { operation: "pack.create" },
			});
			return pack;
		});
	}
	get(id: string): ContextPack {
		return packDTO(readPack(this.db, id));
	}
	list(): ContextPack[] {
		return this.db.select().from(contextPacks).all().map(packDTO);
	}
	preview(id: string, agentId?: string) {
		const now = serviceTime(this.now);
		return this.db.transaction((tx) => {
			const row = readPack(tx, id);
			const summary = evaluatePack(tx, row, now, agentId);
			if (agentId === undefined && ["draft", "preview"].includes(row.status)) {
				tx.update(contextPacks)
					.set({
						status: "preview",
						previewFingerprint: summary.previewFingerprint,
						updatedAt: now,
					})
					.where(eq(contextPacks.id, id))
					.run();
				summary.pack = {
					...summary.pack,
					status: "preview",
					previewFingerprint: summary.previewFingerprint,
				};
			}
			return summary;
		});
	}
	activate(id: string, expectedFingerprint: string, actor: string) {
		const now = serviceTime(this.now);
		return this.db.transaction((tx) => {
			const row = readPack(tx, id);
			if (
				row.status !== "preview" ||
				row.previewFingerprint !== expectedFingerprint
			)
				throw new Error("Pack requires matching preview");
			const summary = evaluatePack(tx, row, now);
			if (
				!summary.allowed ||
				summary.previewFingerprint !== expectedFingerprint
			)
				throw new Error("Pack authorization or preview changed");
			const agentFingerprints: Record<string, string> = {};
			for (const agentId of new Set(
				summary.capabilities.flatMap((cap) =>
					cap.agentId ? [cap.agentId] : [],
				),
			)) {
				const own = evaluatePack(tx, row, now, agentId);
				if (own.allowed) agentFingerprints[agentId] = own.previewFingerprint;
			}
			const updated = tx
				.update(contextPacks)
				.set({
					status: "active",
					policyJson: {
						...row.policyJson,
						activation: {
							activatedAt: now,
							previewFingerprint: expectedFingerprint,
							agentFingerprints,
						},
					},
					updatedAt: now,
				})
				.where(eq(contextPacks.id, id))
				.returning()
				.get();
			if (!updated) throw new Error("Pack activation failed");
			new AuditService(tx, { now: () => now }).record({
				actor,
				kind: "writeback",
				result: "succeeded",
				ref: id,
				policy: { operation: "pack.activate", revision: row.revision },
			});
			return { ...summary, pack: packDTO(updated) };
		});
	}
	revoke(id: string, actor: string): ContextPack {
		const now = serviceTime(this.now);
		return this.db.transaction((tx) => {
			readPack(tx, id);
			const row = tx
				.update(contextPacks)
				.set({ status: "revoked", updatedAt: now })
				.where(eq(contextPacks.id, id))
				.returning()
				.get();
			if (!row) throw new Error("Pack revocation failed");
			tx.update(runtimeLeases)
				.set({ status: "revoked", updatedAt: now })
				.where(
					and(
						eq(runtimeLeases.packId, id),
						inArray(runtimeLeases.status, ["issued", "active"]),
					),
				)
				.run();
			new AuditService(tx, { now: () => now }).record({
				actor,
				kind: "writeback",
				result: "succeeded",
				ref: id,
				policy: { operation: "pack.revoke" },
			});
			return packDTO(row);
		});
	}
}
