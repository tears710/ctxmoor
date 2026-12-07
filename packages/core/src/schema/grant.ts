import { z } from "zod";
import { idSchema, nullableTimestampMsSchema, scopesSchema } from "./common";

export const grantModeSchema = z.enum(["allow", "readonly", "draft", "deny"]);
export type GrantMode = z.infer<typeof grantModeSchema>;

export const capabilityTypeSchema = z.enum([
	"skill",
	"mcp",
	"credential",
	"source",
]);
export type CapabilityType = z.infer<typeof capabilityTypeSchema>;

export const grantStatusSchema = z.enum([
	"pending",
	"active",
	"expired",
	"revoked",
]);
export type GrantStatus = z.infer<typeof grantStatusSchema>;

/** `agent_grants`: default deny, scopes can only narrow, revocation is immediate. */
export const agentGrantSchema = z.object({
	id: idSchema,
	agentId: idSchema,
	capabilityType: capabilityTypeSchema,
	capabilityId: idSchema,
	mode: grantModeSchema,
	scopes: scopesSchema,
	expiresAt: nullableTimestampMsSchema,
	status: grantStatusSchema,
	version: z.number().int().positive(),
});

/** `tool_grants`: must never exceed the owning agent grant. */
export const toolGrantSchema = z.object({
	id: idSchema,
	grantId: idSchema,
	serverId: idSchema,
	toolName: z.string().min(1),
	mode: grantModeSchema,
	scopes: scopesSchema,
	expiresAt: nullableTimestampMsSchema,
});

export type AgentGrant = z.infer<typeof agentGrantSchema>;
export type ToolGrant = z.infer<typeof toolGrantSchema>;
