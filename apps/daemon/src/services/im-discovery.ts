import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { ImChannelProvider } from "../db/schema";

interface Candidate {
	provider: ImChannelProvider;
	bundle: string;
	label: string;
}

const CANDIDATES: readonly Candidate[] = [
	{ provider: "dingtalk", bundle: "DingTalk.app", label: "钉钉" },
	{ provider: "feishu", bundle: "Feishu.app", label: "飞书" },
	{ provider: "feishu", bundle: "Lark.app", label: "飞书" },
	{ provider: "wechat_work", bundle: "WXWork.app", label: "企业微信" },
	{ provider: "wechat_official", bundle: "WeChat.app", label: "微信" },
];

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
		const plist = readFileSync(join(bundlePath, "Contents", "Info.plist"), "utf8");
		const match = plist.match(
			/<key>CFBundleShortVersionString<\/key>\s*<string>([^<]+)<\/string>/,
		);
		return match?.[1]?.trim() ?? null;
	} catch {
		return null;
	}
}

/** Metadata-only scan of installed IM clients; never reads chat content or tokens. */
export function detectImClients(): ImDetection[] {
	const found = new Map<ImChannelProvider, ImDetection>();
	for (const candidate of CANDIDATES) {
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
	return CANDIDATES.filter(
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
