import { Button } from "@ctxmoor/ui/components/button";
import { Input } from "@ctxmoor/ui/components/input";
import { StatusPill } from "@ctxmoor/ui/components/status-pill";
import { createFileRoute } from "@tanstack/react-router";
import { Download, FileJson, Share2 } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";

import {
	createExport,
	type ExportKind,
	type ExportPackage,
	type ExportShareDto,
	fetchExportShares,
	fetchMemoryPacks,
	fetchSources,
	type MemoryPackDto,
	type SourceDto,
	shareExport,
} from "@/features/context/daemon-client";
import {
	PageHeader,
	Panel,
	ScreenError,
	ScreenSkeleton,
} from "@/features/context/ui";
import { useLocalize } from "@/lib/i18n";

export const Route = createFileRoute("/context/exports")({
	component: ExportsScreen,
});

const LOCAL_ZH = {
	eyebrow: "证据 · 导出与分享",
	title: "脱敏导出",
	description:
		"导出来源清单或记忆包清单：只含路径、哈希、版本与统计，不含正文、密文或密钥。每次分享会留下审计记录。",
	buildTitle: "生成脱敏导出",
	buildDesc: "导出体不落库；只保存分享时的哈希与脱敏备注。",
	type: "类型",
	typeSource: "来源",
	typePack: "记忆包",
	object: "对象",
	selectSource: "选择一个来源",
	selectPack: "选择一个记忆包",
	generating: "生成中…",
	generate: "生成导出",
	download: "下载 JSON",
	selectFirst: "先选择一个来源或记忆包。",
	exportCreated: "已生成脱敏导出：{bytes} 字节，SHA-256 {hash}…",
	shareRecorded: "分享记录已写入审计；收件人与备注会脱敏保存。",
	shareTitle: "记录一次分享",
	shareDesc: "记录接收方与渠道；邮箱、手机号与密钥会被脱敏，导出正文不入库。",
	trail: "留痕",
	previewOnly: "仅预览",
	kindLocalFile: "本地文件",
	kindWebSession: "网页登录态",
	kindMemory: "助手记忆",
	kindKnowledge: "助手知识",
	kindKnowledgeBase: "知识库",
	kindDerived: "派生来源",
	channel: "渠道",
	channelPlaceholder: "邮件 / 微信 / 链接",
	recipient: "接收方",
	recipientPlaceholder: "可留空",
	note: "备注",
	notePlaceholder: "用途或范围",
	recording: "记录中…",
	recordShare: "记录分享",
	sharesTitle: "该对象的分享记录",
	noShares: "还没有分享记录。",
	noChannel: "未填渠道",
	noRecipient: "未填接收方",
} as const;

const LOCAL_EN: { [K in keyof typeof LOCAL_ZH]: string } = {
	eyebrow: "Evidence · export & share",
	title: "Redacted export",
	description:
		"Export a source list or memory pack list: paths, hashes, versions and stats only, with no body, ciphertext or keys. Every share leaves an audit record.",
	buildTitle: "Build a redacted export",
	buildDesc:
		"The export is not persisted; only the share hash and redacted note are stored.",
	type: "Type",
	typeSource: "Source",
	typePack: "Memory pack",
	object: "Object",
	selectSource: "Select a source",
	selectPack: "Select a memory pack",
	generating: "Generating…",
	generate: "Generate export",
	download: "Download JSON",
	selectFirst: "Select a source or memory pack first.",
	exportCreated: "Redacted export ready: {bytes} bytes, SHA-256 {hash}…",
	shareRecorded:
		"Share recorded in the audit; recipient and note are stored redacted.",
	shareTitle: "Record a share",
	shareDesc:
		"Record the recipient and channel; emails, phone numbers and keys are redacted and the export body is not persisted.",
	trail: "Trail",
	previewOnly: "Preview only",
	kindLocalFile: "Local file",
	kindWebSession: "Web session",
	kindMemory: "Assistant memory",
	kindKnowledge: "Assistant knowledge",
	kindKnowledgeBase: "Knowledge base",
	kindDerived: "Derived source",
	channel: "Channel",
	channelPlaceholder: "Email / WeChat / link",
	recipient: "Recipient",
	recipientPlaceholder: "Optional",
	note: "Note",
	notePlaceholder: "Purpose or scope",
	recording: "Recording…",
	recordShare: "Record share",
	sharesTitle: "Share records for this object",
	noShares: "No share records yet.",
	noChannel: "No channel",
	noRecipient: "No recipient",
};

