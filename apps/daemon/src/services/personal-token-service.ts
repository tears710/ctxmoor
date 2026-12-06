import { createHash, randomBytes } from "node:crypto";
import { desc, eq } from "drizzle-orm";
import type { DaemonDatabase } from "../db/client";
import { parseStringArray } from "../db/json";
import { personalMcpTokens } from "../db/schema";
import { DomainError } from "../errors";
import { createId } from "../ids";

/** Personal MCP token material is `ctxmcp_live_<32 hex>`; only its hash persists. */
export const PERSONAL_TOKEN_PREFIX = "ctxmcp_live_";
const TOKEN_BYTES = 16;
const HASH_PREFIX = "sha256:";

export type PersonalTokenScope = "read" | "write" | "govern";

export const PERSONAL_TOKEN_SCOPES: PersonalTokenScope[] = [
	"read",
	"write",
	"govern",
];

export interface PersonalTokenDto {
	id: string;
	name: string;
	prefix: string;
	scopes: PersonalTokenScope[];
	status: "active" | "revoked";
	expiresAt: number;
	lastUsedAt: number | null;
	createdAt: number;
}

export interface IssuedPersonalToken {
	token: PersonalTokenDto;
	/** Plaintext secret; returned exactly once by the create call. */
	secret: string;
}

type TokenRow = typeof personalMcpTokens.$inferSelect;

function generateSecret(): string {
	return `${PERSONAL_TOKEN_PREFIX}${randomBytes(TOKEN_BYTES).toString("hex")}`;
}

function hashSecret(secret: string): string {
	return `${HASH_PREFIX}${createHash("sha256").update(secret).digest("hex")}`;
}

function displayPrefix(secret: string): string {
	const body = secret.slice(PERSONAL_TOKEN_PREFIX.length);
	return `ctxmcp_${body.slice(0, 4)}`;
}

function toDto(row: TokenRow): PersonalTokenDto {
	return {
		id: row.id,
		name: row.name,
		prefix: row.prefix,
		scopes: parseStringArray(row.scopesJson) as PersonalTokenScope[],
		status: row.status,
		expiresAt: row.expiresAt,
		lastUsedAt: row.lastUsedAt,
		createdAt: row.createdAt,
	};
}

export function listPersonalTokens(db: DaemonDatabase): PersonalTokenDto[] {
	return db
		.select()
		.from(personalMcpTokens)
		.orderBy(desc(personalMcpTokens.createdAt))
		.all()
		.map(toDto);
}

export interface CreatePersonalTokenInput {
	name: string;
	scope?: PersonalTokenScope;
	expiryDays?: 30 | 90 | 365;
}

export function createPersonalToken(
	db: DaemonDatabase,
	input: CreatePersonalTokenInput,
	now: () => number = Date.now,
): IssuedPersonalToken {
	const at = now();
	const secret = generateSecret();
	const id = createId("ptok");
	const name = input.name.trim();
	const expiresAt = at + (input.expiryDays ?? 90) * 24 * 60 * 60 * 1000;
	db.insert(personalMcpTokens)
		.values({
			id,
			name,
			prefix: displayPrefix(secret),
			tokenHash: hashSecret(secret),
			scopesJson: JSON.stringify([input.scope ?? "read"]),
			status: "active",
			expiresAt,
			lastUsedAt: null,
			createdAt: at,
			updatedAt: at,
		})
		.run();
	const row = db
		.select()
		.from(personalMcpTokens)
		.where(eq(personalMcpTokens.id, id))
		.get();
	if (!row) {
		throw new DomainError("PERSONAL_TOKEN_NOT_FOUND");
	}
	return { token: toDto(row), secret };
}

export function revokePersonalToken(
	db: DaemonDatabase,
	tokenId: string,
	now: () => number = Date.now,
): PersonalTokenDto {
	const row = db
		.select()
		.from(personalMcpTokens)
		.where(eq(personalMcpTokens.id, tokenId))
		.get();
	if (!row) {
		throw new DomainError("PERSONAL_TOKEN_NOT_FOUND");
	}
	db.update(personalMcpTokens)
		.set({ status: "revoked", updatedAt: now() })
		.where(eq(personalMcpTokens.id, tokenId))
		.run();
	return toDto({
		...row,
		status: "revoked",
		updatedAt: now(),
	});
}

export interface PersonalTokenLookup {
	token: PersonalTokenDto;
}

/**
 * Resolves `Authorization: Bearer ctxmcp_live_…`. Unknown hashes are not found;
 * revoked/expired tokens are rejected after a hash match so the wire error can
 * distinguish them without leaking whether a random value ever existed.
 */
export function findPersonalTokenByAuthorization(
	db: DaemonDatabase,
	authorization: string | null,
): PersonalTokenLookup | null {
	const match = authorization?.match(/^Bearer\s+(\S+)$/i);
	const secret = match?.[1];
	if (!secret?.startsWith(PERSONAL_TOKEN_PREFIX)) {
		return null;
	}
	return findPersonalTokenBySecret(db, secret);
}

export function findPersonalTokenBySecret(
	db: DaemonDatabase,
	secret: string,
): PersonalTokenLookup | null {
	const row = db
		.select()
		.from(personalMcpTokens)
		.where(eq(personalMcpTokens.tokenHash, hashSecret(secret)))
		.get();
	return row ? { token: toDto(row) } : null;
}

export function touchPersonalToken(
	db: DaemonDatabase,
	tokenId: string,
	at: number,
): void {
	db.update(personalMcpTokens)
		.set({ lastUsedAt: at, updatedAt: at })
		.where(eq(personalMcpTokens.id, tokenId))
		.run();
}
