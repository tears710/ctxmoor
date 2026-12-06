import type { AgentKind, ScanCandidate } from "@ctxmoor/core";

export interface DirEntry {
	name: string;
	isDirectory: boolean;
}

/**
 * Read-only file access. Adapters receive this interface instead of touching
 * `node:fs` so tests can inject fixtures or a hanging reader (spec §8 rule 3).
 */
export interface FileReader {
	readFile(path: string): Promise<string>;
	/** Returns an empty list when the directory does not exist. */
	readDir(path: string): Promise<DirEntry[]>;
}

export type ScanWarningCode =
	| "missing-config"
	| "config-drift"
	| "unreadable-skill"
	| "disabled-hint"
	| "duplicate-config";

export interface ScanWarning {
	kind: AgentKind;
	code: ScanWarningCode;
	message: string;
	path?: string;
}

/** What one adapter observed for one client; never merged across clients. */
export interface AdapterOutput {
	candidates: ScanCandidate[];
	warnings: ScanWarning[];
	errors: string[];
	/** Config path -> sha256 of the content that was actually parsed. */
	hashes: Record<string, string>;
}

export interface AdapterContext {
	homeDir: string;
	fs: FileReader;
}

export interface ScanAdapter {
	kind: AgentKind;
	/** Display name stored on the discovered agent candidate. */
	name: string;
	scan(ctx: AdapterContext): Promise<AdapterOutput>;
}
