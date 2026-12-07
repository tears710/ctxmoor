import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import {
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	statSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	type ContentCipher,
	createContentCipher,
	createEnvKeyCipher,
	createFileKeyCipher,
} from "../src/services/content-cipher";

const MODULE_PATH = join(import.meta.dir, "../src/services/content-cipher.ts");
const IV_BYTES = 12;
const TAG_BYTES = 16;

let root: string;

beforeEach(() => {
	root = mkdtempSync(join(tmpdir(), "ctxmoor-content-cipher-"));
});

afterEach(() => {
	rmSync(root, { recursive: true, force: true });
});

function cipher(key: Buffer = randomBytes(32)): ContentCipher {
	return createContentCipher(key, { keyLocator: "file:test", keyVersion: 1 });
}

function unpack(payload: string): Buffer {
	return Buffer.from(payload.slice(payload.indexOf(".") + 1), "base64");
}

function pack(iv: Buffer, tag: Buffer, body: Buffer): string {
	return `v1.${Buffer.concat([iv, tag, body]).toString("base64")}`;
}

function mode(path: string): number {
	return statSync(path).mode & 0o777;
}

/**
 * The process fallback is a module singleton, so every `getDefaultCipher` /
 * `setDefaultCipher` assertion runs in a child to keep the shared test process
 * untouched.
 */
function runCipherChild<T>(body: string, env: Record<string, string> = {}): T {
	const source = `
		const cipher = await import(${JSON.stringify(MODULE_PATH)});
		const result = await (async () => {${body}})();
		process.stdout.write(JSON.stringify(result));
	`;
	const baseEnv = { ...process.env };
	delete baseEnv.CTXMOOR_CONTENT_KEY;
	const proc = Bun.spawnSync({
		cmd: [process.execPath, "-e", source],
		cwd: process.cwd(),
		env: { ...baseEnv, ...env },
		stdout: "pipe",
		stderr: "pipe",
	});
	if (proc.exitCode !== 0) {
		throw new Error(`cipher child failed: ${proc.stderr.toString()}`);
	}
	return JSON.parse(proc.stdout.toString()) as T;
}

describe("content cipher envelope", () => {
	test("round-trips text and packs iv, tag and body under a v1 prefix", () => {
		const sut = cipher();
		const payload = sut.encrypt("local first");
		expect(payload).toMatch(/^v1\.[A-Za-z0-9+/]+={0,2}$/);
		expect(sut.decrypt(payload)).toBe("local first");
		const packed = unpack(payload);
		expect(packed.length).toBe(
			IV_BYTES + TAG_BYTES + Buffer.byteLength("local first"),
		);
	});

	test("round-trips multibyte utf-8 without truncating", () => {
		const sut = cipher();
		const text = "李哲的上下文 · café · 🦭";
		expect(sut.decrypt(sut.encrypt(text))).toBe(text);
	});

	test("round-trips an empty body as iv plus tag only", () => {
		const sut = cipher();
		const payload = sut.encrypt("");
		expect(unpack(payload).length).toBe(IV_BYTES + TAG_BYTES);
		expect(sut.decrypt(payload)).toBe("");
	});

	test("round-trips a body larger than one cipher block", () => {
		const sut = cipher();
		const text = "上下文".repeat(20_000);
		expect(sut.decrypt(sut.encrypt(text))).toBe(text);
	});

	test("uses a fresh iv per call so equal plaintexts differ", () => {
		const sut = cipher();
		const payloads = Array.from({ length: 20 }, () => sut.encrypt("same"));
		expect(new Set(payloads).size).toBe(20);
		const ivs = payloads.map((payload) =>
			unpack(payload).subarray(0, IV_BYTES).toString("hex"),
		);
		expect(new Set(ivs).size).toBe(20);
		for (const payload of payloads) {
			expect(sut.decrypt(payload)).toBe("same");
		}
	});

	test("carries the key locator and version it was constructed with", () => {
		const sut = createContentCipher(randomBytes(32), {
			keyLocator: "file:content-v2",
			keyVersion: 7,
		});
		expect(sut.keyLocator).toBe("file:content-v2");
		expect(sut.keyVersion).toBe(7);
	});

	test("rejects keys that are not 32 bytes", () => {
		for (const size of [0, 16, 31, 33, 64]) {
			expect(() =>
				createContentCipher(Buffer.alloc(size), {
					keyLocator: "file:test",
					keyVersion: 1,
				}),
			).toThrow("content key must be 32 bytes");
		}
	});
});

