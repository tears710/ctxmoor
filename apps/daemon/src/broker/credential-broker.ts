import type { CredentialStatus, Scope } from "@ctxmoor/core";
import { eq } from "drizzle-orm";
import type { DaemonDatabase } from "../db/client";
import { parseStringArray } from "../db/json";
import { credentialBindings } from "../db/schema";
import { DomainError } from "../errors";
import { createId } from "../ids";
import type { SecretStore } from "./secret-store";

const HANDLE_ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789";
const PROVIDER_PATTERN = /^[a-z0-9][a-z0-9._-]{0,63}$/;

interface SecretEnvelope {
	v: 1;
	handle: string;
	value: string;
	rotatedAt: number;
}

export interface SafeCredential {
	id: string;
	provider: string;
	handle: string | null;
	scopes: Scope[];
	ttlSeconds: number;
	rotationDueAt: number | null;
	status: CredentialStatus;
}

export interface CreatedCredential extends SafeCredential {
	handle: string;
}

export interface CreateCredentialInput {
	provider: string;
	secret: string;
	scopes: Scope[];
	ttlSeconds: number;
}

export interface CredentialBroker {
	create(input: CreateCredentialInput): CreatedCredential;
	rotate(id: string, secret: string): CreatedCredential;
	revoke(id: string): SafeCredential;
	list(): SafeCredential[];
	/** Internal credential resolution for the MCP gateway; never exposed via tRPC. */
	getSecret(bindingId: string): string | null;
	resolve(handle: string): { bindingId: string; secret: string } | null;
}

export interface CredentialBrokerOptions {
	db: DaemonDatabase;
	store: SecretStore;
	now?: () => number;
	generateId?: (prefix: string) => string;
	generateHandle?: (prefix: "ctx_live_" | "ctx_test_") => string;
}

function defaultHandle(prefix: "ctx_live_" | "ctx_test_"): string {
	const bytes = crypto.getRandomValues(new Uint8Array(8));
	const body = Array.from(
		bytes,
		(byte) => HANDLE_ALPHABET[byte % HANDLE_ALPHABET.length],
	).join("");
	return `${prefix}${body}`;
}

function encodeEnvelope(envelope: SecretEnvelope): string {
	return JSON.stringify(envelope);
}

function decodeEnvelope(raw: string | null): SecretEnvelope | null {
	if (!raw) {
		return null;
	}
	try {
		const parsed: unknown = JSON.parse(raw);
		if (
			parsed !== null &&
			typeof parsed === "object" &&
			(parsed as SecretEnvelope).v === 1 &&
			typeof (parsed as SecretEnvelope).handle === "string" &&
			typeof (parsed as SecretEnvelope).value === "string"
		) {
			return parsed as SecretEnvelope;
		}
	} catch {
		return null;
	}
	return null;
}

type BindingRow = typeof credentialBindings.$inferSelect;

function toSafe(row: BindingRow, handle: string | null): SafeCredential {
	return {
		id: row.id,
		provider: row.provider,
		handle,
		scopes: parseStringArray(row.scopesJson) as Scope[],
		ttlSeconds: row.ttlSeconds,
		rotationDueAt: row.rotationDueAt,
		status: row.status,
	};
}

function keychainService(provider: string): string {
	return `com.ctxmoor.${provider}`;
}

