import { Button } from "@ctxmoor/ui/components/button";
import { StatusPill } from "@ctxmoor/ui/components/status-pill";
import { createFileRoute } from "@tanstack/react-router";
import { Globe, RefreshCw, ShieldCheck } from "lucide-react";
import { useState } from "react";

import {
	createCookieSource,
	syncSource,
} from "@/features/context/daemon-client";
import { SourceBrowser, splitScopes } from "@/features/context/source-browser";
import { PageHeader, Panel } from "@/features/context/ui";

export const Route = createFileRoute("/context/cookie-bridge")({
	component: CookieBridgeScreen,
});

function slugScope(host: string): string {
	const slug = host
		.toLowerCase()
		.replace(/^www\./, "")
		.split(".")[0]
		?.replace(/[^a-z0-9]+/g, "-")
		.replace(/^-+|-+$/g, "");
	return `source:http:${slug || "web"}`.slice(0, 80);
}

function CookieBridgeScreen() {
	const [name, setName] = useState("");
	const [url, setUrl] = useState("");
	const [scopes, setScopes] = useState("source:http:crm");
	const [scopesTouched, setScopesTouched] = useState(false);
	const [cookieText, setCookieText] = useState("");
	const [busy, setBusy] = useState(false);
	const [actionError, setActionError] = useState<string | null>(null);
	const [version, setVersion] = useState(0);

	const updateUrl = (value: string) => {
		setUrl(value);
		try {
			const host = new URL(value.trim()).hostname;
			if (!host) return;
			if (!name.trim()) setName(host.replace(/^www\./, ""));
			if (!scopesTouched) setScopes(slugScope(host));
		} catch {
			// Incomplete URL while typing; scope stays until a host parses.
		}
	};

	const addCookie = async () => {
		const scopeList = splitScopes(scopes);
		if (!name.trim() || !url.trim() || !cookieText.trim()) {
			setActionError("Cookie 来源需要名称、URL 和 Cookie 内容。");
			return;
		}
		if (scopeList.length === 0) {
			setActionError("至少需要一个 scope。");
			return;
		}
		setBusy(true);
		setActionError(null);
		try {
			const created = await createCookieSource({
				name: name.trim(),
				url: url.trim(),
				scopes: scopeList,
				cookies: cookieText,
			});
			setName("");
			setUrl("");
			setCookieText("");
			await syncSource(created.id);
			setVersion((current) => current + 1);
		} catch (cause) {
			setActionError(cause instanceof Error ? cause.message : String(cause));
		} finally {
			setBusy(false);
		}
	};

	return (
		<div className="space-y-5">
			<PageHeader
				tone="amber"
				eyebrow="接入 · Cookie 桥接"
				title="Cookie 桥接"
				description="用浏览器导出的 Cookie 读取没有 API 的外部系统。Cookie 只写入系统钥匙串；URL 先经 daemon 校验，不允许指向内网或文件协议。"
				actions={
					<Button
						variant="outline"
						size="sm"
						disabled={busy}
						onClick={() => setVersion((current) => current + 1)}
					>
						<RefreshCw className="size-3.5" />
						刷新
					</Button>
				}
			/>

			<div className="glass-panel text-muted-foreground flex items-start gap-2 rounded-lg p-3 text-[12px] leading-5">
				<ShieldCheck className="mt-0.5 size-4 shrink-0 text-amber-500" />
				<span>
					粘贴 URL 后自动生成来源名与 scope，只需再粘贴一次浏览器导出的
					Cookie。支持 JSON、Netscape 与 <code>a=b; c=d</code> 三种格式；Cookie
					值不落库、不回显、不进日志。浏览器登录态不会被自动解密。
				</span>
			</div>

			<Panel
				kicker="Cookie bridge"
				title="接入 Cookie 外部系统"
				description="填写目标 URL、scope 与 Cookie；daemon 会用该 Cookie 发起一次同步验证。"
				badge={<StatusPill tone="attention">需 Cookie</StatusPill>}
			>
				<div className="grid gap-2.5 md:grid-cols-3">
					<input
						className="glass-row w-full rounded-lg px-3 py-2 text-[12px]"
						placeholder="来源名称，例如 crm-portal"
						value={name}
						onChange={(event) => setName(event.target.value)}
					/>
					<input
						className="glass-row w-full rounded-lg px-3 py-2 font-mono text-[11.5px]"
						placeholder="https://crm.example.com/api/report"
						value={url}
						onChange={(event) => updateUrl(event.target.value)}
					/>
					<input
						className="glass-row w-full rounded-lg px-3 py-2 font-mono text-[11.5px]"
						placeholder="scope：source:http:crm"
						value={scopes}
						onChange={(event) => {
							setScopesTouched(true);
							setScopes(event.target.value);
						}}
					/>
				</div>
				<textarea
					className="glass-row mt-2.5 h-24 w-full rounded-lg px-3 py-2 font-mono text-[11px]"
					placeholder="sid=...; token=..."
					value={cookieText}
					onChange={(event) => setCookieText(event.target.value)}
				/>
				<div className="mt-2.5 flex flex-wrap items-center gap-2">
					<Button size="sm" disabled={busy} onClick={() => void addCookie()}>
						<Globe className="size-3.5" />
						{busy ? "接入并同步中…" : "接入并同步"}
					</Button>
					<span className="text-muted-foreground text-[11px]">
						Cookie 越权访问请确保目标系统已授权
					</span>
				</div>
				{actionError ? (
					<p className="text-destructive mt-2 text-[12px]">{actionError}</p>
				) : null}
			</Panel>

			<Panel
				kicker="Boundary"
				title="抓取边界"
				description="Cookie 桥接不是浏览器自动化；只做受控的文本抓取，默认拒绝越界目标。"
				badge={<StatusPill tone="risk">默认拒绝</StatusPill>}
			>
				<div className="grid gap-1.5 text-[11.5px] sm:grid-cols-2">
					<div className="flex items-center justify-between gap-2">
						<span className="text-muted-foreground">URL 校验</span>
						<span className="font-mono text-[10.5px]">拒绝内网 / file: / 跨域重定向</span>
					</div>
					<div className="flex items-center justify-between gap-2">
						<span className="text-muted-foreground">内容类型</span>
						<span className="font-mono text-[10.5px]">仅文本 · 不执行 JS</span>
					</div>
					<div className="flex items-center justify-between gap-2">
						<span className="text-muted-foreground">大小上限</span>
						<span className="font-mono text-[10.5px]">单篇截断 200k</span>
					</div>
					<div className="flex items-center justify-between gap-2">
						<span className="text-muted-foreground">凭据存储</span>
						<span className="font-mono text-[10.5px]">Keychain · 句柄入 daemon</span>
					</div>
				</div>
			</Panel>

			<SourceBrowser
				kind="cookie_http"
				title="已接入的 Cookie 外部系统"
				description="同步受 URL 校验与 Cookie 有效期约束；暂停后租约不会再解析到该来源的新文档。"
				emptyTitle="还没有 Cookie 桥接"
				emptyDescription="在上方填入目标 URL、scope 与浏览器导出的 Cookie 后接入。"
				refreshToken={version}
			/>
		</div>
	);
}
