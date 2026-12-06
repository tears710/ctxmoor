import { readdir, readFile } from "node:fs/promises";
import type { DirEntry, FileReader } from "./types";

export class SensitiveFileError extends Error {
	constructor(path: string) {
		super(`refusing to read sensitive file: ${path}`);
		this.name = "SensitiveFileError";
	}
}

const SENSITIVE_BASENAMES = [
	/^auth\.json$/i,
	/^\.?credentials?\.json$/i,
	/^cookies?(\.json)?$/i,
	/^tokens?(\.json)?$/i,
	/^secrets?(\.json)?$/i,
	/^\.netrc$/i,
	/^\.env(\..+)?$/i,
];

/**
 * Adapters only ever request known config paths, so this guard is defence in
 * depth for spec §8 rule 1: never read auth/token/cookie material.
 */
export function assertReadablePath(path: string): void {
	const base = path.split("/").pop() ?? path;
	if (SENSITIVE_BASENAMES.some((pattern) => pattern.test(base))) {
		throw new SensitiveFileError(base);
	}
}

function isMissing(error: unknown): boolean {
	const code = (error as { code?: string } | null)?.code;
	return code === "ENOENT" || code === "ENOTDIR";
}

/** Real file reader; missing files surface as errors, missing dirs as []. */
export class NodeFileReader implements FileReader {
	async readFile(path: string): Promise<string> {
		assertReadablePath(path);
		return readFile(path, "utf8");
	}

	async readDir(path: string): Promise<DirEntry[]> {
		assertReadablePath(path);
		try {
			const entries = await readdir(path, { withFileTypes: true });
			return entries
				.filter((entry) => entry.isDirectory() || entry.isFile())
				.map((entry) => ({
					name: entry.name,
					isDirectory: entry.isDirectory(),
				}));
		} catch (error) {
			if (isMissing(error)) {
				return [];
			}
			throw error;
		}
	}
}
