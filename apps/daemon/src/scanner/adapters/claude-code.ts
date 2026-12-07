import { join } from "node:path";
import type { ScanCandidate } from "@ctxmoor/core";
import type { JsonObject } from "../config";
import {
	asObject,
	parseJsonObject,
	stringArrayField,
	stringField,
} from "../config";
import type { ScanAdapter, ScanWarning } from "../types";
import {
	agentCandidate,
	collectSkills,
	disabledWarning,
	emptyOutput,
	mcpCandidate,
	projectMemoryCandidates,
	rootManifestCandidate,
	tryReadConfig,
} from "./helpers";

const DISPLAY_NAME = "Claude Code";
const CLAUDE_JSON_RELATIVE_PATH = ".claude.json";
const SETTINGS_RELATIVE_PATH = join(".claude", "settings.json");
const SKILLS_RELATIVE_DIR = join(".claude", "skills");

interface DeclaredServer {
	name: string;
	entry: JsonObject;
	path: string;
	hash: string;
}

/**
 * `.claude.json` holds the global config; `.claude/settings.json` may add or
 * override servers. Later files win and the override is reported, never merged
 * silently.
 */
function mergeDeclared(
	sources: Array<{ settings: JsonObject; path: string; hash: string }>,
	warnings: ScanWarning[],
): DeclaredServer[] {
	const merged = new Map<string, DeclaredServer>();
	for (const source of sources) {
		const servers = asObject(source.settings.mcpServers);
		if (!servers) {
			continue;
		}
		for (const [name, raw] of Object.entries(servers)) {
			const entry = asObject(raw);
			if (!entry) {
				continue;
			}
			if (merged.has(name)) {
				warnings.push({
					kind: "claude_code",
					code: "duplicate-config",
					path: source.path,
					message: `MCP server "${name}" redefined; using the definition from ${source.path}`,
				});
			}
			merged.set(name, { name, entry, path: source.path, hash: source.hash });
		}
	}
	return [...merged.values()];
}

export const claudeCodeAdapter: ScanAdapter = {
	kind: "claude_code",
	name: DISPLAY_NAME,
	async scan({ homeDir, fs }) {
		const output = emptyOutput();
		const claudeJsonPath = join(homeDir, CLAUDE_JSON_RELATIVE_PATH);
		const settingsPath = join(homeDir, SETTINGS_RELATIVE_PATH);
		const skillsDir = join(homeDir, SKILLS_RELATIVE_DIR);

		const parsedSources: Array<{
			settings: JsonObject;
			path: string;
			hash: string;
		}> = [];
		for (const path of [claudeJsonPath, settingsPath]) {
			const { read, error } = await tryReadConfig(fs, path);
			if (error) {
				output.errors.push(error);
				continue;
			}
			if (!read) {
				continue;
			}
			output.hashes[read.path] = read.hash;
			try {
				parsedSources.push({
					settings: parseJsonObject(read.text),
					path: read.path,
					hash: read.hash,
				});
			} catch (parseError) {
				const message =
					parseError instanceof Error ? parseError.message : String(parseError);
				output.errors.push(`${read.path}: ${message}`);
			}
		}

		const mcpCandidates: ScanCandidate[] = [];
		for (const server of mergeDeclared(parsedSources, output.warnings)) {
			const endpoint = stringField(server.entry, "url") ?? null;
			const command = stringField(server.entry, "command") ?? null;
			const disabled =
				server.entry.disabled === true ||
				server.entry.enable === false ||
				server.entry.enabled === false;
			mcpCandidates.push(
				mcpCandidate({
					kind: "claude_code",
					name: server.name,
					configPath: server.path,
					configHash: server.hash,
					transport: endpoint !== null && command === null ? "http" : "stdio",
					endpoint,
					command,
					args: stringArrayField(server.entry, "args") ?? [],
					envKeys: Object.keys(asObject(server.entry.env) ?? {}),
					disabled,
				}),
			);
			if (disabled) {
				output.warnings.push(
					disabledWarning("claude_code", server.name, server.path),
				);
			}
		}

		const skillCandidates = await collectSkills({
			reader: fs,
			kind: "claude_code",
			skillsDir,
			warnings: output.warnings,
			errors: output.errors,
			hashes: output.hashes,
		});

		const memoryCandidates: ScanCandidate[] = [];
		const globalMemory = await rootManifestCandidate({
			reader: fs,
			kind: "memory",
			client: "claude_code",
			name: "user-memory",
			root: join(homeDir, ".claude", "CLAUDE.md"),
			scope: "user",
			warnings: output.warnings,
			errors: output.errors,
		});
		if (globalMemory) memoryCandidates.push(globalMemory);
		memoryCandidates.push(
			...(await projectMemoryCandidates({
				reader: fs,
				client: "claude_code",
				projectsDir: join(homeDir, ".claude", "projects"),
				warnings: output.warnings,
				errors: output.errors,
			})),
		);

		if (
			parsedSources.length === 0 &&
			skillCandidates.length === 0 &&
			memoryCandidates.length === 0
		) {
			output.warnings.push({
				kind: "claude_code",
				code: "missing-config",
				message: "Claude Code config not found",
				path: claudeJsonPath,
			});
			return output;
		}

		const primary = parsedSources[0];
		output.candidates.push(
			agentCandidate({
				kind: "claude_code",
				name: DISPLAY_NAME,
				configPath: primary?.path ?? null,
				configHash: primary?.hash ?? null,
				detail: {
					client: "claude_code",
					configPaths: [claudeJsonPath, settingsPath],
					skillsDir,
					mcpServerCount: mcpCandidates.length,
					skillCount: skillCandidates.length,
					memoryCount: memoryCandidates.length,
					version: null,
				},
			}),
			...mcpCandidates,
			...skillCandidates,
			...memoryCandidates,
		);
		return output;
	},
};
