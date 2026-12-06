import {
	type CapabilityType,
	diffScopes,
	type GrantMode,
	type GrantStatus,
	type MatrixState,
	narrowScopes,
	type Scope,
	toMatrixState,
} from "@ctxmoor/core";
import { and, eq } from "drizzle-orm";
import type { DaemonDatabase } from "../db/client";
import { parseStringArray } from "../db/json";
import { agentClients, agentGrants, toolGrants } from "../db/schema";
import { DomainError } from "../errors";
import { createId } from "../ids";
import {
	assertGrantable,
	type CapabilityView,
	getMcpTools,
	listCapabilities,
} from "./capability-registry";

export interface ToolGrantInput {
	serverId: string;
	toolName: string;
	mode: GrantMode;
	scopes: Scope[];
	expiresAt?: number | null;
}

export interface UpsertGrantInput {
	agentId: string;
	capabilityType: CapabilityType;
	capabilityId: string;
	mode: GrantMode;
	scopes: Scope[];
	expiresAt?: number | null;
	toolGrants?: ToolGrantInput[];
}

export interface SafeToolGrant {
	id: string;
	grantId: string;
	serverId: string;
	toolName: string;
	mode: GrantMode;
	scopes: Scope[];
	expiresAt: number | null;
}

export interface SafeGrant {
	id: string;
	agentId: string;
	capabilityType: CapabilityType;
	capabilityId: string;
	mode: GrantMode;
	scopes: Scope[];
	expiresAt: number | null;
	status: GrantStatus;
	version: number;
	toolGrants: SafeToolGrant[];
}

export interface MatrixAgent {
	id: string;
	name: string;
	kind: string;
	status: string;
}

export interface MatrixCell {
	agentId: string;
	capabilityType: CapabilityType;
	capabilityId: string;
	state: MatrixState;
	mode: GrantMode | null;
	grantId: string | null;
	scopes: Scope[];
	expiresAt: number | null;
}

export interface GrantMatrix {
	agents: MatrixAgent[];
	capabilities: CapabilityView[];
	cells: MatrixCell[];
}

export interface GrantDiffResult {
	grantId: string | null;
	current: Scope[];
	proposed: Scope[];
	added: Scope[];
	removed: Scope[];
	widened: Scope[];
	unchanged: Scope[];
	exceedsCeiling: boolean;
}

export interface MatrixFilter {
	agentIds?: string[];
	capabilityType?: CapabilityType;
}

type GrantRow = typeof agentGrants.$inferSelect;
type ToolGrantRow = typeof toolGrants.$inferSelect;

function unique(scopes: Scope[]): Scope[] {
	return [...new Set(scopes)];
}

function ensureAgent(db: DaemonDatabase, agentId: string): void {
	const row = db
		.select({ id: agentClients.id })
		.from(agentClients)
		.where(eq(agentClients.id, agentId))
		.get();
	if (!row) {
		throw new DomainError("AGENT_NOT_FOUND");
	}
}

function findOpenGrant(
	db: DaemonDatabase,
	input: Pick<UpsertGrantInput, "agentId" | "capabilityType" | "capabilityId">,
): GrantRow | undefined {
	return db
		.select()
		.from(agentGrants)
		.where(
			and(
				eq(agentGrants.agentId, input.agentId),
				eq(agentGrants.capabilityType, input.capabilityType),
				eq(agentGrants.capabilityId, input.capabilityId),
			),
		)
		.all()
		.find((row) => row.status === "active" || row.status === "pending");
}

function toSafeToolGrant(row: ToolGrantRow): SafeToolGrant {
	return {
		id: row.id,
		grantId: row.grantId,
		serverId: row.serverId,
		toolName: row.toolName,
		mode: row.mode,
		scopes: parseStringArray(row.scopesJson) as Scope[],
		expiresAt: row.expiresAt,
	};
}

