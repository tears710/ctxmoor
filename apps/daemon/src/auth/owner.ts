import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { eq } from "drizzle-orm";
import type { DaemonDatabase } from "../db/client";
import { auditEvents, ownerBindings } from "../db/schema";
import { newId } from "../services/ids";
import {
	findPersonalTokenByAuthorization,
	type PersonalTokenScope,
	touchPersonalToken,
} from "../services/personal-token-service";
import { AuthError, type AuthSession, type SessionVerifier } from "./session";

export class OwnerAuthService {
	#database: DaemonDatabase;
	#verifier: SessionVerifier;
	#now: () => number;
	#verified = new WeakSet<AuthSession>();
	#confirmationHash: Buffer | null;
	#confirmationExpiresAt: number;
	#localConfirmationCode: string | null;

	constructor(
		database: DaemonDatabase,
		verifier: SessionVerifier,
		options: { now?: () => number; confirmationCode?: string } = {},
	) {
		this.#database = database;
		this.#verifier = verifier;
		this.#now = options.now ?? Date.now;
		const code =
			options.confirmationCode ?? randomBytes(32).toString("base64url");
		const now = this.#now();
		if (!code.trim() || !Number.isFinite(now))
			throw new AuthError("AUTH_UNAVAILABLE");
		this.#confirmationHash = createHash("sha256").update(code).digest();
		this.#confirmationExpiresAt = now + 5 * 60_000;
		this.#localConfirmationCode = code;
	}

	get localConfirmationCode(): string | null {
		const code = this.#localConfirmationCode;
		this.#localConfirmationCode = null;
		return code;
	}

	async resolveSession(headers: Headers): Promise<AuthSession | null> {
		let session: AuthSession | null;
		try {
			session = await this.#verifier(headers);
		} catch (error) {
			throw new AuthError(
				error instanceof AuthError ? error.code : "AUTH_UNAVAILABLE",
			);
		}
		if (session === null) return null;
		const now = this.#now();
		if (
			!session ||
			typeof session.userId !== "string" ||
			!session.userId.trim() ||
			session.userId.trim() !== session.userId ||
			typeof session.sessionId !== "string" ||
			!session.sessionId.trim() ||
			session.sessionId.trim() !== session.sessionId ||
			!Number.isFinite(session.expiresAt) ||
			!Number.isFinite(now) ||
			session.expiresAt <= now
		) {
			throw new AuthError("AUTH_REQUIRED");
		}
		const verified = Object.freeze({
			userId: session.userId,
			sessionId: session.sessionId,
			expiresAt: session.expiresAt,
		});
		this.#verified.add(verified);
		return verified;
	}

	/**
	 * System-issued personal tokens (CLI / automation) resolve to the bound
	 * owner, never to a new identity. Revoked or expired tokens are rejected;
	 * scope enforcement happens at the HTTP layer.
	 */
	resolveTokenSession(authorization: string): {
		session: AuthSession;
		scopes: PersonalTokenScope[];
	} {
		const found = findPersonalTokenByAuthorization(
			this.#database,
			authorization,
		);
		if (!found) {
			throw new AuthError("AUTH_REQUIRED");
		}
		const { token } = found;
		const now = this.#now();
		if (token.status === "revoked" || token.expiresAt <= now) {
			throw new AuthError("AUTH_REQUIRED");
		}
		const owner = this.#database
			.select({ userId: ownerBindings.userId })
			.from(ownerBindings)
			.where(eq(ownerBindings.id, "owner"))
			.get();
		if (!owner) {
			throw new AuthError("OWNER_REQUIRED");
		}
		const verified = Object.freeze({
			userId: owner.userId,
			sessionId: `ptoken_${token.id}`,
			expiresAt: token.expiresAt,
		});
		this.#verified.add(verified);
		touchPersonalToken(this.#database, token.id, now);
		return { session: verified, scopes: token.scopes };
	}

	status(session: AuthSession | null): {
		bound: boolean;
		isOwner: boolean;
		requiresConfirmation: boolean;
	} {
		const verified = this.#requireSession(session);
		const owner = this.#database
			.select({ userId: ownerBindings.userId })
			.from(ownerBindings)
			.where(eq(ownerBindings.id, "owner"))
			.get();
		return {
			bound: !!owner,
			isOwner: owner?.userId === verified.userId,
			requiresConfirmation: !owner,
		};
	}

	requireOwner(session: AuthSession | null): AuthSession {
		const verified = this.#requireSession(session);
		if (!this.status(verified).isOwner) throw new AuthError("OWNER_REQUIRED");
		return verified;
	}

	bind(
		session: AuthSession | null,
		code: string,
	): { bound: boolean; isOwner: boolean; requiresConfirmation: boolean } {
		const now = this.#now();
		const verified = this.#requireSession(session, now);
		let outcome: "created" | "existing" | "denied";
		try {
			outcome = this.#database.transaction(
				(tx) => {
					const owner = tx
						.select({ userId: ownerBindings.userId })
						.from(ownerBindings)
						.where(eq(ownerBindings.id, "owner"))
						.get();
					let result: typeof outcome = "denied";
					if (owner) {
						if (owner.userId === verified.userId) result = "existing";
					} else if (
						this.#confirmationHash &&
						now < this.#confirmationExpiresAt &&
						typeof code === "string" &&
						timingSafeEqual(
							this.#confirmationHash,
							createHash("sha256").update(code).digest(),
						)
					) {
						tx.insert(ownerBindings)
							.values({
								id: "owner",
								userId: verified.userId,
								createdAt: now,
								updatedAt: now,
							})
							.run();
						result = "created";
					}
					tx.insert(auditEvents)
						.values({
							id: newId("audit", now),
							actor: verified.userId,
							traceId: newId("trace", now),
							result: result === "denied" ? "denied" : "succeeded",
							policyJson: JSON.stringify({
								action: "owner.bind",
								version: 1,
								humanSessionRequired: true,
								localConfirmationRequired: !owner,
								immutableBinding: true,
							}),
							authorizationSnapshotJson: JSON.stringify({
								authenticated: true,
								isOwner: result !== "denied",
							}),
							occurredAt: now,
							createdAt: now,
							updatedAt: now,
						})
						.run();
					return result;
				},
				{ behavior: "immediate" },
			);
		} catch {
			throw new AuthError("AUTH_UNAVAILABLE");
		}
		if (outcome === "denied") throw new AuthError("OWNER_REQUIRED");
		if (outcome === "created") {
			this.#confirmationHash = null;
			this.#localConfirmationCode = null;
		}
		return { bound: true, isOwner: true, requiresConfirmation: false };
	}

	#requireSession(session: AuthSession | null, now = this.#now()): AuthSession {
		if (
			!session ||
			!this.#verified.has(session) ||
			!Number.isFinite(now) ||
			session.expiresAt <= now
		) {
			throw new AuthError("AUTH_REQUIRED");
		}
		return session;
	}
}
