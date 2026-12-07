import { createHash } from "node:crypto";
import type { Dirent } from "node:fs";
import { readdir, readFile, stat } from "node:fs/promises";
import { extname, join, relative, resolve } from "node:path";
import { type CommandRunner, runCommand } from "./im-service";

export type KnowledgeBaseProvider =
	| "obsidian"
	| "dingtalk_doc"
	| "feishu_doc"
	| "qmind"
	| "bailian"
	| "ima";

export interface KnowledgeBaseConfig {
	provider: KnowledgeBaseProvider;
	/** obsidian vault / ima export folder */
	path?: string;
	extensions?: string[];
	/** DingTalk wiki workspace or Feishu wiki space */
	workspaceId?: string;
	/** Restrict to one folder / parent node */
	folderId?: string;
	maxDocs?: number;
	/** QMind MCP bridge: executable plus arguments */
	command?: string;
	args?: string[];
	notebookId?: string;
	/** Bailian knowledge retrieval service */
	endpoint?: string;
	agentId?: string;
	queries?: string[];
	/** Env var that holds the API key; never store the key itself. */
	apiKeyEnv?: string;
}

export interface KnowledgeAdapterStatus {
	provider: KnowledgeBaseProvider;
	label: string;
	mode: "local" | "cli" | "http" | "mcp";
	ready: boolean;
	detail: string;
	requires: string[];
}

export interface KnowledgeDocument {
	path: string;
	mime: string | null;
	/** Omitted when the remote document is unchanged since the stored cursor. */
	content?: string;
	remoteUpdatedAt?: number;
}

export interface KnowledgeCollectResult {
	docs: KnowledgeDocument[];
	errors: string[];
	truncated: boolean;
	/** Highest remote update time observed; feed it back as the next cursor. */
	cursor?: number;
}

export interface KnowledgeKnown {
	paths: Set<string>;
	cursor: number;
}

export interface KnowledgeDeps {
	run?: CommandRunner;
	fetchImpl?: typeof fetch;
	env?: Record<string, string | undefined>;
	known?: KnowledgeKnown;
}

const MAX_DOCS = 50;
const MAX_DOC_BYTES = 1_000_000;
const COMMAND_TIMEOUT_MS = 20_000;

const PROVIDERS: Array<{
	provider: KnowledgeBaseProvider;
	label: string;
	mode: KnowledgeAdapterStatus["mode"];
	requires: string[];
}> = [
	{
		provider: "obsidian",
		label: "Obsidian",
		mode: "local",
		requires: ["path"],
	},
	{
		provider: "dingtalk_doc",
		label: "钉钉文档",
		mode: "cli",
		requires: ["workspaceId", "dws 登录"],
	},
	{
		provider: "feishu_doc",
		label: "飞书文档",
		mode: "cli",
		requires: ["workspaceId", "lark-cli 登录"],
	},
	{
		provider: "qmind",
		label: "QMind 知识库",
		mode: "mcp",
		requires: ["QMind MCP 桥"],
	},
	{
		provider: "bailian",
		label: "百炼知识库",
		mode: "http",
		requires: ["workspaceId", "agentId", "DASHSCOPE_API_KEY"],
	},
	{
		provider: "ima",
		label: "ima 知识库",
		mode: "local",
		requires: ["导出目录"],
	},
];

export function knowledgeProviderMeta(provider: KnowledgeBaseProvider) {
	return PROVIDERS.find((entry) => entry.provider === provider) ?? null;
}

export function isKnowledgeProvider(
	value: unknown,
): value is KnowledgeBaseProvider {
	return PROVIDERS.some((entry) => entry.provider === value);
}

export const DEFAULT_KNOWLEDGE_EXTENSIONS = [".md", ".markdown", ".txt"];

function sha256(text: string): string {
	return createHash("sha256").update(text).digest("hex");
}

function clampDocs(value: unknown): number {
	const parsed = typeof value === "number" ? Math.trunc(value) : MAX_DOCS;
	return Math.min(MAX_DOCS, Math.max(1, parsed));
}

function envValue(
	deps: KnowledgeDeps,
	name: string | undefined,
): string | null {
	const key = name?.trim();
	if (!key) return null;
	const value = (deps.env ?? process.env)[key];
	return typeof value === "string" && value.trim() ? value : null;
}

/* ------------------------------------------------------------------ local */

