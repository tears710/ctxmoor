import { Button } from "@ctxmoor/ui/components/button";
import { Input } from "@ctxmoor/ui/components/input";
import { StatusPill } from "@ctxmoor/ui/components/status-pill";
import { createFileRoute, Link } from "@tanstack/react-router";
import { Globe, PlugZap, Trash2 } from "lucide-react";
import { useState } from "react";

import {
	clearRemoteConfig,
	readRemoteConfig,
	saveRemoteConfig,
} from "@/features/context/daemon-client";
import { PageHeader, Panel } from "@/features/context/ui";
import { useLocalize } from "@/lib/i18n";

export const Route = createFileRoute("/context/remote")({
	component: RemoteScreen,
});

const LOCAL_ZH = {
	eyebrow: "个人中心 · 远程连接",
	title: "连接本机服务",
	description:
		"在已部署的控制台里，通过隧道地址与个人令牌访问本机服务。令牌只保存在这个浏览器，可随时在令牌管理里撤销。",
	remoteMode: "远程模式",
	localMode: "本地模式",
	tunnelTitle: "远程地址",
	tunnelDesc:
		"例如 Cloudflare Tunnel 或 frp 暴露的 https 地址；必须是 https，本机回环调试可用 http。",
	daemonUrl: "本机服务地址",
	tokenLabel: "个人令牌（治理作用域）",
	bearer: "令牌",
	testing: "测试中…",
	testSave: "测试并保存",
	clearRemote: "清除远程连接",
	gotoTokens: "去创建个人令牌",
	prepareTitle: "本机准备",
	prepareDesc: "远程访问需要三件事同时成立；缺一项会在连接测试里报错。",
	prepStep1Before:
		"1. 在本机启动隧道，把 127.0.0.1:8788 暴露为 https 地址，例如 ",
	prepStep2Before: "2. 在本机服务启动环境里把部署站点加入 ",
	prepStep3Before: "3. 在「令牌管理」创建带 ",
	prepStep3After: " 作用域的个人令牌，粘贴到上方。",
	storageNote:
		"令牌保存在本浏览器 localStorage；不要在共用电脑上保存。远程模式下不发送浏览器 Cookie。",
	errorHttps: "远程地址必须使用 https（本机回环调试可用 http）",
	errorConnect:
		"连接失败（HTTP {status}）。确认令牌有治理作用域、本机服务已允许此站点来源。",
	saved: "已保存远程连接，正在重新加载…",
} as const;

const LOCAL_EN: { [K in keyof typeof LOCAL_ZH]: string } = {
	eyebrow: "Account · remote connection",
	title: "Connect to a local daemon",
	description:
		"From a deployed console, reach a local daemon through a tunnel address and personal token. The token is stored only in this browser and can be revoked anytime in token management.",
	remoteMode: "Remote mode",
	localMode: "Local mode",
	tunnelTitle: "Remote address",
	tunnelDesc:
		"For example an https address exposed by Cloudflare Tunnel or frp; https is required, though http works for local loopback debugging.",
	daemonUrl: "daemon address",
	tokenLabel: "Personal token (govern scope)",
	bearer: "Bearer",
	testing: "Testing…",
	testSave: "Test & save",
	clearRemote: "Clear remote connection",
	gotoTokens: "Create a personal token",
	prepareTitle: "Local preparation",
	prepareDesc:
		"Remote access needs three things at once; a missing one shows up in the connection test.",
	prepStep1Before:
		"1. Start a tunnel on this machine and expose 127.0.0.1:8788 as an https address, e.g. ",
	prepStep2Before:
		"2. Add the deployed site to the daemon's startup environment: ",
	prepStep3Before: "3. Create a personal token with the ",
	prepStep3After: " scope in Token management and paste it above.",
	storageNote:
		"The token is stored in this browser's localStorage; do not save it on shared computers. Browser cookies are not sent in remote mode.",
	errorHttps:
		"The remote address must use https (http is allowed for local loopback debugging)",
	errorConnect:
		"Connection failed (HTTP {status}). Make sure the token has the govern scope and the daemon allows this site's origin.",
	saved: "Remote connection saved, reloading…",
};

