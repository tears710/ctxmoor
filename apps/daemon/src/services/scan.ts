import { constants } from "node:fs";
import { open, readdir } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, join, resolve } from "node:path";
import { type AgentKind, AgentKindSchema, redact } from "@ctxmoor/core";
import { desc, eq, sql } from "drizzle-orm";
import type { DaemonDatabase } from "../db/index";
import { scanRuns } from "../db/schema";
import { newId } from "./ids";

export type ScanCandidate = {
	id: string;
	kind: "agent" | "skill" | "mcp" | "credential_risk";
	name: string;
	agentKind?: AgentKind;
	sourcePath?: string;
	version?: string;
	metadata: Record<string, unknown>;
	risks: string[];
};
export type ScanResult = {
	run: typeof scanRuns.$inferSelect;
	candidates: ScanCandidate[];
};
type DirectoryEntry = {
	name: string;
	isDirectory: boolean;
	isSymbolicLink?: boolean;
};
export type ScanOptions = {
	readFile?: (path: string) => Promise<string>;
	homeDirectory?: string;
	paths?: Partial<Record<AgentKind, string>>;
	now?: () => number;
	/** Metadata only; injection never falls back to the user's filesystem. */
	readDirectory?: (path: string) => Promise<DirectoryEntry[]>;
	/** May shorten, but never extend, the production ten-second source deadline. */
	timeoutMs?: number;
};
const CLIENTS: Record<
	AgentKind,
	{ name: string; config: string; skills: string }
> = {
	qoder: {
		name: "Qoder",
		config: ".qoder/settings.json",
		skills: ".qoder/skills",
	},
	claude_code: {
		name: "Claude Code",
		config: ".claude.json",
		skills: ".claude/skills",
	},
	codex: {
		name: "Codex",
		config: ".codex/config.toml",
		skills: ".codex/skills",
	},
};
const SECRET_FIELD =
	/(?:token|password|secret|cookie|authorization|api[_-]?key|private[_-]?key)/i;
const CONFIG_NAMES = new Set([
	"settings.json",
	".claude.json",
	"config.json",
	"config.toml",
]);

function object(value: unknown): Record<string, unknown> | null {
	return value !== null && typeof value === "object" && !Array.isArray(value)
		? (value as Record<string, unknown>)
		: null;
}
function safeText(value: unknown): string | undefined {
	if (typeof value !== "string" || !value.trim() || value.length > 512)
		return undefined;
	return redact(value) === value && !/\p{Cc}/u.test(value) ? value : undefined;
}
function missing(error: unknown): boolean {
	const code = (error as { code?: unknown } | null)?.code;
	return code === "ENOENT" || code === "ENOTDIR";
}
function failure(error: unknown): string {
	// Never persist filesystem/parser messages: they can contain configuration values.
	const code = (error as { code?: unknown } | null)?.code;
	if (code === "EACCES" || code === "EPERM") return "access_denied";
	if (code === "SCAN_TIMEOUT") return "timeout";
	if (code === "INVALID_CONFIG") return "invalid_config";
	if (code === "UNSAFE_PATH") return "unsafe_config_path";
	return "read_failed";
}
function sensitiveMetadata(config: Record<string, unknown>): boolean {
	// Examine field names/presence only; never retain or hash their values.
	const pending: unknown[] = [config];
	let visited = 0;
	while (pending.length && visited++ < 10_000) {
		const current = pending.pop();
		if (Array.isArray(current)) pending.push(...current.slice(0, 1000));
		else {
			const record = object(current);
			if (!record) continue;
			for (const [key, value] of Object.entries(record)) {
				if (
					SECRET_FIELD.test(key) ||
					(key === "env" && Object.keys(object(value) ?? {}).length)
				)
					return true;
				if (object(value) || Array.isArray(value)) pending.push(value);
			}
		}
	}
	return pending.length > 0;
}

async function readConfiguration(path: string): Promise<string> {
	const file = await open(
		path,
		constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
	);
	try {
		const stat = await file.stat();
		if (!stat.isFile() || stat.size > 2_000_000) {
			throw Object.assign(new Error("Invalid config file"), {
				code: "INVALID_CONFIG",
			});
		}
		// Bound the allocation even if the file grows after stat; never read a skill body.
		const buffer = Buffer.alloc(2_000_001);
		let length = 0;
		while (length < buffer.length) {
			const read = await file.read(
				buffer,
				length,
				buffer.length - length,
				null,
			);
			if (read.bytesRead === 0) break;
			length += read.bytesRead;
		}
		if (length > 2_000_000)
			throw Object.assign(new Error("Config too large"), {
				code: "INVALID_CONFIG",
			});
		return buffer.toString("utf8", 0, length);
	} finally {
		await file.close();
	}
}