describe("content cipher authentication", () => {
	test("rejects a payload sealed under a different key", () => {
		const payload = cipher().encrypt("secret");
		expect(() => cipher().decrypt(payload)).toThrow();
	});

	test("rejects a flipped body byte", () => {
		const sut = cipher();
		const packed = unpack(sut.encrypt("secret"));
		const body = Buffer.from(packed.subarray(IV_BYTES + TAG_BYTES));
		body.writeUInt8(body.readUInt8(0) ^ 0xff, 0);
		const tampered = pack(
			packed.subarray(0, IV_BYTES),
			packed.subarray(IV_BYTES, IV_BYTES + TAG_BYTES),
			body,
		);
		expect(() => sut.decrypt(tampered)).toThrow();
	});

	test("rejects a flipped tag byte", () => {
		const sut = cipher();
		const packed = unpack(sut.encrypt("secret"));
		const tag = Buffer.from(packed.subarray(IV_BYTES, IV_BYTES + TAG_BYTES));
		tag.writeUInt8(tag.readUInt8(0) ^ 0xff, 0);
		const tampered = pack(
			packed.subarray(0, IV_BYTES),
			tag,
			packed.subarray(IV_BYTES + TAG_BYTES),
		);
		expect(() => sut.decrypt(tampered)).toThrow();
	});

	test("rejects a flipped iv byte", () => {
		const sut = cipher();
		const packed = unpack(sut.encrypt("secret"));
		const iv = Buffer.from(packed.subarray(0, IV_BYTES));
		iv.writeUInt8(iv.readUInt8(0) ^ 0xff, 0);
		const tampered = pack(
			iv,
			packed.subarray(IV_BYTES, IV_BYTES + TAG_BYTES),
			packed.subarray(IV_BYTES + TAG_BYTES),
		);
		expect(() => sut.decrypt(tampered)).toThrow();
	});

	test("rejects a payload shorter than iv plus tag", () => {
		const sut = cipher();
		const truncated = `v1.${Buffer.alloc(IV_BYTES + TAG_BYTES - 1).toString("base64")}`;
		expect(() => sut.decrypt(truncated)).toThrow(
			"ciphertext payload is truncated",
		);
		expect(() => sut.decrypt("v1.")).toThrow("ciphertext payload is truncated");
	});

	test("treats exactly iv plus tag as an empty body, not as truncation", () => {
		const sut = cipher();
		const packed = `v1.${Buffer.alloc(IV_BYTES + TAG_BYTES).toString("base64")}`;
		expect(() => sut.decrypt(packed)).toThrow();
		expect(() => sut.decrypt(packed)).not.toThrow(
			"ciphertext payload is truncated",
		);
	});

	test("rejects payloads without a v1 prefix", () => {
		const sut = cipher();
		const body = unpack(sut.encrypt("secret")).toString("base64");
		for (const payload of [
			"",
			"v1",
			body,
			`v2.${body}`,
			`V1.${body}`,
			`.${body}`,
		]) {
			expect(() => sut.decrypt(payload)).toThrow(
				"unsupported ciphertext payload",
			);
		}
	});
});

