import { readFile, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import type { DaemonDatabase } from "../db/client";
import { memoryClaims } from "../db/schema";
import { type CommandRunner, runCommand } from "./im-service";
import type { KnowledgeBaseConfig } from "./knowledge-adapters";

export interface KnowledgeTargetOption {
	id: string;
	name: string;
}

export interface KnowledgeDiscovery {
	obsidian: KnowledgeTargetOption[];
	ima: KnowledgeTargetOption[];
	dingtalk: KnowledgeTargetOption[];
	feishu: KnowledgeTargetOption[];
	qmind: { command: string | null };
	bailian: {
		workspaceId: string | null;
		apiKeyEnv: string;
		queries: string[];
	};
	errors: string[];
}

export interface KnowledgeDiscoveryDeps {
	run?: CommandRunner;
	env?: Record<string, string | undefined>;
	homeDir?: string;
	db?: DaemonDatabase;
}

const DEFAULT_BAILIAN_QUERIES = [
	"重要偏好",
	"当前项目",
	"长期目标",
	"最近决定",
	"时间安排",
];

function asRecord(value: unknown): Record<string, unknown> | null {
	return value && typeof value === "object" && !Array.isArray(value)
		? (value as Record<string, unknown>)
		: null;
}

/** Depth-limited array lookup for tolerant CLI JSON shapes. */
function findArray(
	value: unknown,
	keys: string[],
	depth = 0,
): Array<Record<string, unknown>> {
	if (depth > 5) return [];
	if (Array.isArray(value)) {
		const objects = value.filter(
			(entry): entry is Record<string, unknown> => asRecord(entry) !== null,
		);
		return objects.length > 0 ? objects : [];
	}
	const record = asRecord(value);
	if (!record) return [];
	for (const key of keys) {
		const candidate = record[key];
		if (Array.isArray(candidate)) {
			return findArray(candidate, keys, depth + 1);
		}
	}
	for (const entry of Object.values(record)) {
		const nested = findArray(entry, keys, depth + 1);
		if (nested.length > 0) return nested;
	}
	return [];
}

function stringField(
	record: Record<string, unknown>,
	keys: string[],
): string | null {
	for (const key of keys) {
		const value = record[key];
		if (typeof value === "string" && value.trim()) {
			return value.trim();
		}
	}
	return null;
}

function parseCliJson(stdout: string): unknown {
	const text = stdout.trim();
	if (!text) return null;
	try {
		return JSON.parse(text) as unknown;
	} catch {
		return null;
	}
}

async function existingDirs(candidates: string[]): Promise<string[]> {
	const found: string[] = [];
	for (const candidate of candidates) {
		const info = await stat(candidate).catch(() => null);
		if (info?.isDirectory()) {
			found.push(candidate);
		}
	}
	return found;
}

function obsidianConfigPath(home: string): string {
	if (process.platform === "darwin") {
		return join(
			home,
			"Library",
			"Application Support",
			"obsidian",
			"obsidian.json",
		);
	}
	if (process.platform === "win32") {
		return join(
			process.env.APPDATA ?? join(home, "AppData", "Roaming"),
			"obsidian",
			"obsidian.json",
		);
	}
	return join(home, ".config", "obsidian", "obsidian.json");
}

function basename(path: string): string {
	return path.split(/[\\/]/).filter(Boolean).pop() ?? path;
}

async function discoverObsidian(
	home: string,
): Promise<KnowledgeTargetOption[]> {
	let parsed: unknown;
	try {
		parsed = JSON.parse(await readFile(obsidianConfigPath(home), "utf8"));
	} catch {
		return [];
	}
	const vaults = asRecord(asRecord(parsed)?.vaults);
	if (!vaults) return [];
	const options: KnowledgeTargetOption[] = [];
	for (const [id, value] of Object.entries(vaults)) {
		const path = stringField(asRecord(value) ?? {}, ["path"]);
		if (!path) continue;
		const [exists] = await existingDirs([path]);
		if (!exists) continue;
		options.push({ id: path, name: basename(path) || id });
	}
	return options;
}

async function discoverIma(home: string): Promise<KnowledgeTargetOption[]> {
	const candidates = [
		join(home, "Documents", "ima"),
		join(home, "Documents", "ima导出"),
		join(home, "Downloads", "ima"),
		join(home, "Library", "Application Support", "ima"),
		join(home, "ima"),
	];
	const dirs = await existingDirs(candidates);
	return dirs.map((path) => ({ id: path, name: basename(path) }));
}

async function discoverDingTalk(
	run: CommandRunner,
	errors: string[],
): Promise<KnowledgeTargetOption[]> {
	const result = await run(
		"dws",
		["wiki", "+space-list", "-f", "json", "--page-all", "--timeout", "10"],
		{ timeoutMs: 15_000 },
	).catch(() => null);
	if (!result || result.code !== 0) {
		errors.push("钉钉知识空间列表读取失败，请先确认 dws 登录态");
		return [];
	}
	const spaces = findArray(parseCliJson(result.stdout), [
		"spaces",
		"items",
		"list",
		"results",
		"data",
	]);
	const options: KnowledgeTargetOption[] = [];
	for (const space of spaces) {
		const id = stringField(space, ["workspaceId", "spaceId", "id"]);
		if (!id) continue;
		options.push({
			id,
			name: stringField(space, ["name", "title"]) ?? id,
		});
	}
	return options;
}

async function discoverFeishu(
	run: CommandRunner,
	errors: string[],
): Promise<KnowledgeTargetOption[]> {
	const result = await run(
		"lark-cli",
		["wiki", "+space-list", "--format", "json", "--page-all"],
		{ timeoutMs: 15_000 },
	).catch(() => null);
	if (!result || result.code !== 0) {
		errors.push("飞书知识空间读取失败，请先完成 lark-cli 登录");
		return [];
	}
	const spaces = findArray(parseCliJson(result.stdout), [
		"spaces",
		"items",
		"list",
		"results",
		"data",
	]);
	const options: KnowledgeTargetOption[] = [];
	for (const space of spaces) {
		const id = stringField(space, ["space_id", "spaceId", "id"]);
		if (!id) continue;
		options.push({
			id,
			name: stringField(space, ["name", "title"]) ?? id,
		});
	}
	return options;
}

/** Workspace id from an explicit env var or the Bailian base host. */
export function bailianWorkspaceFromEnv(
	env: Record<string, string | undefined>,
): string | null {
	const explicit = env.DASHSCOPE_WORKSPACE_ID?.trim();
	if (explicit) return explicit;
	const base = env.DASHSCOPE_BASE_URL?.trim();
	if (!base) return null;
	try {
		const host = new URL(base).hostname;
		const match = /^llm-([a-z0-9]+)\./i.exec(host);
		return match?.[1] ?? null;
	} catch {
		return null;
	}
}

/** Retrieval queries derived from approved claim subjects, plus fallbacks. */
export function defaultBailianQueries(db?: DaemonDatabase): string[] {
	const queries: string[] = [];
	if (db) {
		const subjects = db
			.select({ subject: memoryClaims.subject })
			.from(memoryClaims)
			.where(eq(memoryClaims.status, "approved"))
			.all()
			.map((row) => row.subject.replace(/^[a-z_]+:/i, "").trim())
			.filter(Boolean);
		queries.push(...subjects);
	}
	queries.push(...DEFAULT_BAILIAN_QUERIES);
	return [...new Set(queries)].slice(0, 10);
}

export async function discoverKnowledgeTargets(
	deps: KnowledgeDiscoveryDeps = {},
): Promise<KnowledgeDiscovery> {
	const env = deps.env ?? process.env;
	const home = deps.homeDir ?? homedir();
	const run = deps.run ?? runCommand;
	const errors: string[] = [];
	const [obsidian, ima, dingtalk, feishu] = await Promise.all([
		discoverObsidian(home),
		discoverIma(home),
		discoverDingTalk(run, errors),
		discoverFeishu(run, errors),
	]);
	return {
		obsidian,
		ima,
		dingtalk,
		feishu,
		qmind: { command: env.CTXMOOR_QMIND_MCP?.trim() || null },
		bailian: {
			workspaceId: bailianWorkspaceFromEnv(env),
			apiKeyEnv: "DASHSCOPE_API_KEY",
			queries: defaultBailianQueries(deps.db),
		},
		errors,
	};
}

/**
 * Fills provider defaults so the console only asks for what truly cannot be
 * discovered: the target folder/space, and Bailian's agent id.
 */
export function normalizeKnowledgeBaseConfig(
	input: KnowledgeBaseConfig,
	options: {
		env?: Record<string, string | undefined>;
		queries?: string[];
	} = {},
): KnowledgeBaseConfig {
	const config: KnowledgeBaseConfig = { ...input };
	const env = options.env ?? process.env;
	if (config.provider === "bailian") {
		config.apiKeyEnv = config.apiKeyEnv?.trim() || "DASHSCOPE_API_KEY";
		config.workspaceId =
			config.workspaceId?.trim() || bailianWorkspaceFromEnv(env) || undefined;
		if (!config.endpoint && config.workspaceId) {
			config.endpoint = `https://${config.workspaceId}.cn-beijing.maas.aliyuncs.com`;
		}
		if (!config.queries?.length) {
			config.queries = options.queries ?? [...DEFAULT_BAILIAN_QUERIES];
		}
	}
	if (config.provider === "qmind" && !config.command?.trim()) {
		config.command = env.CTXMOOR_QMIND_MCP?.trim() || undefined;
	}
	return config;
}