/** Bounded, read-only discovery. This class never imports or executes a discovered capability. */
export class Scanner {
	private readonly read: (path: string) => Promise<string>;
	private readonly directory: (path: string) => Promise<DirectoryEntry[]>;
	private readonly home: string;
	private readonly now: () => number;
	private readonly timeout: number;

	constructor(private readonly options: ScanOptions = {}) {
		this.read = options.readFile ?? readConfiguration;
		this.directory =
			options.readDirectory ??
			(options.readFile
				? async () => []
				: async (path) =>
						(await readdir(path, { withFileTypes: true })).map((entry) => ({
							name: entry.name,
							isDirectory: entry.isDirectory(),
							isSymbolicLink: entry.isSymbolicLink(),
						})));
		this.home = resolve(options.homeDirectory ?? homedir());
		this.now = options.now ?? Date.now;
		const timeout = options.timeoutMs ?? 10_000;
		if (!Number.isFinite(timeout) || timeout <= 0)
			throw new Error("Invalid scan timeout");
		this.timeout = Math.min(timeout, 10_000);
	}

	async scan(): Promise<{
		candidates: ScanCandidate[];
		errors: string[];
		successfulSources: number;
	}> {
		const sources = await Promise.all(
			AgentKindSchema.options.map(async (kind) => {
				let timer: ReturnType<typeof setTimeout> | undefined;
				const cancellation = { expired: false };
				try {
					const candidates = await Promise.race([
						this.source(kind, cancellation),
						new Promise<never>((_, reject) => {
							timer = setTimeout(() => {
								cancellation.expired = true;
								reject(
									Object.assign(new Error("Scan timeout"), {
										code: "SCAN_TIMEOUT",
									}),
								);
							}, this.timeout);
						}),
					]);
					return { candidates, error: null };
				} catch (error) {
					return { candidates: [], error: `${kind}:${failure(error)}` };
				} finally {
					clearTimeout(timer);
				}
			}),
		);
		return {
			candidates: sources.flatMap((source) => source.candidates),
			errors: sources.flatMap((source) => (source.error ? [source.error] : [])),
			successfulSources: sources.filter((source) => !source.error).length,
		};
	}

	private candidate(
		kind: ScanCandidate["kind"],
		agentKind: AgentKind,
		name: string,
		sourcePath: string,
		metadata: Record<string, unknown>,
		risks: string[] = [],
		version?: string,
	): ScanCandidate {
		return {
			id: newId("candidate", this.now()),
			kind,
			agentKind,
			name,
			sourcePath: redact(sourcePath),
			metadata,
			risks,
			...(version ? { version } : {}),
		};
	}

