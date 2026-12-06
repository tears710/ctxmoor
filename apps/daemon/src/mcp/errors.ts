import { redact } from "@ctxmoor/core";
import { DomainError } from "../errors";
import { isContextError } from "../services/errors";

/** Wire-level error codes from spec §7.2; the closed set is intentional. */
export type McpErrorCode =
	| "UNAUTHENTICATED"
	| "DENIED"
	| "LEASE_EXPIRED"
	| "PACK_EXPIRED"
	| "RATE_LIMITED"
	| "NOT_FOUND";

export class McpError extends Error {
	readonly code: McpErrorCode;
	readonly httpStatus: number;

	constructor(code: McpErrorCode, message: string, httpStatus: number) {
		super(message);
		this.name = "McpError";
		this.code = code;
		this.httpStatus = httpStatus;
	}
}

export function isMcpError(error: unknown): error is McpError {
	return error instanceof McpError;
}

const DOMAIN_NOT_FOUND = new Set([
	"AGENT_NOT_FOUND",
	"CAPABILITY_NOT_REGISTERED",
	"TOOL_NOT_FOUND",
	"GRANT_NOT_FOUND",
	"CREDENTIAL_NOT_FOUND",
]);

/**
 * Maps service and domain errors onto §7.2 codes. Anything unrecognized fails
 * closed as DENIED — an internal fault must never read as success.
 */
export function toMcpError(error: unknown): McpError {
	if (isMcpError(error)) {
		return error;
	}
	if (isContextError(error)) {
		switch (error.code) {
			case "NOT_FOUND":
				return new McpError("NOT_FOUND", error.message, 404);
			case "LEASE_EXPIRED":
				return new McpError("LEASE_EXPIRED", error.message, 403);
			case "PACK_EXPIRED":
				return new McpError("PACK_EXPIRED", error.message, 403);
			case "INVALID_INPUT":
				return new McpError("DENIED", error.message, 400);
			default:
				return new McpError("DENIED", error.message, 403);
		}
	}
	if (error instanceof DomainError) {
		return new McpError(
			DOMAIN_NOT_FOUND.has(error.code) ? "NOT_FOUND" : "DENIED",
			error.code,
			DOMAIN_NOT_FOUND.has(error.code) ? 404 : 403,
		);
	}
	return new McpError(
		"DENIED",
		`internal gateway error: ${redact(
			error instanceof Error ? error.message : String(error),
		)}`,
		500,
	);
}

export interface McpErrorBody {
	error: {
		code: McpErrorCode;
		message: string;
		traceId: string;
	};
}

/** HTTP-level error (auth / rate limit / transport), not a tool result. */
export function httpErrorResponse(error: McpError, traceId: string): Response {
	const body: McpErrorBody = {
		error: { code: error.code, message: redact(error.message), traceId },
	};
	return new Response(JSON.stringify(body), {
		status: error.httpStatus,
		headers: { "content-type": "application/json" },
	});
}
