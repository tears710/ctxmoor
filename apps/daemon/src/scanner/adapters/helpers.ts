import { join } from "node:path";
import { type AgentKind, redact, type ScanCandidate } from "@ctxmoor/core";
import { parseFrontMatter } from "../config";
import { sha256Hex } from "../hash";
import type { AdapterOutput, FileReader, ScanWarning } from "../types";

export interface ConfigRead {
	path: string;
	text: string;
	hash: string;
}

export function isMissingError(error: unknown): boolean {
	const code = (error as { code?: string } | null)?.code;
	return code === "ENOENT" || code === "ENOTDIR";
}

/** Reads one config file. Missing is not an error; unreadable content is. */
export async function tryReadConfig(
	reader: FileReader,
	path: string,
): Promise<{ read: ConfigRead | null; error: string | null }> {
	try {
		const text = await reader.readFile(path);
		return { read: { path, text, hash: sha256Hex(text) }, error: null };
	} catch (error) {
		if (isMissingError(error)) {
			return { read: null, error: null };
		}
		const message = error instanceof Error ? error.message : String(error);
		return { read: null, error: redact(message) };
	}
}

export interface McpCandidateInput {
	kind: AgentKind;
	name: string;
	configPath: string;
	configHash: string;
	transport: "stdio" | "http";
	endpoint: string | null;
	command: string | null;
	args: string[];
	envKeys: string[];
	disabled: boolean;
}

export function mcpCandidate(input: McpCandidateInput): ScanCandidate {
	return {
		kind: "mcp",
		name: input.name,
		configPath: input.configPath,
		configHash: input.configHash,
		detail: {
			client: input.kind,
			transport: input.transport,
			endpoint: input.endpoint,
			command: input.command,
			// Values are never kept: env/args may carry credentials.
			args: input.args.map((arg) => redact(arg)),
			envKeys: input.envKeys,
			disabled: input.disabled,
			tools: [],
		},
	};
}

export function disabledWarning(
	kind: AgentKind,
	name: string,
	configPath: string,
): ScanWarning {
	return {
		kind,
		code: "disabled-hint",
		path: configPath,
		message: `MCP server "${name}" is marked disabled in config; treated as a hint only (spec §8 rule 2)`,
	};
}

export function agentCandidate(input: {
	kind: AgentKind;
	name: string;
	configPath: string | null;
	configHash: string | null;
	detail: Record<string, unknown>;
}): ScanCandidate {
	return {
		kind: "agent",
		name: input.name,
		configPath: input.configPath,
		configHash: input.configHash,
		detail: input.detail,
	};
}

/**
 * Enumerates `<skillsDir>/<entry>/SKILL.md`. Skill bodies are never returned;
 * only name/version/description metadata and a content hash.
 */
export async function collectSkills(input: {
	reader: FileReader;
	kind: AgentKind;
	skillsDir: string;
	warnings: ScanWarning[];
	errors: string[];
	hashes: Record<string, string>;
}): Promise<ScanCandidate[]> {
	const { reader, kind, skillsDir, warnings, errors, hashes } = input;
	let entries: Awaited<ReturnType<FileReader["readDir"]>>;
	try {
		entries = await reader.readDir(skillsDir);
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		errors.push(redact(message));
		return [];
	}

	const candidates: ScanCandidate[] = [];
	const skillDirs = entries
		.filter((entry) => entry.isDirectory)
		.sort((left, right) => left.name.localeCompare(right.name));
	for (const entry of skillDirs) {
		const skillDir = join(skillsDir, entry.name);
		const skillPath = join(skillDir, "SKILL.md");
		const { read, error } = await tryReadConfig(reader, skillPath);
		if (error) {
			errors.push(error);
			continue;
		}
		if (!read) {
			warnings.push({
				kind,
				code: "unreadable-skill",
				path: skillPath,
				message: `skill directory "${entry.name}" has no SKILL.md; skipped`,
			});
			continue;
		}
		const { attributes } = parseFrontMatter(read.text);
		hashes[skillPath] = read.hash;
		candidates.push({
			kind: "skill",
			name: attributes.name ?? entry.name,
			configPath: skillPath,
			configHash: read.hash,
			detail: {
				client: kind,
				skillDir,
				version: attributes.version ?? null,
				description: attributes.description ?? null,
			},
		});
	}
	return candidates;
}

export function emptyOutput(): AdapterOutput {
	return { candidates: [], warnings: [], errors: [], hashes: {} };
}

export interface ManifestEntry {
	path: string;
	bytes: number;
	hash: string;
}

const MANIFEST_MAX_ENTRIES = 200;
const MANIFEST_MAX_DEPTH = 4;

/**
 * Inventory of a memory/knowledge root: paths, sizes and content hashes only.
 * File bodies are read to hash them but never returned or persisted, so the
 * manifest stays usable while content ingestion remains gated (roadmap §5.3).
 */
