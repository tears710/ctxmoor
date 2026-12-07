import type {
	CapabilityStatus,
	CapabilityType,
	EvalStatus,
	McpHealth,
	Scope,
} from "@ctxmoor/core";
import { and, eq } from "drizzle-orm";
import type { DaemonDatabase } from "../db/client";
import { parseArray, parseObject, parseStringArray } from "../db/json";
import {
	credentialBindings,
	mcpServers,
	skillPacks,
	sourceConnections,
} from "../db/schema";
import { DomainError } from "../errors";
import { createId } from "../ids";

/** Provenance of one merged registration: which client/path contributed it. */
export interface CapabilityOrigin {
	client: string | null;
	sourcePath: string | null;
	hash: string | null;
	at: number;
}

function parseOrigins(text: string): CapabilityOrigin[] {
	return parseArray(text).flatMap((entry) => {
		if (entry === null || typeof entry !== "object") {
			return [];
		}
		const row = entry as Record<string, unknown>;
		return [
			{
				client: typeof row.client === "string" ? row.client : null,
				sourcePath: typeof row.sourcePath === "string" ? row.sourcePath : null,
				hash: typeof row.hash === "string" ? row.hash : null,
				at: typeof row.at === "number" ? row.at : 0,
			},
		];
	});
}

function appendOrigin(
	origins: CapabilityOrigin[],
	origin: CapabilityOrigin,
): CapabilityOrigin[] {
	const duplicate = origins.some(
		(item) =>
			item.client === origin.client &&
			item.sourcePath === origin.sourcePath &&
			item.hash === origin.hash,
	);
	return duplicate ? origins : [...origins, origin];
}

export interface CapabilityView {
	id: string;
	type: CapabilityType;
	name: string;
	version: string;
	status: CapabilityStatus;
	evalStatus: EvalStatus | null;
	health: McpHealth | null;
	scopes: Scope[] | null;
	sourcePath: string | null;
}

export interface GrantableCapability {
	id: string;
	type: CapabilityType;
	/** Declared scope ceiling, or null when the capability declares none. */
	ceiling: Scope[] | null;
}

export interface RegisterSkillInput {
	name: string;
	version: string;
	sourcePath: string;
	manifest: Record<string, unknown>;
	compatibleAgents: string[];
	evalStatus?: EvalStatus;
}

export interface RegisterMcpInput {
	name: string;
	version: string;
	transport: "stdio" | "http";
	endpoint?: string | null;
	command?: Record<string, unknown> | null;
	tools: Array<{ name: string; description?: string; scopes?: Scope[] }>;
	credentialId?: string | null;
	ownerAgentId?: string | null;
}

type SkillRow = typeof skillPacks.$inferSelect;
type McpRow = typeof mcpServers.$inferSelect;
type CredentialRow = typeof credentialBindings.$inferSelect;

function declaredSkillScopes(row: SkillRow): Scope[] | null {
	const manifest = parseObject(row.manifestJson);
	const scopes = manifest.scopes;
	if (!Array.isArray(scopes)) {
		return null;
	}
	return scopes.filter((item): item is string => typeof item === "string");
}

function declaredMcpScopes(row: McpRow): Scope[] | null {
	const tools = parseArray(row.toolsJson);
	const collected = new Set<string>();
	for (const tool of tools) {
		if (tool === null || typeof tool !== "object") {
			continue;
		}
		const scopes = (tool as { scopes?: unknown }).scopes;
		if (!Array.isArray(scopes)) {
			continue;
		}
		for (const scope of scopes) {
			if (typeof scope === "string") {
				collected.add(scope);
			}
		}
	}
	return collected.size > 0 ? [...collected] : null;
}

function skillView(row: SkillRow): CapabilityView {
	return {
		id: row.id,
		type: "skill",
		name: row.name,
		version: row.version,
		status: row.status,
		evalStatus: row.evalStatus,
		health: null,
		scopes: declaredSkillScopes(row),
		sourcePath: row.sourcePath,
	};
}

