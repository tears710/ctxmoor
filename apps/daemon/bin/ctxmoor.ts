#!/usr/bin/env bun
/**
 * ctxmoor CLI — an agent-facing control-plane client.
 *
 * Every command is a thin wrapper over the daemon's tRPC surface, so the CLI,
 * the console and MCP clients share exactly one authorization path. The CLI
 * never opens the database directly and never reads credential plaintext.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const DEFAULT_URL = "http://127.0.0.1:8787";

const HELP = `ctxmoor CLI

Usage: ctxmoor <group> <action> [arguments] [flags] [--json]

Global flags:
  --url <url>        daemon base URL (default ${DEFAULT_URL} or $CTXMOOR_DAEMON_URL)
  --json             print raw JSON (default: pretty JSON)

Groups:
  status                                  daemon ping + database probe
  scan start | status <id> | result <id> | onboard <id>
  scan sync                               start, wait, then onboard every finding
  agent list | register | key | snippet | pause | resume
  capability list | evaluate | deprecate
  grant matrix | upsert | revoke | diff
  pack create | preview | activate | revoke | get | share
  lease issue | list | revoke | assert
  twin list | get | create | pause | resume | resolve
  source list | get | docs | add-local | add-cookie | sync | pause | resume | delete | purge | versions | restore
  entity search | get | neighbors
  ontology rebuild | stats | terms | export
  audit query | replay
  quality run | list                  memory-pack quality evaluations
  feedback list | confirm | dispute   agent citation feedback + owner decision

Common flags:
  --scope <s>        repeatable scope tag, e.g. --scope mcp:github:read
  --grant <id>       repeatable grant id
  --cap <id>         repeatable capability id
`;

interface Parsed {
	positional: string[];
	flags: Map<string, string[]>;
}

function parseArgs(argv: string[]): Parsed {
	const positional: string[] = [];
	const flags = new Map<string, string[]>();
	for (let i = 0; i < argv.length; i++) {
		const arg = argv[i] ?? "";
		if (!arg.startsWith("--")) {
			positional.push(arg);
			continue;
		}
		const eq = arg.indexOf("=");
		if (eq > 2) {
			pushFlag(flags, arg.slice(2, eq), arg.slice(eq + 1));
			continue;
		}
		const name = arg.slice(2);
		const next = argv[i + 1];
		if (next !== undefined && !next.startsWith("--")) {
			pushFlag(flags, name, next);
			i += 1;
		} else {
			pushFlag(flags, name, "true");
		}
	}
	return { positional, flags };
}

function pushFlag(flags: Map<string, string[]>, name: string, value: string) {
	const list = flags.get(name) ?? [];
	list.push(value);
	flags.set(name, list);
}

class Args {
	readonly positional: string[];
	private readonly flags: Map<string, string[]>;

	constructor(parsed: Parsed) {
		this.positional = parsed.positional;
		this.flags = parsed.flags;
	}

	arg(index: number): string {
		const value = this.positional[index];
		if (!value) {
			throw new Error(`missing argument #${index + 1}`);
		}
		return value;
	}

	text(name: string): string | undefined {
		return this.flags.get(name)?.at(-1);
	}

	required(name: string): string {
		const value = this.text(name);
		if (!value) {
			throw new Error(`missing --${name}`);
		}
		return value;
	}

	number(name: string): number | undefined {
		const raw = this.text(name);
		if (raw === undefined) {
			return undefined;
		}
		const value = Number(raw);
		if (!Number.isFinite(value)) {
			throw new Error(`--${name} must be a number`);
		}
		return value;
	}

	list(name: string): string[] {
		return (this.flags.get(name) ?? []).filter((item) => item !== "true");
	}

	flag(name: string): boolean {
		return this.flags.has(name);
	}

	pairs(name: string): Record<string, string> {
		const out: Record<string, string> = {};
		for (const item of this.list(name)) {
			const eq = item.indexOf("=");
			if (eq <= 0) {
				throw new Error(`--${name} expects key=value`);
			}
			out[item.slice(0, eq)] = item.slice(eq + 1);
		}
		return out;
	}
}

interface Envelope<T> {
	result?: { data: T };
	error?: { message?: string; data?: { code?: string } };
}

/**
 * The CLI authenticates with a system-issued personal token (个人中心 → 令牌管理).
 * Read from $CTXMOOR_TOKEN or `<dataDir>/cli-token` (0600). Only the hash is
 * stored server-side; the plaintext never leaves this machine.
 */
