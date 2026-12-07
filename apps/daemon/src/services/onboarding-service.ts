import type { AgentKind, ScanCandidate } from "@ctxmoor/core";
import { and, eq } from "drizzle-orm";
import type { DaemonDatabase } from "../db/client";
import { agentClients, mcpServers, skillPacks } from "../db/schema";
import { DomainError } from "../errors";
import type { ScanResultView } from "../scanner/service";
import { registerAgent } from "./agent-service";
import { registerMcp, registerSkill } from "./capability-registry";
import { type ManifestConfig, SourceService } from "./source-service";

export interface OnboardReport {
	agents: number;
	skills: number;
	mcp: number;
	skipped: number;
}

/**
 * Turns one completed scan into registered capabilities. Nothing an adapter
 * observed is trusted blindly: disabled MCP hints are skipped, skills start
 * unevaluated (and therefore ungrantable), and errors are surfaced by the
 * scanner itself. Registration is idempotent by (name, version).
 */
export function onboardScanResult(
	db: DaemonDatabase,
	result: ScanResultView,
): OnboardReport {
	const report: OnboardReport = { agents: 0, skills: 0, mcp: 0, skipped: 0 };
	const agentByKind = new Map<string, string>();

	for (const candidate of result.candidates) {
		if (candidate.kind !== "agent") {
			continue;
		}
		const detail = candidate.detail as {
			version?: unknown;
			client?: unknown;
		};
		const agent = registerAgent(db, {
			kind: candidateKind(candidate),
			name: candidate.name,
			version: typeof detail.version === "string" ? detail.version : null,
			configPath: candidate.configPath,
		});
		agentByKind.set(agent.kind, agent.id);
		report.agents += 1;
	}

	for (const candidate of result.candidates) {
		if (candidate.kind !== "skill") {
			continue;
		}
		const detail = candidate.detail as {
			client?: unknown;
			skillDir?: unknown;
			version?: unknown;
			description?: unknown;
		};
		const version =
			typeof detail.version === "string" ? detail.version : "0.0.0";
		const exists = db
			.select()
			.from(skillPacks)
			.where(
				and(
					eq(skillPacks.name, candidate.name),
					eq(skillPacks.version, version),
				),
			)
			.get();
		if (exists) {
			report.skipped += 1;
			continue;
		}
		registerSkill(db, {
			name: candidate.name,
			version,
			sourcePath:
				typeof detail.skillDir === "string"
					? detail.skillDir
					: (candidate.configPath ?? candidate.name),
			manifest: {
				description: detail.description ?? null,
				originClient: detail.client ?? null,
				configHash: candidate.configHash,
			},
			compatibleAgents:
				typeof detail.client === "string" ? [detail.client] : [],
			evalStatus: "untested",
		});
		report.skills += 1;
	}

	for (const candidate of result.candidates) {
		if (candidate.kind !== "mcp") {
			continue;
		}
		const detail = candidate.detail as {
			client?: unknown;
			transport?: unknown;
			endpoint?: unknown;
			command?: unknown;
			args?: unknown;
			envKeys?: unknown;
			disabled?: unknown;
		};
		if (detail.disabled === true) {
			report.skipped += 1;
			continue;
		}
		const version = "scan";
		const exists = db
			.select()
			.from(mcpServers)
			.where(
				and(
					eq(mcpServers.name, candidate.name),
					eq(mcpServers.version, version),
				),
			)
			.get();
		if (exists) {
			report.skipped += 1;
			continue;
		}
		const client = typeof detail.client === "string" ? detail.client : null;
		registerMcp(db, {
			name: candidate.name,
			version,
			transport: detail.transport === "http" ? "http" : "stdio",
			endpoint: typeof detail.endpoint === "string" ? detail.endpoint : null,
			command:
				typeof detail.command === "string"
					? {
							command: detail.command,
							args: Array.isArray(detail.args) ? detail.args : [],
							envKeys: Array.isArray(detail.envKeys) ? detail.envKeys : [],
						}
					: null,
			tools: [],
			ownerAgentId: client ? (agentByKind.get(client) ?? null) : null,
		});
		report.mcp += 1;
	}

	return report;
}

function candidateKind(candidate: ScanCandidate): AgentKind {
	const kind = (candidate.detail as { client?: unknown }).client;
	return typeof kind === "string" ? (kind as AgentKind) : "qoder";
}

export interface ImportSelector {
	kind: "skill" | "mcp" | "memory" | "knowledge";
	client: string;
	name: string;
	configPath: string | null;
}

export interface ImportReport {
	imported: {
		skills: string[];
		mcp: string[];
		memory: string[];
		knowledge: string[];
	};
	skipped: string[];
	errors: string[];
}

