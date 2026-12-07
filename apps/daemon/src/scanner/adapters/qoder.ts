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

const DISPLAY_NAME = "Qoder";
/** CN builds keep state under .qoder-cn; international builds under .qoder. */
const ROOT_RELATIVE_DIRS = [".qoder-cn", ".qoder"];

function settingsCandidates(input: {
	settings: JsonObject;
	path: string;
	hash: string;
	warnings: ScanWarning[];
}): ScanCandidate[] {
	const servers = asObject(input.settings.mcpServers);
	if (!servers) {
		return [];
	}
	const candidates: ScanCandidate[] = [];
	for (const [name, raw] of Object.entries(servers)) {
		const entry = asObject(raw);
		if (!entry) {
			continue;
		}
		const endpoint = stringField(entry, "url") ?? null;
		const command = stringField(entry, "command") ?? null;
		const disabled =
			entry.disabled === true ||
			entry.disable === true ||
			entry.enabled === false;
		candidates.push(
			mcpCandidate({
				kind: "qoder",
				name,
				configPath: input.path,
				configHash: input.hash,
				transport: endpoint !== null && command === null ? "http" : "stdio",
				endpoint,
				command,
				args: stringArrayField(entry, "args") ?? [],
				envKeys: Object.keys(asObject(entry.env) ?? {}),
				disabled,
			}),
		);
		if (disabled) {
			input.warnings.push(disabledWarning("qoder", name, input.path));
		}
	}
	return candidates;
}

export const qoderAdapter: ScanAdapter = {
	kind: "qoder",
	name: DISPLAY_NAME,
	async scan({ homeDir, fs }) {
		const output = emptyOutput();
		const configPaths: string[] = [];
		const skillsDirs: string[] = [];
		const mcpCandidates: ScanCandidate[] = [];
		const skillCandidates: ScanCandidate[] = [];
		const memoryCandidates: ScanCandidate[] = [];
		const knowledgeCandidates: ScanCandidate[] = [];
		const seen = new Map<string, string>();
		let version: string | null = null;
		let primaryConfig: { path: string; hash: string } | null = null;
		let foundAny = false;

		const claim = (kind: string, name: string, path: string): boolean => {
			const key = `${kind}:${name}`;
			const prior = seen.get(key);
			if (prior !== undefined) {
				output.warnings.push({
					kind: "qoder",
					code: "duplicate-config",
					path,
					message: `"${name}" also declared under ${prior}; keeping the first definition`,
				});
				return false;
			}
			seen.set(key, path);
			return true;
		};

		for (const rootRelative of ROOT_RELATIVE_DIRS) {
			const root = join(homeDir, rootRelative);
			const settingsPath = join(root, "settings.json");
			const skillsDir = join(root, "skills");
			configPaths.push(settingsPath);
			skillsDirs.push(skillsDir);

			const { read, error } = await tryReadConfig(fs, settingsPath);
			if (error) {
				output.errors.push(error);
			}
			if (read) {
				foundAny = true;
				output.hashes[read.path] = read.hash;
				primaryConfig ??= { path: read.path, hash: read.hash };
				try {
					const settings = parseJsonObject(read.text);
					version ??= stringField(settings, "version") ?? null;
					for (const candidate of settingsCandidates({
						settings,
						path: read.path,
						hash: read.hash,
						warnings: output.warnings,
					})) {
						if (claim("mcp", candidate.name, read.path)) {
							mcpCandidates.push(candidate);
						}
					}
				} catch (parseError) {
					const message =
						parseError instanceof Error
							? parseError.message
							: String(parseError);
					output.errors.push(`${read.path}: ${message}`);
				}
			}

			for (const candidate of await collectSkills({
				reader: fs,
				kind: "qoder",
				skillsDir,
				warnings: output.warnings,
				errors: output.errors,
				hashes: output.hashes,
			})) {
				foundAny = true;
				if (claim("skill", candidate.name, skillsDir)) {
					skillCandidates.push(candidate);
				}
			}

			const userMemory = await rootManifestCandidate({
				reader: fs,
				kind: "memory",
				client: "qoder",
				name: "user-memory",
				root: join(root, "memory"),
				scope: "user",
				warnings: output.warnings,
				errors: output.errors,
			});
			if (
				userMemory &&
				claim("memory", userMemory.name, userMemory.configPath ?? root)
			) {
				foundAny = true;
				memoryCandidates.push(userMemory);
			}
			for (const candidate of await projectMemoryCandidates({
				reader: fs,
				client: "qoder",
				projectsDir: join(root, "projects"),
				warnings: output.warnings,
				errors: output.errors,
			})) {
				foundAny = true;
				if (claim("memory", candidate.name, candidate.configPath ?? root)) {
					memoryCandidates.push(candidate);
				}
			}

			const knowledge = await rootManifestCandidate({
				reader: fs,
				kind: "knowledge",
				client: "qoder",
				name: "qoder-knowledge",
				root: join(root, "qoder-knowledge"),
				scope: "user",
				warnings: output.warnings,
				errors: output.errors,
			});
			if (
				knowledge &&
				claim("knowledge", knowledge.name, knowledge.configPath ?? root)
			) {
				foundAny = true;
				knowledgeCandidates.push(knowledge);
			}
		}

		if (!foundAny) {
			output.warnings.push({
				kind: "qoder",
				code: "missing-config",
				message: "Qoder config not found",
				path: configPaths[0],
			});
			return output;
		}

		output.candidates.push(
			agentCandidate({
				kind: "qoder",
				name: DISPLAY_NAME,
				configPath: primaryConfig?.path ?? null,
				configHash: primaryConfig?.hash ?? null,
				detail: {
					client: "qoder",
					configPaths,
					skillsDirs,
					mcpServerCount: mcpCandidates.length,
					skillCount: skillCandidates.length,
					memoryCount: memoryCandidates.length,
					knowledgeCount: knowledgeCandidates.length,
					version,
				},
			}),
			...mcpCandidates,
			...skillCandidates,
			...memoryCandidates,
			...knowledgeCandidates,
		);
		return output;
	},
};
