import { createHash } from "node:crypto";
import {
	type CapabilityType,
	CapabilityTypeSchema,
	classifyAction,
	type GrantMode,
	GrantModeSchema,
	narrowScopes,
	redact,
	type Scope,
	ScopesSchema,
} from "@ctxmoor/core";
import { eq } from "drizzle-orm";
import { z } from "zod";
import type { DaemonDatabase } from "../db";
import {
	actionRequests,
	agentClients,
	agentGrants,
	ownerBindings,
} from "../db/schema";
import { AuditService } from "./audit";
import { GrantService, type ToolGrantInput } from "./grants";
import { newId } from "./ids";
import { canonical, intersectScopes } from "./packs";
import { getCapability } from "./registry";

const InputSchema = z
	.object({
		agentId: z.string().min(1),
		capabilityType: CapabilityTypeSchema,
		capabilityId: z.string().min(1),
		mode: GrantModeSchema,
		scopes: ScopesSchema.nonempty(),
		expiresAt: z.number().int().positive(),
		reason: z
			.string()
			.trim()
			.min(1)
			.max(1000)
			.refine((value) => redact(value) === value)
			.optional(),
		idempotencyKey: z.string().min(1).max(128).optional(),
	})
	.strict();
export type ActionInput = z.infer<typeof InputSchema>;
type Row = typeof actionRequests.$inferSelect;
export type ActionDTO = {
	id: string;
	agentId: string;
	actionType: string;
	target: string;
	policyVersion: number;
	idempotencyKey: string;
	capabilityType: CapabilityType;
	capabilityId: string;
	mode: GrantMode;
	scopes: Scope[];
	expiresAt: number;
	payloadHash: string;
	reason: string | null;
	riskLevel: Row["riskLevel"];
	status: Row["status"];
	decidedBy: string | null;
	decidedAt: number | null;
	result: Record<string, unknown> | null;
};

function payload(row: Row): Omit<ActionInput, "idempotencyKey"> {
	return InputSchema.omit({ idempotencyKey: true }).parse({
		agentId: row.agentId,
		capabilityType: row.payloadJson.capabilityType,
		capabilityId: row.target,
		mode: row.payloadJson.mode,
		scopes: row.scopesJson,
		expiresAt: row.expiresAt,
		...(row.payloadJson.reason === undefined
			? {}
			: { reason: row.payloadJson.reason }),
	});
}
function digest(value: unknown): string {
	return createHash("sha256").update(canonical(value)).digest("hex");
}
function owner(database: DaemonDatabase, userId: string): void {
	const binding = database
		.select()
		.from(ownerBindings)
		.where(eq(ownerBindings.id, "owner"))
		.get();
	if (binding?.userId !== userId)
		throw new Error("Owner authorization required");
}
function dto(row: Row, now: number): ActionDTO {
	const value = payload(row);
	return {
		id: row.id,
		agentId: row.agentId,
		actionType: row.actionType,
		target: row.target,
		policyVersion: row.policyVersion,
		idempotencyKey: row.idempotencyKey,
		capabilityType: value.capabilityType,
		capabilityId: row.target,
		mode: value.mode,
		scopes: row.scopesJson,
		expiresAt: row.expiresAt,
		payloadHash: row.payloadHash,
		reason: value.reason ?? null,
		riskLevel: row.riskLevel,
		status:
			row.expiresAt <= now &&
			["requested", "awaiting_approval", "ready"].includes(row.status)
				? "expired"
				: row.status,
		decidedBy: row.decidedBy,
		decidedAt: row.decidedAt,
		result: row.resultJson,
	};
}