function toSafeGrant(db: DaemonDatabase, row: GrantRow): SafeGrant {
	return {
		id: row.id,
		agentId: row.agentId,
		capabilityType: row.capabilityType,
		capabilityId: row.capabilityId,
		mode: row.mode,
		scopes: parseStringArray(row.scopesJson) as Scope[],
		expiresAt: row.expiresAt,
		status: row.status,
		version: row.version,
		toolGrants: db
			.select()
			.from(toolGrants)
			.where(eq(toolGrants.grantId, row.id))
			.all()
			.map(toSafeToolGrant),
	};
}

/**
 * Creates or updates a grant. Enforces registration/eval gating, capability
 * scope ceilings, and narrowing against the existing grant (spec §5, §6.2).
 */
export function upsertGrant(
	db: DaemonDatabase,
	input: UpsertGrantInput,
): SafeGrant {
	ensureAgent(db, input.agentId);
	const grantable = assertGrantable(
		db,
		input.capabilityType,
		input.capabilityId,
	);
	const scopes = unique(input.scopes);
	const expiresAt = input.expiresAt ?? null;

	if (input.mode !== "deny") {
		if (scopes.length === 0) {
			throw new DomainError("INVALID_INPUT");
		}
		if (grantable.ceiling && grantable.ceiling.length > 0) {
			try {
				narrowScopes(grantable.ceiling, scopes);
			} catch {
				throw new DomainError("SCOPE_WIDENED");
			}
		}
	}

	const existing = findOpenGrant(db, input);
	if (
		existing &&
		input.mode !== "deny" &&
		existing.mode !== "deny" &&
		parseStringArray(existing.scopesJson).length > 0
	) {
		try {
			narrowScopes(parseStringArray(existing.scopesJson) as Scope[], scopes);
		} catch {
			throw new DomainError("SCOPE_WIDENED");
		}
	}

	const toolInputs = input.toolGrants ?? [];
	if (toolInputs.length > 0) {
		if (input.capabilityType !== "mcp") {
			throw new DomainError("INVALID_INPUT");
		}
		const declaredTools = getMcpTools(db, input.capabilityId);
		for (const tool of toolInputs) {
			if (
				tool.serverId !== input.capabilityId ||
				!declaredTools.some((entry) => entry.name === tool.toolName)
			) {
				throw new DomainError("TOOL_NOT_FOUND");
			}
			if (tool.mode !== "deny") {
				try {
					narrowScopes(scopes, tool.scopes);
				} catch {
					throw new DomainError("TOOL_GRANT_WIDENED");
				}
			}
		}
	}

	const timestamp = Date.now();
	const storedScopes = input.mode === "deny" ? [] : scopes;
	let grantId: string;
	if (existing) {
		grantId = existing.id;
		db.update(agentGrants)
			.set({
				mode: input.mode,
				scopesJson: JSON.stringify(storedScopes),
				expiresAt,
				status: "active",
				version: existing.version + 1,
				updatedAt: timestamp,
			})
			.where(eq(agentGrants.id, grantId))
			.run();
	} else {
		grantId = createId("grant");
		db.insert(agentGrants)
			.values({
				id: grantId,
				agentId: input.agentId,
				capabilityType: input.capabilityType,
				capabilityId: input.capabilityId,
				mode: input.mode,
				scopesJson: JSON.stringify(storedScopes),
				expiresAt,
				status: "active",
				version: 1,
				createdAt: timestamp,
				updatedAt: timestamp,
			})
			.run();
	}

	db.delete(toolGrants).where(eq(toolGrants.grantId, grantId)).run();
	if (input.mode !== "deny") {
		for (const tool of toolInputs) {
			db.insert(toolGrants)
				.values({
					id: createId("toolgrant"),
					grantId,
					serverId: tool.serverId,
					toolName: tool.toolName,
					mode: tool.mode,
					scopesJson: JSON.stringify(tool.scopes),
					expiresAt: tool.expiresAt ?? null,
					createdAt: timestamp,
					updatedAt: timestamp,
				})
				.run();
		}
	}

	return getGrant(db, grantId);
}

