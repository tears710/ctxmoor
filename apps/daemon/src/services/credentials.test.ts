import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { createHash } from "node:crypto";
import {
	chmod,
	lstat,
	mkdir,
	mkdtemp,
	readdir,
	readFile,
	rm,
	symlink,
	writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Scope } from "@ctxmoor/core";
import { eq } from "drizzle-orm";
import {
	FileSecretStore,
	KeychainSecretStore,
	type SecretStore,
} from "../broker/secret-store";
import { createDatabase, type DaemonDatabase } from "../db";
import { migrateDatabase } from "../db/migrate";
import {
	agentClients,
	agentGrants,
	auditEvents,
	contextPacks,
	credentialBindings,
	mcpServers,
	ownerBindings,
	runtimeLeases,
} from "../db/schema";
import { type CreateInput, CredentialService } from "./credentials";

const owner = "synthetic-owner";
const oldSecret = "synthetic-private-value-one";
const newSecret = "synthetic-private-value-two";
const scopes: Scope[] = [
	{ resourceType: "document", resourceIds: ["a"], actions: ["read", "write"] },
];
class FakeStore implements SecretStore {
	values = new Map<string, string>();
	events: {
		action: "set" | "get" | "remove";
		service: string;
		account: string;
	}[] = [];
	failSet = false;
	failGet = false;
	failRemove = false;
	partialSet = false;
	getHook?: () => Promise<void>;
	setHook?: () => Promise<void>;
	key(service: string, account: string) {
		return `${service}\0${account}`;
	}
	async set(service: string, account: string, value: string): Promise<void> {
		this.events.push({ action: "set", service, account });
		if (!this.failSet || this.partialSet)
			this.values.set(this.key(service, account), value);
		if (this.setHook) await this.setHook();
		if (this.failSet)
			throw new Error(`synthetic security argv -w ${value}`, { cause: value });
	}
	async get(service: string, account: string): Promise<string> {
		this.events.push({ action: "get", service, account });
		const value = this.values.get(this.key(service, account));
		if (this.getHook) await this.getHook();
		if (this.failGet || value === undefined)
			throw new Error(`synthetic storage failure ${oldSecret}`, {
				cause: newSecret,
			});
		return value;
	}
	async remove(service: string, account: string): Promise<void> {
		this.events.push({ action: "remove", service, account });
		if (this.failRemove)
			throw new Error(`synthetic removal failure ${newSecret}`, {
				cause: oldSecret,
			});
		this.values.delete(this.key(service, account));
	}
}
let db: DaemonDatabase;
let store: FakeStore;
let service: CredentialService;
let now: number;
function input(overrides: Partial<CreateInput> = {}): CreateInput {
	return {
		provider: "cookie-http:synthetic.invalid",
		scopes,
		ttlSeconds: 10,
		secret: oldSecret,
		...overrides,
	};
}
function row(id: string) {
	return db
		.select()
		.from(credentialBindings)
		.where(eq(credentialBindings.id, id))
		.get()!;
}
function failAudit() {
	db.$client.exec(
		"CREATE TRIGGER synthetic_audit_failure BEFORE INSERT ON audit_events BEGIN SELECT RAISE(ABORT, 'synthetic-sensitive-failure'); END",
	);
}
function lease(
	id: string,
	credentialId: string,
	options: {
		grantId?: string;
		credentialRefs?: string[];
		dependencies?: Record<string, number>;
		agentId?: string;
		status?: "active" | "issued";
	} = {},
) {
	db.insert(runtimeLeases)
		.values({
			id,
			agentId: options.agentId ?? "agent-a",
			packId: "pack",
			packRevision: 1,
			grantIdsJson: [options.grantId ?? "synthetic-unrelated-grant"],
			toolGrantIdsJson: [],
			credentialRefsJson: options.credentialRefs ?? [credentialId],
			dependencyVersionsJson: options.dependencies ?? {
				[`credential:${credentialId}`]: 1,
			},
			scopesJson: scopes,
			tokenHash: id
				.charCodeAt(id.length - 1)
				.toString(16)
				.padStart(64, "0"),
			expiresAt: now + 5000,
			status: options.status ?? "active",
		})
		.run();
}
function leaseStatus(id: string) {
	return db.select().from(runtimeLeases).where(eq(runtimeLeases.id, id)).get()
		?.status;
}
async function failure(operation: () => Promise<unknown>): Promise<Error> {
	try {
		await operation();
	} catch (error) {
		expect(error).toBeInstanceOf(Error);
		const thrown = error as Error;
		expect(
			`${thrown.message}\n${thrown.stack}\n${String(thrown.cause)}`,
		).not.toContain(oldSecret);
		expect(
			`${thrown.message}\n${thrown.stack}\n${String(thrown.cause)}`,
		).not.toContain(newSecret);
		expect(thrown.cause).toBeUndefined();
		return thrown;
	}
	throw new Error("Expected failure did not happen");
}

