import { TRPCError } from "@trpc/server";

/**
 * Domain error codes surface to the console and audit trail. Messages never
 * carry credential plaintext (spec §11.1).
 */
export type DomainErrorCode =
	| "AGENT_NOT_FOUND"
	| "CAPABILITY_NOT_REGISTERED"
	| "CAPABILITY_EXISTS"
	| "CAPABILITY_NOT_EVALUATED"
	| "CAPABILITY_DEPRECATED"
	| "CAPABILITY_UNHEALTHY"
	| "SCOPE_NOT_DECLARED"
	| "SCOPE_WIDENED"
	| "TOOL_GRANT_WIDENED"
	| "TOOL_NOT_FOUND"
	| "GRANT_NOT_FOUND"
	| "CREDENTIAL_NOT_FOUND"
	| "CREDENTIAL_REVOKED"
	| "KEYCHAIN_UNAVAILABLE"
	| "SOURCE_NOT_FOUND"
	| "SOURCE_PAUSED"
	| "SOURCE_NAME_EXISTS"
	| "SOURCE_SYNC_FAILED"
	| "CONTENT_KEY_UNAVAILABLE"
	| "IM_CHANNEL_NOT_FOUND"
	| "ONTOLOGY_NOT_FOUND"
	| "TWIN_NOT_FOUND"
	| "TWIN_EXISTS"
	| "PERSONAL_TOKEN_NOT_FOUND"
	| "INVALID_INPUT";

export class DomainError extends Error {
	readonly code: DomainErrorCode;

	constructor(code: DomainErrorCode) {
		super(code);
		this.name = "DomainError";
		this.code = code;
	}
}

const NOT_FOUND_CODES: ReadonlySet<DomainErrorCode> = new Set([
	"AGENT_NOT_FOUND",
	"CAPABILITY_NOT_REGISTERED",
	"TOOL_NOT_FOUND",
	"GRANT_NOT_FOUND",
	"CREDENTIAL_NOT_FOUND",
	"SOURCE_NOT_FOUND",
	"IM_CHANNEL_NOT_FOUND",
	"ONTOLOGY_NOT_FOUND",
	"TWIN_NOT_FOUND",
	"PERSONAL_TOKEN_NOT_FOUND",
]);

/** Maps domain errors to tRPC codes and keeps already-formed TRPC errors. */
export function toTRPCError(error: unknown): unknown {
	if (error instanceof TRPCError) {
		return error;
	}
	if (error instanceof DomainError) {
		const code: TRPCError["code"] = NOT_FOUND_CODES.has(error.code)
			? "NOT_FOUND"
			: error.code === "SOURCE_NAME_EXISTS"
				? "CONFLICT"
				: "PRECONDITION_FAILED";
		return new TRPCError({
			code,
			message: error.code,
		});
	}
	return error;
}