export function getGrant(db: DaemonDatabase, id: string): SafeGrant {
	const row = db.select().from(agentGrants).where(eq(agentGrants.id, id)).get();
	if (!row) {
		throw new DomainError("GRANT_NOT_FOUND");
	}
	return toSafeGrant(db, row);
}

/** Revocation flips status and bumps version; effective checks are read-time. */
export function revokeGrant(db: DaemonDatabase, id: string): SafeGrant {
	const row = db.select().from(agentGrants).where(eq(agentGrants.id, id)).get();
	if (!row) {
		throw new DomainError("GRANT_NOT_FOUND");
	}
	db.update(agentGrants)
		.set({
			status: "revoked",
			version: row.version + 1,
			updatedAt: Date.now(),
		})
		.where(eq(agentGrants.id, id))
		.run();
	return getGrant(db, id);
}

/** Agent × capability matrix in four states: allow / readonly / draft / none. */
export function grantMatrix(
	db: DaemonDatabase,
	filter: MatrixFilter = {},
	now: number = Date.now(),
): GrantMatrix {
	const agents = db
		.select()
		.from(agentClients)
		.all()
		.filter((row) => !filter.agentIds || filter.agentIds.includes(row.id))
		.map((row) => ({
			id: row.id,
			name: row.name,
			kind: row.kind,
			status: row.status,
		}));
	const capabilities = listCapabilities(db).filter(
		(capability) =>
			!filter.capabilityType || capability.type === filter.capabilityType,
	);
	const grants = db.select().from(agentGrants).all();
	const openByKey = new Map<string, GrantRow>();
	for (const grant of grants) {
		if (grant.status !== "active" && grant.status !== "pending") {
			continue;
		}
		openByKey.set(
			`${grant.agentId}|${grant.capabilityType}|${grant.capabilityId}`,
			grant,
		);
	}

	const cells: MatrixCell[] = [];
	for (const agent of agents) {
		for (const capability of capabilities) {
			const grant =
				openByKey.get(`${agent.id}|${capability.type}|${capability.id}`) ??
				null;
			const expired = grant?.expiresAt != null && grant.expiresAt <= now;
			cells.push({
				agentId: agent.id,
				capabilityType: capability.type,
				capabilityId: capability.id,
				state: toMatrixState(grant?.mode ?? null, expired),
				mode: grant?.mode ?? null,
				grantId: grant?.id ?? null,
				scopes: grant ? (parseStringArray(grant.scopesJson) as Scope[]) : [],
				expiresAt: grant?.expiresAt ?? null,
			});
		}
	}
	return { agents, capabilities, cells };
}

/** Minimal authorization diff for onboarding (spec §6.2 `grants.diff`). */
export function diffGrant(
	db: DaemonDatabase,
	input: Pick<
		UpsertGrantInput,
		"agentId" | "capabilityType" | "capabilityId" | "scopes"
	>,
): GrantDiffResult {
	const existing = findOpenGrant(db, input);
	const current = existing
		? (parseStringArray(existing.scopesJson) as Scope[])
		: [];
	const diff = diffScopes(current, unique(input.scopes));
	const grantable = existing
		? null
		: safeCeiling(db, input.capabilityType, input.capabilityId);
	const exceedsCeiling = grantable
		? diffScopes(grantable, unique(input.scopes)).widened.length > 0
		: false;
	return {
		grantId: existing?.id ?? null,
		current,
		proposed: unique(input.scopes),
		added: diff.added,
		removed: diff.removed,
		widened: diff.widened,
		unchanged: diff.unchanged,
		exceedsCeiling,
	};
}

function safeCeiling(
	db: DaemonDatabase,
	type: CapabilityType,
	id: string,
): Scope[] | null {
	try {
		return assertGrantable(db, type, id).ceiling;
	} catch {
		return null;
	}
}