function RemoteScreen() {
	const t = useLocalize(LOCAL_ZH, LOCAL_EN);
	const current = readRemoteConfig();
	const [url, setUrl] = useState(current?.url ?? "");
	const [token, setToken] = useState("");
	const [busy, setBusy] = useState(false);
	const [message, setMessage] = useState<string | null>(null);
	const [error, setError] = useState<string | null>(null);

	const testAndSave = async () => {
		setBusy(true);
		setError(null);
		setMessage(null);
		try {
			const target = new URL(url);
			if (
				target.protocol !== "https:" &&
				!(
					target.protocol === "http:" &&
					["127.0.0.1", "::1", "localhost"].includes(target.hostname)
				)
			) {
				throw new Error(t("errorHttps"));
			}
			const base = target.toString().replace(/\/$/, "");
			const response = await fetch(
				`${base}/trpc/owner.status?input=${encodeURIComponent("{}")}`,
				{
					headers: { authorization: `Bearer ${token.trim()}` },
					credentials: "omit",
				},
			);
			const body = (await response.json().catch(() => null)) as {
				result?: { data?: unknown };
			} | null;
			if (response.status !== 200 || !body?.result) {
				throw new Error(t("errorConnect", { status: response.status }));
			}
			saveRemoteConfig({ url: base, token: token.trim() });
			setMessage(t("saved"));
			window.setTimeout(() => window.location.reload(), 600);
		} catch (cause) {
			setError(cause instanceof Error ? cause.message : String(cause));
		} finally {
			setBusy(false);
		}
	};

	const clear = () => {
		clearRemoteConfig();
		window.location.reload();
	};

	return (
		<div className="space-y-5">
			<PageHeader
				tone="cyan"
				eyebrow={t("eyebrow")}
				title={t("title")}
				description={t("description")}
				actions={
					<StatusPill tone={current ? "healthy" : "neutral"}>
						{current ? t("remoteMode") : t("localMode")}
					</StatusPill>
				}
			/>

			<Panel
				kicker="Tunnel"
				title={t("tunnelTitle")}
				description={t("tunnelDesc")}
				badge={<StatusPill tone="violet">{t("bearer")}</StatusPill>}
			>
				<div className="grid gap-3 sm:grid-cols-2">
					<div className="space-y-1 text-[12px]">
						<span className="text-muted-foreground">{t("daemonUrl")}</span>
						<Input
							value={url}
							onChange={(event) => setUrl(event.target.value)}
							placeholder="https://ctxmoor-xxxx.trycloudflare.com"
						/>
					</div>
					<div className="space-y-1 text-[12px]">
						<span className="text-muted-foreground">{t("tokenLabel")}</span>
						<Input
							type="password"
							value={token}
							onChange={(event) => setToken(event.target.value)}
							placeholder="ctxmcp_live_…"
						/>
					</div>
				</div>
				<div className="mt-3 flex flex-wrap items-center gap-2">
					<Button
						size="sm"
						disabled={busy || !url.trim() || !token.trim()}
						onClick={() => void testAndSave()}
					>
						<PlugZap className="size-3.5" />
						{busy ? t("testing") : t("testSave")}
					</Button>
					{current ? (
						<Button variant="outline" size="sm" onClick={clear}>
							<Trash2 className="size-3.5" />
							{t("clearRemote")}
						</Button>
					) : null}
					<Link
						to="/context/account/tokens"
						className="text-muted-foreground hover:text-foreground text-[11.5px] underline underline-offset-2"
					>
						{t("gotoTokens")}
					</Link>
				</div>
				{message ? (
					<p className="mt-3 text-[12px] text-emerald-600 dark:text-emerald-300">
						{message}
					</p>
				) : null}
				{error ? (
					<p className="mt-3 text-[12px] text-rose-600 dark:text-rose-300">
						{error}
					</p>
				) : null}
			</Panel>

			<Panel
				kicker="Prepare"
				title={t("prepareTitle")}
				description={t("prepareDesc")}
				badge={<Globe className="size-4" />}
			>
				<ol className="text-muted-foreground space-y-2 text-[12px] leading-5">
					<li>
						{t("prepStep1Before")}
						<code className="bg-muted mx-1 rounded px-1">
							cloudflared tunnel --url http://127.0.0.1:8788
						</code>
					</li>
					<li>
						{t("prepStep2Before")}
						<code className="bg-muted mx-1 rounded px-1">
							CTXMOOR_DAEMON_ALLOWED_ORIGINS
						</code>
					</li>
					<li>
						{t("prepStep3Before")}
						<strong>govern</strong>
						{t("prepStep3After")}
					</li>
				</ol>
				<p className="text-muted-foreground mt-3 text-[11px]">
					{t("storageNote")}
				</p>
			</Panel>
		</div>
	);
}