async function walkLocal(
	root: string,
	extensions: string[],
	maxDocs: number,
): Promise<{ files: string[]; truncated: boolean }> {
	const files: string[] = [];
	let truncated = false;
	async function walk(dir: string, depth: number): Promise<void> {
		if (files.length >= maxDocs) {
			truncated = true;
			return;
		}
		if (depth > 8) {
			truncated = true;
			return;
		}
		let entries: Dirent[];
		try {
			entries = await readdir(dir, { withFileTypes: true });
		} catch {
			return;
		}
		for (const entry of entries) {
			if (files.length >= maxDocs) {
				truncated = true;
				return;
			}
			if (entry.name.startsWith(".")) continue;
			const full = join(dir, entry.name);
			if (entry.isDirectory()) {
				await walk(full, depth + 1);
				continue;
			}
			if (!entry.isFile()) continue;
			if (!extensions.includes(extname(entry.name).toLowerCase())) continue;
			files.push(full);
		}
	}
	await walk(root, 0);
	return { files, truncated };
}

async function collectFolder(
	prefix: string,
	config: KnowledgeBaseConfig,
): Promise<KnowledgeCollectResult> {
	if (!config.path?.trim()) {
		throw new Error("A folder path is required for this provider");
	}
	const root = resolve(config.path);
	const info = await stat(root).catch(() => null);
	if (!info?.isDirectory()) {
		throw new Error(`Folder not found: ${config.path}`);
	}
	const extensions = (config.extensions ?? DEFAULT_KNOWLEDGE_EXTENSIONS).map(
		(ext) => (ext.startsWith(".") ? ext : `.${ext}`).toLowerCase(),
	);
	const { files, truncated } = await walkLocal(
		root,
		extensions,
		clampDocs(config.maxDocs),
	);
	const docs: KnowledgeDocument[] = [];
	const errors: string[] = [];
	for (const file of files) {
		try {
			const fileInfo = await stat(file);
			if (fileInfo.size > MAX_DOC_BYTES) {
				errors.push(`${file}: too large (limit 1 MB) skipped`);
				continue;
			}
			const content = await readFile(file, "utf8");
			const rel = relative(root, file).split(_sep).join("/");
			docs.push({
				path: `${prefix}/${rel}`,
				mime: "text/markdown",
				content,
			});
		} catch (cause) {
			errors.push(
				`${file}: ${cause instanceof Error ? cause.message : String(cause)}`,
			);
		}
	}
	return { docs, errors, truncated };
}

const _sep = process.platform === "win32" ? "\\" : "/";

/* --------------------------------------------------------------- CLI sync */

function asRecord(value: unknown): Record<string, unknown> | null {
	return value && typeof value === "object" && !Array.isArray(value)
		? (value as Record<string, unknown>)
		: null;
}