function cliToken(): string | null {
	const explicit = process.env.CTXMOOR_TOKEN?.trim();
	if (explicit) {
		return explicit;
	}
	const dataDir = process.env.CTXMOOR_DATA_DIR ?? join(homedir(), ".ctxmoor");
	try {
		const token = readFileSync(join(dataDir, "cli-token"), "utf8").trim();
		return token.length > 0 ? token : null;
	} catch {
		return null;
	}
}

class Client {
	private readonly url: string;
	private readonly token: string | null = cliToken();

	constructor(url: string) {
		this.url = url.replace(/\/$/, "");
	}

	async call<T = unknown>(
		path: string,
		method: "GET" | "POST",
		input?: unknown,
	): Promise<T> {
		const target = new URL(`${this.url}/trpc/${path}`);
		if (method === "GET") {
			target.searchParams.set("input", JSON.stringify(input ?? {}));
		}
		const headers: Record<string, string> = {
			"content-type": "application/json",
			// Local owner tool: present a loopback origin so the CSRF gate accepts it.
			origin: new URL(this.url).origin,
		};
		if (this.token) {
			headers.authorization = `Bearer ${this.token}`;
		}
		let response: Response;
		try {
			response = await fetch(target, {
				method,
				headers,
				body: method === "POST" ? JSON.stringify(input ?? {}) : undefined,
				signal: AbortSignal.timeout(15_000),
			});
		} catch {
			throw new Error(
				`cannot reach the ctxmoor daemon at ${this.url}; start it with \`bun run daemon:dev\``,
			);
		}
		const body = (await response
			.json()
			.catch(() => null)) as Envelope<T> | null;
		if (!body || body.error || !body.result) {
			const code = body?.error?.data?.code ?? body?.error?.message ?? "";
			const hint =
				response.status === 401
					? " (personal token missing or invalid; create one in 个人中心 → 令牌管理, then set CTXMOOR_TOKEN or write <dataDir>/cli-token)"
					: "";
			throw new Error(
				`daemon request failed (HTTP ${response.status})${code ? `: ${code}` : ""}${hint}`,
			);
		}
		return body.result.data;
	}
}

function print(value: unknown, raw: boolean) {
	if (raw) {
		console.log(JSON.stringify(value));
		return;
	}
	console.log(JSON.stringify(value, null, 2));
}

function scopes(args: Args): string[] | undefined {
	const values = args.list("scope");
	return values.length > 0 ? values : undefined;
}

function requireScopes(args: Args): string[] {
	return args.list("scope");
}

async function waitForScan(
	client: Client,
	scanId: string,
): Promise<{ status: string }> {
	const deadline = Date.now() + 120_000;
	while (Date.now() < deadline) {
		const view = await client.call<{
			run: { status: string; error: string | null };
		}>("scan.status", "GET", { id: scanId });
		if (view.run.status === "succeeded" || view.run.status === "failed") {
			return { status: view.run.status };
		}
		await Bun.sleep(300);
	}
	throw new Error(`scan ${scanId} did not finish within 120s`);
}