beforeEach(async () => {
	db = createDatabase(":memory:");
	await migrateDatabase(db);
	db.insert(ownerBindings).values({ id: "owner", userId: owner }).run();
	db.insert(agentClients)
		.values([
			{ id: "agent-a", kind: "qoder", name: "A" },
			{ id: "agent-b", kind: "codex", name: "B" },
		])
		.run();
	db.insert(contextPacks)
		.values({
			id: "pack",
			taskId: "task",
			task: "Synthetic task",
			persona: "fixture",
		})
		.run();
	now = 2000;
	store = new FakeStore();
	service = new CredentialService(db, store, { now: () => now });
});
afterEach(() => db.$client.close());

describe("CredentialService safe contract", () => {
	test("colon providers, owner-authorized write scopes and private references are supported", async () => {
		const binding = await service.create(input(), owner);
		expect(binding).toMatchObject({
			provider: "cookie-http:synthetic.invalid",
			version: 1,
			scopes,
			ttlSeconds: 10,
			rotationDueAt: 12000,
			status: "active",
		});
		expect(Object.keys(binding).sort()).toEqual(
			[
				"id",
				"provider",
				"version",
				"handlePrefix",
				"scopes",
				"ttlSeconds",
				"rotationDueAt",
				"status",
			].sort(),
		);
		expect(service.list()).toEqual([binding]);
		expect(service.get(binding.id)).toEqual(binding);
		expect(await service.resolve(binding.id)).toBe(oldSecret);
		const metadata = row(binding.id);
		expect(metadata.keychainService).toContain(
			createHash("sha256").update(owner).digest("hex"),
		);
		expect(metadata.keychainAccount).toContain(`${binding.id}.v1.`);
		const publicData = JSON.stringify([
			binding,
			service.list(),
			service.get(binding.id),
			db.select().from(auditEvents).all(),
		]);
		for (const forbidden of [
			oldSecret,
			"keychainService",
			"keychainAccount",
			metadata.keychainAccount,
			metadata.keychainService,
			"tokenHash",
		])
			expect(publicData).not.toContain(forbidden);
		expect(
			JSON.stringify(db.select().from(credentialBindings).all()),
		).not.toContain(oldSecret);
	});

	test("TTL 1..86400, structured scopes, provider and secret are validated before storage", async () => {
		for (const ttlSeconds of [
			0,
			-1,
			86401,
			1.5,
			Number.NaN,
			Number.POSITIVE_INFINITY,
		])
			await expect(
				service.create(input({ ttlSeconds }), owner),
			).rejects.toThrow("TTL");
		for (const provider of [
			"",
			"-option",
			"cookie-http:host\0suffix",
			"host\nsecret",
			"$(synthetic)",
		])
			await expect(service.create(input({ provider }), owner)).rejects.toThrow(
				"provider",
			);
		for (const secret of ["", "synthetic\0value"])
			await expect(service.create(input({ secret }), owner)).rejects.toThrow(
				"value",
			);
		for (const invalid of [
			[],
			["document:read"],
			[{ ...scopes[0]!, actions: ["unknown"] }],
		])
			await expect(
				service.create(input({ scopes: invalid as Scope[] }), owner),
			).rejects.toThrow("scopes");
		expect(store.events).toHaveLength(0);
		for (const ttlSeconds of [1, 86400])
			expect(
				(await service.create(input({ ttlSeconds }), owner)).ttlSeconds,
			).toBe(ttlSeconds);
	});

	test("secret-bearing provider or scope metadata is rejected instead of echoed in DTOs", async () => {
		await expect(
			service.create(input({ provider: oldSecret }), owner),
		).rejects.toThrow("metadata");
		await expect(
			service.create(
				input({ scopes: [{ ...scopes[0]!, resourceIds: [oldSecret] }] }),
				owner,
			),
		).rejects.toThrow("metadata");
		expect(store.events).toHaveLength(0);
		const binding = await service.create(input(), owner);
		await expect(
			service.rotate(binding.id, binding.provider, owner),
		).rejects.toThrow("metadata");
		expect(await service.resolve(binding.id)).toBe(oldSecret);
	});

	test("a foreign actor cannot create, rotate or revoke", async () => {
		await expect(service.create(input(), "foreign")).rejects.toThrow("Owner");
		expect(store.events).toHaveLength(0);
		const binding = await service.create(input(), owner);
		const count = store.events.length;
		await expect(
			service.rotate(binding.id, newSecret, "foreign"),
		).rejects.toThrow("Owner");
		await expect(service.revoke(binding.id, "foreign")).rejects.toThrow(
			"Owner",
		);
		expect(store.events).toHaveLength(count);
		expect(service.get(binding.id).version).toBe(1);
	});

	test("resolve fails closed on expiry, revoked status, storage failure and in-flight revocation", async () => {
		const binding = await service.create(input(), owner);
		store.failGet = true;
		await failure(() => service.resolve(binding.id));
		store.failGet = false;
		now = 12000;
		expect(service.get(binding.id).status).toBe("expired");
		const count = store.events.length;
		await expect(service.resolve(binding.id)).rejects.toThrow("unavailable");
		expect(store.events).toHaveLength(count);
		now = 2500;
		store.getHook = async () => {
			store.getHook = undefined;
			await service.revoke(binding.id, owner);
		};
		await failure(() => service.resolve(binding.id));
		expect(service.get(binding.id).status).toBe("revoked");
		await expect(service.resolve(binding.id)).rejects.toThrow("unavailable");
	});

	test("expiry and null expiry do not resolve; expired credentials can rotate but revoked cannot", async () => {
		const binding = await service.create(input({ ttlSeconds: 1 }), owner);
		now += 1000;
		await expect(service.resolve(binding.id)).rejects.toThrow("unavailable");
		expect((await service.rotate(binding.id, newSecret, owner)).status).toBe(
			"active",
		);
		db.update(credentialBindings)
			.set({ rotationDueAt: null })
			.where(eq(credentialBindings.id, binding.id))
			.run();
		await expect(service.resolve(binding.id)).rejects.toThrow("unavailable");
		await service.revoke(binding.id, owner);
		await expect(service.rotate(binding.id, oldSecret, owner)).rejects.toThrow(
			"revoked",
		);
	});
});