describe("env content key", () => {
	test("accepts base64, hex and upper-case hex for the same key bytes", () => {
		const key = randomBytes(32);
		const fromBase64 = createEnvKeyCipher(key.toString("base64"));
		const fromHex = createEnvKeyCipher(key.toString("hex"));
		const fromUpperHex = createEnvKeyCipher(key.toString("hex").toUpperCase());
		const payload = fromBase64.encrypt("shared key");
		expect(fromHex.decrypt(payload)).toBe("shared key");
		expect(fromUpperHex.decrypt(payload)).toBe("shared key");
		expect(fromBase64.decrypt(fromHex.encrypt("shared key"))).toBe(
			"shared key",
		);
	});

	test("trims surrounding whitespace before decoding", () => {
		const key = randomBytes(32);
		const sut = createEnvKeyCipher(`  ${key.toString("base64")}\n`);
		expect(
			sut.decrypt(
				createContentCipher(key, {
					keyLocator: "file:test",
					keyVersion: 1,
				}).encrypt("trimmed"),
			),
		).toBe("trimmed");
	});

	test("reports the env locator and version 1", () => {
		const sut = createEnvKeyCipher(randomBytes(32).toString("base64"));
		expect(sut.keyLocator).toBe("env:CTXMOOR_CONTENT_KEY");
		expect(sut.keyVersion).toBe(1);
	});

	test("rejects keys that decode to the wrong length", () => {
		for (const raw of [
			"",
			"deadbeef",
			Buffer.alloc(16).toString("base64"),
			"z".repeat(64),
		]) {
			expect(() => createEnvKeyCipher(raw)).toThrow(
				"content key must be 32 bytes (base64 or hex)",
			);
		}
	});
});

describe("file content key", () => {
	test("creates a 0700 key directory and a 0600 key file", () => {
		const sut = createFileKeyCipher(root);
		const keyDir = join(root, "keys");
		const keyPath = join(keyDir, "content-v1.key");
		expect(mode(keyDir)).toBe(0o700);
		expect(mode(keyPath)).toBe(0o600);
		expect(sut.keyLocator).toBe("file:content-v1");
		expect(sut.keyVersion).toBe(1);
		expect(Buffer.from(readFileSync(keyPath, "utf8"), "base64").length).toBe(
			32,
		);
	});

	test("creates missing parent directories", () => {
		const dir = join(root, "nested", "data");
		const sut = createFileKeyCipher(dir);
		expect(sut.decrypt(sut.encrypt("nested"))).toBe("nested");
		expect(mode(join(dir, "keys"))).toBe(0o700);
	});

	test("reuses the persisted key across calls without rewriting it", () => {
		const first = createFileKeyCipher(root);
		const keyPath = join(root, "keys", "content-v1.key");
		const before = readFileSync(keyPath, "utf8");
		const payload = first.encrypt("persisted");
		const second = createFileKeyCipher(root);
		expect(second.decrypt(payload)).toBe("persisted");
		expect(readFileSync(keyPath, "utf8")).toBe(before);
	});

	test("adopts a key file that already exists", () => {
		const key = randomBytes(32);
		mkdirSync(join(root, "keys"), { recursive: true });
		writeFileSync(
			join(root, "keys", "content-v1.key"),
			key.toString("base64"),
			{ mode: 0o600 },
		);
		const seeded = createContentCipher(key, {
			keyLocator: "file:test",
			keyVersion: 1,
		});
		expect(createFileKeyCipher(root).decrypt(seeded.encrypt("adopted"))).toBe(
			"adopted",
		);
	});

	test("fails on an existing key of the wrong length instead of replacing it", () => {
		mkdirSync(join(root, "keys"), { recursive: true });
		const keyPath = join(root, "keys", "content-v1.key");
		const raw = Buffer.alloc(16).toString("base64");
		writeFileSync(keyPath, raw, { mode: 0o600 });
		expect(() => createFileKeyCipher(root)).toThrow(
			"content key must be 32 bytes (base64 or hex)",
		);
		expect(readFileSync(keyPath, "utf8")).toBe(raw);
	});

	test("tightens an existing key directory but leaves the key file mode alone", () => {
		const keyDir = join(root, "keys");
		mkdirSync(keyDir, { recursive: true, mode: 0o755 });
		const keyPath = join(keyDir, "content-v1.key");
		writeFileSync(keyPath, randomBytes(32).toString("base64"), { mode: 0o644 });
		createFileKeyCipher(root);
		expect(mode(keyDir)).toBe(0o700);
		expect(mode(keyPath)).toBe(0o644);
	});
});