function sameCandidate(
	candidate: ScanCandidate,
	selector: ImportSelector,
): boolean {
	return (
		candidate.kind === selector.kind &&
		candidate.name === selector.name &&
		candidate.configPath === selector.configPath &&
		(candidate.detail as { client?: unknown }).client === selector.client
	);
}

/**
 * Selective counterpart to `onboardScanResult`: the console imports only the
 * candidates a human picked. Existence is re-checked here, so a stale scan view
 * can never duplicate a registered capability.
 */
export function importScanCandidates(
	db: DaemonDatabase,
	result: ScanResultView,
	selectors: ImportSelector[],
): ImportReport {
	const report: ImportReport = {
		imported: { skills: [], mcp: [], memory: [], knowledge: [] },
		skipped: [],
		errors: [],
	};
	const agentByKind = new Map<string, string>();
	for (const row of db.select().from(agentClients).all()) {
		agentByKind.set(row.kind, row.id);
	}

	for (const selector of selectors) {
		const candidate = result.candidates.find((item) =>
			sameCandidate(item, selector),
		);
		if (!candidate) {
			report.errors.push(
				`${selector.client}/${selector.name}：本次扫描中没有该候选`,
			);
			continue;
		}
		try {
			if (candidate.kind === "skill") {
				const detail = candidate.detail as {
					client?: unknown;
					skillDir?: unknown;
					version?: unknown;
					description?: unknown;
				};
				registerSkill(db, {
					name: candidate.name,
					version:
						typeof detail.version === "string" && detail.version.length > 0
							? detail.version
							: "0.0.0",
					sourcePath:
						typeof detail.skillDir === "string"
							? detail.skillDir
							: (candidate.configPath ?? candidate.name),
					manifest: {
						description: detail.description ?? null,
						originClient: detail.client ?? null,
						configHash: candidate.configHash,
					},
					compatibleAgents:
						typeof detail.client === "string" ? [detail.client] : [],
					evalStatus: "untested",
				});
				report.imported.skills.push(candidate.name);
				continue;
			}

			if (candidate.kind === "memory" || candidate.kind === "knowledge") {
				const detail = candidate.detail as {
					client?: unknown;
					scope?: unknown;
					root?: unknown;
					entryCount?: unknown;
					totalBytes?: unknown;
					entries?: unknown;
				};
				const client =
					typeof detail.client === "string" ? detail.client : "unknown";
				const entries = (
					Array.isArray(detail.entries) ? detail.entries : []
				).filter(
					(entry): entry is ManifestConfig["entries"][number] =>
						typeof entry === "object" &&
						entry !== null &&
						typeof (entry as { path?: unknown }).path === "string" &&
						typeof (entry as { hash?: unknown }).hash === "string" &&
						typeof (entry as { bytes?: unknown }).bytes === "number",
				);
				const source = new SourceService({ db }).createManifest({
					kind:
						candidate.kind === "memory" ? "agent_memory" : "agent_knowledge",
					name: `${client}:${candidate.name}`,
					config: {
						root:
							typeof detail.root === "string"
								? detail.root
								: (candidate.configPath ?? candidate.name),
						scope: detail.scope === "project" ? "project" : "user",
						client,
						entryCount:
							typeof detail.entryCount === "number"
								? detail.entryCount
								: entries.length,
						totalBytes:
							typeof detail.totalBytes === "number" ? detail.totalBytes : 0,
						entries,
						contentIngested: false,
					},
					scopes: [
						candidate.kind === "memory" ? "memory:read" : "knowledge:read",
					],
				});
				report.imported[candidate.kind].push(source.name);
				continue;
			}

			const detail = candidate.detail as {
				client?: unknown;
				transport?: unknown;
				endpoint?: unknown;
				command?: unknown;
				args?: unknown;
				envKeys?: unknown;
				disabled?: unknown;
			};
			if (detail.disabled === true) {
				report.skipped.push(`${candidate.name}：配置中标记为禁用`);
				continue;
			}
			const client = typeof detail.client === "string" ? detail.client : null;
			registerMcp(db, {
				name: candidate.name,
				version: "scan",
				transport: detail.transport === "http" ? "http" : "stdio",
				endpoint: typeof detail.endpoint === "string" ? detail.endpoint : null,
				command:
					typeof detail.command === "string"
						? {
								command: detail.command,
								args: Array.isArray(detail.args) ? detail.args : [],
								envKeys: Array.isArray(detail.envKeys) ? detail.envKeys : [],
							}
						: null,
				tools: [],
				ownerAgentId: client ? (agentByKind.get(client) ?? null) : null,
			});
			report.imported.mcp.push(candidate.name);
		} catch (error) {
			if (error instanceof DomainError && error.code === "CAPABILITY_EXISTS") {
				report.skipped.push(`${candidate.name}：已纳管`);
				continue;
			}
			report.errors.push(
				`${candidate.name}：${error instanceof Error ? error.message : String(error)}`,
			);
		}
	}
	return report;
}