describe("versioned secret staging and targeted Lease invalidation", () => {
	test("rotation stages a distinct account before commit and clears only the old local value", async () => {
		const binding = await service.create(input(), owner);
		const old = row(binding.id);
		store.setHook = async () => {
			expect(row(binding.id)).toEqual(old);
			expect(
				store.values.get(store.key(old.keychainService, old.keychainAccount)),
			).toBe(oldSecret);
		};
		const rotated = await service.rotate(binding.id, newSecret, owner);
		const next = row(binding.id);
		expect(rotated.version).toBe(2);
		expect(rotated.handlePrefix).toBe(binding.handlePrefix);
		expect(next.keychainAccount).not.toBe(old.keychainAccount);
		expect(next.keychainAccount).toContain(`${binding.id}.v2.`);
		expect(
			store.values.has(store.key(old.keychainService, old.keychainAccount)),
		).toBe(false);
		expect(await service.resolve(binding.id)).toBe(newSecret);
		expect(store.events.slice(-3).map((event) => event.action)).toEqual([
			"set",
			"remove",
			"get",
		]);
	});

	test("rotate and revoke only revoke related leases, including grant and dependency references", async () => {
		const one = await service.create(input(), owner);
		const two = await service.create(input(), owner);
		db.insert(agentGrants)
			.values({
				id: "credential-grant",
				agentId: "agent-a",
				capabilityType: "credential",
				capabilityId: one.id,
				expiresAt: now + 5000,
			})
			.run();
		db.insert(mcpServers)
			.values({
				id: "server",
				name: "fixture-server",
				version: "1",
				transport: "http",
				endpoint: "https://synthetic.invalid",
				credentialId: one.id,
			})
			.run();
		db.insert(agentGrants)
			.values({
				id: "mcp-grant",
				agentId: "agent-a",
				capabilityType: "mcp",
				capabilityId: "server",
				expiresAt: now + 5000,
			})
			.run();
		lease("lease-a", one.id);
		lease("lease-b", two.id, { agentId: "agent-b" });
		lease("lease-c", one.id, {
			credentialRefs: [],
			dependencies: { [one.id]: 1 },
			status: "issued",
		});
		lease("lease-d", one.id, {
			grantId: "credential-grant",
			credentialRefs: [],
			dependencies: { unrelated: 1 },
		});
		lease("lease-e", one.id, {
			grantId: "mcp-grant",
			credentialRefs: [],
			dependencies: { unrelated: 1 },
		});
		await service.rotate(one.id, newSecret, owner);
		for (const id of ["lease-a", "lease-c", "lease-d", "lease-e"])
			expect(leaseStatus(id)).toBe("revoked");
		expect(leaseStatus("lease-b")).toBe("active");
		expect(service.get(two.id).version).toBe(1);
		lease("lease-f", one.id);
		await service.revoke(one.id, owner);
		expect(leaseStatus("lease-f")).toBe("revoked");
		expect(leaseStatus("lease-b")).toBe("active");
		expect(await service.resolve(two.id)).toBe(oldSecret);
	});

	test("concurrent rotations never overwrite each other's staged secret", async () => {
		const binding = await service.create(input(), owner);
		let staged = 0;
		let release!: () => void;
		const gate = new Promise<void>((resolve) => {
			release = resolve;
		});
		store.setHook = async () => {
			staged++;
			if (staged === 2) release();
			await gate;
		};
		const results = await Promise.allSettled([
			service.rotate(binding.id, newSecret, owner),
			service.rotate(binding.id, "synthetic-third-value", owner),
		]);
		expect(
			results.filter((result) => result.status === "fulfilled"),
		).toHaveLength(1);
		expect(
			results.filter((result) => result.status === "rejected"),
		).toHaveLength(1);
		expect(store.values.size).toBe(1);
		expect(service.get(binding.id).version).toBe(2);
		expect([newSecret, "synthetic-third-value"]).toContain(
			await service.resolve(binding.id),
		);
		const accounts = store.events
			.filter((event) => event.action === "set")
			.map((event) => event.account);
		expect(new Set(accounts).size).toBe(3);
	});
});

