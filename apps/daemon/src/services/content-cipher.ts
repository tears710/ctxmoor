import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const ALGORITHM = "aes-256-gcm";
const IV_BYTES = 12;
const TAG_BYTES = 16;
const KEY_BYTES = 32;
const PAYLOAD_PREFIX = "v1";

/**
 * AEAD wrapper for document bodies. The database stores only ciphertext plus
 * the key locator/version; key material lives outside the data plane.
 */
export interface ContentCipher {
	readonly keyLocator: string;
	readonly keyVersion: number;
	encrypt(plaintext: string): string;
	decrypt(payload: string): string;
}

function decodeKey(raw: string): Buffer {
	const trimmed = raw.trim();
	const key = /^[0-9a-f]{64}$/i.test(trimmed)
		? Buffer.from(trimmed, "hex")
		: Buffer.from(trimmed, "base64");
	if (key.length !== KEY_BYTES) {
		throw new Error("content key must be 32 bytes (base64 or hex)");
	}
	return key;
}

export function createContentCipher(
	key: Buffer,
	options: { keyLocator: string; keyVersion: number },
): ContentCipher {
	if (key.length !== KEY_BYTES) {
		throw new Error("content key must be 32 bytes");
	}
	return {
		keyLocator: options.keyLocator,
		keyVersion: options.keyVersion,
		encrypt(plaintext: string): string {
			const iv = randomBytes(IV_BYTES);
			const cipher = createCipheriv(ALGORITHM, key, iv);
			const encrypted = Buffer.concat([
				cipher.update(plaintext, "utf8"),
				cipher.final(),
			]);
			const tag = cipher.getAuthTag();
			return [
				PAYLOAD_PREFIX,
				Buffer.concat([iv, tag, encrypted]).toString("base64"),
			].join(".");
		},
		decrypt(payload: string): string {
			const separator = payload.indexOf(".");
			if (separator <= 0 || payload.slice(0, separator) !== PAYLOAD_PREFIX) {
				throw new Error("unsupported ciphertext payload");
			}
			const packed = Buffer.from(payload.slice(separator + 1), "base64");
			if (packed.length < IV_BYTES + TAG_BYTES) {
				throw new Error("ciphertext payload is truncated");
			}
			const iv = packed.subarray(0, IV_BYTES);
			const tag = packed.subarray(IV_BYTES, IV_BYTES + TAG_BYTES);
			const body = packed.subarray(IV_BYTES + TAG_BYTES);
			const decipher = createDecipheriv(ALGORITHM, key, iv);
			decipher.setAuthTag(tag);
			return Buffer.concat([decipher.update(body), decipher.final()]).toString(
				"utf8",
			);
		},
	};
}

/** Loads or creates the 0600 local key used by the daemon. */
export function createFileKeyCipher(dir: string): ContentCipher {
	const keyDir = join(dir, "keys");
	mkdirSync(keyDir, { recursive: true, mode: 0o700 });
	chmodSync(keyDir, 0o700);
	const path = join(keyDir, "content-v1.key");
	let raw: string;
	try {
		raw = readFileSync(path, "utf8");
	} catch {
		raw = randomBytes(KEY_BYTES).toString("base64");
		writeFileSync(path, raw, { mode: 0o600 });
		chmodSync(path, 0o600);
	}
	return createContentCipher(decodeKey(raw), {
		keyLocator: "file:content-v1",
		keyVersion: 1,
	});
}

export function createEnvKeyCipher(raw: string): ContentCipher {
	return createContentCipher(decodeKey(raw), {
		keyLocator: "env:CTXMOOR_CONTENT_KEY",
		keyVersion: 1,
	});
}

let ephemeral: ContentCipher | null = null;

/**
 * Process-scoped fallback for tests and one-off services. Production callers
 * pass a file/env cipher through the app so restarts keep decrypting.
 */
export function getDefaultCipher(): ContentCipher {
	if (ephemeral) {
		return ephemeral;
	}
	const configured = process.env.CTXMOOR_CONTENT_KEY;
	ephemeral = configured
		? createEnvKeyCipher(configured)
		: createContentCipher(randomBytes(KEY_BYTES), {
				keyLocator: "ephemeral:process",
				keyVersion: 1,
			});
	return ephemeral;
}

/** Test helper: replaces the process fallback (does not touch persisted data). */
export function setDefaultCipher(cipher: ContentCipher): void {
	ephemeral = cipher;
}
