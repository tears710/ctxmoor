import {
	type ActivationKind,
	ActivationKindSchema,
	redact,
} from "@ctxmoor/core";
import { and, asc, desc, eq, gte, lte } from "drizzle-orm";
import { z } from "zod";
import type { DaemonDatabase } from "../db";
import { activationEvidence, auditEvents } from "../db/schema";
import { newId } from "./ids";

export type ServiceDatabase =
	| DaemonDatabase
	| Parameters<Parameters<DaemonDatabase["transaction"]>[0]>[0];
export type AuditInput = {
	actor: string;
	kind: ActivationKind;
	result: "allowed" | "denied" | "succeeded" | "failed" | "unknown";
	ref?: string;
	traceId?: string;
	taskId?: string;
	packId?: string;
	leaseId?: string;
	requestId?: string;
	policy?: Record<string, unknown>;
	authorization?: Record<string, unknown>;
};
export type AuditFilter = {
	traceId?: string;
	taskId?: string;
	packId?: string;
	actor?: string;
	kind?: ActivationKind;
	result?: AuditInput["result"];
	from?: number;
	to?: number;
	limit?: number;
};
const InputSchema = z
	.object({
		actor: z.string().trim().min(1).max(256),
		kind: ActivationKindSchema,
		result: z.enum(["allowed", "denied", "succeeded", "failed", "unknown"]),
		ref: z.string().optional(),
		traceId: z.string().min(1).optional(),
		taskId: z.string().min(1).optional(),
		packId: z.string().min(1).optional(),
		leaseId: z.string().min(1).optional(),
		requestId: z.string().min(1).optional(),
		policy: z.record(z.string(), z.unknown()).optional(),
		authorization: z.record(z.string(), z.unknown()).optional(),
	})
	.strict();
const metadataKeys = new Set([
	"operation",
	"action",
	"code",
	"reason",
	"reasons",
	"kind",
	"ref",
	"id",
	"type",
	"name",
	"taskId",
	"packId",
	"leaseId",
	"requestId",
	"agentId",
	"capabilityId",
	"capabilityType",
	"grantId",
	"toolGrantId",
	"version",
	"revision",
	"packRevision",
	"status",
	"mode",
	"expiresAt",
	"allowed",
	"passed",
	"ownerRequired",
	"old",
	"new",
	"scopeCount",
	"tools",
	"grantIds",
	"toolGrantIds",
	"credentialRefs",
	"dependencyVersions",
	"scopes",
	"resourceType",
	"resourceIds",
	"actions",
	"from",
	"to",
	"allowedActions",
	"count",
	"result",
	"traceId",
]);
const secretKey =
	/token|secret|password|passwd|cookie|authorization|api.?key|private.?key|credential.?value/i;

export function safeIdentifier(value: unknown): string | null {
	if (
		typeof value !== "string" ||
		!value.length ||
		value.length > 256 ||
		/[\s\p{Cc}]/u.test(value)
	)
		return null;
	if (
		redact(value) !== value ||
		/ctxmcp_live_|-----BEGIN|https?:\/\/|[=]/i.test(value)
	)
		return null;
	return value;
}
export function safeMetadata(
	value: Record<string, unknown>,
	depth = 0,
): Record<string, unknown> {
	if (depth > 8) return {};
	const clean: Record<string, unknown> = {};
	for (const [key, child] of Object.entries(value)) {
		if (secretKey.test(key) || !metadataKeys.has(key)) continue;
		if (
			typeof child === "boolean" ||
			(typeof child === "number" && Number.isFinite(child)) ||
			child === null
		)
			clean[key] = child;
		else if (typeof child === "string") {
			const text = safeIdentifier(child);
			if (text !== null) clean[key] = text;
		} else if (Array.isArray(child))
			clean[key] = child.slice(0, 1000).flatMap<unknown>((item) => {
				if (typeof item === "string") {
					const text = safeIdentifier(item);
					return text === null ? [] : [text];
				}
				if (typeof item === "number" && Number.isFinite(item)) return [item];
				if (item && typeof item === "object" && !Array.isArray(item))
					return [safeMetadata(item, depth + 1)];
				return [];
			});
		else if (child && typeof child === "object")
			clean[key] = safeMetadata(child as Record<string, unknown>, depth + 1);
	}
	return clean;
}
export function serviceTime(now: () => number): number {
	const at = now();
	if (!Number.isSafeInteger(at) || at < 0)
		throw new Error("Invalid service clock");
	return at;
}
function dto(row: typeof auditEvents.$inferSelect) {
	const policy = safeMetadata(row.policyJson);
	return {
		id: row.id,
		actor: safeIdentifier(row.actor) ?? "redacted",
		traceId: row.traceId,
		requestId: safeIdentifier(row.requestId),
		result: row.result,
		occurredAt: row.occurredAt,
		evidenceRef: safeIdentifier(row.evidenceRef),
		kind: ActivationKindSchema.safeParse(policy.kind).data ?? null,
		policy,
		authorization: safeMetadata(row.authorizationSnapshotJson),
	};
}

