import { existsSync, readdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { ImChannelProvider } from "../db/schema";
import { type CommandRunner, runCommand } from "./im-service";

interface ClientCandidate {
	provider: ImChannelProvider;
	bundle: string;
	label: string;
}

const CLIENT_CANDIDATES: readonly ClientCandidate[] = [
	{ provider: "dingtalk", bundle: "DingTalk.app", label: "钉钉" },
	{ provider: "feishu", bundle: "Feishu.app", label: "飞书" },
	{ provider: "feishu", bundle: "Lark.app", label: "飞书" },
	{ provider: "wechat_work", bundle: "WXWork.app", label: "企业微信" },
	{ provider: "wechat_official", bundle: "WeChat.app", label: "微信" },
];

const FEISHU_CLI_BINARIES = ["lark-cli", "feishu", "lark"];

const DISCOVERY_TIMEOUT_MS = 4_000;

export interface ImDetection {
	provider: ImChannelProvider;
	label: string;
	installed: boolean;
	path: string | null;
	version: string | null;
	/** Login state is never inferred from disk; the user confirms in the app. */
	login: "unknown";
}

function appRoots(): string[] {
	return ["/Applications", join(homedir(), "Applications")];
}

function readVersion(bundlePath: string): string | null {
	try {
		const plist = readFileSync(
			join(bundlePath, "Contents", "Info.plist"),
			"utf8",
		);
		const match = plist.match(
			/<key>CFBundleShortVersionString<\/key>\s*<string>([^<]+)<\/string>/,
		);
		return match?.[1]?.trim() ?? null;
	} catch {
		return null;
	}
}

function detectInstalledClients(): ImDetection[] {
	const found = new Map<ImChannelProvider, ImDetection>();
	for (const candidate of CLIENT_CANDIDATES) {
		if (found.has(candidate.provider)) continue;
		for (const root of appRoots()) {
			const bundlePath = join(root, candidate.bundle);
			if (!existsSync(bundlePath)) continue;
			found.set(candidate.provider, {
				provider: candidate.provider,
				label: candidate.label,
				installed: true,
				path: bundlePath,
				version: readVersion(bundlePath),
				login: "unknown",
			});
			break;
		}
	}
	return CLIENT_CANDIDATES.filter(
		(candidate, index, list) =>
			list.findIndex((item) => item.provider === candidate.provider) === index,
	).map(
		(candidate) =>
			found.get(candidate.provider) ?? {
				provider: candidate.provider,
				label: candidate.label,
				installed: false,
				path: null,
				version: null,
				login: "unknown" as const,
			},
	);
}

function findOnPath(binary: string): string | null {
	const pathEnv = process.env.PATH;
	if (!pathEnv) return null;
	for (const dir of pathEnv.split(":")) {
		if (!dir) continue;
		const candidate = join(dir, binary);
		if (existsSync(candidate)) {
			return candidate;
		}
	}
	return null;
}

/** DWS ships inside the Qoder dingtalk plugin even when not on PATH. */
function findQoderDws(): string | null {
	const root = join(
		homedir(),
		".qoder-cn",
		"plugins",
		"cache",
		"qoder-marketplace",
		"dingtalk",
	);
	let versions: string[];
	try {
		versions = readdirSync(root);
	} catch {
		return null;
	}
	versions.sort((left, right) =>
		right.localeCompare(left, "en", { numeric: true }),
	);
	for (const version of versions) {
		const candidate = join(root, version, "bin", "dws");
		if (existsSync(candidate)) {
			return candidate;
		}
	}
	return null;
}

function findFeishuCli(): string | null {
	for (const binary of FEISHU_CLI_BINARIES) {
		const found = findOnPath(binary);
		if (found) {
			return found;
		}
	}
	return null;
}

function jsonField(stdout: string, key: string): string | null {
	try {
		const parsed: unknown = JSON.parse(stdout.trim());
		if (parsed !== null && typeof parsed === "object") {
			const value = (parsed as Record<string, unknown>)[key];
			return typeof value === "string" && value.length > 0 ? value : null;
		}
	} catch {
		// fall through to null
	}
	return null;
}

function firstLine(stdout: string): string | null {
	const line = stdout.trim().split("\n")[0]?.trim();
	return line ? line.slice(0, 60) : null;
}

async function cliVersion(
	run: CommandRunner,
	path: string,
	args: string[],
	parse: (stdout: string) => string | null,
): Promise<string | null> {
	const result = await run(path, args, { timeoutMs: DISCOVERY_TIMEOUT_MS });
	if (result.code !== 0) {
		return null;
	}
	return parse(result.stdout);
}

interface ContainerHit {
	name: string;
	image: string;
}

async function findWechatContainer(
	run: CommandRunner,
): Promise<ContainerHit | null> {
	const result = await run(
		"docker",
		["ps", "-a", "--format", "{{.Names}}\t{{.Image}}"],
		{
			timeoutMs: DISCOVERY_TIMEOUT_MS,
		},
	);
	if (result.code !== 0) {
		return null;
	}
	for (const line of result.stdout.split("\n")) {
		const [name, image] = line.trim().split("\t");
		if (!name) continue;
		const haystack = `${name} ${image ?? ""}`.toLowerCase();
		if (haystack.includes("wechat")) {
			return { name, image: image ?? "" };
		}
	}
	return null;
}

/**
 * Metadata-only scan of IM clients and local bridges (DWS CLI, Feishu CLI,
 * containerized WeChat); never reads chat content or tokens.
 */
export async function detectImClients(
	run: CommandRunner = runCommand,
): Promise<ImDetection[]> {
	const dwsPath = findOnPath("dws") ?? findQoderDws();
	const feishuPath = findFeishuCli();
	const [dwsVersion, feishuVersion, container] = await Promise.all([
		dwsPath
			? cliVersion(run, dwsPath, ["version", "-f", "json"], (out) =>
					jsonField(out, "version"),
				)
			: null,
		feishuPath ? cliVersion(run, feishuPath, ["--version"], firstLine) : null,
		findWechatContainer(run),
	]);
	return [
		{
			provider: "dingtalk_dws",
			label: "钉钉 DWS CLI",
			installed: dwsPath !== null,
			path: dwsPath,
			version: dwsVersion,
			login: "unknown",
		},
		{
			provider: "feishu_cli",
			label: "飞书 CLI",
			installed: feishuPath !== null,
			path: feishuPath,
			version: feishuVersion,
			login: "unknown",
		},
		{
			provider: "wechat_linux",
			label: "微信 Linux 容器",
			installed: container !== null,
			path: container?.name ?? null,
			version: container?.image || null,
			login: "unknown",
		},
		...detectInstalledClients(),
	];
}
