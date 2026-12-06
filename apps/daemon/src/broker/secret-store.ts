import {
	chmodSync,
	mkdirSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { join } from "node:path";

/**
 * Opaque secret storage used by the credential broker. The `security` backend
 * is macOS Keychain via `/usr/bin/security` (spec D-07); the `file` backend is
 * a base64 test vault enabled only under NODE_ENV=test.
 */
export interface SecretStore {
	readonly kind: "security" | "file";
	put(service: string, account: string, value: string): void;
	get(service: string, account: string): string | null;
	delete(service: string, account: string): void;
}

interface SecurityResult {
	code: number;
	stdout: string;
	stderr: string;
}

function runSecurity(args: string[]): SecurityResult {
	const proc = Bun.spawnSync({
		cmd: ["/usr/bin/security", ...args],
		stdout: "pipe",
		stderr: "pipe",
	});
	return {
		code: proc.exitCode ?? 1,
		stdout: proc.stdout.toString().trim(),
		stderr: proc.stderr.toString(),
	};
}

/** macOS Keychain backend: `security add/find/delete-generic-password`. */
export function createSecuritySecretStore(): SecretStore {
	return {
		kind: "security",
		put(service, account, value) {
			const result = runSecurity([
				"add-generic-password",
				"-U",
				"-s",
				service,
				"-a",
				account,
				"-w",
				value,
			]);
			if (result.code !== 0) {
				throw new Error("keychain write failed");
			}
		},
		get(service, account) {
			const result = runSecurity([
				"find-generic-password",
				"-s",
				service,
				"-a",
				account,
				"-w",
			]);
			if (result.code !== 0) {
				return null;
			}
			return result.stdout;
		},
		delete(service, account) {
			runSecurity(["delete-generic-password", "-s", service, "-a", account]);
		},
	};
}

function vaultFileName(service: string, account: string): string {
	// base64url of "service\0account" keeps the filename portable and traversal-free.
	const raw = Buffer.from(`${service}\u0000${account}`, "utf8").toString(
		"base64url",
	);
	return `${raw}.secret`;
}

/**
 * File test vault. Stores `base64(value)` in `<dir>/<name>.secret` with 0600.
 * Refuses to construct outside tests via the caller's NODE_ENV check.
 */
export function createFileSecretStore(dir: string): SecretStore {
	mkdirSync(dir, { recursive: true, mode: 0o700 });
	chmodSync(dir, 0o700);
	console.warn(
		`[ctxmoor] USING INSECURE FILE KEYCHAIN BACKEND at ${dir} (test only)`,
	);
	return {
		kind: "file",
		put(service, account, value) {
			const path = join(dir, vaultFileName(service, account));
			writeFileSync(path, Buffer.from(value, "utf8").toString("base64"), {
				mode: 0o600,
			});
			chmodSync(path, 0o600);
		},
		get(service, account) {
			try {
				const encoded = readFileSync(
					join(dir, vaultFileName(service, account)),
					"utf8",
				);
				return Buffer.from(encoded, "base64").toString("utf8");
			} catch {
				return null;
			}
		},
		delete(service, account) {
			rmSync(join(dir, vaultFileName(service, account)), { force: true });
		},
	};
}