	private async source(
		kind: AgentKind,
		cancellation: { expired: boolean },
	): Promise<ScanCandidate[]> {
		const client = CLIENTS[kind];
		const paths = this.options.paths?.[kind]
			? [resolve(this.home, this.options.paths[kind]!)]
			: [
					join(this.home, client.config),
					...(kind === "claude_code"
						? [join(this.home, ".claude/settings.json")]
						: []),
				];
		const candidates: ScanCandidate[] = [];
		let found = false;
		let version: string | undefined;
		for (const path of paths) {
			if (cancellation.expired) return [];
			if (
				!CONFIG_NAMES.has(basename(path)) ||
				/(?:^|\/)(?:\.env[^/]*|auth\.json|tokens?|cookies?)(?:\/|$)/i.test(path)
			) {
				throw Object.assign(new Error("Unsafe path"), { code: "UNSAFE_PATH" });
			}
			let text: string;
			try {
				text = await this.read(path);
			} catch (error) {
				if (missing(error)) continue;
				throw error;
			}
			if (cancellation.expired) return [];
			let config: Record<string, unknown>;
			try {
				if (text.length > 2_000_000) throw new Error("Too large");
				const parsed: unknown = path.endsWith(".toml")
					? Bun.TOML.parse(text)
					: JSON.parse(text);
				const record = object(parsed);
				if (!record) throw new Error("Not an object");
				config = record;
			} catch {
				throw Object.assign(new Error("Invalid config"), {
					code: "INVALID_CONFIG",
				});
			}
			found = true;
			version ??= safeText(config.version);
			if (sensitiveMetadata(config))
				candidates.push(
					this.candidate(
						"credential_risk",
						kind,
						"Sensitive configuration fields",
						path,
						{ valuesRetained: false },
						["credential_in_configuration"],
					),
				);
			const servers = object(config.mcpServers ?? config.mcp_servers) ?? {};
			for (const [rawName, raw] of Object.entries(servers).slice(0, 1000)) {
				const server = object(raw);
				if (!server) continue;
				const name = safeText(rawName) ?? "[REDACTED]";
				const command =
					typeof server.command === "string"
						? safeText(basename(server.command))
						: undefined;
				const args = Array.isArray(server.args) ? server.args : [];
				const risks = ["unregistered_capability"];
				if (
					server.env ||
					server.headers ||
					server.http_headers ||
					args.some(
						(arg) =>
							typeof arg === "string" &&
							(SECRET_FIELD.test(arg) || redact(arg) !== arg),
					)
				)
					risks.push("possible_inline_credentials");
				candidates.push(
					this.candidate(
						"mcp",
						kind,
						name,
						path,
						{
							transport: server.url && !server.command ? "http" : "stdio",
							...(command ? { commandName: command } : {}),
							argumentCount: args.length,
							disabled: server.disabled === true || server.enabled === false,
						},
						risks,
					),
				);
			}
		}
		if (cancellation.expired) return [];
		const skillsPath = join(this.home, client.skills);
		let entries: DirectoryEntry[];
		try {
			entries = await this.directory(skillsPath);
		} catch (error) {
			if (!missing(error)) throw error;
			entries = [];
		}
		if (cancellation.expired) return [];
		for (const entry of entries
			.slice(0, 1000)
			.sort((a, b) => a.name.localeCompare(b.name))) {
			if (
				!entry.isDirectory ||
				entry.isSymbolicLink ||
				entry.name === "." ||
				entry.name === ".." ||
				/[\\/]/.test(entry.name)
			)
				continue;
			const name = safeText(entry.name) ?? "[REDACTED]";
			candidates.push(
				this.candidate(
					"skill",
					kind,
					name,
					join(skillsPath, entry.name),
					{ directoryOnly: true, contentRead: false },
					["unregistered_capability", "unevaluated_content"],
				),
			);
			found = true;
		}
		if (found)
			candidates.unshift(
				this.candidate(
					"agent",
					kind,
					client.name,
					paths[0]!,
					{
						skillCount: candidates.filter((c) => c.kind === "skill").length,
						mcpCount: candidates.filter((c) => c.kind === "mcp").length,
					},
					[],
					version,
				),
			);
		return candidates;
	}
}

export class ScanService {
	private readonly scanner: Scanner;
	private readonly now: () => number;
	constructor(
		private readonly database: DaemonDatabase,
		options: ScanOptions = {},
	) {
		this.scanner = new Scanner(options);
		this.now = options.now ?? Date.now;
	}
	async start(): Promise<ScanResult> {
		const startedAt = this.now();
		const id = newId("scan", startedAt);
		this.database
			.insert(scanRuns)
			.values({
				id,
				startedAt,
				createdAt: startedAt,
				updatedAt: startedAt,
				status: "running",
				candidatesJson: [],
			})
			.run();
		const output = await this.scanner.scan();
		const finishedAt = Math.max(startedAt, this.now());
		this.database
			.update(scanRuns)
			.set({
				finishedAt,
				updatedAt: finishedAt,
				status: output.errors.length
					? output.successfulSources
						? "partial"
						: "failed"
					: "completed",
				error: output.errors.length ? output.errors.join("; ") : null,
				agentsFound: output.candidates.filter((c) => c.kind === "agent").length,
				skillsFound: output.candidates.filter((c) => c.kind === "skill").length,
				mcpFound: output.candidates.filter((c) => c.kind === "mcp").length,
				candidatesJson: output.candidates,
			})
			.where(eq(scanRuns.id, id))
			.run();
		return this.get(id)!;
	}
	get(id: string): ScanResult | null {
		const run = this.database
			.select()
			.from(scanRuns)
			.where(eq(scanRuns.id, id))
			.get();
		return run
			? { run, candidates: run.candidatesJson as ScanCandidate[] }
			: null;
	}
	latest(): ScanResult | null {
		const run = this.database
			.select()
			.from(scanRuns)
			.orderBy(desc(scanRuns.startedAt), desc(sql`${scanRuns}.rowid`))
			.get();
		return run
			? { run, candidates: run.candidatesJson as ScanCandidate[] }
			: null;
	}
}
