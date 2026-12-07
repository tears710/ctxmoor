import { z } from "zod";
import {
	idSchema,
	jsonObjectSchema,
	nullableTimestampMsSchema,
	timestampMsSchema,
} from "./common";

export const agentKindSchema = z.enum(["qoder", "claude_code", "codex"]);
export type AgentKind = z.infer<typeof agentKindSchema>;

export const agentStatusSchema = z.enum(["active", "paused"]);
export type AgentStatus = z.infer<typeof agentStatusSchema>;

export const scanStatusSchema = z.enum(["running", "succeeded", "failed"]);
export type ScanStatus = z.infer<typeof scanStatusSchema>;

/** `scan_runs`: evidence of one local scan. */
export const scanRunSchema = z.object({
	id: idSchema,
	startedAt: timestampMsSchema,
	finishedAt: nullableTimestampMsSchema,
	agentsFound: z.number().int().nonnegative(),
	skillsFound: z.number().int().nonnegative(),
	mcpFound: z.number().int().nonnegative(),
	status: scanStatusSchema,
	error: z.string().nullable(),
});

/** `agent_clients`: discovered agents. Only the API key hash is stored. */
export const agentClientSchema = z.object({
	id: idSchema,
	kind: agentKindSchema,
	name: z.string().min(1),
	version: z.string().nullable(),
	configPath: z.string().nullable(),
	apiKeyHash: z.string().nullable(),
	status: agentStatusSchema,
	lastSeenAt: nullableTimestampMsSchema,
});

/** Scanner candidate emitted before an agent/capability is registered. */
export const scanCandidateSchema = z.object({
	kind: z.enum(["agent", "skill", "mcp", "memory", "knowledge"]),
	name: z.string().min(1),
	configPath: z.string().nullable(),
	configHash: z.string().nullable(),
	detail: jsonObjectSchema,
});
export type ScanCandidate = z.infer<typeof scanCandidateSchema>;

export type ScanRun = z.infer<typeof scanRunSchema>;
export type AgentClient = z.infer<typeof agentClientSchema>;