describe("process fallback cipher", () => {
	test("uses CTXMOOR_CONTENT_KEY and caches it for the process", () => {
		const raw = randomBytes(32).toString("base64");
		const result = runCipherChild<{
			locator: string;
			version: number;
			cached: boolean;
			ignoresLaterEnvChange: boolean;
			text: string;
			payload: string;
		}>(
			`
			const first = cipher.getDefaultCipher();
			const second = cipher.getDefaultCipher();
			const payload = first.encrypt("env body");
			const text = second.decrypt(payload);
			process.env.CTXMOOR_CONTENT_KEY = "0".repeat(64);
			return {
				locator: first.keyLocator,
				version: first.keyVersion,
				cached: first === second,
				ignoresLaterEnvChange: cipher.getDefaultCipher() === first,
				text,
				payload,
			};
			`,
			{ CTXMOOR_CONTENT_KEY: raw },
		);
		expect(result.locator).toBe("env:CTXMOOR_CONTENT_KEY");
		expect(result.version).toBe(1);
		expect(result.cached).toBe(true);
		expect(result.ignoresLaterEnvChange).toBe(true);
		expect(result.text).toBe("env body");
		expect(createEnvKeyCipher(raw).decrypt(result.payload)).toBe("env body");
	});

	test("falls back to an ephemeral key and honours setDefaultCipher", () => {
		const result = runCipherChild<{
			locator: string;
			version: number;
			cached: boolean;
			payload: string;
			overridden: boolean;
			overrideLocator: string;
			overrideVersion: number;
			overrideText: string;
		}>(`
			const first = cipher.getDefaultCipher();
			const second = cipher.getDefaultCipher();
			const payload = first.encrypt("ephemeral body");
			const replacement = cipher.createContentCipher(Buffer.alloc(32, 7), {
				keyLocator: "file:replacement",
				keyVersion: 9,
			});
			cipher.setDefaultCipher(replacement);
			const after = cipher.getDefaultCipher();
			return {
				locator: first.keyLocator,
				version: first.keyVersion,
				cached: first === second,
				payload,
				overridden: after === replacement,
				overrideLocator: after.keyLocator,
				overrideVersion: after.keyVersion,
				overrideText: after.decrypt(replacement.encrypt("after")),
			};
		`);
		expect(result.locator).toBe("ephemeral:process");
		expect(result.version).toBe(1);
		expect(result.cached).toBe(true);
		expect(result.overridden).toBe(true);
		expect(result.overrideLocator).toBe("file:replacement");
		expect(result.overrideVersion).toBe(9);
		expect(result.overrideText).toBe("after");

		const other = runCipherChild<{ decrypted: boolean }>(
			`
			try {
				cipher.getDefaultCipher().decrypt(process.env.CTXMOOR_TEST_PAYLOAD);
				return { decrypted: true };
			} catch {
				return { decrypted: false };
			}
		`,
			{ CTXMOOR_TEST_PAYLOAD: result.payload },
		);
		expect(other.decrypted).toBe(false);
	});

	test("surfaces an invalid CTXMOOR_CONTENT_KEY instead of falling back", () => {
		const result = runCipherChild<{ threw: boolean; message: string }>(
			`
			try {
				cipher.getDefaultCipher();
				return { threw: false, message: "" };
			} catch (error) {
				return { threw: true, message: error.message };
			}
		`,
			{ CTXMOOR_CONTENT_KEY: "not-a-key" },
		);
		expect(result.threw).toBe(true);
		expect(result.message).toBe("content key must be 32 bytes (base64 or hex)");
	});
});
