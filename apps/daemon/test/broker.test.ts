import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { credentialHandleSchema } from "@ctxmoor/core";
import {
	type CredentialBroker,
	createCredentialBroker,
} from "../src/broker/credential-broker";
import { createFileSecretStore } from "../src/broker/secret-store";
import { type DbHandle, openDatabase } from "../src/db/client";
import { migrateDatabase } from "../src/db/migrate";
import { credentialBindings } from "../src/db/schema";

const PLAINTEXT = "fixture-secret-alpha-0001";

describe("credential broker (file backend)", () => {
	let dir: string;
	let vault: string;
	let handle: DbHandle;
	let broker: CredentialBroker;

	beforeAll(() => {
		dir = mkdtempSync(join(tmpdir(), "ctxmoor-broker-"));
		vault = join(dir, "test-vault");
		handle = openDatabase(join(dir, "ctxmoor.db"));
		migrateDatabase(handle.db);
		broker = createCredentialBroker({
			db: handle.db,
			store: createFileSecretStore(vault),
		});
	});

	afterAll(() => {
		handle.close();
		rmSync(dir, { recursive: true, force: true });
	});

	test("create returns a test handle and never exposes plaintext", () => {
		const created = broker.create({
			provider: "github",
			secret: PLAINTEXT,
			scopes: ["mcp:github:read"],
			ttlSeconds: 3600,
		});
		expect(created.handle.startsWith("ctx_test_")).toBe(true);
		expect(credentialHandleSchema.safeParse(created.handle).success).toBe(true);
		expect(JSON.stringify(created)).not.toContain(PLAINTEXT);

		const [row] = handle.db.select().from(credentialBindings).all();
		expect(JSON.stringify(row)).not.toContain(PLAINTEXT);
		expect(row?.status).toBe("active");
		// Sanity: the broker can still recover it internally for the gateway.
		expect(broker.getSecret(created.id)).toBe(PLAINTEXT);
	});

	test("rotate invalidates the old handle immediately", () => {
		const created = broker.create({
			provider: "linear",
			secret: "first-secret",
			scopes: ["mcp:linear:read"],
			ttlSeconds: 3600,
		});
		const rotated = broker.rotate(created.id, "second-secret");
		expect(rotated.handle).not.toBe(created.handle);

		expect(broker.resolve(created.handle)).toBeNull();
		const resolved = broker.resolve(rotated.handle);
		expect(resolved?.bindingId).toBe(created.id);
		expect(resolved?.secret).toBe("second-secret");
	});

	test("list returns handles without plaintext", () => {
		const listed = broker.list();
		expect(listed.length).toBeGreaterThan(0);
		expect(JSON.stringify(listed)).not.toContain(PLAINTEXT);
		expect(
			listed.every(
				(item) => item.handle === null || item.handle.startsWith("ctx_test_"),
			),
		).toBe(true);
	});

	test("revoke deletes the vault entry and blocks resolution", () => {
		const created = broker.create({
			provider: "notion",
			secret: "notion-secret",
			scopes: ["mcp:notion:read"],
			ttlSeconds: 3600,
		});
		const revoked = broker.revoke(created.id);
		expect(revoked.status).toBe("revoked");
		expect(broker.resolve(created.handle)).toBeNull();
		expect(broker.getSecret(created.id)).toBeNull();
	});

	test("rejects empty secrets and invalid providers", () => {
		expect(() =>
			broker.create({
				provider: "github",
				secret: "",
				scopes: ["mcp:github:read"],
				ttlSeconds: 60,
			}),
		).toThrow("INVALID_INPUT");
		expect(() =>
			broker.create({
				provider: "Bad Provider",
				secret: "x",
				scopes: ["mcp:github:read"],
				ttlSeconds: 60,
			}),
		).toThrow("INVALID_INPUT");
	});

	test("missing credentials report a domain error", () => {
		expect(() => broker.rotate("cred_missing", "x")).toThrow(
			"CREDENTIAL_NOT_FOUND",
		);
		expect(() => broker.revoke("cred_missing")).toThrow("CREDENTIAL_NOT_FOUND");
	});
});
