import type { Database } from "bun:sqlite";
import { initTRPC } from "@trpc/server";
import type { OwnerAuthService } from "../auth/owner";
import type { AuthSession } from "../auth/session";
import type { SecretStore } from "../broker/secret-store";
import type { DaemonDatabase } from "../db/client";
import { DomainError, toTRPCError } from "../errors";
import type { ScanService } from "../scanner/service";
import type { Services } from "../services";
import type { ContentCipher } from "../services/content-cipher";

export interface DaemonContext {
	db: DaemonDatabase;
	sqlite: Database;
	/** Secret store; routers that need it fail closed when absent. */
	secrets?: SecretStore;
	/** Content AEAD for document bodies; defaults to the process cipher. */
	contentCipher?: ContentCipher;
	/** Optional prebuilt services (tests inject a deterministic clock). */
	services?: Services;
	/** Optional prebuilt scanner; routers build one from db when absent. */
	scan?: ScanService;
	ownerAuth?: OwnerAuthService;
	session?: AuthSession | null;
	afterBind?: (userId: string) => Promise<void> | void;
}

const t = initTRPC.context<DaemonContext>().create();

export const router = t.router;
export const publicProcedure = t.procedure;

/** Maps DomainError to tRPC codes without leaking credential plaintext. */
export const domainProcedure = t.procedure.use(async ({ next }) => {
	const result = await next();
	if (!result.ok) {
		const cause = result.error.cause;
		if (cause instanceof DomainError) {
			throw toTRPCError(cause);
		}
		throw result.error;
	}
	return result;
});