export async function collectManifest(input: {
	reader: FileReader;
	root: string;
	client: AgentKind;
	warnings: ScanWarning[];
	errors: string[];
}): Promise<ManifestEntry[]> {
	const entries: ManifestEntry[] = [];
	// A root may be a single file (CLAUDE.md, AGENTS.md) or a directory.
	try {
		const text = await input.reader.readFile(input.root);
		entries.push({
			path: input.root,
			bytes: Buffer.byteLength(text, "utf8"),
			hash: sha256Hex(text),
		});
		return entries;
	} catch (error) {
		const code = (error as { code?: string } | null)?.code;
		if (code === "ENOENT") return entries;
		if (code !== "EISDIR" && code !== "ENOTDIR") {
			const message = error instanceof Error ? error.message : String(error);
			input.errors.push(redact(message));
			return entries;
		}
	}
	const walk = async (dir: string, depth: number): Promise<void> => {
		if (depth > MANIFEST_MAX_DEPTH || entries.length >= MANIFEST_MAX_ENTRIES) {
			return;
		}
		let listed: Awaited<ReturnType<FileReader["readDir"]>>;
		try {
			listed = await input.reader.readDir(dir);
		} catch (error) {
			if (isMissingError(error)) return;
			const message = error instanceof Error ? error.message : String(error);
			input.errors.push(redact(message));
			return;
		}
		for (const entry of listed.sort((left, right) =>
			left.name.localeCompare(right.name),
		)) {
			if (entries.length >= MANIFEST_MAX_ENTRIES) {
				input.warnings.push({
					kind: input.client,
					code: "config-drift",
					path: dir,
					message: `manifest truncated at ${MANIFEST_MAX_ENTRIES} entries`,
				});
				return;
			}
			const path = join(dir, entry.name);
			if (entry.isDirectory) {
				await walk(path, depth + 1);
				continue;
			}
			const { read, error } = await tryReadConfig(input.reader, path);
			if (error) {
				input.errors.push(error);
				continue;
			}
			if (!read) continue;
			entries.push({
				path,
				bytes: Buffer.byteLength(read.text, "utf8"),
				hash: read.hash,
			});
		}
	};
	await walk(input.root, 0);
	return entries;
}

/** Memory/knowledge candidate carrying an inventory, never file bodies. */
export function manifestCandidate(input: {
	kind: "memory" | "knowledge";
	client: AgentKind;
	name: string;
	root: string;
	scope: "user" | "project";
	entries: ManifestEntry[];
}): ScanCandidate {
	const single = input.entries.length === 1 ? input.entries[0] : null;
	return {
		kind: input.kind,
		name: input.name,
		configPath: single ? single.path : input.root,
		configHash: single ? single.hash : null,
		detail: {
			client: input.client,
			scope: input.scope,
			root: input.root,
			entryCount: input.entries.length,
			totalBytes: input.entries.reduce((sum, entry) => sum + entry.bytes, 0),
			entries: input.entries,
			contentIngested: false,
		},
	};
}

/** One inventory candidate for a root, or null when the root holds nothing. */
export async function rootManifestCandidate(input: {
	reader: FileReader;
	kind: "memory" | "knowledge";
	client: AgentKind;
	name: string;
	root: string;
	scope: "user" | "project";
	warnings: ScanWarning[];
	errors: string[];
}): Promise<ScanCandidate | null> {
	const entries = await collectManifest({
		reader: input.reader,
		root: input.root,
		client: input.client,
		warnings: input.warnings,
		errors: input.errors,
	});
	if (entries.length === 0) return null;
	return manifestCandidate({ ...input, entries });
}

/** Per-project memory lives at `<projectsDir>/<slug>/memory`. */
export async function projectMemoryCandidates(input: {
	reader: FileReader;
	client: AgentKind;
	projectsDir: string;
	warnings: ScanWarning[];
	errors: string[];
}): Promise<ScanCandidate[]> {
	let projects: Awaited<ReturnType<FileReader["readDir"]>>;
	try {
		projects = await input.reader.readDir(input.projectsDir);
	} catch (error) {
		if (isMissingError(error)) return [];
		const message = error instanceof Error ? error.message : String(error);
		input.errors.push(redact(message));
		return [];
	}
	const candidates: ScanCandidate[] = [];
	for (const project of projects.sort((left, right) =>
		left.name.localeCompare(right.name),
	)) {
		if (!project.isDirectory) continue;
		const root = join(input.projectsDir, project.name, "memory");
		const candidate = await rootManifestCandidate({
			reader: input.reader,
			kind: "memory",
			client: input.client,
			name: `project-memory:${project.name}`,
			root,
			scope: "project",
			warnings: input.warnings,
			errors: input.errors,
		});
		if (candidate) candidates.push(candidate);
	}
	return candidates;
}