function mcpView(row: McpRow): CapabilityView {
	return {
		id: row.id,
		type: "mcp",
		name: row.name,
		version: row.version,
		status: row.status,
		evalStatus: null,
		health: row.health,
		scopes: declaredMcpScopes(row),
		sourcePath: null,
	};
}

function credentialView(row: CredentialRow): CapabilityView {
	return {
		id: row.id,
		type: "credential",
		name: row.provider,
		version: "1",
		status: row.status === "active" ? "active" : "deprecated",
		evalStatus: null,
		health: null,
		scopes: parseStringArray(row.scopesJson) as Scope[],
		sourcePath: null,
	};
}

export function listCapabilities(db: DaemonDatabase): CapabilityView[] {
	return [
		...db.select().from(skillPacks).all().map(skillView),
		...db.select().from(mcpServers).all().map(mcpView),
		...db.select().from(credentialBindings).all().map(credentialView),
	];
}

/**
 * Registration is the precondition for authorization (spec §6.3): missing,
 * deprecated, unevaluated or unhealthy capabilities cannot be granted.
 */
export function assertGrantable(
	db: DaemonDatabase,
	type: CapabilityType,
	id: string,
): GrantableCapability {
	if (type === "skill") {
		const row = db.select().from(skillPacks).where(eq(skillPacks.id, id)).get();
		if (!row) {
			throw new DomainError("CAPABILITY_NOT_REGISTERED");
		}
		if (row.status === "deprecated") {
			throw new DomainError("CAPABILITY_DEPRECATED");
		}
		if (row.evalStatus !== "passed") {
			throw new DomainError("CAPABILITY_NOT_EVALUATED");
		}
		return { id, type, ceiling: declaredSkillScopes(row) };
	}
	if (type === "mcp") {
		const row = db.select().from(mcpServers).where(eq(mcpServers.id, id)).get();
		if (!row) {
			throw new DomainError("CAPABILITY_NOT_REGISTERED");
		}
		if (row.status === "deprecated") {
			throw new DomainError("CAPABILITY_DEPRECATED");
		}
		if (row.health === "unhealthy") {
			throw new DomainError("CAPABILITY_UNHEALTHY");
		}
		return { id, type, ceiling: declaredMcpScopes(row) };
	}
	if (type === "source") {
		const row = db
			.select()
			.from(sourceConnections)
			.where(eq(sourceConnections.id, id))
			.get();
		if (!row) {
			throw new DomainError("SOURCE_NOT_FOUND");
		}
		if (row.status === "paused") {
			throw new DomainError("SOURCE_PAUSED");
		}
		if (row.status === "error") {
			throw new DomainError("SOURCE_SYNC_FAILED");
		}
		return {
			id,
			type,
			ceiling: parseStringArray(row.scopesJson) as Scope[],
		};
	}
	const row = db
		.select()
		.from(credentialBindings)
		.where(eq(credentialBindings.id, id))
		.get();
	if (!row) {
		throw new DomainError("CAPABILITY_NOT_REGISTERED");
	}
	if (row.status === "revoked") {
		throw new DomainError("CREDENTIAL_REVOKED");
	}
	return {
		id,
		type,
		ceiling: parseStringArray(row.scopesJson) as Scope[],
	};
}

export function getMcpTools(
	db: DaemonDatabase,
	id: string,
): Array<{ name: string; scopes: Scope[] }> {
	const row = db.select().from(mcpServers).where(eq(mcpServers.id, id)).get();
	if (!row) {
		throw new DomainError("CAPABILITY_NOT_REGISTERED");
	}
	return parseArray(row.toolsJson).flatMap((tool) => {
		if (tool === null || typeof tool !== "object") {
			return [];
		}
		const name = (tool as { name?: unknown }).name;
		if (typeof name !== "string") {
			return [];
		}
		const scopes = (tool as { scopes?: unknown }).scopes;
		return [
			{
				name,
				scopes: Array.isArray(scopes)
					? scopes.filter((scope): scope is string => typeof scope === "string")
					: [],
			},
		];
	});
}