function findArray(
	value: unknown,
	keys: string[],
	depth = 0,
): Array<Record<string, unknown>> {
	if (depth > 6) return [];
	if (Array.isArray(value)) {
		const objects = value.filter(
			(entry): entry is Record<string, unknown> => asRecord(entry) !== null,
		);
		if (objects.length > 0) return objects;
		return [];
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

const LIST_KEYS = ["nodes", "items", "list", "results", "records", "data"];
const TEXT_KEYS = ["markdown", "content", "text", "body", "plainText"];

function findText(value: unknown, depth = 0): string | null {
	if (depth > 6) return null;
	if (typeof value === "string") {
		return value.trim() ? value : null;
	}
	const record = asRecord(value);
	if (!record) return null;
	for (const key of TEXT_KEYS) {
		const candidate = record[key];
		if (typeof candidate === "string" && candidate.trim()) {
			return candidate;
		}
	}
	for (const entry of Object.values(record)) {
		const nested = findText(entry, depth + 1);
		if (nested) return nested;
	}
	return null;
}

function stringField(
	record: Record<string, unknown>,
	keys: string[],
): string | null {
	for (const key of keys) {
		const value = record[key];
		if (typeof value === "string" && value.trim()) return value.trim();
	}
	return null;
}

function numberField(
	record: Record<string, unknown>,
	keys: string[],
): number | null {
	for (const key of keys) {
		const value = record[key];
		if (typeof value === "number" && Number.isFinite(value)) return value;
		if (typeof value === "string" && value.trim()) {
			const parsed = Number(value);
			if (Number.isFinite(parsed)) return parsed;
		}
	}
	return null;
}

function normalizeUpdateTime(value: number | null): number | null {
	if (value === null) return null;
	return value > 0 && value < 1_000_000_000_000 ? value * 1000 : value;
}

async function runJson(
	run: CommandRunner,
	file: string,
	args: string[],
): Promise<unknown> {
	const result = await run(file, args, { timeoutMs: COMMAND_TIMEOUT_MS });
	if (result.code !== 0) {
		throw new Error(
			`${file} exited ${result.code}: ${(result.stderr || result.stdout).slice(0, 200)}`,
		);
	}
	const text = result.stdout.trim();
	if (!text) return null;
	return JSON.parse(text);
}

async function listDingTalkNodes(
	run: CommandRunner,
	workspaceId: string,
	folderId: string | null,
	depth: number,
	out: Array<Record<string, unknown>>,
): Promise<void> {
	if (depth > 4) return;
	const args = ["wiki", "+node-list", "--workspace", workspaceId, "-f", "json"];
	if (folderId) args.push("--folder", folderId);
	args.push("--page-all");
	const listing = await runJson(run, "dws", args);
	for (const node of findArray(listing, LIST_KEYS)) {
		const nodeType = stringField(node, ["nodeType", "type"]) ?? "";
		const hasChildren = node.hasChildren === true || nodeType === "folder";
		const nodeId = stringField(node, ["nodeId", "id"]);
		if (hasChildren && nodeId) {
			await listDingTalkNodes(run, workspaceId, nodeId, depth + 1, out);
			continue;
		}
		out.push(node);
	}
}

function isDingTalkDocument(node: Record<string, unknown>): boolean {
	const contentType = stringField(node, ["contentType"]) ?? "";
	const extension = stringField(node, ["extension"]) ?? "";
	const type = stringField(node, ["nodeType", "type", "objType"]) ?? "";
	const name = stringField(node, ["name", "title"]) ?? "";
	return (
		/adoc|doc/i.test(contentType) ||
		/^adoc$/i.test(extension) ||
		/adoc|doc/i.test(type) ||
		/\.(md|markdown)$/i.test(name)
	);
}

/** Incremental cursor: an unchanged path is kept as a metadata-only document. */
function skipUnchanged(
	known: KnowledgeKnown | undefined,
	path: string,
	updatedAt: number | null,
): boolean {
	return (
		updatedAt !== null &&
		known !== undefined &&
		known.cursor > 0 &&
		known.paths.has(path) &&
		updatedAt <= known.cursor
	);
}

async function collectDingTalk(
	config: KnowledgeBaseConfig,
	run: CommandRunner,
	known?: KnowledgeKnown,
): Promise<KnowledgeCollectResult> {
	if (!config.workspaceId?.trim()) {
		throw new Error("A DingTalk wiki workspaceId is required");
	}
	const allNodes: Array<Record<string, unknown>> = [];
	await listDingTalkNodes(
		run,
		config.workspaceId,
		config.folderId ?? null,
		0,
		allNodes,
	);
	const nodes = allNodes.filter(isDingTalkDocument);
	const docs: KnowledgeDocument[] = [];
	const errors: string[] = [];
	const maxDocs = clampDocs(config.maxDocs);
	let cursor = known?.cursor ?? 0;
	for (const node of nodes.slice(0, maxDocs)) {
		const id = stringField(node, ["nodeId", "id", "nodeToken", "objToken"]);
		if (!id) continue;
		const name =
			stringField(node, ["name", "title"]) ?? `dingtalk-${id.slice(-8)}.md`;
		const path = `dingtalk/${id}/${sanitizeName(name)}`;
		const updatedAt = normalizeUpdateTime(
			numberField(node, ["updateTime", "updatedAt"]),
		);
		if (updatedAt !== null && updatedAt > cursor) cursor = updatedAt;
		if (skipUnchanged(known, path, updatedAt)) {
			docs.push({
				path,
				mime: "text/markdown",
				remoteUpdatedAt: updatedAt ?? undefined,
			});
			continue;
		}
		try {
			const fetched = await runJson(run, "dws", [
				"doc",
				"+fetch",
				"--node",
				id,
				"-f",
				"json",
			]);
			const content = findText(fetched);
			if (!content) {
				errors.push(`${name}: empty document body`);
				continue;
			}
			docs.push({
				path,
				mime: "text/markdown",
				content,
				remoteUpdatedAt: updatedAt ?? undefined,
			});
		} catch (cause) {
			errors.push(
				`${name}: ${cause instanceof Error ? cause.message : String(cause)}`,
			);
		}
	}
	return { docs, errors, truncated: nodes.length > maxDocs, cursor };
}

async function listFeishuNodes(
	run: CommandRunner,
	spaceId: string,
	parentToken: string | null,
	depth: number,
	out: Array<Record<string, unknown>>,
): Promise<void> {
	if (depth > 4) return;
	const args = [
		"wiki",
		"+node-list",
		"--space-id",
		spaceId,
		"--format",
		"json",
		"--page-all",
	];
	if (parentToken) args.push("--parent-node-token", parentToken);
	const listing = await runJson(run, "lark-cli", args);
	for (const node of findArray(listing, LIST_KEYS)) {
		const hasChild =
			node.has_child === true ||
			node.hasChild === true ||
			node.node_type === "folder";
		const token = stringField(node, ["node_token", "nodeToken"]);
		if (hasChild && token) {
			await listFeishuNodes(run, spaceId, token, depth + 1, out);
			continue;
		}
		out.push(node);
	}
}

async function collectFeishu(
	config: KnowledgeBaseConfig,
	run: CommandRunner,
	known?: KnowledgeKnown,
): Promise<KnowledgeCollectResult> {
	if (!config.workspaceId?.trim()) {
		throw new Error("A Feishu wiki spaceId is required");
	}
	const allNodes: Array<Record<string, unknown>> = [];
	await listFeishuNodes(
		run,
		config.workspaceId,
		config.folderId ?? null,
		0,
		allNodes,
	);
	const nodes = allNodes.filter((node) => {
		const type = stringField(node, ["obj_type", "objType", "type"]) ?? "";
		return /doc/i.test(type);
	});
	const docs: KnowledgeDocument[] = [];
	const errors: string[] = [];
	const maxDocs = clampDocs(config.maxDocs);
	let cursor = known?.cursor ?? 0;
	for (const node of nodes.slice(0, maxDocs)) {
		const token =
			stringField(node, [
				"obj_token",
				"objToken",
				"node_token",
				"token",
				"nodeId",
			]) ?? null;
		if (!token) continue;
		const title =
			stringField(node, ["title", "name"]) ?? `feishu-${token.slice(-8)}.md`;
		const path = `feishu/${token}/${sanitizeName(title)}`;
		const updatedAt = normalizeUpdateTime(
			numberField(node, [
				"obj_edit_time",
				"objEditTime",
				"update_time",
				"updateTime",
				"node_update_time",
			]),
		);
		if (updatedAt !== null && updatedAt > cursor) cursor = updatedAt;
		if (skipUnchanged(known, path, updatedAt)) {
			docs.push({
				path,
				mime: "text/markdown",
				remoteUpdatedAt: updatedAt ?? undefined,
			});
			continue;
		}
		try {
			const fetched = await runJson(run, "lark-cli", [
				"docs",
				"+fetch",
				"--doc",
				token,
				"--doc-format",
				"markdown",
				"--format",
				"json",
			]);
			const content = findText(fetched);
			if (!content) {
				errors.push(`${title}: empty document body`);
				continue;
			}
			docs.push({
				path,
				mime: "text/markdown",
				content,
				remoteUpdatedAt: updatedAt ?? undefined,
			});
		} catch (cause) {
			errors.push(
				`${title}: ${cause instanceof Error ? cause.message : String(cause)}`,
			);
		}
	}
	return { docs, errors, truncated: nodes.length > maxDocs, cursor };
}

function sanitizeName(value: string): string {
	const name = value
		.replace(/[\\/:*?"<>|]+/g, "-")
		.replace(/\s+/g, " ")
		.trim()
		.slice(0, 100);
	return /\.(md|markdown|txt)$/i.test(name) ? name : `${name || "document"}.md`;
}

/* -------------------------------------------------------------- HTTP sync */

async function collectBailian(
	config: KnowledgeBaseConfig,
	deps: KnowledgeDeps,
): Promise<KnowledgeCollectResult> {
	const apiKey = envValue(deps, config.apiKeyEnv ?? "DASHSCOPE_API_KEY");
	if (!apiKey) {
		throw new Error("DASHSCOPE_API_KEY is not configured");
	}
	if (!config.workspaceId?.trim() || !config.agentId?.trim()) {
		throw new Error("Bailian requires workspaceId and agentId");
	}
	const queries = (config.queries ?? []).filter((query) => query.trim());
	if (queries.length === 0) {
		throw new Error("At least one retrieval query is required");
	}
	const base =
		config.endpoint?.replace(/\/$/, "") ??
		`https://${config.workspaceId}.cn-beijing.maas.aliyuncs.com`;
	const parsedBase = new URL(base);
	if (
		parsedBase.protocol !== "https:" ||
		!parsedBase.hostname.endsWith(".aliyuncs.com")
	) {
		throw new Error("Bailian endpoint must be an https aliyuncs.com host");
	}
	const url = `${base}/api/v1/indices/knowledge/search`;
	const fetchImpl = deps.fetchImpl ?? fetch;
	const docs: KnowledgeDocument[] = [];
	const errors: string[] = [];
	for (const query of queries.slice(0, 20)) {
		try {
			const response = await fetchImpl(url, {
				method: "POST",
				headers: {
					"content-type": "application/json",
					authorization: `Bearer ${apiKey}`,
				},
				body: JSON.stringify({ query, agent_id: config.agentId }),
				signal: AbortSignal.timeout(COMMAND_TIMEOUT_MS),
			});
			if (!response.ok) {
				errors.push(`query "${query}": HTTP ${response.status}`);
				continue;
			}
			const payload = (await response.json()) as unknown;
			const chunks = findArray(payload, ["chunks", "results", "data", "items"]);
			if (chunks.length === 0) {
				errors.push(`query "${query}": no chunks returned`);
				continue;
			}
			for (const chunk of chunks.slice(0, 10)) {
				const content =
					findText(chunk) ?? stringField(chunk, ["content", "text", "snippet"]);
				if (!content) continue;
				const title =
					stringField(chunk, ["title", "doc_name", "docName", "name"]) ??
					query.slice(0, 40);
				const hash = sha256(`${query}\n${content}`).slice(0, 16);
				docs.push({
					path: `bailian/${config.agentId}/${hash}-${sanitizeName(title)}`,
					mime: "text/markdown",
					content,
				});
			}
		} catch (cause) {
			errors.push(
				`query "${query}": ${cause instanceof Error ? cause.message : String(cause)}`,
			);
		}
	}
	return { docs, errors, truncated: queries.length > 20 };
}

/* --------------------------------------------------------------- MCP sync */

async function collectQmind(
	config: KnowledgeBaseConfig,
	deps: KnowledgeDeps,
): Promise<KnowledgeCollectResult> {
	const command = config.command ?? (deps.env ?? process.env).CTXMOOR_QMIND_MCP;
	if (!command) {
		throw new Error(
			"QMind MCP bridge is not configured (set command or CTXMOOR_QMIND_MCP)",
		);
	}
	const { Client } = await import("@modelcontextprotocol/sdk/client/index.js");
	const { StdioClientTransport } = await import(
		"@modelcontextprotocol/sdk/client/stdio.js"
	);
	const transport = new StdioClientTransport({
		command,
		args: config.args ?? [],
		env: {
			...(deps.env ?? process.env),
			QODER_APP_PLUGIN_DATA:
				(deps.env ?? process.env).QODER_DESKTOP_QMIND_DATA_DIR ??
				(deps.env ?? process.env).QODER_APP_PLUGIN_DATA,
		} as Record<string, string>,
	});
	const client = new Client({ name: "ctxmoor", version: "0.1.0" });
	const docs: KnowledgeDocument[] = [];
	const errors: string[] = [];
	try {
		await client.connect(transport);
		const notebooks = await client.callTool({
			name: "list_notebooks",
			arguments: {},
		});
		const parsed = parseToolJson(notebooks);
		const notebookRows = findArray(parsed, [
			"notebooks",
			"items",
			"results",
			"data",
		]);
		const targets = config.notebookId
			? notebookRows.filter(
					(row) => stringField(row, ["id", "notebookId"]) === config.notebookId,
				)
			: notebookRows;
		const maxDocs = clampDocs(config.maxDocs);
		for (const notebook of targets.slice(0, 5)) {
			const notebookId = stringField(notebook, ["id", "notebookId"]);
			if (!notebookId) continue;
			const sourcesResult = await client.callTool({
				name: "list_sources",
				arguments: { notebookId },
			});
			const sources = findArray(parseToolJson(sourcesResult), [
				"sources",
				"items",
				"results",
				"data",
			]);
			for (const source of sources.slice(0, maxDocs)) {
				if (docs.length >= maxDocs) break;
				const sourceId = stringField(source, ["id", "sourceId"]);
				if (!sourceId) continue;
				try {
					const read = await client.callTool({
						name: "read_source",
						arguments: { notebookId, sourceId },
					});
					const content = findText(parseToolJson(read));
					if (!content) continue;
					const title =
						stringField(source, ["title", "name"]) ?? sourceId.slice(-8);
					docs.push({
						path: `qmind/${notebookId}/${sanitizeName(title)}`,
						mime: "text/markdown",
						content,
					});
				} catch (cause) {
					errors.push(
						`${sourceId}: ${cause instanceof Error ? cause.message : String(cause)}`,
					);
				}
			}
		}
	} finally {
		await client.close().catch(() => {});
	}
	return { docs, errors, truncated: false };
}

function parseToolJson(result: unknown): unknown {
	const record = asRecord(result);
	const content = record?.content;
	if (Array.isArray(content)) {
		for (const item of content) {
			const entry = asRecord(item);
			if (entry?.type === "text" && typeof entry.text === "string") {
				try {
					return JSON.parse(entry.text) as unknown;
				} catch {
					return entry.text;
				}
			}
		}
	}
	return result;
}

/* ------------------------------------------------------------------ entry */

export async function collectKnowledgeBase(
	config: KnowledgeBaseConfig,
	deps: KnowledgeDeps = {},
): Promise<KnowledgeCollectResult> {
	const run = deps.run ?? runCommand;
	switch (config.provider) {
		case "obsidian":
			return collectFolder("obsidian", config);
		case "ima":
			return collectFolder("ima", config);
		case "dingtalk_doc":
			return collectDingTalk(config, run, deps.known);
		case "feishu_doc":
			return collectFeishu(config, run, deps.known);
		case "bailian":
			return collectBailian(config, deps);
		case "qmind":
			return collectQmind(config, deps);
		default:
			throw new Error(
				`Unsupported knowledge provider: ${String(config.provider)}`,
			);
	}
}

export async function detectKnowledgeProviders(
	deps: KnowledgeDeps = {},
): Promise<KnowledgeAdapterStatus[]> {
	const env = deps.env ?? process.env;
	const statuses: KnowledgeAdapterStatus[] = [];
	for (const provider of PROVIDERS) {
		let ready = false;
		let detail = "";
		switch (provider.provider) {
			case "obsidian":
			case "ima": {
				ready = true;
				detail =
					provider.provider === "obsidian"
						? "选择一个本地 vault 目录"
						: "选择一个 ima 导出目录（Markdown/文本）";
				break;
			}
			case "dingtalk_doc": {
				const result = await (deps.run ?? runCommand)(
					"dws",
					["auth", "status"],
					{
						timeoutMs: 5000,
					},
				).catch(() => null);
				ready = result?.code === 0;
				detail = ready
					? "dws 登录态可用"
					: "dws 未登录或未安装，先运行 dws auth login";
				break;
			}
			case "feishu_doc": {
				const result = await (deps.run ?? runCommand)(
					"lark-cli",
					["auth", "status", "--json"],
					{
						timeoutMs: 5000,
					},
				).catch(() => null);
				ready = result?.code === 0;
				detail = ready
					? "lark-cli 登录态可用"
					: "lark-cli 未登录或未安装，先运行 lark-cli auth login";
				break;
			}
			case "qmind": {
				const command = env.CTXMOOR_QMIND_MCP ?? null;
				ready = Boolean(command);
				detail = ready
					? "已配置 QMind MCP 桥"
					: "需配置 CTXMOOR_QMIND_MCP 指向 QMind MCP 可执行文件";
				break;
			}
			case "bailian": {
				ready = Boolean(env.DASHSCOPE_API_KEY);
				detail = ready
					? "已检测到 DASHSCOPE_API_KEY"
					: "需配置 DASHSCOPE_API_KEY 与 workspaceId / agentId";
				break;
			}
		}
		statuses.push({
			provider: provider.provider,
			label: provider.label,
			mode: provider.mode,
			ready,
			detail,
			requires: provider.requires,
		});
	}
	return statuses;
}
