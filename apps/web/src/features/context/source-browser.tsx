import { Button } from "@ctxmoor/ui/components/button";
import { StatusPill } from "@ctxmoor/ui/components/status-pill";
import { FileText, Pause, Play, RefreshCw } from "lucide-react";
import { useCallback, useEffect, useState } from "react";

import { useT } from "@/lib/i18n";

import {
	fetchSourceDocuments,
	fetchSources,
	pauseSource,
	resumeSource,
	type SourceDocumentDto,
	type SourceDto,
	type SourceKind,
	syncSource,
} from "./daemon-client";
import {
	formatNumber,
	Panel,
	ScopeChip,
	ScreenEmpty,
	ScreenError,
	ScreenSkeleton,
} from "./ui";

export function formatTime(timestamp: number | null): string {
	if (!timestamp) {
		return "—";
	}
	return new Date(timestamp).toLocaleString("zh-CN", {
		month: "2-digit",
		day: "2-digit",
		hour: "2-digit",
		minute: "2-digit",
	});
}

export function formatBytes(bytes: number): string {
	if (bytes < 1024) {
		return `${bytes} B`;
	}
	if (bytes < 1024 * 1024) {
		return `${(bytes / 1024).toFixed(1)} KB`;
	}
	return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

export function splitScopes(value: string): string[] {
	return value
		.split(/[,\s]+/)
		.map((scope) => scope.trim())
		.filter(Boolean);
}

/**
 * One kind of source connection: list, sync/pause controls and the document
 * drawer. Local files and cookie bridges render the same table against their
 * own route, so the two ingestion paths stay visually and operationally apart.
 */
export function SourceBrowser({
	kind,
	title,
	description,
	emptyTitle,
	emptyDescription,
	refreshToken = 0,
}: {
	kind: SourceKind;
	title: string;
	description: string;
	emptyTitle: string;
	emptyDescription: string;
	refreshToken?: number;
}) {
	const t = useT();
	const [sources, setSources] = useState<SourceDto[] | null>(null);
	const [error, setError] = useState<Error | null>(null);
	const [busy, setBusy] = useState<string | null>(null);
	const [actionError, setActionError] = useState<string | null>(null);
	const [selected, setSelected] = useState<string | null>(null);
	const [documents, setDocuments] = useState<SourceDocumentDto[] | null>(null);

	const load = useCallback(async () => {
		try {
			const all = await fetchSources();
			setSources(all.filter((source) => source.kind === kind));
			setError(null);
		} catch (cause) {
			setError(cause instanceof Error ? cause : new Error(String(cause)));
		}
	}, [kind]);

	useEffect(() => {
		void load();
	}, [load, refreshToken]);

	const selectSource = async (sourceId: string) => {
		if (selected === sourceId) {
			setSelected(null);
			setDocuments(null);
			return;
		}
		setSelected(sourceId);
		setDocuments(null);
		try {
			setDocuments(await fetchSourceDocuments(sourceId, true));
		} catch (cause) {
			setActionError(cause instanceof Error ? cause.message : String(cause));
		}
	};

	const runAction = async (key: string, action: () => Promise<unknown>) => {
		setBusy(key);
		setActionError(null);
		try {
			await action();
			await load();
		} catch (cause) {
			setActionError(cause instanceof Error ? cause.message : String(cause));
		} finally {
			setBusy(null);
		}
	};

	if (!sources && !error) {
		return <ScreenSkeleton stats={0} rows={1} />;
	}
	if (error) {
		return <ScreenError error={error} onRetry={() => void load()} />;
	}

	const list = sources ?? [];

	return (
		<div className="space-y-4">
			<Panel
				kicker="Sources"
				title={title}
				description={description}
				badge={
					<StatusPill tone={list.length > 0 ? "healthy" : "neutral"}>
						{t("console.sourceBrowser.count", { count: list.length })}
					</StatusPill>
				}
				action={
					<Button
						variant="ghost"
						size="xs"
						disabled={busy !== null}
						onClick={() => void load()}
					>
						<RefreshCw className="size-3" />
						{t("common.refresh")}
					</Button>
				}
			>
				{list.length === 0 ? (
					<ScreenEmpty
						icon={<FileText />}
						title={emptyTitle}
						description={emptyDescription}
					/>
				) : (
					<div className="overflow-x-auto">
						<table className="w-full border-collapse text-left text-[11.5px]">
							<thead>
								<tr className="text-muted-foreground text-[10px] tracking-[0.12em] uppercase">
									<th className="pb-2 font-medium">
										{t("console.sourceBrowser.columns.source")}
									</th>
									<th className="pb-2 font-medium">{t("common.scope")}</th>
									<th className="pb-2 font-medium">
										{t("console.sourceBrowser.columns.documents")}
									</th>
									<th className="pb-2 font-medium">
										{t("console.sourceBrowser.columns.lastSync")}
									</th>
									<th className="pb-2 font-medium">
										{t("console.sourceBrowser.columns.status")}
									</th>
									<th className="pb-2 text-right font-medium">
										{t("console.sourceBrowser.columns.actions")}
									</th>
								</tr>
							</thead>
							<tbody className="divide-border/50 divide-y">
								{list.map((source) => (
									<tr key={source.id}>
										<td className="py-2 pr-3">
											<button
												type="button"
												className="text-left"
												onClick={() => void selectSource(source.id)}
											>
												<div className="font-medium">{source.name}</div>
												<div className="text-muted-foreground max-w-[260px] truncate font-mono text-[10.5px]">
													{source.configSummary.path ??
														source.configSummary.url ??
														"—"}
												</div>
											</button>
										</td>
										<td className="py-2 pr-3">
											<div className="flex flex-wrap gap-1">
												{source.scopes.map((scope) => (
													<ScopeChip key={scope} muted>
														{scope}
													</ScopeChip>
												))}
											</div>
										</td>
										<td className="py-2 pr-3 tabular-nums">
											{formatNumber(source.documentCount)}
										</td>
										<td className="text-muted-foreground py-2 pr-3 whitespace-nowrap">
											{formatTime(source.lastSyncedAt)}
										</td>
										<td className="py-2 pr-3">
											<StatusPill
												tone={
													source.status === "active"
														? "healthy"
														: source.status === "error"
															? "risk"
															: "neutral"
												}
											>
												{source.status === "active"
													? t("console.sourceBrowser.status.active")
													: source.status === "error"
														? t("console.sourceBrowser.status.error")
														: t("console.sourceBrowser.status.paused")}
											</StatusPill>
										</td>
										<td className="py-2 text-right">
											<div className="inline-flex gap-1">
												<Button
													variant="outline"
													size="xs"
													disabled={busy !== null}
													onClick={() =>
														void runAction(`sync-${source.id}`, () =>
															syncSource(source.id),
														)
													}
												>
													<RefreshCw className="size-3" />
													{busy === `sync-${source.id}`
														? t("common.syncing")
														: t("console.sourceBrowser.sync")}
												</Button>
												<Button
													variant="ghost"
													size="xs"
													disabled={busy !== null}
													onClick={() =>
														void runAction(`toggle-${source.id}`, () =>
															source.status === "active"
																? pauseSource(source.id)
																: resumeSource(source.id),
														)
													}
												>
													{source.status === "active" ? (
														<Pause className="size-3" />
													) : (
														<Play className="size-3" />
													)}
													{source.status === "active"
														? t("common.pause")
														: t("common.resume")}
												</Button>
											</div>
										</td>
									</tr>
								))}
							</tbody>
						</table>
					</div>
				)}
			</Panel>

			{selected ? (
				<Panel
					kicker="Documents"
					title={t("console.sourceBrowser.documentsTitle")}
					description={t("console.sourceBrowser.documentsDescription")}
					badge={
						<StatusPill tone="violet">
							{t("console.sourceBrowser.documentCount", {
								count: documents?.length ?? 0,
							})}
						</StatusPill>
					}
					action={
						<Button
							variant="ghost"
							size="xs"
							onClick={() => {
								setSelected(null);
								setDocuments(null);
							}}
						>
							{t("console.sourceBrowser.collapse")}
						</Button>
					}
				>
					{documents === null ? (
						<p className="text-muted-foreground text-[12px]">
							{t("common.loading")}
						</p>
					) : documents.length === 0 ? (
						<p className="text-muted-foreground text-[12px]">
							{t("console.sourceBrowser.emptyDocuments")}
						</p>
					) : (
						<ul className="divide-border/50 divide-y">
							{documents.map((document) => (
								<li key={document.id} className="py-2 first:pt-0 last:pb-0">
									<details>
										<summary className="cursor-pointer">
											<span className="font-mono text-[11px]">
												{document.path.split("/").at(-1) ?? document.path}
											</span>
											<span className="text-muted-foreground ml-2 text-[10.5px]">
												{document.mime ?? "text/plain"} ·{" "}
												{formatBytes(document.bytes)}
											</span>
										</summary>
										<pre className="glass-row mt-2 max-h-56 overflow-auto rounded-lg p-2.5 font-mono text-[10.5px] leading-relaxed whitespace-pre-wrap">
											{document.content ||
												t("console.sourceBrowser.emptyContent")}
										</pre>
									</details>
								</li>
							))}
						</ul>
					)}
				</Panel>
			) : null}

			{actionError ? (
				<p className="text-destructive text-sm">{actionError}</p>
			) : null}
		</div>
	);
}
