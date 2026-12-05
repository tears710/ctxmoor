import { createHash } from "node:crypto";
import {
	type CredentialBinding,
	type Scope,
	ScopesSchema,
} from "@ctxmoor/core";
import { and, eq, inArray } from "drizzle-orm";
import type { SecretStore } from "../broker/secret-store";
import type { DaemonDatabase } from "../db";
import {
	agentGrants,
	auditEvents,
	credentialBindings,
	mcpServers,
	ownerBindings,
	runtimeLeases,
} from "../db/schema";
import { newId } from "./ids";

export type CreateInput = {
	provider: string;
	scopes: Scope[];
	ttlSeconds: number;
	secret: string;
};

type CredentialRow = typeof credentialBindings.$inferSelect;
type Transaction = Parameters<Parameters<DaemonDatabase["transaction"]>[0]>[0];

function dto(row: CredentialRow, now: number): CredentialBinding {
	return {
		id: row.id,
		provider: row.provider,
		version: row.version,
		handlePrefix: row.handlePrefix,
		scopes: row.scopesJson,
		ttlSeconds: row.ttlSeconds,
		rotationDueAt: row.rotationDueAt,
		status:
			row.status === "active" &&
			(row.rotationDueAt === null || row.rotationDueAt <= now)
				? "expired"
				: row.status,
	};
}

function requireOwner(db: DaemonDatabase | Transaction, actor: string): string {
	const owner = db
		.select({ userId: ownerBindings.userId })
		.from(ownerBindings)
		.where(eq(ownerBindings.id, "owner"))
		.get();
	if (typeof actor !== "string" || !actor.trim() || owner?.userId !== actor)
		throw new Error("Owner authorization required");
	return actor;
}

function validateSecret(secret: string): void {
	if (typeof secret !== "string" || !secret.length || secret.includes("\0"))
		throw new Error("Invalid credential value");
}

function validateMetadata(
	provider: string,
	scopes: Scope[],
	secret: string,
): void {
	const strings = [
		provider,
		...scopes.flatMap((scope) => [scope.resourceType, ...scope.resourceIds]),
	];
	if (strings.some((value) => value.includes(secret)))
		throw new Error("Credential value cannot appear in metadata");
}

function expiry(now: number, ttlSeconds: number): number {
	const expiresAt = now + ttlSeconds * 1000;
	if (!Number.isSafeInteger(expiresAt) || expiresAt <= now)
		throw new Error("Invalid credential expiry");
	return expiresAt;
}

function invalidate(tx: Transaction, id: string, now: number): void {
	const servers = tx
		.select({ id: mcpServers.id })
		.from(mcpServers)
		.where(eq(mcpServers.credentialId, id))
		.all()
		.map((row) => row.id);
	const grants = tx
		.select()
		.from(agentGrants)
		.all()
		.filter(
			(grant) =>
				(grant.capabilityType === "credential" && grant.capabilityId === id) ||
				(grant.capabilityType === "mcp" &&
					servers.includes(grant.capabilityId)),
		)
		.map((row) => row.id);
	const ids = tx
		.select()
		.from(runtimeLeases)
		.where(inArray(runtimeLeases.status, ["issued", "active"]))
		.all()
		.filter(
			(lease) =>
				lease.credentialRefsJson.includes(id) ||
				lease.grantIdsJson.some((grant) => grants.includes(grant)) ||
				Object.hasOwn(lease.dependencyVersionsJson, `credential:${id}`) ||
				Object.hasOwn(lease.dependencyVersionsJson, id),
		)
		.map((lease) => lease.id);
	if (ids.length)
		tx.update(runtimeLeases)
			.set({ status: "revoked", updatedAt: now })
			.where(inArray(runtimeLeases.id, ids))
			.run();
}