export function registerSkill(
	db: DaemonDatabase,
	input: RegisterSkillInput,
): CapabilityView {
	const timestamp = Date.now();
	const existing = db
		.select()
		.from(skillPacks)
		.where(
			and(
				eq(skillPacks.name, input.name),
				eq(skillPacks.version, input.version),
			),
		)
		.get();
	if (existing) {
		const oldManifest = parseObject(existing.manifestJson);
		const oldHash =
			typeof oldManifest.configHash === "string"
				? oldManifest.configHash
				: null;
		const newHash =
			typeof input.manifest.configHash === "string"
				? input.manifest.configHash
				: null;
		// Same name AND same content: merge provenance instead of duplicating.
		if (oldHash !== null && oldHash === newHash) {
			const compatible = [
				...new Set([
					...parseStringArray(existing.compatibleAgentsJson),
					...input.compatibleAgents,
				]),
			];
			const origins = appendOrigin(parseOrigins(existing.originsJson), {
				client: input.compatibleAgents[0] ?? null,
				sourcePath: input.sourcePath,
				hash: newHash,
				at: timestamp,
			});
			db.update(skillPacks)
				.set({
					compatibleAgentsJson: JSON.stringify(compatible),
					originsJson: JSON.stringify(origins),
					updatedAt: timestamp,
				})
				.where(eq(skillPacks.id, existing.id))
				.run();
			const merged = db
				.select()
				.from(skillPacks)
				.where(eq(skillPacks.id, existing.id))
				.get();
			if (!merged) {
				throw new DomainError("CAPABILITY_NOT_REGISTERED");
			}
			return skillView(merged);
		}
		throw new DomainError("CAPABILITY_EXISTS");
	}
	const id = createId("skill");
	db.insert(skillPacks)
		.values({
			id,
			name: input.name,
			version: input.version,
			sourcePath: input.sourcePath,
			manifestJson: JSON.stringify(input.manifest),
			originsJson: JSON.stringify([
				{
					client: input.compatibleAgents[0] ?? null,
					sourcePath: input.sourcePath,
					hash:
						typeof input.manifest.configHash === "string"
							? input.manifest.configHash
							: null,
					at: timestamp,
				},
			]),
			compatibleAgentsJson: JSON.stringify(input.compatibleAgents),
			evalStatus: input.evalStatus ?? "untested",
			status: "active",
			createdAt: timestamp,
			updatedAt: timestamp,
		})
		.run();
	const row = db.select().from(skillPacks).where(eq(skillPacks.id, id)).get();
	if (!row) {
		throw new DomainError("CAPABILITY_NOT_REGISTERED");
	}
	return skillView(row);
}

export function registerMcp(
	db: DaemonDatabase,
	input: RegisterMcpInput,
): CapabilityView {
	const timestamp = Date.now();
	const existing = db
		.select()
		.from(mcpServers)
		.where(
			and(
				eq(mcpServers.name, input.name),
				eq(mcpServers.version, input.version),
			),
		)
		.get();
	if (existing) {
		const oldCommand = existing.commandJson
			? parseObject(existing.commandJson)
			: {};
		const sameDefinition =
			existing.transport === input.transport &&
			(existing.endpoint ?? null) === (input.endpoint ?? null) &&
			JSON.stringify(oldCommand) === JSON.stringify(input.command ?? {});
		// Same name AND same definition: merge provenance, keep one registry row.
		if (sameDefinition) {
			const origins = appendOrigin(parseOrigins(existing.originsJson), {
				client: input.ownerAgentId ?? null,
				sourcePath: input.endpoint ?? null,
				hash: null,
				at: timestamp,
			});
			db.update(mcpServers)
				.set({ originsJson: JSON.stringify(origins), updatedAt: timestamp })
				.where(eq(mcpServers.id, existing.id))
				.run();
			const merged = db
				.select()
				.from(mcpServers)
				.where(eq(mcpServers.id, existing.id))
				.get();
			if (!merged) {
				throw new DomainError("CAPABILITY_NOT_REGISTERED");
			}
			return mcpView(merged);
		}
		throw new DomainError("CAPABILITY_EXISTS");
	}
	const id = createId("mcp");
	db.insert(mcpServers)
		.values({
			id,
			name: input.name,
			version: input.version,
			transport: input.transport,
			endpoint: input.endpoint ?? null,
			commandJson: input.command ? JSON.stringify(input.command) : null,
			originsJson: JSON.stringify([
				{
					client: input.ownerAgentId ?? null,
					sourcePath: input.endpoint ?? null,
					hash: null,
					at: timestamp,
				},
			]),
			toolsJson: JSON.stringify(input.tools),
			health: "unknown",
			credentialId: input.credentialId ?? null,
			ownerAgentId: input.ownerAgentId ?? null,
			status: "active",
			createdAt: timestamp,
			updatedAt: timestamp,
		})
		.run();
	const row = db.select().from(mcpServers).where(eq(mcpServers.id, id)).get();
	if (!row) {
		throw new DomainError("CAPABILITY_NOT_REGISTERED");
	}
	return mcpView(row);
}

