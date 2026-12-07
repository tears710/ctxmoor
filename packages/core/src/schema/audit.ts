import { z } from "zod";
import {
	idSchema,
	jsonObjectSchema,
	nullableTimestampMsSchema,
	timestampMsSchema,
	traceIdSchema,
} from "./common";

export const riskLevelSchema = z.enum(["g1", "g2", "g3"]);
export type RiskLevel = z.infer<typeof riskLevelSchema>;

export const evidenceKindSchema = z.enum([
	"load",
	"cite",
	"call",
	"deny",
	"writeback",
]);
export type EvidenceKind = z.infer<typeof evidenceKindSchema>;

export const evidenceResultSchema = z.enum(["ok", "denied", "error"]);
export type EvidenceResult = z.infer<typeof evidenceResultSchema>;

/** `activation_evidence`: append-only, denials are evidence too. */
export const activationEvidenceSchema = z.object({
	id: idSchema,
	traceId: traceIdSchema,
	packId: idSchema.nullable(),
	leaseId: idSchema.nullable(),
	kind: evidenceKindSchema,
	ref: z.string().nullable(),
	result: evidenceResultSchema,
	occurredAt: timestampMsSchema,
});

export const actionStatusSchema = z.enum([
	"pending",
	"approved",
	"denied",
	"executing",
	"executed",
	"failed",
	"unknown",
	"cancelled",
]);
export type ActionStatus = z.infer<typeof actionStatusSchema>;

/** `action_requests`: risk level is computed by policy, never by the agent. */
export const actionRequestSchema = z.object({
	id: idSchema,
	agentId: idSchema,
	actionType: z.string().min(1),
	target: z.string().nullable(),
	payload: jsonObjectSchema,
	riskLevel: riskLevelSchema,
	status: actionStatusSchema,
	decidedBy: z.string().nullable(),
	decidedAt: nullableTimestampMsSchema,
	receipt: jsonObjectSchema.nullable().optional(),
	executedAt: nullableTimestampMsSchema.optional(),
	executionError: z.string().nullable().optional(),
});

/** `audit_events`: append-only, never updated. */
export const auditEventSchema = z.object({
	id: idSchema,
	requestId: idSchema.nullable(),
	actor: z.string().min(1),
	policy: jsonObjectSchema,
	evidenceRef: z.string().nullable(),
	result: z.string().min(1),
	traceId: traceIdSchema,
	occurredAt: timestampMsSchema,
});

export type ActivationEvidence = z.infer<typeof activationEvidenceSchema>;
export type ActionRequest = z.infer<typeof actionRequestSchema>;
export type AuditEvent = z.infer<typeof auditEventSchema>;
