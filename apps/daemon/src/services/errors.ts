export type ContextErrorCode =
	| "NOT_FOUND"
	| "INVALID_INPUT"
	| "INVALID_STATE"
	| "DENIED"
	| "PACK_EXPIRED"
	| "PACK_REVOKED"
	| "LEASE_EXPIRED"
	| "LEASE_REVOKED"
	| "LEASE_AGENT_MISMATCH"
	| "TOKEN_BUDGET_EXCEEDED"
	| "GRANT_MODE"
	| "AUDIT_WRITE_FAILED";

/**
 * Domain error for pack / lease / audit services. The MCP gateway (CTX-7) maps
 * the same codes onto spec §7.2 wire error codes; the tRPC layer maps them onto
 * TRPCError codes without leaking internals.
 */
export class ContextError extends Error {
	readonly code: ContextErrorCode;
	readonly details: Record<string, unknown> | undefined;

	constructor(
		code: ContextErrorCode,
		message: string,
		details?: Record<string, unknown>,
	) {
		super(message);
		this.name = "ContextError";
		this.code = code;
		this.details = details;
	}
}

export function isContextError(error: unknown): error is ContextError {
	return error instanceof ContextError;
}
