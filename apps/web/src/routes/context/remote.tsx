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

export const Route = createFileRoute("/context/remote")({
	component: RemoteScreen,
});

function RemoteScreen() {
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
				throw new Error("远程地址必须使用 https（本机回环调试可用 http）");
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
				throw new Error(
					`连接失败（HTTP ${response.status}）。确认令牌有治理作用域、daemon 已允许此站点来源。`,
				);
			}
			saveRemoteConfig({ url: base, token: token.trim() });
			setMessage("已保存远程连接，正在重新加载…");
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
				eyebrow="个人中心 · 远程连接"
				title="连接本机 daemon"
				description="在已部署的控制台里，通过隧道地址与个人令牌访问本机 daemon。令牌只保存在这个浏览器，可随时在令牌管理里撤销。"
				actions={
					<StatusPill tone={current ? "healthy" : "neutral"}>
						{current ? "远程模式" : "本地模式"}
					</StatusPill>
				}
			/>

			<Panel
				kicker="Tunnel"
				title="远程地址"
				description="例如 Cloudflare Tunnel 或 frp 暴露的 https 地址；必须是 https，本机回环调试可用 http。"
				badge={<StatusPill tone="violet">Bearer</StatusPill>}
			>
				<div className="grid gap-3 sm:grid-cols-2">
					<div className="space-y-1 text-[12px]">
						<span className="text-muted-foreground">daemon 地址</span>
						<Input
							value={url}
							onChange={(event) => setUrl(event.target.value)}
							placeholder="https://ctxmoor-xxxx.trycloudflare.com"
						/>
					</div>
					<div className="space-y-1 text-[12px]">
						<span className="text-muted-foreground">
							个人令牌（治理作用域）
						</span>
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
						{busy ? "测试中…" : "测试并保存"}
					</Button>
					{current ? (
						<Button variant="outline" size="sm" onClick={clear}>
							<Trash2 className="size-3.5" />
							清除远程连接
						</Button>
					) : null}
					<Link
						to="/context/account/tokens"
						className="text-muted-foreground hover:text-foreground text-[11.5px] underline underline-offset-2"
					>
						去创建个人令牌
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
				title="本机准备"
				description="远程访问需要三件事同时成立；缺一项会在连接测试里报错。"
				badge={<Globe className="size-4" />}
			>
				<ol className="text-muted-foreground space-y-2 text-[12px] leading-5">
					<li>
						1. 在本机启动隧道，把 127.0.0.1:8788 暴露为 https 地址，例如
						<code className="bg-muted mx-1 rounded px-1">
							cloudflared tunnel --url http://127.0.0.1:8788
						</code>
					</li>
					<li>
						2. 在 daemon 启动环境里把部署站点加入
						<code className="bg-muted mx-1 rounded px-1">
							CTXMOOR_DAEMON_ALLOWED_ORIGINS
						</code>
					</li>
					<li>
						3. 在「令牌管理」创建带 <strong>govern</strong>{" "}
						作用域的个人令牌，粘贴到上方。
					</li>
				</ol>
				<p className="text-muted-foreground mt-3 text-[11px]">
					令牌保存在本浏览器
					localStorage；不要在共用电脑上保存。远程模式下不发送浏览器 Cookie。
				</p>
			</Panel>
		</div>
	);
}
