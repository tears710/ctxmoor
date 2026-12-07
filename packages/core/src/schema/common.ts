import { z } from "zod";

/**
 * Row id format: `<prefix>_<ULID>` (spec §5). Prefixes are listed in
 * `ID_PREFIXES`; ULID keeps ordering stable without a DB sequence.
 */
export const idSchema = z
	.string()
	.min(3)
	.max(64)
	.regex(/^[a-z][a-z0-9]*_[0-9A-HJKMNP-TV-Za-z]+$/, "expected <prefix>_<id>");

export const timestampMsSchema = z.number().int().nonnegative();
export const nullableTimestampMsSchema = timestampMsSchema.nullable();
export const traceIdSchema = z.string().min(1).max(128);

/**
 * Scope segments are lowercase and hierarchical: `mcp:github`, `mcp:github:read`.
 * A parent scope covers itself and every `parent:`-prefixed child.
 */
export const scopeSchema = z
	.string()
	.min(1)
	.max(256)
	.regex(
		/^[a-z0-9][a-z0-9._:-]*$/,
		"expected lowercase scope like mcp:github:read",
	);

export const scopesSchema = z.array(scopeSchema);

/** Portable JSON object for `*_json` TEXT columns. */
export const jsonObjectSchema = z.record(z.string(), z.unknown());

export const ID_PREFIXES = {
	scanRun: "scan",
	agentClient: "agent",
	skillPack: "skill",
	mcpServer: "mcp",
	credentialBinding: "cred",
	agentGrant: "grant",
	toolGrant: "toolgrant",
	contextPack: "pack",
	runtimeLease: "lease",
	activationEvidence: "ev",
	actionRequest: "action",
	auditEvent: "audit",
	claim: "clm",
	claimEvidence: "cev",
	memoryPack: "mpack",
	memoryPackVersion: "mpv",
	exportShare: "share",
	evaluation: "eval",
	citationFeedback: "cfb",
} as const;

export type IdPrefix = (typeof ID_PREFIXES)[keyof typeof ID_PREFIXES];
export type Scope = z.infer<typeof scopeSchema>;
