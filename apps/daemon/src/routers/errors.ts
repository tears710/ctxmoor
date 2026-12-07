import { TRPCError } from "@trpc/server";
import { ContextError, type ContextErrorCode } from "../services/errors";

const CODE_MAP: Record<ContextErrorCode, TRPCError["code"]> = {
	NOT_FOUND: "NOT_FOUND",
	INVALID_INPUT: "BAD_REQUEST",
	INVALID_STATE: "CONFLICT",
	DENIED: "FORBIDDEN",
	PACK_EXPIRED: "PRECONDITION_FAILED",
	PACK_REVOKED: "FORBIDDEN",
	LEASE_EXPIRED: "PRECONDITION_FAILED",
	LEASE_REVOKED: "FORBIDDEN",
	LEASE_AGENT_MISMATCH: "FORBIDDEN",
	TOKEN_BUDGET_EXCEEDED: "PRECONDITION_FAILED",
	GRANT_MODE: "FORBIDDEN",
	AUDIT_WRITE_FAILED: "INTERNAL_SERVER_ERROR",
};

export function toTrpcError(error: unknown): TRPCError {
	if (error instanceof TRPCError) {
		return error;
	}
	if (error instanceof ContextError) {
		return new TRPCError({
			code: CODE_MAP[error.code],
			message: error.message,
			cause: error,
		});
	}
	return new TRPCError({
		code: "INTERNAL_SERVER_ERROR",
		message: error instanceof Error ? error.message : "internal error",
		cause: error,
	});
}

export function guard<T>(run: () => T): T {
	try {
		return run();
	} catch (error) {
		throw toTrpcError(error);
	}
}

export async function guardAsync<T>(run: () => Promise<T>): Promise<T> {
	try {
		return await run();
	} catch (error) {
		throw toTrpcError(error);
	}
}
