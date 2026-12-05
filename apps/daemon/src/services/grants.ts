import {
	type CapabilityType,
	CapabilityTypeSchema,
	type Grant,
	type GrantMode,
	GrantModeSchema,
	narrowScopes,
	redact,
	type Scope,
	type ScopeAction,
	ScopesSchema,
} from "@ctxmoor/core";
import { and, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import type { DaemonDatabase } from "../db";
import {
	agentClients,
	agentGrants,
	auditEvents,
	credentialBindings,
	mcpServers,
	ownerBindings,
	runtimeLeases,
	skillPacks,
	toolGrants,
} from "../db/schema";
import { newId } from "./ids";
import { type CapabilityRecord, getCapability } from "./registry";

export type ToolGrantInput = {
	serverId: string;
	toolName: string;
	mode: GrantMode;
	scopes: Scope[];
	expiresAt: number;
};
export type UpsertInput = {
	agentId: string;
	capabilityType: CapabilityType;
	capabilityId: string;
	mode: GrantMode;
	scopes: Scope[];
	expiresAt: number;
	toolGrants?: ToolGrantInput[];
	confirmExpansion?: boolean;
};
export type ToolGrantDTO = ToolGrantInput & {
	id: string;
	grantId: string;
	status: "active" | "revoked";
	version: number;
};
export type GrantDTO = Grant & { toolGrants: ToolGrantDTO[] };
export type GrantDiff = {
	old: GrantDTO | null;
	new: Omit<UpsertInput, "confirmExpansion">;
	expansion: {
		mode: boolean;
		scopes: boolean;
		expiresAt: boolean;
		tools: boolean;
		reactivation: boolean;
	};
	requiresConfirmation: boolean;
};

type GrantRow = typeof agentGrants.$inferSelect;
type ToolRow = typeof toolGrants.$inferSelect;
type Transaction = Parameters<Parameters<DaemonDatabase["transaction"]>[0]>[0];
type DB = DaemonDatabase | Transaction;
const Text = z
	.string()
	.min(1)
	.max(4096)
	.refine((value) => value.trim() === value && !/\p{Cc}/u.test(value));
const ToolInputSchema = z
	.object({
		serverId: Text,
		toolName: Text,
		mode: GrantModeSchema,
		scopes: ScopesSchema,
		expiresAt: z.number().int().nonnegative(),
	})
	.strict();
const InputSchema = z
	.object({
		agentId: Text,
		capabilityType: CapabilityTypeSchema,
		capabilityId: Text,
		mode: GrantModeSchema.default("deny"),
		scopes: ScopesSchema,
		expiresAt: z.number().int().nonnegative(),
		toolGrants: z.array(ToolInputSchema).optional(),
		confirmExpansion: z.boolean().optional(),
	})
	.strict();
const rank: Record<GrantMode, number> = {
	deny: 0,
	readonly: 1,
	draft: 2,
	allow: 3,
};
const actions: Record<GrantMode, ScopeAction[]> = {
	deny: [],
	readonly: ["read"],
	draft: ["read", "draft", "request"],
	allow: ["read", "draft", "request", "write", "delete", "send"],
};
class GrantError extends Error {}
function fail(message: string): never {
	throw new GrantError(message);
}
function subset(parent: Scope[], child: Scope[]): boolean {
	try {
		narrowScopes(parent, child);
		return true;
	} catch {
		return false;
	}
}
function visible(scopes: Scope[], mode: GrantMode): Scope[] {
	return scopes.flatMap((scope) => {
		const allowed = scope.actions.filter((action) =>
			actions[mode].includes(action),
		);
		return allowed.length ? [{ ...scope, actions: allowed }] : [];
	});
}
function toolDTO(row: ToolRow): ToolGrantDTO {
	return {
		id: row.id,
		grantId: row.grantId,
		serverId: row.serverId,
		toolName: row.toolName,
		version: row.version,
		status: row.status,
		mode: row.mode,
		scopes: row.scopesJson,
		expiresAt: row.expiresAt,
	};
}
function grantDTO(db: DB, row: GrantRow): GrantDTO {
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
		toolGrants: db
			.select()
			.from(toolGrants)
			.where(eq(toolGrants.grantId, row.id))
			.all()
			.map(toolDTO),
	};
}
function requireOwner(db: DB, actor: string): void {
	const owner = db
		.select({ userId: ownerBindings.userId })
		.from(ownerBindings)
		.where(eq(ownerBindings.id, "owner"))
		.get();
	if (typeof actor !== "string" || !actor.trim() || owner?.userId !== actor)
		fail("Owner authorization required");
}
function evaluated(
	db: DB,
	type: CapabilityType,
	id: string,
	now: number,
): CapabilityRecord {
	let capability: CapabilityRecord;
	try {
		capability = getCapability(db, type, id);
	} catch {
		return fail("Capability unavailable");
	}
	if (type === "credential") {
		const row = db
			.select()
			.from(credentialBindings)
			.where(eq(credentialBindings.id, id))
			.get();
		if (
			!row ||
			row.status !== "active" ||
			row.rotationDueAt === null ||
			row.rotationDueAt <= now
		)
			fail("Credential unavailable");
	} else if (
		capability.status !== "registered" ||
		capability.evalStatus !== "passed" ||
		capability.evalReport?.passed !== true ||
		capability.evalReport.version !== capability.version ||
		capability.evalReport.capabilityId !== id ||
		capability.evalReport.type !== type
	) {
		fail("Capability must be registered and evaluated");
	}
	return capability;
}
function toolFits(
	parent: Pick<UpsertInput, "mode" | "scopes" | "expiresAt">,
	tool: ToolGrantInput,
): boolean {
	return (
		rank[tool.mode] <= rank[parent.mode] &&
		tool.expiresAt <= parent.expiresAt &&
		subset(parent.scopes, tool.scopes) &&
		subset(visible(parent.scopes, parent.mode), visible(tool.scopes, tool.mode))
	);
}
function invalidate(
	tx: Transaction,
	grantId: string,
	tools: string[],
	now: number,
): void {
	const ids = tx
		.select()
		.from(runtimeLeases)
		.where(inArray(runtimeLeases.status, ["issued", "active"]))
		.all()
		.filter(
			(lease) =>
				lease.grantIdsJson.includes(grantId) ||
				lease.toolGrantIdsJson.some((id) => tools.includes(id)) ||
				[
					grantId,
					`grant:${grantId}`,
					...tools,
					...tools.map((id) => `tool:${id}`),
				].some((key) => Object.hasOwn(lease.dependencyVersionsJson, key)),
		)
		.map((lease) => lease.id);
	if (ids.length)
		tx.update(runtimeLeases)
			.set({ status: "revoked", updatedAt: now })
			.where(inArray(runtimeLeases.id, ids))
			.run();
}
function metadata(grant: GrantDTO | null) {
	return grant
		? {
				id: grant.id,
				mode: grant.mode,
				version: grant.version,
				status: grant.status,
				expiresAt: grant.expiresAt,
				scopeCount: grant.scopes.length,
				tools: grant.toolGrants.map((tool) => ({
					id: tool.id,
					mode: tool.mode,
					version: tool.version,
					status: tool.status,
					expiresAt: tool.expiresAt,
					scopeCount: tool.scopes.length,
				})),
			}
		: null;
}
function audit(
	tx: Transaction,
	action: string,
	actor: string,
	old: GrantDTO | null,
	next: GrantDTO,
	now: number,
	expansion?: GrantDiff["expansion"],
): void {
	tx.insert(auditEvents)
		.values({
			id: newId("audit", now),
			actor,
			traceId: newId("trace", now),
			result: "succeeded",
			policyJson: { action, version: 1, ownerRequired: true },
			authorizationSnapshotJson: {
				old: metadata(old),
				new: metadata(next),
				scopeChange: {
					narrowed:
						!!old &&
						subset(old.scopes, next.scopes) &&
						!subset(next.scopes, old.scopes),
					expanded: !!old && !subset(old.scopes, next.scopes),
				},
				...(expansion ? { expansion } : {}),
			},
			occurredAt: now,
			createdAt: now,
			updatedAt: now,
		})
		.run();
}