async function run(argv: string[]): Promise<void> {
	const args = new Args(parseArgs(argv));
	const raw = args.flag("json");
	const url = args.text("url") ?? process.env.CTXMOOR_DAEMON_URL ?? DEFAULT_URL;
	const client = new Client(url);

	const group = args.positional[0];
	const action = args.positional[1];
	if (!group || group === "help" || args.flag("help")) {
		console.log(HELP);
		return;
	}

	switch (group) {
		case "status": {
			print(await client.call("system.ping", "GET"), raw);
			return;
		}

		case "scan": {
			if (action === "start") {
				print(await client.call("scan.start", "POST"), raw);
				return;
			}
			if (action === "status") {
				print(
					await client.call("scan.status", "GET", { id: args.arg(2) }),
					raw,
				);
				return;
			}
			if (action === "result") {
				print(
					await client.call("scan.result", "GET", { id: args.arg(2) }),
					raw,
				);
				return;
			}
			if (action === "onboard") {
				print(
					await client.call("scan.onboard", "POST", { id: args.arg(2) }),
					raw,
				);
				return;
			}
			if (action === "sync") {
				const started = await client.call<{ id: string }>("scan.start", "POST");
				const { status } = await waitForScan(client, started.id);
				if (status === "failed") {
					throw new Error(`scan ${started.id} failed`);
				}
				print(
					await client.call("scan.onboard", "POST", { id: started.id }),
					raw,
				);
				return;
			}
			throw new Error("scan expects start | status | result | onboard | sync");
		}

		case "agent": {
			if (action === "list") {
				print(await client.call("agents.list", "GET"), raw);
				return;
			}
			if (action === "register") {
				print(
					await client.call("agents.register", "POST", {
						kind: args.required("kind"),
						name: args.required("name"),
						version: args.text("version") ?? null,
						configPath: args.text("config-path") ?? null,
					}),
					raw,
				);
				return;
			}
			if (action === "key") {
				print(
					await client.call("agents.issueKey", "POST", {
						agentId: args.required("agent"),
					}),
					raw,
				);
				return;
			}
			if (action === "snippet") {
				print(
					await client.call("agents.snippet", "GET", {
						agentId: args.required("agent"),
					}),
					raw,
				);
				return;
			}
			if (action === "pause" || action === "resume") {
				print(
					await client.call(`agents.${action}`, "POST", {
						agentId: args.required("agent"),
					}),
					raw,
				);
				return;
			}
			throw new Error(
				"agent expects list | register | key | snippet | pause | resume",
			);
		}

		case "capability": {
			if (action === "list") {
				const list = await client.call<Array<{ type: string }>>(
					"capabilities.list",
					"GET",
				);
				const type = args.text("type");
				print(type ? list.filter((item) => item.type === type) : list, raw);
				return;
			}
			if (action === "evaluate") {
				print(
					await client.call("capabilities.evaluate", "POST", {
						capabilityType: args.required("type"),
						capabilityId: args.required("id"),
						passed: args.text("passed") !== "false",
					}),
					raw,
				);
				return;
			}
			if (action === "deprecate") {
				print(
					await client.call("capabilities.deprecate", "POST", {
						capabilityType: args.required("type"),
						capabilityId: args.required("id"),
					}),
					raw,
				);
				return;
			}
			throw new Error("capability expects list | evaluate | deprecate");
		}

		case "grant": {
			if (action === "matrix") {
				const filter: { agentIds?: string[]; capabilityType?: string } = {};
				const agentIds = args.list("agent");
				if (agentIds.length > 0) {
					filter.agentIds = agentIds;
				}
				const type = args.text("type");
				if (type) {
					filter.capabilityType = type;
				}
				print(await client.call("grants.matrix", "GET", filter), raw);
				return;
			}
			if (action === "upsert") {
				print(
					await client.call("grants.upsert", "POST", {
						agentId: args.required("agent"),
						capabilityType: args.required("type"),
						capabilityId: args.required("capability"),
						mode: args.required("mode"),
						scopes: requireScopes(args),
						expiresAt: args.number("expires-at") ?? null,
					}),
					raw,
				);
				return;
			}
			if (action === "revoke") {
				print(
					await client.call("grants.revoke", "POST", {
						id: args.required("id"),
					}),
					raw,
				);
				return;
			}
			if (action === "diff") {
				print(
					await client.call("grants.diff", "GET", {
						agentId: args.required("agent"),
						capabilityType: args.required("type"),
						capabilityId: args.required("capability"),
						scopes: requireScopes(args),
					}),
					raw,
				);
				return;
			}
			throw new Error("grant expects matrix | upsert | revoke | diff");
		}

		case "pack": {
			if (action === "create") {
				print(
					await client.call("packs.create", "POST", {
						task: args.required("task"),
						persona: args.text("persona") ?? null,
						scopes: requireScopes(args),
						capabilityRefs: args.list("cap"),
						grantIds: args.list("grant"),
						ttlSeconds: args.number("ttl"),
						tokenBudget: args.number("budget"),
					}),
					raw,
				);
				return;
			}
			if (action === "get") {
				print(
					await client.call("packs.get", "GET", {
						packId: args.required("pack"),
					}),
					raw,
				);
				return;
			}
			if (
				action === "preview" ||
				action === "activate" ||
				action === "revoke"
			) {
				print(
					await client.call(`packs.${action}`, "POST", {
						packId: args.required("pack"),
					}),
					raw,
				);
				return;
			}
			if (action === "share") {
				const packId = args.required("pack");
				const agentIds = args
					.list("agent")
					.flatMap((value) => value.split(","))
					.map((value) => value.trim())
					.filter((value) => value.length > 0);
				if (agentIds.length === 0) {
					throw new Error("pack share needs --agent <id>[,<id>...]");
				}
				const ttlSeconds = args.number("ttl");
				const results: Array<Record<string, unknown>> = [];
				for (const agentId of agentIds) {
					const summary = (await client.call("packs.forAgent", "GET", {
						packId,
						agentId,
					})) as {
						capabilities: Array<{ allowed: boolean }>;
						sources: Array<{ allowed: boolean }>;
						effectiveScopes: string[];
					};
					const usable =
						summary.capabilities.filter((item) => item.allowed).length +
						summary.sources.filter((item) => item.allowed).length;
					if (usable === 0) {
						results.push({
							agentId,
							shared: false,
							reason:
								"no active grant covers this pack; grant the capability/source first",
						});
						continue;
					}
					const issued = (await client.call("leases.issue", "POST", {
						packId,
						agentId,
						ttlSeconds,
					})) as { lease: { id: string; expiresAt: number }; token: string };
					const snippet = (await client.call("agents.snippet", "GET", {
						agentId,
					})) as { endpoint: string; configPath: string };
					results.push({
						agentId,
						shared: true,
						leaseId: issued.lease.id,
						leaseToken: issued.token,
						expiresAt: issued.lease.expiresAt,
						scopes: summary.effectiveScopes,
						mcpEndpoint: snippet.endpoint,
						configPath: snippet.configPath,
					});
				}
				print(results, raw);
				return;
			}
			throw new Error(
				"pack expects create | preview | activate | revoke | get | share",
			);
		}

		case "lease": {
			if (action === "issue") {
				print(
					await client.call("leases.issue", "POST", {
						packId: args.required("pack"),
						agentId: args.required("agent"),
						ttlSeconds: args.number("ttl"),
					}),
					raw,
				);
				return;
			}
			if (action === "list") {
				print(
					await client.call("leases.list", "GET", {
						agentId: args.text("agent"),
						packId: args.text("pack"),
						status: args.text("status"),
					}),
					raw,
				);
				return;
			}
			if (action === "revoke") {
				print(
					await client.call("leases.revoke", "POST", {
						leaseId: args.required("lease"),
					}),
					raw,
				);
				return;
			}
			if (action === "assert") {
				print(
					await client.call("leases.assertUsable", "GET", {
						leaseId: args.required("lease"),
						agentId: args.text("agent"),
					}),
					raw,
				);
				return;
			}
			throw new Error("lease expects issue | list | revoke | assert");
		}

		case "twin": {
			if (action === "list") {
				print(await client.call("twins.list", "GET"), raw);
				return;
			}
			if (action === "get") {
				print(
					await client.call("twins.get", "GET", { id: args.required("id") }),
					raw,
				);
				return;
			}
			if (action === "create") {
				print(
					await client.call("twins.create", "POST", {
						name: args.required("name"),
						persona: args.text("persona"),
						packId: args.required("pack"),
						scopes: scopes(args),
						grantIds: args.list("grant"),
					}),
					raw,
				);
				return;
			}
			if (action === "pause" || action === "resume") {
				print(
					await client.call(`twins.${action}`, "POST", {
						id: args.required("id"),
					}),
					raw,
				);
				return;
			}
			if (action === "resolve") {
				print(
					await client.call("twins.resolve", "GET", {
						id: args.required("id"),
						agentId: args.required("agent"),
					}),
					raw,
				);
				return;
			}
			throw new Error(
				"twin expects list | get | create | pause | resume | resolve",
			);
		}

		case "source": {
			if (action === "list") {
				print(await client.call("sources.list", "GET"), raw);
				return;
			}
			if (action === "get") {
				print(
					await client.call("sources.get", "GET", {
						id: args.required("id"),
					}),
					raw,
				);
				return;
			}
			if (action === "docs") {
				print(
					await client.call("sources.documents", "GET", {
						id: args.required("id"),
						includeContent: args.flag("content"),
					}),
					raw,
				);
				return;
			}
			if (action === "add-local") {
				const input: {
					name: string;
					path: string;
					extensions?: string[];
					scopes: string[];
				} = {
					name: args.required("name"),
					path: args.required("path"),
					scopes: requireScopes(args),
				};
				const extensions = args.list("ext");
				if (extensions.length > 0) {
					input.extensions = extensions;
				}
				print(await client.call("sources.createLocal", "POST", input), raw);
				return;
			}
			if (action === "add-cookie") {
				const inline = args.text("cookie");
				const file = args.text("cookie-file");
				const cookies =
					inline ?? (file ? readFileSync(file, "utf8") : undefined);
				if (!cookies) {
					throw new Error("add-cookie needs --cookie or --cookie-file");
				}
				print(
					await client.call("sources.createCookie", "POST", {
						name: args.required("name"),
						url: args.required("url"),
						scopes: requireScopes(args),
						cookies,
						headers: args.pairs("header"),
						ttlSeconds: args.number("ttl"),
					}),
					raw,
				);
				return;
			}
			if (action === "sync") {
				print(
					await client.call("sources.sync", "POST", {
						id: args.required("id"),
					}),
					raw,
				);
				return;
			}
			if (action === "pause" || action === "resume") {
				print(
					await client.call(`sources.${action}`, "POST", {
						id: args.required("id"),
					}),
					raw,
				);
				return;
			}
			if (action === "delete" || action === "purge") {
				print(
					await client.call(`sources.${action}`, "POST", {
						id: args.required("id"),
					}),
					raw,
				);
				return;
			}
			if (action === "versions") {
				print(
					await client.call("sources.versions", "GET", {
						id: args.required("id"),
						...(args.text("path") ? { path: args.text("path") } : {}),
					}),
					raw,
				);
				return;
			}
			if (action === "restore") {
				print(
					await client.call("sources.restoreVersion", "POST", {
						id: args.required("id"),
						versionId: args.required("version"),
					}),
					raw,
				);
				return;
			}
			throw new Error(
				"source expects list | get | docs | add-local | add-cookie | sync | pause | resume | delete | purge | versions | restore",
			);
		}

		case "entity": {
			if (action === "search") {
				print(
					await client.call("ontology.search", "GET", {
						query: args.text("query"),
						type: args.text("type"),
						limit: args.number("limit"),
						scopes: scopes(args),
					}),
					raw,
				);
				return;
			}
			if (action === "get") {
				print(
					await client.call("ontology.get", "GET", {
						id: args.required("id"),
						scopes: scopes(args),
					}),
					raw,
				);
				return;
			}
			if (action === "neighbors") {
				print(
					await client.call("ontology.neighbors", "GET", {
						id: args.required("id"),
						depth: args.number("depth"),
						scopes: scopes(args),
					}),
					raw,
				);
				return;
			}
			throw new Error("entity expects search | get | neighbors");
		}

		case "ontology": {
			if (action === "rebuild") {
				print(await client.call("ontology.rebuild", "POST"), raw);
				return;
			}
			if (action === "stats") {
				print(
					await client.call("ontology.stats", "GET", {
						scopes: scopes(args),
					}),
					raw,
				);
				return;
			}
			if (action === "terms") {
				print(await client.call("ontology.terms", "GET"), raw);
				return;
			}
			if (action === "export") {
				const exported = await client.call<Record<string, unknown>>(
					"ontology.export",
					"GET",
					{ scopes: scopes(args) },
				);
				const out = args.text("out");
				if (out && out !== "true") {
					writeFileSync(out, `${JSON.stringify(exported, null, 2)}\n`);
					console.log(`wrote ${out}`);
					return;
				}
				print(exported, raw);
				return;
			}
			throw new Error("ontology expects rebuild | stats | terms | export");
		}

		case "audit": {
			if (action === "query") {
				print(
					await client.call("audit.query", "GET", {
						traceId: args.text("trace"),
						limit: args.number("limit"),
					}),
					raw,
				);
				return;
			}
			if (action === "replay") {
				print(
					await client.call("audit.replay", "GET", {
						traceId: args.required("trace"),
					}),
					raw,
				);
				return;
			}
			throw new Error("audit expects query | replay");
		}

		case "quality": {
			if (action === "run") {
				print(
					await client.call("evaluations.run", "POST", {
						versionId: args.required("version"),
						baselineVersionId: args.text("baseline") ?? undefined,
						minClaims: args.number("min-claims"),
					}),
					raw,
				);
				return;
			}
			if (action === "list") {
				print(
					await client.call("evaluations.list", "GET", {
						packId: args.text("pack") ?? undefined,
						versionId: args.text("version") ?? undefined,
						limit: args.number("limit"),
					}),
					raw,
				);
				return;
			}
			throw new Error("quality expects run | list");
		}

		case "feedback": {
			if (action === "list") {
				print(
					await client.call("feedback.list", "GET", {
						packId: args.text("pack") ?? undefined,
						claimId: args.text("claim") ?? undefined,
						status: args.text("status") ?? undefined,
						limit: args.number("limit"),
					}),
					raw,
				);
				return;
			}
			if (action === "confirm" || action === "dispute") {
				print(
					await client.call("feedback.decide", "POST", {
						id: args.required("id"),
						decision: action === "confirm" ? "confirmed" : "disputed",
					}),
					raw,
				);
				return;
			}
			throw new Error("feedback expects list | confirm <id> | dispute <id>");
		}

		default:
			throw new Error(`unknown group "${group}" (see ctxmoor help)`);
	}
}

try {
	await run(process.argv.slice(2));
} catch (error) {
	console.error(`error: ${error instanceof Error ? error.message : error}`);
	process.exit(1);
}