export function createCredentialBroker(
	options: CredentialBrokerOptions,
): CredentialBroker {
	const { db, store } = options;
	const now = options.now ?? (() => Date.now());
	const generateId = options.generateId ?? createId;
	const generateHandle = options.generateHandle ?? defaultHandle;

	function readEnvelope(row: BindingRow): SecretEnvelope | null {
		try {
			return decodeEnvelope(
				store.get(row.keychainService, row.keychainAccount),
			);
		} catch {
			return null;
		}
	}

	function findRow(id: string): BindingRow | undefined {
		return db
			.select()
			.from(credentialBindings)
			.where(eq(credentialBindings.id, id))
			.get();
	}

	return {
		create(input) {
			if (!PROVIDER_PATTERN.test(input.provider)) {
				throw new DomainError("INVALID_INPUT");
			}
			if (input.secret.length === 0) {
				throw new DomainError("INVALID_INPUT");
			}
			if (input.scopes.length === 0 || input.ttlSeconds <= 0) {
				throw new DomainError("INVALID_INPUT");
			}
			const createdAt = now();
			const id = generateId("cred");
			const prefix = store.kind === "file" ? "ctx_test_" : "ctx_live_";
			const handle = generateHandle(prefix);
			const service = keychainService(input.provider);
			const envelope: SecretEnvelope = {
				v: 1,
				handle,
				value: input.secret,
				rotatedAt: createdAt,
			};
			try {
				store.put(service, id, encodeEnvelope(envelope));
			} catch {
				throw new DomainError("KEYCHAIN_UNAVAILABLE");
			}
			const rotationDueAt = createdAt + input.ttlSeconds * 1000;
			try {
				db.insert(credentialBindings)
					.values({
						id,
						provider: input.provider,
						keychainService: service,
						keychainAccount: id,
						handlePrefix: prefix,
						scopesJson: JSON.stringify(input.scopes),
						ttlSeconds: input.ttlSeconds,
						rotationDueAt,
						status: "active",
						createdAt,
						updatedAt: createdAt,
					})
					.run();
			} catch (error) {
				store.delete(service, id);
				throw error;
			}
			return {
				id,
				provider: input.provider,
				handle,
				scopes: input.scopes,
				ttlSeconds: input.ttlSeconds,
				rotationDueAt,
				status: "active",
			};
		},

		rotate(id, secret) {
			const row = findRow(id);
			if (!row) {
				throw new DomainError("CREDENTIAL_NOT_FOUND");
			}
			if (row.status === "revoked") {
				throw new DomainError("CREDENTIAL_REVOKED");
			}
			if (secret.length === 0) {
				throw new DomainError("INVALID_INPUT");
			}
			const rotatedAt = now();
			const handle = generateHandle(row.handlePrefix);
			const envelope: SecretEnvelope = {
				v: 1,
				handle,
				value: secret,
				rotatedAt,
			};
			try {
				store.put(
					row.keychainService,
					row.keychainAccount,
					encodeEnvelope(envelope),
				);
			} catch {
				throw new DomainError("KEYCHAIN_UNAVAILABLE");
			}
			const rotationDueAt = rotatedAt + row.ttlSeconds * 1000;
			db.update(credentialBindings)
				.set({ rotationDueAt, updatedAt: rotatedAt })
				.where(eq(credentialBindings.id, id))
				.run();
			return {
				id,
				provider: row.provider,
				handle,
				scopes: parseStringArray(row.scopesJson) as Scope[],
				ttlSeconds: row.ttlSeconds,
				rotationDueAt,
				status: "active",
			};
		},

		revoke(id) {
			const row = findRow(id);
			if (!row) {
				throw new DomainError("CREDENTIAL_NOT_FOUND");
			}
			store.delete(row.keychainService, row.keychainAccount);
			db.update(credentialBindings)
				.set({ status: "revoked", updatedAt: now() })
				.where(eq(credentialBindings.id, id))
				.run();
			return toSafe({ ...row, status: "revoked" }, null);
		},

		list() {
			return db
				.select()
				.from(credentialBindings)
				.all()
				.map((row) => toSafe(row, readEnvelope(row)?.handle ?? null));
		},

		getSecret(bindingId) {
			const row = findRow(bindingId);
			if (row?.status !== "active") {
				return null;
			}
			return readEnvelope(row)?.value ?? null;
		},

		resolve(handle) {
			const rows = db
				.select()
				.from(credentialBindings)
				.where(eq(credentialBindings.status, "active"))
				.all();
			for (const row of rows) {
				const envelope = readEnvelope(row);
				if (envelope && envelope.handle === handle) {
					return { bindingId: row.id, secret: envelope.value };
				}
			}
			return null;
		},
	};
}