export function evaluateCapability(
	db: DaemonDatabase,
	type: "skill" | "mcp",
	id: string,
	passed: boolean,
): CapabilityView {
	if (type === "skill") {
		const result = db
			.update(skillPacks)
			.set({ evalStatus: passed ? "passed" : "failed", updatedAt: Date.now() })
			.where(eq(skillPacks.id, id))
			.run();
		if (result.changes === 0) {
			throw new DomainError("CAPABILITY_NOT_REGISTERED");
		}
		const row = db.select().from(skillPacks).where(eq(skillPacks.id, id)).get();
		if (!row) {
			throw new DomainError("CAPABILITY_NOT_REGISTERED");
		}
		return skillView(row);
	}
	const result = db
		.update(mcpServers)
		.set({
			health: passed ? "healthy" : "unhealthy",
			updatedAt: Date.now(),
		})
		.where(eq(mcpServers.id, id))
		.run();
	if (result.changes === 0) {
		throw new DomainError("CAPABILITY_NOT_REGISTERED");
	}
	const row = db.select().from(mcpServers).where(eq(mcpServers.id, id)).get();
	if (!row) {
		throw new DomainError("CAPABILITY_NOT_REGISTERED");
	}
	return mcpView(row);
}

function setCapabilityStatus(
	db: DaemonDatabase,
	type: CapabilityType,
	id: string,
	status: "active" | "paused" | "deprecated",
): CapabilityView {
	const timestamp = Date.now();
	if (type === "skill") {
		const result = db
			.update(skillPacks)
			.set({ status, updatedAt: timestamp })
			.where(eq(skillPacks.id, id))
			.run();
		if (result.changes === 0) {
			throw new DomainError("CAPABILITY_NOT_REGISTERED");
		}
		const row = db.select().from(skillPacks).where(eq(skillPacks.id, id)).get();
		if (!row) {
			throw new DomainError("CAPABILITY_NOT_REGISTERED");
		}
		return skillView(row);
	}
	if (type === "mcp") {
		const result = db
			.update(mcpServers)
			.set({ status, updatedAt: timestamp })
			.where(eq(mcpServers.id, id))
			.run();
		if (result.changes === 0) {
			throw new DomainError("CAPABILITY_NOT_REGISTERED");
		}
		const row = db.select().from(mcpServers).where(eq(mcpServers.id, id)).get();
		if (!row) {
			throw new DomainError("CAPABILITY_NOT_REGISTERED");
		}
		return mcpView(row);
	}
	throw new DomainError("INVALID_INPUT");
}

export function deprecateCapability(
	db: DaemonDatabase,
	type: CapabilityType,
	id: string,
): CapabilityView {
	return setCapabilityStatus(db, type, id, "deprecated");
}

export function activateCapability(
	db: DaemonDatabase,
	type: CapabilityType,
	id: string,
): CapabilityView {
	return setCapabilityStatus(db, type, id, "active");
}
