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
import { useT } from "@/lib/i18n";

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
	const t = useT();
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
			setActionError(t("console.cookieBridge.errors.fields"));
			return;
		}
		if (scopeList.length === 0) {
			setActionError(t("console.cookieBridge.errors.scope"));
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
				eyebrow={t("console.cookieBridge.eyebrow")}
				title={t("console.cookieBridge.title")}
				description={t("console.cookieBridge.description")}
				actions={
					<Button
						variant="outline"
						size="sm"
						disabled={busy}
						onClick={() => setVersion((current) => current + 1)}
					>
						<RefreshCw className="size-3.5" />
						{t("common.refresh")}
					</Button>
				}
			/>

			<div className="glass-panel text-muted-foreground flex items-start gap-2 rounded-lg p-3 text-[12px] leading-5">
				<ShieldCheck className="mt-0.5 size-4 shrink-0 text-amber-500" />
				<span>
					{t("console.cookieBridge.introBefore")}
					<code>a=b; c=d</code>
					{t("console.cookieBridge.introAfter")}
				</span>
			</div>

			<Panel
				kicker="Cookie bridge"
				title={t("console.cookieBridge.panelTitle")}
				description={t("console.cookieBridge.panelDescription")}
				badge={
					<StatusPill tone="attention">
						{t("console.cookieBridge.badge")}
					</StatusPill>
				}
			>
				<div className="grid gap-2.5 md:grid-cols-3">
					<input
						className="glass-row w-full rounded-lg px-3 py-2 text-[12px]"
						placeholder={t("console.cookieBridge.namePlaceholder")}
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
						placeholder={t("console.cookieBridge.scopePlaceholder")}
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
						{busy
							? t("console.cookieBridge.connecting")
							: t("console.cookieBridge.connect")}
					</Button>
					<span className="text-muted-foreground text-[11px]">
						{t("console.cookieBridge.connectNote")}
					</span>
				</div>
				{actionError ? (
					<p className="text-destructive mt-2 text-[12px]">{actionError}</p>
				) : null}
			</Panel>

			<Panel
				kicker="Boundary"
				title={t("console.cookieBridge.boundaryTitle")}
				description={t("console.cookieBridge.boundaryDescription")}
				badge={
					<StatusPill tone="risk">
						{t("console.cookieBridge.boundaryBadge")}
					</StatusPill>
				}
			>
				<div className="grid gap-1.5 text-[11.5px] sm:grid-cols-2">
					<div className="flex items-center justify-between gap-2">
						<span className="text-muted-foreground">
							{t("console.cookieBridge.urlCheck")}
						</span>
						<span className="font-mono text-[10.5px]">
							{t("console.cookieBridge.urlCheckValue")}
						</span>
					</div>
					<div className="flex items-center justify-between gap-2">
						<span className="text-muted-foreground">
							{t("console.cookieBridge.contentType")}
						</span>
						<span className="font-mono text-[10.5px]">
							{t("console.cookieBridge.contentTypeValue")}
						</span>
					</div>
					<div className="flex items-center justify-between gap-2">
						<span className="text-muted-foreground">
							{t("console.cookieBridge.sizeLimit")}
						</span>
						<span className="font-mono text-[10.5px]">
							{t("console.cookieBridge.sizeLimitValue")}
						</span>
					</div>
					<div className="flex items-center justify-between gap-2">
						<span className="text-muted-foreground">
							{t("console.cookieBridge.credentialStore")}
						</span>
						<span className="font-mono text-[10.5px]">
							{t("console.cookieBridge.credentialStoreValue")}
						</span>
					</div>
				</div>
			</Panel>

			<SourceBrowser
				kind="cookie_http"
				title={t("console.cookieBridge.sourceTitle")}
				description={t("console.cookieBridge.sourceDescription")}
				emptyTitle={t("console.cookieBridge.sourceEmptyTitle")}
				emptyDescription={t("console.cookieBridge.sourceEmptyDescription")}
				refreshToken={version}
			/>
		</div>
	);
}