const SOURCE_KIND_KEY: Record<string, keyof typeof LOCAL_ZH> = {
	local_file: "kindLocalFile",
	cookie_http: "kindWebSession",
	agent_memory: "kindMemory",
	agent_knowledge: "kindKnowledge",
	knowledge_base: "kindKnowledgeBase",
	derived: "kindDerived",
};

function ExportsScreen() {
	const t = useLocalize(LOCAL_ZH, LOCAL_EN);
	const [kind, setKind] = useState<ExportKind>("source");
	const [sources, setSources] = useState<SourceDto[] | null>(null);
	const [packs, setPacks] = useState<MemoryPackDto[]>([]);
	const [targetId, setTargetId] = useState("");
	const [pkg, setPkg] = useState<ExportPackage | null>(null);
	const [shares, setShares] = useState<ExportShareDto[]>([]);
	const [channel, setChannel] = useState("");
	const [recipient, setRecipient] = useState("");
	const [note, setNote] = useState("");
	const [busy, setBusy] = useState<string | null>(null);
	const [error, setError] = useState<Error | null>(null);
	const [message, setMessage] = useState<string | null>(null);
	const [actionError, setActionError] = useState<string | null>(null);

	const load = useCallback(async () => {
		setError(null);
		try {
			const [sourceList, packList] = await Promise.all([
				fetchSources(),
				fetchMemoryPacks(),
			]);
			setSources(sourceList.filter((source) => source.status !== "deleted"));
			setPacks(packList);
		} catch (cause) {
			setError(cause instanceof Error ? cause : new Error(String(cause)));
		}
	}, []);

	useEffect(() => {
		void load();
	}, [load]);

	const options = useMemo(
		() =>
			kind === "source"
				? (sources ?? []).map((source) => ({
						id: source.id,
						label: `${source.name} · ${
							SOURCE_KIND_KEY[source.kind]
								? t(SOURCE_KIND_KEY[source.kind])
								: source.kind
						}`,
					}))
				: packs.map((pack) => ({
						id: pack.id,
						label: `${pack.name} · ${pack.scopes.join(", ")}`,
					})),
		[kind, packs, sources],
	);

	const loadShares = useCallback(
		async (target: string) => {
			if (!target) {
				setShares([]);
				return;
			}
			try {
				setShares(await fetchExportShares({ kind, targetId: target }));
			} catch {
				setShares([]);
			}
		},
		[kind],
	);

	const selectTarget = (value: string) => {
		setTargetId(value);
		setPkg(null);
		setMessage(null);
		setActionError(null);
		void loadShares(value);
	};

	const generate = async () => {
		if (!targetId) {
			setActionError(t("selectFirst"));
			return;
		}
		setBusy("export");
		setActionError(null);
		try {
			const next = await createExport(kind, targetId);
			setPkg(next);
			setMessage(
				t("exportCreated", {
					bytes: next.integrity.bytes,
					hash: next.integrity.hash.slice(0, 12),
				}),
			);
		} catch (cause) {
			setActionError(cause instanceof Error ? cause.message : String(cause));
		} finally {
			setBusy(null);
		}
	};

	const download = () => {
		if (!pkg) return;
		const blob = new Blob([JSON.stringify(pkg, null, 2)], {
			type: "application/json",
		});
		const url = URL.createObjectURL(blob);
		const link = document.createElement("a");
		link.href = url;
		link.download = `${kind}-${targetId}-redacted.json`;
		link.click();
		URL.revokeObjectURL(url);
	};

	const share = async () => {
		if (!pkg) return;
		setBusy("share");
		setActionError(null);
		try {
			await shareExport({
				kind,
				targetId,
				exportHash: pkg.integrity.hash,
				channel: channel.trim() || undefined,
				recipient: recipient.trim() || undefined,
				note: note.trim() || undefined,
			});
			setNote("");
			setMessage(t("shareRecorded"));
			await loadShares(targetId);
		} catch (cause) {
			setActionError(cause instanceof Error ? cause.message : String(cause));
		} finally {
			setBusy(null);
		}
	};

	if (error) {
		return <ScreenError error={error} onRetry={() => void load()} />;
	}
	if (!sources) {
		return <ScreenSkeleton stats={3} rows={2} />;
	}

	return (
		<div className="space-y-5">
			<PageHeader
				tone="amber"
				eyebrow={t("eyebrow")}
				title={t("title")}
				description={t("description")}
			/>

			<Panel
				kicker="Build"
				title={t("buildTitle")}
				description={t("buildDesc")}
				badge={<StatusPill tone="healthy">{t("previewOnly")}</StatusPill>}
			>
				<div className="grid gap-3 sm:grid-cols-[160px_1fr_auto]">
					<div className="space-y-1 text-[12px]">
						<span className="text-muted-foreground">{t("type")}</span>
						<select
							value={kind}
							onChange={(event) => {
								setKind(event.target.value as ExportKind);
								setTargetId("");
								setPkg(null);
								setShares([]);
							}}
							className="border-input bg-background h-9 w-full rounded-md border px-2 text-[12px]"
						>
							<option value="source">{t("typeSource")}</option>
							<option value="pack">{t("typePack")}</option>
						</select>
					</div>
					<div className="space-y-1 text-[12px]">
						<span className="text-muted-foreground">{t("object")}</span>
						<select
							value={targetId}
							onChange={(event) => selectTarget(event.target.value)}
							className="border-input bg-background h-9 w-full rounded-md border px-2 text-[12px]"
						>
							<option value="">
								{kind === "source" ? t("selectSource") : t("selectPack")}
							</option>
							{options.map((option) => (
								<option key={option.id} value={option.id}>
									{option.label}
								</option>
							))}
						</select>
					</div>
					<div className="flex items-end gap-2">
						<Button
							size="sm"
							disabled={busy !== null || !targetId}
							onClick={() => void generate()}
						>
							<FileJson className="size-3.5" />
							{busy === "export" ? t("generating") : t("generate")}
						</Button>
						<Button
							variant="outline"
							size="sm"
							disabled={!pkg}
							onClick={download}
						>
							<Download className="size-3.5" />
							{t("download")}
						</Button>
					</div>
				</div>

				{message ? (
					<p className="mt-3 text-[12px] text-emerald-600 dark:text-emerald-300">
						{message}
					</p>
				) : null}
				{actionError ? (
					<p className="mt-3 text-[12px] text-rose-600 dark:text-rose-300">
						{actionError}
					</p>
				) : null}

				{pkg ? (
					<div className="border-border/70 mt-3 rounded-md border">
						<div className="text-muted-foreground flex items-center justify-between border-b px-3 py-2 font-mono text-[10.5px]">
							<span>sha256 {pkg.integrity.hash}</span>
							<span>{pkg.integrity.bytes} B</span>
						</div>
						<pre className="max-h-64 overflow-auto p-3 font-mono text-[10.5px] leading-4">
							{JSON.stringify(pkg.content, null, 2).slice(0, 6000)}
						</pre>
					</div>
				) : null}
			</Panel>

			<Panel
				kicker="Share"
				title={t("shareTitle")}
				description={t("shareDesc")}
				badge={<StatusPill tone="attention">{t("trail")}</StatusPill>}
			>
				<div className="grid gap-3 sm:grid-cols-3">
					<div className="space-y-1 text-[12px]">
						<span className="text-muted-foreground">{t("channel")}</span>
						<Input
							value={channel}
							onChange={(event) => setChannel(event.target.value)}
							placeholder={t("channelPlaceholder")}
						/>
					</div>
					<div className="space-y-1 text-[12px]">
						<span className="text-muted-foreground">{t("recipient")}</span>
						<Input
							value={recipient}
							onChange={(event) => setRecipient(event.target.value)}
							placeholder={t("recipientPlaceholder")}
						/>
					</div>
					<div className="space-y-1 text-[12px]">
						<span className="text-muted-foreground">{t("note")}</span>
						<Input
							value={note}
							onChange={(event) => setNote(event.target.value)}
							placeholder={t("notePlaceholder")}
						/>
					</div>
				</div>
				<div className="mt-3">
					<Button
						size="sm"
						disabled={!pkg || busy !== null}
						onClick={() => void share()}
					>
						<Share2 className="size-3.5" />
						{busy === "share" ? t("recording") : t("recordShare")}
					</Button>
				</div>

				<div className="mt-4">
					<div className="text-muted-foreground mb-1 text-[10.5px]">
						{t("sharesTitle")}
					</div>
					{shares.length === 0 ? (
						<p className="text-muted-foreground text-[12px]">{t("noShares")}</p>
					) : (
						<div className="divide-border/70 divide-y text-[11.5px]">
							{shares.map((entry) => (
								<div
									key={entry.id}
									className="flex flex-wrap items-center gap-2 py-1.5"
								>
									<span className="font-mono text-[10px]">
										{new Date(entry.createdAt).toLocaleString()}
									</span>
									<span>{entry.channel ?? t("noChannel")}</span>
									<span className="text-muted-foreground">
										{entry.recipient ?? t("noRecipient")}
									</span>
									<span className="text-muted-foreground">
										{entry.note ?? ""}
									</span>
									<span className="ml-auto font-mono text-[10px]">
										{entry.exportHash.slice(0, 12)}…
									</span>
								</div>
							))}
						</div>
					)}
				</div>
			</Panel>
		</div>
	);
}