export class GrantService {
	#db: DB;
	#now: () => number;
	constructor(db: DB, options: { now?: () => number } = {}) {
		this.#db = db;
		this.#now = options.now ?? Date.now;
	}
	#time(): number {
		const now = this.#now();
		if (!Number.isSafeInteger(now) || now < 0)
			fail("Grant service unavailable");
		return now;
	}
	get(id: string): GrantDTO {
		const row = this.#db
			.select()
			.from(agentGrants)
			.where(eq(agentGrants.id, id))
			.get();
		if (!row) fail("Grant not found");
		return grantDTO(this.#db, row);
	}
	list(agentId?: string): GrantDTO[] {
		const query = this.#db.select().from(agentGrants);
		return (
			agentId === undefined
				? query.all()
				: query.where(eq(agentGrants.agentId, agentId)).all()
		).map((row) => grantDTO(this.#db, row));
	}
	matrix() {
		const agents = this.#db
			.select({
				id: agentClients.id,
				kind: agentClients.kind,
				name: agentClients.name,
				status: agentClients.status,
			})
			.from(agentClients)
			.all();
		const refs = [
			...this.#db
				.select({ id: skillPacks.id })
				.from(skillPacks)
				.all()
				.map((row) => ({ id: row.id, type: "skill" as const })),
			...this.#db
				.select({ id: mcpServers.id })
				.from(mcpServers)
				.all()
				.map((row) => ({ id: row.id, type: "mcp" as const })),
			...this.#db
				.select({ id: credentialBindings.id })
				.from(credentialBindings)
				.all()
				.map((row) => ({ id: row.id, type: "credential" as const })),
		];
		const capabilities = refs.map((ref) => {
			try {
				const record = getCapability(this.#db, ref.type, ref.id);
				return {
					id: record.id,
					type: record.type,
					name: redact(record.name),
					version: record.version,
					status: record.status,
					evalStatus: record.evalStatus,
				};
			} catch {
				return {
					...ref,
					name: "Unavailable capability",
					version: null,
					status: "unavailable",
					evalStatus: null,
				};
			}
		});
		const grants = this.list();
		const cells = agents.flatMap((agent) =>
			capabilities.map((capability) => {
				const grant = grants.find(
					(item) =>
						item.agentId === agent.id &&
						item.capabilityType === capability.type &&
						item.capabilityId === capability.id,
				);
				return {
					agentId: agent.id,
					capabilityType: capability.type,
					capabilityId: capability.id,
					grantId: grant?.id ?? null,
					mode:
						grant && grant.status === "active" && grant.expiresAt > this.#time()
							? grant.mode
							: ("deny" as GrantMode),
					status: grant?.status ?? null,
					scopes: grant?.scopes ?? [],
					expiresAt: grant?.expiresAt ?? null,
					version: grant?.version ?? null,
					toolGrants: grant?.toolGrants ?? [],
				};
			}),
		);
		return { agents, capabilities, cells };
	}
	#plan(db: DB, input: UpsertInput, now: number): GrantDiff {
		const parsed = InputSchema.safeParse(input);
		if (!parsed.success) fail("Invalid grant input");
		const next = parsed.data;
		if (!Number.isSafeInteger(next.expiresAt) || next.expiresAt <= now)
			fail("Grant expiry must be in the future");
		const agent = db
			.select({ status: agentClients.status })
			.from(agentClients)
			.where(eq(agentClients.id, next.agentId))
			.get();
		if (!agent) fail("Agent not found");
		if (agent.status !== "active") fail("Agent is inactive");
		const capability = evaluated(
			db,
			next.capabilityType,
			next.capabilityId,
			now,
		);
		if (!subset(capability.scopes, next.scopes))
			fail("Scopes exceed authorization ceiling");
		if (next.mode !== "deny" && !visible(next.scopes, next.mode).length)
			fail("Grant requires visible scopes");
		const credentialIds: string[] = [];
		if (next.capabilityType === "credential")
			credentialIds.push(next.capabilityId);
		if (capability.dependencies.credentialRequired) {
			const server =
				next.capabilityType === "mcp"
					? db
							.select()
							.from(mcpServers)
							.where(eq(mcpServers.id, next.capabilityId))
							.get()
					: undefined;
			const refs = capability.evalReport?.dependencyVersions;
			if (server?.credentialId) credentialIds.push(server.credentialId);
			else if (Array.isArray(refs))
				for (const ref of refs)
					if (ref?.type === "credential" && typeof ref.id === "string")
						credentialIds.push(ref.id);
			if (!credentialIds.length) fail("Required credential unavailable");
		}
		for (const id of new Set(credentialIds)) {
			const credential = evaluated(db, "credential", id, now);
			const row = db
				.select()
				.from(credentialBindings)
				.where(eq(credentialBindings.id, id))
				.get()!;
			if (
				!subset(credential.scopes, next.scopes) ||
				next.expiresAt > row.rotationDueAt!
			)
				fail("Grant exceeds credential scope or expiry");
		}
		if (
			next.capabilityType === "skill" &&
			capability.dependencies.toolRequired
		) {
			const refs = capability.evalReport?.dependencyVersions;
			const servers = Array.isArray(refs)
				? refs.filter(
						(ref) => ref?.type === "mcp" && typeof ref.id === "string",
					)
				: [];
			if (
				!servers.length ||
				!servers.some((ref) =>
					subset(evaluated(db, "mcp", ref.id, now).scopes, next.scopes),
				)
			)
				fail("Required tool capability unavailable");
		}
		const rows = db
			.select()
			.from(agentGrants)
			.where(
				and(
					eq(agentGrants.agentId, next.agentId),
					eq(agentGrants.capabilityType, next.capabilityType),
					eq(agentGrants.capabilityId, next.capabilityId),
				),
			)
			.all();
		if (rows.length > 1) fail("Conflicting grant records");
		const old = rows[0] ? grantDTO(db, rows[0]) : null;
		const desired =
			next.toolGrants ??
			(
				old?.toolGrants.filter(
					(tool) =>
						tool.status === "active" &&
						tool.expiresAt > now &&
						toolFits(next, tool),
				) ?? []
			).map(({ serverId, toolName, mode, scopes, expiresAt }) => ({
				serverId,
				toolName,
				mode,
				scopes,
				expiresAt,
			}));
		if (desired.length && next.capabilityType !== "mcp")
			fail("Tool grants require an MCP parent");
		const names = new Set<string>();
		for (const tool of desired) {
			if (tool.serverId !== next.capabilityId || names.has(tool.toolName))
				fail("Invalid MCP server or duplicate tool");
			names.add(tool.toolName);
			const declaration = capability.tools.find(
				(item) => item.name === tool.toolName,
			);
			if (
				!declaration ||
				!Number.isSafeInteger(tool.expiresAt) ||
				tool.expiresAt <= now ||
				!toolFits(next, tool) ||
				!subset(declaration.scopes, tool.scopes)
			)
				fail("Tool grant exceeds parent or declaration");
		}
		const expansion = {
			mode: !!old && rank[next.mode] > rank[old.mode],
			scopes: !!old && !subset(old.scopes, next.scopes),
			expiresAt: !!old && next.expiresAt > old.expiresAt,
			reactivation:
				!!old &&
				(old.status === "revoked" || old.expiresAt <= now) &&
				next.mode !== "deny",
			tools:
				!!old &&
				desired.some((tool) => {
					const previous = old.toolGrants.find(
						(item) =>
							item.serverId === tool.serverId &&
							item.toolName === tool.toolName &&
							item.status === "active",
					);
					return !previous
						? tool.mode !== "deny"
						: rank[tool.mode] > rank[previous.mode] ||
								!subset(previous.scopes, tool.scopes) ||
								tool.expiresAt > previous.expiresAt;
				}),
		};
		return {
			old,
			new: {
				agentId: next.agentId,
				capabilityType: next.capabilityType,
				capabilityId: next.capabilityId,
				mode: next.mode,
				scopes: next.scopes,
				expiresAt: next.expiresAt,
				toolGrants: desired,
			},
			expansion,
			requiresConfirmation: Object.values(expansion).some(Boolean),
		};
	}
	diff(input: UpsertInput): GrantDiff {
		return this.#plan(this.#db, input, this.#time());
	}
	upsert(input: UpsertInput, actorUserId: string): GrantDTO {
		try {
			return this.#db.transaction(
				(tx) => {
					requireOwner(tx, actorUserId);
					const now = this.#time();
					const plan = this.#plan(tx, input, now);
					if (plan.requiresConfirmation && input.confirmExpansion !== true)
						fail("Expansion requires owner confirmation");
					const next = plan.new;
					const version = (plan.old?.version ?? 0) + 1;
					if (!Number.isSafeInteger(version)) fail("Grant version exhausted");
					const id = plan.old?.id ?? newId("grant", now);
					const values = {
						agentId: next.agentId,
						capabilityType: next.capabilityType,
						capabilityId: next.capabilityId,
						mode: next.mode,
						scopesJson: next.scopes,
						expiresAt: next.expiresAt,
						status: "active" as const,
						version,
						updatedAt: now,
					};
					const row = plan.old
						? tx
								.update(agentGrants)
								.set(values)
								.where(eq(agentGrants.id, id))
								.returning()
								.get()
						: tx
								.insert(agentGrants)
								.values({ ...values, id, createdAt: now })
								.returning()
								.get();
					if (!row) fail("Grant update failed");
					const previous = tx
						.select()
						.from(toolGrants)
						.where(eq(toolGrants.grantId, id))
						.all();
					for (const tool of next.toolGrants ?? []) {
						const old = previous.find(
							(item) =>
								item.serverId === tool.serverId &&
								item.toolName === tool.toolName,
						);
						const toolVersion = (old?.version ?? 0) + 1;
						if (!Number.isSafeInteger(toolVersion))
							fail("Tool version exhausted");
						const values = {
							grantId: id,
							serverId: tool.serverId,
							toolName: tool.toolName,
							mode: tool.mode,
							scopesJson: tool.scopes,
							expiresAt: tool.expiresAt,
							status: "active" as const,
							version: toolVersion,
							updatedAt: now,
						};
						if (old)
							tx.update(toolGrants)
								.set(values)
								.where(eq(toolGrants.id, old.id))
								.run();
						else
							tx.insert(toolGrants)
								.values({
									...values,
									id: newId("toolgrant", now),
									createdAt: now,
								})
								.run();
					}
					for (const tool of previous)
						if (
							tool.status === "active" &&
							!next.toolGrants?.some(
								(item) =>
									item.serverId === tool.serverId &&
									item.toolName === tool.toolName,
							)
						) {
							if (!Number.isSafeInteger(tool.version + 1))
								fail("Tool version exhausted");
							tx.update(toolGrants)
								.set({
									status: "revoked",
									version: tool.version + 1,
									updatedAt: now,
								})
								.where(eq(toolGrants.id, tool.id))
								.run();
						}
					const result = grantDTO(tx, row);
					invalidate(
						tx,
						id,
						result.toolGrants.map((tool) => tool.id),
						now,
					);
					audit(
						tx,
						"grant.upsert",
						actorUserId,
						plan.old,
						result,
						now,
						plan.expansion,
					);
					return result;
				},
				{ behavior: "immediate" },
			);
		} catch (error) {
			if (error instanceof GrantError) throw error;
			throw new Error("Grant update failed");
		}
	}
	revoke(id: string, actorUserId: string): GrantDTO {
		try {
			return this.#db.transaction(
				(tx) => {
					requireOwner(tx, actorUserId);
					const row = tx
						.select()
						.from(agentGrants)
						.where(eq(agentGrants.id, id))
						.get();
					if (!row) fail("Grant not found");
					const old = grantDTO(tx, row);
					const now = this.#time();
					if (!Number.isSafeInteger(row.version + 1))
						fail("Grant version exhausted");
					const updated =
						row.status === "revoked"
							? row
							: tx
									.update(agentGrants)
									.set({
										status: "revoked",
										version: row.version + 1,
										updatedAt: now,
									})
									.where(eq(agentGrants.id, id))
									.returning()
									.get();
					if (!updated) fail("Grant revocation failed");
					for (const tool of old.toolGrants)
						if (tool.status === "active") {
							if (!Number.isSafeInteger(tool.version + 1))
								fail("Tool version exhausted");
							tx.update(toolGrants)
								.set({
									status: "revoked",
									version: tool.version + 1,
									updatedAt: now,
								})
								.where(eq(toolGrants.id, tool.id))
								.run();
						}
					invalidate(
						tx,
						id,
						old.toolGrants.map((tool) => tool.id),
						now,
					);
					const result = grantDTO(tx, updated);
					audit(tx, "grant.revoke", actorUserId, old, result, now);
					return result;
				},
				{ behavior: "immediate" },
			);
		} catch (error) {
			if (error instanceof GrantError) throw error;
			throw new Error("Grant revocation failed");
		}
	}
}