describe("storage and audit failure compensation", () => {
	test("failed or partially failed secret writes leave no metadata or staged values", async () => {
		store.failSet = true;
		await failure(() => service.create(input(), owner));
		store.partialSet = true;
		await failure(() => service.create(input(), owner));
		expect(service.list()).toHaveLength(0);
		expect(store.values.size).toBe(0);
		expect(db.select().from(auditEvents).all()).toHaveLength(0);
	});

	test("create audit failure cleans the new secret; compensation failure reports only generic pending cleanup", async () => {
		failAudit();
		await failure(() => service.create(input(), owner));
		expect(service.list()).toHaveLength(0);
		expect(store.values.size).toBe(0);
		store.failRemove = true;
		expect(
			(await failure(() => service.create(input(), owner))).message,
		).toContain("cleanup pending");
		expect(service.list()).toHaveLength(0);
		expect(store.values.size).toBe(1);
	});

	test("rotate storage or audit failure preserves old metadata, secret and Lease state", async () => {
		const binding = await service.create(input(), owner);
		const old = row(binding.id);
		lease("lease-a", binding.id);
		store.failSet = true;
		store.partialSet = true;
		await failure(() => service.rotate(binding.id, newSecret, owner));
		expect(row(binding.id)).toEqual(old);
		expect(store.values.size).toBe(1);
		expect(leaseStatus("lease-a")).toBe("active");
		store.failSet = false;
		failAudit();
		await failure(() => service.rotate(binding.id, newSecret, owner));
		expect(row(binding.id)).toEqual(old);
		expect(store.values.size).toBe(1);
		expect(leaseStatus("lease-a")).toBe("active");
		expect(await service.resolve(binding.id)).toBe(oldSecret);
		expect(db.select().from(auditEvents).all()).toHaveLength(1);
	});

	test("post-commit rotation cleanup failure retains the new version and does not claim upstream revocation", async () => {
		const binding = await service.create(input(), owner);
		lease("lease-a", binding.id);
		store.failRemove = true;
		const error = await failure(() =>
			service.rotate(binding.id, newSecret, owner),
		);
		expect(error.message).toBe(
			"Credential rotated; local secret cleanup pending",
		);
		expect(service.get(binding.id).version).toBe(2);
		expect(await service.resolve(binding.id)).toBe(newSecret);
		expect(leaseStatus("lease-a")).toBe("revoked");
		expect(store.values.size).toBe(2);
		expect(
			db.select().from(auditEvents).all().at(-1)?.policyJson.upstreamRevocation,
		).toBe(false);
	});

	test("revoke audit failure preserves access; deletion failure never reopens disabled access", async () => {
		const binding = await service.create(input(), owner);
		const old = row(binding.id);
		lease("lease-a", binding.id);
		failAudit();
		await failure(() => service.revoke(binding.id, owner));
		expect(row(binding.id)).toEqual(old);
		expect(leaseStatus("lease-a")).toBe("active");
		expect(await service.resolve(binding.id)).toBe(oldSecret);
		db.$client.exec("DROP TRIGGER synthetic_audit_failure");
		store.failRemove = true;
		const error = await failure(() => service.revoke(binding.id, owner));
		expect(error.message).toBe(
			"Credential disabled; local secret cleanup pending",
		);
		expect(service.get(binding.id)).toMatchObject({
			status: "revoked",
			version: 2,
		});
		expect(leaseStatus("lease-a")).toBe("revoked");
		await expect(service.resolve(binding.id)).rejects.toThrow("unavailable");
		store.failRemove = false;
		expect((await service.revoke(binding.id, owner)).status).toBe("revoked");
		expect(store.values.size).toBe(0);
	});

	test("no plaintext appears in DTOs, audits, logs, exception messages, stack or cause", async () => {
		const spies = [
			spyOn(console, "log"),
			spyOn(console, "warn"),
			spyOn(console, "error"),
		];
		try {
			const binding = await service.create(input(), owner);
			await service.rotate(binding.id, newSecret, owner);
			await service.revoke(binding.id, owner);
			const events = db.select().from(auditEvents).all();
			for (const event of events) {
				expect(event.actor).toBe(owner);
				expect(event.traceId).toStartWith("trace_");
				expect(JSON.stringify(event)).not.toContain(oldSecret);
				expect(JSON.stringify(event)).not.toContain(newSecret);
			}
			for (const spy of spies) expect(spy).not.toHaveBeenCalled();
		} finally {
			for (const spy of spies) spy.mockRestore();
		}
	});
});

