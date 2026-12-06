import { randomBytes, timingSafeEqual } from "node:crypto";
import {
	chmodSync,
	existsSync,
	mkdirSync,
	readFileSync,
	writeFileSync,
} from "node:fs";
import { join } from "node:path";

export const CONSOLE_TOKEN_FILE = "console-token";

/**
 * The console token is the daemon's local owner credential. It is stored in a
 * 0600 file under the data dir and never written to the database, logs or
 * audit rows. The web console exchanges it for access through `auth.check`.
 */
export function readConsoleToken(dataDir: string): string | null {
	const path = join(dataDir, CONSOLE_TOKEN_FILE);
	if (!existsSync(path)) {
		return null;
	}
	const token = readFileSync(path, "utf8").trim();
	return token.length > 0 ? token : null;
}

export function ensureConsoleToken(
	dataDir: string,
	explicit?: string,
): { token: string; path: string } {
	const path = join(dataDir, CONSOLE_TOKEN_FILE);
	const trimmed = explicit?.trim();
	if (trimmed) {
		return { token: trimmed, path };
	}
	const existing = readConsoleToken(dataDir);
	if (existing) {
		return { token: existing, path };
	}
	mkdirSync(dataDir, { recursive: true, mode: 0o700 });
	const token = randomBytes(32).toString("base64url");
	writeFileSync(path, `${token}\n`, { mode: 0o600 });
	chmodSync(path, 0o600);
	return { token, path };
}

/** Constant-time comparison; length mismatch is rejected without hashing. */
export function consoleTokenMatches(
	expected: string,
	candidate: string,
): boolean {
	const left = Buffer.from(expected);
	const right = Buffer.from(candidate);
	if (left.length !== right.length) {
		return false;
	}
	return timingSafeEqual(left, right);
}
