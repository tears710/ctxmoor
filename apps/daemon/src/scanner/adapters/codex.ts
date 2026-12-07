import { join } from "node:path";
import type { ScanCandidate } from "@ctxmoor/core";
import type { JsonObject } from "../config";
import {
	booleanField,
	parseToml,
	stringArrayField,
	stringField,
} from "../config";
import type { ScanAdapter } from "../types";
import {
	agentCandidate,
	collectSkills,
	disabledWarning,
	emptyOutput,
	mcpCandidate,
	rootManifestCandidate,
	tryReadConfig,
} from "./helpers";

const DISPLAY_NAME = "Codex";
const CONFIG_RELATIVE_PATH = join(".codex", "config.toml");
const AGENTS_MD_RELATIVE_PATH = join(".codex", "AGENTS.md");
const MEMORIES_RELATIVE_DIR = join(".codex", "memories");
const SKILLS_RELATIVE_DIR = join(".codex", "skills");

interface CodexServer {
	name: string;
	table: JsonObject;
	envKeys: string[];
	headerKeys: string[];
}

function collectServers(tables: Record<string, JsonObject>): CodexServer[] {
	const direct = new Map<string, JsonObject>();
	for (const [path, table] of Object.entries(tables)) {
		const segments = path.split(".");
		if (segments[0] !== "mcp_servers" || segments.length !== 2) {
			continue;
		}
		const name = segments[1];
		if (name) {
			direct.set(name, table);
		}
	}
	const servers: CodexServer[] = [];
	for (const [name, table] of direct) {
		servers.push({
			name,
			table,
			envKeys: Object.keys(tables[`mcp_servers.${name}.env`] ?? {}),
			headerKeys: Object.keys(tables[`mcp_servers.${name}.headers`] ?? {}),
		});
	}
	return servers;
}

export const codexAdapter: ScanAdapter = {
	kind: "codex",
	name: DISPLAY_NAME,
	async scan({ homeDir, fs }) {
		const output = emptyOutput();
		const configPath = join(homeDir, CONFIG_RELATIVE_PATH);
		const agentsMdPath = join(homeDir, AGENTS_MD_RELATIVE_PATH);

		const config = await tryReadConfig(fs, configPath);
		if (config.error) {
			output.errors.push(config.error);
		}

		const mcpCandidates: ScanCandidate[] = [];
		let agentsMdHash: string | null = null;
		if (config.read) {
			output.hashes[config.read.path] = config.read.hash;
			try {
				const document = parseToml(config.read.text);
				for (const server of collectServers(document.tables)) {
					const endpoint = stringField(server.table, "url") ?? null;
					const command = stringField(server.table, "command") ?? null;
					const disabled =
						booleanField(server.table, "disabled") === true ||
						booleanField(server.table, "enabled") === false;
					mcpCandidates.push(
						mcpCandidate({
							kind: "codex",
							name: server.name,
							configPath: config.read.path,
							configHash: config.read.hash,
							transport:
								endpoint !== null && command === null ? "http" : "stdio",
							endpoint,
							command,
							args: stringArrayField(server.table, "args") ?? [],
							envKeys: [...server.envKeys, ...server.headerKeys],
							disabled,
						}),
					);
					if (disabled) {
						output.warnings.push(
							disabledWarning("codex", server.name, config.read.path),
						);
					}
				}
			} catch (parseError) {
				const message =
					parseError instanceof Error ? parseError.message : String(parseError);
				output.errors.push(`${config.read.path}: ${message}`);
			}
		}

		const agentsMd = await tryReadConfig(fs, agentsMdPath);
		if (agentsMd.error) {
			output.errors.push(agentsMd.error);
		}
		if (agentsMd.read) {
			agentsMdHash = agentsMd.read.hash;
			output.hashes[agentsMd.read.path] = agentsMd.read.hash;
		}

		const skillCandidates = await collectSkills({
			reader: fs,
			kind: "codex",
			skillsDir: join(homeDir, SKILLS_RELATIVE_DIR),
			warnings: output.warnings,
			errors: output.errors,
			hashes: output.hashes,
		});

		const memoryCandidates: ScanCandidate[] = [];
		const agentsMemory = await rootManifestCandidate({
			reader: fs,
			kind: "memory",
			client: "codex",
			name: "agents-md",
			root: agentsMdPath,
			scope: "user",
			warnings: output.warnings,
			errors: output.errors,
		});
		if (agentsMemory) memoryCandidates.push(agentsMemory);
		const memoriesDir = await rootManifestCandidate({
			reader: fs,
			kind: "memory",
			client: "codex",
			name: "user-memory",
			root: join(homeDir, MEMORIES_RELATIVE_DIR),
			scope: "user",
			warnings: output.warnings,
			errors: output.errors,
		});
		if (memoriesDir) memoryCandidates.push(memoriesDir);

		if (
			config.read === null &&
			agentsMd.read === null &&
			skillCandidates.length === 0 &&
			memoryCandidates.length === 0
		) {
			output.warnings.push({
				kind: "codex",
				code: "missing-config",
				message: "Codex config not found",
				path: configPath,
			});
			return output;
		}

		output.candidates.push(
			agentCandidate({
				kind: "codex",
				name: DISPLAY_NAME,
				configPath: config.read?.path ?? null,
				configHash: config.read?.hash ?? null,
				detail: {
					client: "codex",
					configPaths: [configPath, agentsMdPath],
					agentsMdHash,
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