export class ActionService {
	private readonly now: () => number;
	constructor(
		private readonly database: DaemonDatabase,
		options: { now?: () => number } = {},
	) {
		this.now = options.now ?? Date.now;
	}
	get(id: string): ActionDTO {
		const row = this.database
			.select()
			.from(actionRequests)
			.where(eq(actionRequests.id, id))
			.get();
		if (!row) throw new Error("Action request not found");
		return dto(row, this.now());
	}
	list(): ActionDTO[] {
		return this.database
			.select()
			.from(actionRequests)
			.all()
			.map((row) => dto(row, this.now()));
	}
	create(input: ActionInput, actor: string): ActionDTO {
		const parsed = InputSchema.parse(input);
		const { idempotencyKey, ...request } = parsed;
		const now = this.now();
		if (request.expiresAt <= now || request.expiresAt > now + 86400_000)
			throw new Error("Action expiry must be within 24 hours");
		const agent = this.database
			.select()
			.from(agentClients)
			.where(eq(agentClients.id, request.agentId))
			.get();
		if (agent?.status !== "active") throw new Error("Agent is inactive");
		const capability = getCapability(
			this.database,
			request.capabilityType,
			request.capabilityId,
		);
		narrowScopes(capability.scopes, request.scopes);
		const hash = digest(request);
		const key = `${request.agentId}:${idempotencyKey ?? newId("request", now)}`;
		return this.database.transaction((tx) => {
			const existing = tx
				.select()
				.from(actionRequests)
				.where(eq(actionRequests.idempotencyKey, key))
				.get();
			if (existing) {
				if (existing.payloadHash !== hash)
					throw new Error("Idempotency key is bound to different content");
				return dto(existing, now);
			}
			const risk = classifyAction({
				external: false,
				reversible: true,
				systemWrite: true,
				sensitive:
					request.capabilityType === "credential" ||
					request.scopes.some((scope) =>
						scope.actions.some((action) =>
							["write", "delete", "send"].includes(action),
						),
					),
			});
			const row = tx
				.insert(actionRequests)
				.values({
					id: newId("action", now),
					agentId: request.agentId,
					actionType: "capability.request",
					target: request.capabilityId,
					payloadJson: {
						capabilityType: request.capabilityType,
						mode: request.mode,
						...(request.reason ? { reason: request.reason } : {}),
					},
					payloadHash: hash,
					scopesJson: request.scopes,
					policyVersion: 1,
					riskLevel: risk,
					status: "awaiting_approval",
					expiresAt: request.expiresAt,
					idempotencyKey: key,
					createdAt: now,
					updatedAt: now,
				})
				.returning()
				.get();
			if (!row) throw new Error("Action request creation failed");
			new AuditService(tx, { now: () => now }).record({
				actor,
				kind: "writeback",
				result: "succeeded",
				requestId: row.id,
				ref: row.id,
				policy: {
					operation: "action.create",
					agentId: row.agentId,
					capabilityId: row.target,
				},
			});
			return dto(row, now);
		});
	}
	decide(
		id: string,
		decision: "approved" | "rejected",
		expectedHash: string,
		userId: string,
	): ActionDTO {
		owner(this.database, userId);
		const now = this.now();
		return this.database.transaction((tx) => {
			const row = tx
				.select()
				.from(actionRequests)
				.where(eq(actionRequests.id, id))
				.get();
			if (
				!row ||
				row.payloadHash !== expectedHash ||
				digest(payload(row)) !== row.payloadHash
			)
				throw new Error("Action content changed");
			if (row.status === "succeeded" && decision === "approved")
				return dto(row, now);
			if (row.status === "rejected" && decision === "rejected")
				return dto(row, now);
			if (row.status !== "awaiting_approval" || row.expiresAt <= now)
				throw new Error("Action request is no longer awaiting approval");
			let result: Record<string, unknown> | null = null;
			if (decision === "approved") {
				const request = payload(row);
				const capability = getCapability(
					tx,
					request.capabilityType,
					request.capabilityId,
				);
				const tools: ToolGrantInput[] =
					capability.type === "mcp"
						? capability.tools.flatMap((tool) => {
								const scopes = intersectScopes(
									request.scopes,
									tool.scopes,
									now,
								);
								return scopes.length
									? [
											{
												serverId: capability.id,
												toolName: tool.name,
												mode: request.mode,
												scopes,
												expiresAt: request.expiresAt,
											},
										]
									: [];
							})
						: [];
				const grant = new GrantService(tx, { now: () => now }).upsert(
					{
						agentId: request.agentId,
						capabilityType: request.capabilityType,
						capabilityId: request.capabilityId,
						mode: request.mode,
						scopes: request.scopes,
						expiresAt: request.expiresAt,
						toolGrants: tools,
						confirmExpansion: true,
					},
					userId,
				);
				result = { grantId: grant.id, version: grant.version };
			}
			const updated = tx
				.update(actionRequests)
				.set({
					status: decision === "approved" ? "succeeded" : "rejected",
					decidedBy: userId,
					decidedAt: now,
					resultJson: result,
					updatedAt: now,
				})
				.where(eq(actionRequests.id, id))
				.returning()
				.get();
			if (!updated) throw new Error("Action decision failed");
			const evidence = new AuditService(tx, { now: () => now }).record({
				actor: userId,
				kind: "writeback",
				result: decision === "approved" ? "succeeded" : "denied",
				requestId: id,
				ref: id,
				policy: {
					operation: "action.decide",
					status: decision,
					...(result ?? {}),
				},
			});
			if (result) {
				result = { ...result, traceId: evidence.traceId };
				tx.update(actionRequests)
					.set({ resultJson: result })
					.where(eq(actionRequests.id, id))
					.run();
			}
			return dto({ ...updated, resultJson: result }, now);
		});
	}
	revoke(id: string, userId: string): ActionDTO {
		owner(this.database, userId);
		const now = this.now();
		return this.database.transaction((tx) => {
			const row = tx
				.select()
				.from(actionRequests)
				.where(eq(actionRequests.id, id))
				.get();
			if (!row) throw new Error("Action request not found");
			const grantId = row.resultJson?.grantId;
			if (typeof grantId === "string") {
				const grant = tx
					.select()
					.from(agentGrants)
					.where(eq(agentGrants.id, grantId))
					.get();
				if (grant && grant.version === row.resultJson?.version)
					new GrantService(tx, { now: () => now }).revoke(grantId, userId);
			}
			const updated = tx
				.update(actionRequests)
				.set({ status: "revoked", updatedAt: now })
				.where(eq(actionRequests.id, id))
				.returning()
				.get();
			if (!updated) throw new Error("Action revocation failed");
			new AuditService(tx, { now: () => now }).record({
				actor: userId,
				kind: "writeback",
				result: "succeeded",
				requestId: id,
				policy: { operation: "action.revoke" },
			});
			return dto(updated, now);
		});
	}
}
