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