describe("test-only FileSecretStore (no real Keychain operations)", () => {
	test("Keychain implements the interface without invoking its methods", () => {
		const keychain: SecretStore = new KeychainSecretStore();
		for (const method of [keychain.set, keychain.get, keychain.remove])
			expect(typeof method).toBe("function");
	});

	test("production construction is rejected regardless of the caller's test label", async () => {
		const directory = await mkdtemp(
			join(tmpdir(), "ctxmoor-secret-synthetic-"),
		);
		const environment = process.env.NODE_ENV;
		try {
			expect(
				() => new FileSecretStore(directory, "production" as "test"),
			).toThrow("test-only");
			process.env.NODE_ENV = "production";
			expect(() => new FileSecretStore(directory, "test")).toThrow("test-only");
		} finally {
			if (environment === undefined) delete process.env.NODE_ENV;
			else process.env.NODE_ENV = environment;
			await rm(directory, { recursive: true, force: true });
		}
	});

	test("private directory, hashed traversal-safe names and exact values including newlines", async () => {
		const root = await mkdtemp(join(tmpdir(), "ctxmoor-secret-synthetic-"));
		const directory = join(root, "vault");
		const fileStore = new FileSecretStore(directory, "test");
		const serviceName = "../../service:synthetic";
		const account = "../../../account";
		try {
			await fileStore.set(serviceName, account, `${oldSecret}\n`);
			expect(await fileStore.get(serviceName, account)).toBe(`${oldSecret}\n`);
			expect((await lstat(directory)).mode & 0o777).toBe(0o700);
			const files = await readdir(directory);
			expect(files).toHaveLength(1);
			expect(files[0]).toMatch(/^[a-f0-9]{64}\.secret$/);
			expect((await lstat(join(directory, files[0]!))).mode & 0o777).toBe(
				0o600,
			);
			await fileStore.set(serviceName, account, newSecret);
			expect(await fileStore.get(serviceName, account)).toBe(newSecret);
			await fileStore.set("a", "bc", "synthetic-A");
			await fileStore.set("ab", "c", "synthetic-B");
			expect(await fileStore.get("a", "bc")).toBe("synthetic-A");
			expect(await fileStore.get("ab", "c")).toBe("synthetic-B");
			await fileStore.remove(serviceName, account);
			await fileStore.remove(serviceName, account);
			await failure(() => fileStore.get(serviceName, account));
		} finally {
			await rm(root, { recursive: true, force: true });
		}
	});

	test("symlink files/directories and non-private existing paths fail without overwriting targets", async () => {
		const root = await mkdtemp(join(tmpdir(), "ctxmoor-secret-synthetic-"));
		const directory = join(root, "vault");
		const target = join(root, "target");
		try {
			await mkdir(directory, { mode: 0o700 });
			await writeFile(target, oldSecret, { mode: 0o600 });
			const hash = createHash("sha256")
				.update("service")
				.update("\0")
				.update("account")
				.digest("hex");
			await symlink(target, join(directory, `${hash}.secret`));
			const fileStore = new FileSecretStore(directory, "test");
			await failure(() => fileStore.set("service", "account", newSecret));
			await failure(() => fileStore.get("service", "account"));
			expect(await readFile(target, "utf8")).toBe(oldSecret);
			await symlink(directory, join(root, "link"));
			await failure(() =>
				new FileSecretStore(join(root, "link"), "test").set(
					"service",
					"account",
					newSecret,
				),
			);
			await chmod(directory, 0o755);
			await failure(() => fileStore.set("other", "account", newSecret));
			expect(await readFile(target, "utf8")).toBe(oldSecret);
		} finally {
			await rm(root, { recursive: true, force: true });
		}
	});
});