function audit(
	tx: Transaction,
	action: string,
	actor: string,
	old: CredentialRow | undefined,
	next: CredentialRow,
	now: number,
): void {
	tx.insert(auditEvents)
		.values({
			id: newId("audit", now),
			actor,
			traceId: newId("trace", now),
			result: "succeeded",
			policyJson: {
				action,
				version: 1,
				ownerRequired: true,
				upstreamRevocation: false,
			},
			authorizationSnapshotJson: {
				credentialId: next.id,
				old: old
					? {
							version: old.version,
							status: old.status,
							rotationDueAt: old.rotationDueAt,
						}
					: null,
				new: {
					version: next.version,
					status: next.status,
					rotationDueAt: next.rotationDueAt,
				},
			},
			occurredAt: now,
			createdAt: now,
			updatedAt: now,
		})
		.run();
}

export class CredentialService {
	#db: DaemonDatabase;
	#store: SecretStore;
	#now: () => number;

	constructor(
		db: DaemonDatabase,
		store: SecretStore,
		options: { now?: () => number } = {},
	) {
		this.#db = db;
		this.#store = store;
		this.#now = options.now ?? Date.now;
	}

	#time(): number {
		const now = this.#now();
		if (!Number.isSafeInteger(now) || now < 0)
			throw new Error("Credential service unavailable");
		return now;
	}

	#row(id: string): CredentialRow {
		const row = this.#db
			.select()
			.from(credentialBindings)
			.where(eq(credentialBindings.id, id))
			.get();
		if (!row) throw new Error("Credential not found");
		return row;
	}

	list(): CredentialBinding[] {
		const now = this.#time();
		return this.#db
			.select()
			.from(credentialBindings)
			.all()
			.map((row) => dto(row, now));
	}

	get(id: string): CredentialBinding {
		return dto(this.#row(id), this.#time());
	}

	#reference(owner: string, id: string, version: number, now: number) {
		const ownerHash = createHash("sha256").update(owner).digest("hex");
		return {
			service: `ctxmoor.credential.${ownerHash}`,
			account: `${id}.v${version}.${newId("record", now)}`,
		};
	}

	async #remove(service: string, account: string): Promise<boolean> {
		try {
			await this.#store.remove(service, account);
			return true;
		} catch {
			return false;
		}
	}

	async #stage(
		service: string,
		account: string,
		secret: string,
	): Promise<void> {
		try {
			await this.#store.set(service, account, secret);
		} catch {
			const cleaned = await this.#remove(service, account);
			throw new Error(
				cleaned
					? "Secret storage unavailable"
					: "Secret storage unavailable; local cleanup pending",
			);
		}
	}

	async create(input: CreateInput, actor: string): Promise<CredentialBinding> {
		const owner = requireOwner(this.#db, actor);
		if (
			typeof input.provider !== "string" ||
			!/^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,254}$/.test(input.provider)
		)
			throw new Error("Invalid credential provider");
		if (
			!Number.isInteger(input.ttlSeconds) ||
			input.ttlSeconds < 1 ||
			input.ttlSeconds > 86400
		)
			throw new Error("Invalid credential TTL");
		validateSecret(input.secret);
		const parsed = ScopesSchema.safeParse(input.scopes);
		if (!parsed.success || !parsed.data.length)
			throw new Error("Invalid credential scopes");
		const provider = input.provider;
		const ttlSeconds = input.ttlSeconds;
		validateMetadata(provider, parsed.data, input.secret);
		const now = this.#time();
		expiry(now, ttlSeconds);
		const id = newId("credential", now);
		const reference = this.#reference(owner, id, 1, now);
		await this.#stage(reference.service, reference.account, input.secret);
		let row: CredentialRow;
		try {
			row = this.#db.transaction(
				(tx) => {
					requireOwner(tx, owner);
					const time = this.#time();
					const inserted = tx
						.insert(credentialBindings)
						.values({
							id,
							provider,
							version: 1,
							keychainService: reference.service,
							keychainAccount: reference.account,
							handlePrefix: `cred_${id.slice(-8)}`,
							scopesJson: parsed.data,
							ttlSeconds,
							rotationDueAt: expiry(time, ttlSeconds),
							status: "active",
							createdAt: time,
							updatedAt: time,
						})
						.returning()
						.get();
					if (!inserted) throw new Error("Credential creation failed");
					invalidate(tx, id, time);
					audit(tx, "credential.create", owner, undefined, inserted, time);
					return inserted;
				},
				{ behavior: "immediate" },
			);
		} catch {
			const cleaned = await this.#remove(reference.service, reference.account);
			throw new Error(
				cleaned
					? "Credential creation failed"
					: "Credential creation failed; local cleanup pending",
			);
		}
		return dto(row, this.#time());
	}

	async rotate(
		id: string,
		secret: string,
		actor: string,
	): Promise<CredentialBinding> {
		const owner = requireOwner(this.#db, actor);
		validateSecret(secret);
		const old = this.#row(id);
		validateMetadata(old.provider, old.scopesJson, secret);
		if (old.status === "revoked") throw new Error("Credential revoked");
		if (!Number.isSafeInteger(old.version + 1))
			throw new Error("Credential version exhausted");
		const reference = this.#reference(owner, id, old.version + 1, this.#time());
		await this.#stage(reference.service, reference.account, secret);
		let row: CredentialRow;
		try {
			row = this.#db.transaction(
				(tx) => {
					requireOwner(tx, owner);
					const now = this.#time();
					const updated = tx
						.update(credentialBindings)
						.set({
							version: old.version + 1,
							keychainService: reference.service,
							keychainAccount: reference.account,
							rotationDueAt: expiry(now, old.ttlSeconds),
							status: "active",
							updatedAt: now,
						})
						.where(
							and(
								eq(credentialBindings.id, id),
								eq(credentialBindings.version, old.version),
								eq(credentialBindings.keychainAccount, old.keychainAccount),
								eq(credentialBindings.status, old.status),
							),
						)
						.returning()
						.get();
					if (!updated) throw new Error("Credential changed");
					invalidate(tx, id, now);
					audit(tx, "credential.rotate", owner, old, updated, now);
					return updated;
				},
				{ behavior: "immediate" },
			);
		} catch {
			const cleaned = await this.#remove(reference.service, reference.account);
			throw new Error(
				cleaned
					? "Credential rotation failed"
					: "Credential rotation failed; local cleanup pending",
			);
		}
		if (!(await this.#remove(old.keychainService, old.keychainAccount)))
			throw new Error("Credential rotated; local secret cleanup pending");
		return dto(row, this.#time());
	}

	async revoke(id: string, actor: string): Promise<CredentialBinding> {
		const owner = requireOwner(this.#db, actor);
		let row: CredentialRow;
		try {
			row = this.#db.transaction(
				(tx) => {
					requireOwner(tx, owner);
					const old = tx
						.select()
						.from(credentialBindings)
						.where(eq(credentialBindings.id, id))
						.get();
					if (!old) throw new Error("Credential not found");
					const now = this.#time();
					if (!Number.isSafeInteger(old.version + 1))
						throw new Error("Credential version exhausted");
					const updated =
						old.status === "revoked"
							? old
							: tx
									.update(credentialBindings)
									.set({
										status: "revoked",
										version: old.version + 1,
										updatedAt: now,
									})
									.where(eq(credentialBindings.id, id))
									.returning()
									.get();
					if (!updated) throw new Error("Credential revocation failed");
					invalidate(tx, id, now);
					audit(tx, "credential.revoke", owner, old, updated, now);
					return updated;
				},
				{ behavior: "immediate" },
			);
		} catch {
			throw new Error("Credential revocation failed");
		}
		if (!(await this.#remove(row.keychainService, row.keychainAccount)))
			throw new Error("Credential disabled; local secret cleanup pending");
		return dto(row, this.#time());
	}

	async resolve(id: string): Promise<string> {
		const row = this.#row(id);
		if (dto(row, this.#time()).status !== "active")
			throw new Error("Credential unavailable");
		try {
			const value = await this.#store.get(
				row.keychainService,
				row.keychainAccount,
			);
			const current = this.#row(id);
			if (
				!value ||
				current.version !== row.version ||
				current.keychainAccount !== row.keychainAccount ||
				dto(current, this.#time()).status !== "active"
			)
				throw new Error("Credential unavailable");
			return value;
		} catch {
			throw new Error("Credential unavailable");
		}
	}
}