export class AuditService {
	private readonly now: () => number;
	constructor(
		private readonly db: ServiceDatabase,
		options: { now?: () => number } = {},
	) {
		this.now = options.now ?? Date.now;
	}
	record(input: AuditInput): {
		traceId: string;
		eventId: string;
		evidenceId?: string;
	} {
		const parsed = InputSchema.safeParse(input);
		if (!parsed.success) throw new Error("Invalid audit input");
		const at = serviceTime(this.now);
		const traceId =
			input.traceId === undefined
				? newId("trace", at)
				: safeIdentifier(input.traceId);
		if (!traceId) throw new Error("Invalid trace identifier");
		const taskId = safeIdentifier(input.taskId);
		const packId = safeIdentifier(input.packId);
		try {
			return this.db.transaction((tx) => {
				const eventId = newId("audit", at);
				const evidenceId = taskId && packId ? newId("evidence", at) : undefined;
				if (evidenceId)
					tx.insert(activationEvidence)
						.values({
							id: evidenceId,
							taskId: taskId!,
							packId: packId!,
							traceId,
							leaseId: safeIdentifier(input.leaseId),
							kind: input.kind,
							ref: safeIdentifier(input.ref),
							result: input.result,
							occurredAt: at,
							createdAt: at,
							updatedAt: at,
						})
						.run();
				tx.insert(auditEvents)
					.values({
						id: eventId,
						actor: safeIdentifier(input.actor) ?? "redacted",
						traceId,
						requestId: safeIdentifier(input.requestId),
						evidenceRef: evidenceId ?? null,
						result: input.result,
						policyJson: {
							...safeMetadata(input.policy ?? {}),
							kind: input.kind,
							...(taskId ? { taskId } : {}),
							...(packId ? { packId } : {}),
							...(safeIdentifier(input.leaseId)
								? { leaseId: input.leaseId }
								: {}),
							...(safeIdentifier(input.ref) ? { ref: input.ref } : {}),
						},
						authorizationSnapshotJson: safeMetadata(input.authorization ?? {}),
						occurredAt: at,
						createdAt: at,
						updatedAt: at,
					})
					.run();
				return { traceId, eventId, ...(evidenceId ? { evidenceId } : {}) };
			});
		} catch {
			throw new Error("Audit write failed; operation refused");
		}
	}
	query(filter: AuditFilter = {}) {
		if (
			filter.limit !== undefined &&
			(!Number.isInteger(filter.limit) || filter.limit < 1)
		)
			throw new Error("Invalid audit limit");
		const rows = this.db
			.select()
			.from(auditEvents)
			.where(
				and(
					filter.traceId === undefined
						? undefined
						: eq(auditEvents.traceId, filter.traceId),
					filter.actor === undefined
						? undefined
						: eq(auditEvents.actor, filter.actor),
					filter.result === undefined
						? undefined
						: eq(auditEvents.result, filter.result),
					filter.from === undefined
						? undefined
						: gte(auditEvents.occurredAt, filter.from),
					filter.to === undefined
						? undefined
						: lte(auditEvents.occurredAt, filter.to),
				),
			)
			.orderBy(desc(auditEvents.occurredAt), desc(auditEvents.id))
			.all();
		return rows
			.map(dto)
			.filter(
				(event) =>
					(filter.kind === undefined || event.kind === filter.kind) &&
					(filter.taskId === undefined ||
						event.policy.taskId === filter.taskId) &&
					(filter.packId === undefined ||
						event.policy.packId === filter.packId),
			)
			.slice(0, Math.min(filter.limit ?? 100, 1000));
	}
	replay(traceId: string) {
		const audits = this.db
			.select()
			.from(auditEvents)
			.where(eq(auditEvents.traceId, traceId))
			.orderBy(asc(auditEvents.occurredAt), asc(auditEvents.id))
			.all();
		const evidence = this.db
			.select()
			.from(activationEvidence)
			.where(eq(activationEvidence.traceId, traceId))
			.all();
		return [
			...audits.map((row) => ({ ...dto(row), source: "audit" as const })),
			...evidence.map((row) => ({
				id: row.id,
				traceId: row.traceId,
				source: "evidence" as const,
				kind: row.kind,
				result: row.result,
				occurredAt: row.occurredAt,
				taskId: row.taskId,
				packId: row.packId,
				leaseId: safeIdentifier(row.leaseId),
				ref: safeIdentifier(row.ref),
			})),
		].sort(
			(a, b) =>
				a.occurredAt - b.occurredAt ||
				(a.source === b.source
					? a.id.localeCompare(b.id)
					: a.source === "evidence"
						? -1
						: 1),
		);
	}
	stats() {
		const byKind: Record<ActivationKind, number> = {
			load: 0,
			cite: 0,
			call: 0,
			deny: 0,
			writeback: 0,
		};
		const tasks = new Set<string>();
		const kindTasks: Record<ActivationKind, Set<string>> = {
			load: new Set(),
			cite: new Set(),
			call: new Set(),
			deny: new Set(),
			writeback: new Set(),
		};
		const linked = new Set<string>();
		for (const row of this.db.select().from(auditEvents).all()) {
			const kind = ActivationKindSchema.safeParse(row.policyJson.kind);
			if (kind.success) byKind[kind.data]++;
			const taskId = safeIdentifier(row.policyJson.taskId);
			if (taskId) {
				tasks.add(taskId);
				if (kind.success) kindTasks[kind.data].add(taskId);
			}
			if (row.evidenceRef && kind.success) linked.add(row.evidenceRef);
		}
		for (const row of this.db.select().from(activationEvidence).all()) {
			tasks.add(row.taskId);
			kindTasks[row.kind].add(row.taskId);
			if (!linked.has(row.id)) byKind[row.kind]++;
		}
		const tasksByKind = {
			load: kindTasks.load.size,
			cite: kindTasks.cite.size,
			call: kindTasks.call.size,
			deny: kindTasks.deny.size,
			writeback: kindTasks.writeback.size,
		};
		return { taskCount: tasks.size, byKind, tasksByKind };
	}
}
