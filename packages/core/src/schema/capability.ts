import { z } from "zod";
import {
	idSchema,
	jsonObjectSchema,
	nullableTimestampMsSchema,
	scopesSchema,
} from "./common";

export const evalStatusSchema = z.enum(["untested", "passed", "failed"]);
export type EvalStatus = z.infer<typeof evalStatusSchema>;

export const capabilityStatusSchema = z.enum([
	"active",
	"paused",
	"deprecated",
]);
export type CapabilityStatus = z.infer<typeof capabilityStatusSchema>;

/** `skill_packs`: immutable versions, (name, version) unique. */
export const skillPackSchema = z.object({
	id: idSchema,
	name: z.string().min(1),
	version: z.string().min(1),
	sourcePath: z.string(),
	manifest: jsonObjectSchema,
	compatibleAgents: z.array(z.string().min(1)),
	evalStatus: evalStatusSchema,
	status: capabilityStatusSchema,
});

export const mcpTransportSchema = z.enum(["stdio", "http"]);
export type McpTransport = z.infer<typeof mcpTransportSchema>;

export const mcpHealthSchema = z.enum(["unknown", "healthy", "unhealthy"]);
export type McpHealth = z.infer<typeof mcpHealthSchema>;

export const mcpToolSchema = z.object({
	name: z.string().min(1),
	description: z.string().optional(),
	scopes: scopesSchema.optional(),
});
export type McpTool = z.infer<typeof mcpToolSchema>;

/** `mcp_servers`: (name, version) unique, same as skill packs. */
export const mcpServerSchema = z.object({
	id: idSchema,
	name: z.string().min(1),
	version: z.string().min(1),
	transport: mcpTransportSchema,
	endpoint: z.string().nullable(),
	command: jsonObjectSchema.nullable(),
	tools: z.array(mcpToolSchema),
	health: mcpHealthSchema,
	credentialId: idSchema.nullable(),
	ownerAgentId: idSchema.nullable(),
	status: capabilityStatusSchema,
});

export const credentialStatusSchema = z.enum(["active", "revoked"]);
export type CredentialStatus = z.infer<typeof credentialStatusSchema>;

export const credentialHandlePrefixSchema = z.enum(["ctx_live_", "ctx_test_"]);
export type CredentialHandlePrefix = z.infer<
	typeof credentialHandlePrefixSchema
>;

/** Display handle (spec §9): a non-secret pointer, never the credential value. */
export const CREDENTIAL_HANDLE_RANDOM_LENGTH = 8;
export const credentialHandleSchema = z
	.string()
	.regex(
		/^ctx_(?:live|test)_[a-z0-9]{8}$/,
		"expected ctx_live_/ctx_test_ followed by 8 lowercase alphanumerics",
	);
export type CredentialHandle = z.infer<typeof credentialHandleSchema>;

/** `credential_bindings`: Keychain locator only, never the secret value. */
export const credentialBindingSchema = z.object({
	id: idSchema,
	provider: z.string().min(1),
	keychainService: z.string().min(1),
	keychainAccount: z.string().min(1),
	handlePrefix: credentialHandlePrefixSchema,
	scopes: scopesSchema,
	ttlSeconds: z.number().int().positive(),
	rotationDueAt: nullableTimestampMsSchema,
	status: credentialStatusSchema,
});

export type SkillPack = z.infer<typeof skillPackSchema>;
export type McpServer = z.infer<typeof mcpServerSchema>;
export type CredentialBinding = z.infer<typeof credentialBindingSchema>;
