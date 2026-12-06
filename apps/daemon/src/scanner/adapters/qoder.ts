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
	tryReadConfig,
} from "./helpers";

const DISPLAY_NAME = "Qoder";
const SETTINGS_RELATIVE_PATH = join(".qoder", "settings.json");
const SKILLS_RELATIVE_DIR = join(".qoder", "skills");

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
		const settingsPath = join(homeDir, SETTINGS_RELATIVE_PATH);
		const skillsDir = join(homeDir, SKILLS_RELATIVE_DIR);

		const { read, error } = await tryReadConfig(fs, settingsPath);
		if (error) {
			output.errors.push(error);
		}

		let settings: JsonObject | null = null;
		let mcpCandidates: ScanCandidate[] = [];
		if (read) {
			output.hashes[read.path] = read.hash;
			try {
				settings = parseJsonObject(read.text);
				mcpCandidates = settingsCandidates({
					settings,
					path: read.path,
					hash: read.hash,
					warnings: output.warnings,
				});
			} catch (parseError) {
				const message =
					parseError instanceof Error ? parseError.message : String(parseError);
				output.errors.push(`${read.path}: ${message}`);
			}
		}

		const skillCandidates = await collectSkills({
			reader: fs,
			kind: "qoder",
			skillsDir,
			warnings: output.warnings,
			errors: output.errors,
			hashes: output.hashes,
		});

		if (read === null && skillCandidates.length === 0) {
			output.warnings.push({
				kind: "qoder",
				code: "missing-config",
				message: "Qoder config not found",
				path: settingsPath,
			});
			return output;
		}

		output.candidates.push(
			agentCandidate({
				kind: "qoder",
				name: DISPLAY_NAME,
				configPath: read?.path ?? null,
				configHash: read?.hash ?? null,
				detail: {
					client: "qoder",
					configPaths: [settingsPath],
					skillsDir,
					mcpServerCount: mcpCandidates.length,
					skillCount: skillCandidates.length,
					version: settings ? (stringField(settings, "version") ?? null) : null,
				},
			}),
			...mcpCandidates,
			...skillCandidates,
		);
		return output;
	},
};
