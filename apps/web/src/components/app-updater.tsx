import { Button } from "@ctxmoor/ui/components/button";
import {
	Card,
	CardContent,
	CardDescription,
	CardFooter,
	CardHeader,
	CardTitle,
} from "@ctxmoor/ui/components/card";
import { useIsMutating } from "@tanstack/react-query";
import type { Update } from "@tauri-apps/plugin-updater";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import { useAppActivity } from "@/lib/app-activity";
import { isTauri } from "@/lib/desktop";
import { useLocalize } from "@/lib/i18n";
import {
	jitteredDelay,
	nextCheckDelay,
	shouldCheckOnFocus,
	UPDATER_TIMING,
} from "@/lib/updater/schedule";
import { addSkippedVersion, isVersionSkipped } from "@/lib/updater/skip-store";

const LOCAL_ZH = {
	installFailed: "更新安装失败，请稍后重试",
	blockerActive: "{count} 个 AI 回复正在生成",
	blockerWrites: "{count} 个写入尚未完成",
	blockerJoin: "，",
	downloadingTitle: "正在后台下载 {version}",
	downloadingDesc: "下载完成后可一键安装并重启。",
	readyTitle: "更新已就绪 {version}",
	readyDesc: "包含稳定性与体验改进。",
	installingTitle: "正在安装更新",
	installingDesc: "应用即将重启，请稍候。",
	errorTitle: "更新下载失败 {version}",
	errorDesc: "网络异常或校验未通过，可重试下载。",
	later: "稍后",
	retryDownload: "重试下载",
	laterUpdate: "稍后更新",
	updateAnyway: "仍然更新",
	skipVersion: "跳过此版本",
	installRestart: "安装并重启",
	progressAria: "更新下载进度",
	downloadedBytes: "已下载 {size}",
	downloadedPercent: "已下载 {percent}%",
	blockedNote: "有工作正在进行：{blockers}。更新会重启应用并中断这些工作。",
	installingNote: "正在安装，应用即将自动重启…",
} as const;

const LOCAL_EN: { [K in keyof typeof LOCAL_ZH]: string } = {
	installFailed: "Update installation failed; please try again later",
	blockerActive: "{count} AI replies are being generated",
	blockerWrites: "{count} writes are still in progress",
	blockerJoin: ", ",
	downloadingTitle: "Downloading in the background {version}",
	downloadingDesc:
		"Install and restart in one click when the download finishes.",
	readyTitle: "Update ready {version}",
	readyDesc: "Includes stability and experience improvements.",
	installingTitle: "Installing update",
	installingDesc: "The app will restart shortly.",
	errorTitle: "Update download failed {version}",
	errorDesc:
		"Network error or verification failed; you can retry the download.",
	later: "Later",
	retryDownload: "Retry download",
	laterUpdate: "Remind me later",
	updateAnyway: "Update anyway",
	skipVersion: "Skip this version",
	installRestart: "Install & restart",
	progressAria: "Update download progress",
	downloadedBytes: "Downloaded {size}",
	downloadedPercent: "Downloaded {percent}%",
	blockedNote:
		"Work in progress: {blockers}. Updating restarts the app and interrupts it.",
	installingNote: "Installing; the app will restart automatically…",
};

const SNOOZE_MS = 30 * 60_000;

type Phase =
	| { name: "idle" }
	| { name: "checking" }
	| {
			name: "downloading";
			version: string;
			downloaded: number;
			total: number | null;
	  }
	| { name: "ready"; version: string; notes: string | null }
	| { name: "installing"; version: string }
	| { name: "error"; version: string; message: string };

interface UpdaterControls {
	install: () => void;
	retry: () => void;
	skip: () => void;
}

const NOOP_CONTROLS: UpdaterControls = {
	install: () => undefined,
	retry: () => undefined,
	skip: () => undefined,
};

function formatBytes(bytes: number): string {
	if (bytes < 1024) return `${bytes} B`;
	if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
	return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function AppUpdater() {
	const t = useLocalize(LOCAL_ZH, LOCAL_EN);
	const [phase, setPhase] = useState<Phase>({ name: "idle" });
	const [snoozedUntil, setSnoozedUntil] = useState(0);
	const [confirmingBlocked, setConfirmingBlocked] = useState(false);
	const controlsRef = useRef<UpdaterControls>(NOOP_CONTROLS);
	const snoozeTimerRef = useRef<number | null>(null);

	const pendingMutations = useIsMutating();
	const activity = useAppActivity();
	const blockingCount = activity.active + pendingMutations;

	useEffect(() => {
		if (!isTauri()) return;

		let disposed = false;
		let timer: number | null = null;
		let checking = false;
		let update: Update | null = null;
		let lastCheckStartedAt: number | null = null;
		let phaseName: Phase["name"] = "idle";

		const applyPhase = (next: Phase) => {
			phaseName = next.name;
			setPhase(next);
		};

		const clearTimer = () => {
			if (timer !== null) {
				window.clearTimeout(timer);
				timer = null;
			}
		};

		const scheduleNext = (delayMs: number) => {
			if (disposed) return;
			clearTimer();
			timer = window.setTimeout(() => {
				timer = null;
				void runCheck();
			}, jitteredDelay(delayMs));
		};

		const beginDownload = async (candidate: Update) => {
			update = candidate;
			const version = candidate.version;
			let downloaded = 0;
			let total: number | null = null;
			let lastPercent = -1;
			applyPhase({ name: "downloading", version, downloaded: 0, total: null });
			try {
				await candidate.download((event) => {
					if (event.event === "Started") {
						total = event.data.contentLength ?? null;
						applyPhase({
							name: "downloading",
							version,
							downloaded,
							total,
						});
						return;
					}
					if (event.event !== "Progress") return;
					downloaded += event.data.chunkLength;
					if (total === null) return;
					const percent = Math.min(100, Math.round((downloaded / total) * 100));
					if (percent === lastPercent) return;
					lastPercent = percent;
					applyPhase({ name: "downloading", version, downloaded, total });
				});
				if (disposed) return;
				applyPhase({
					name: "ready",
					version,
					notes: candidate.body?.trim() || null,
				});
				setSnoozedUntil(0);
				setConfirmingBlocked(false);
			} catch (error) {
				if (disposed) return;
				console.error("ctxmoor updater download failed", error);
				applyPhase({
					name: "error",
					version,
					message: error instanceof Error ? error.message : String(error),
				});
			}
		};

		const runCheck = async () => {
			if (disposed || checking) return;
			if (phaseName !== "idle") return;
			checking = true;
			lastCheckStartedAt = Date.now();
			applyPhase({ name: "checking" });
			try {
				const { check } = await import("@tauri-apps/plugin-updater");
				const candidate = await check();
				if (disposed) {
					await candidate?.close();
					return;
				}
				if (!candidate || isVersionSkipped(candidate.version)) {
					await candidate?.close();
					applyPhase({ name: "idle" });
					scheduleNext(nextCheckDelay("no-update"));
					return;
				}
				await beginDownload(candidate);
			} catch (error) {
				if (disposed) return;
				console.warn("ctxmoor updater check failed", error);
				applyPhase({ name: "idle" });
				scheduleNext(nextCheckDelay("failed"));
			} finally {
				checking = false;
			}
		};

		const install = async () => {
			const candidate = update;
			if (!candidate || phaseName !== "ready") return;
			applyPhase({ name: "installing", version: candidate.version });
			try {
				await candidate.install();
				const { relaunch } = await import("@tauri-apps/plugin-process");
				await relaunch();
			} catch (error) {
				if (disposed) return;
				console.error("ctxmoor updater install failed", error);
				toast.error(t("installFailed"));
				applyPhase({
					name: "ready",
					version: candidate.version,
					notes: candidate.body?.trim() || null,
				});
			}
		};

		const skip = async () => {
			const candidate = update;
			if (!candidate || phaseName !== "ready") return;
			addSkippedVersion(candidate.version);
			update = null;
			applyPhase({ name: "idle" });
			setConfirmingBlocked(false);
			scheduleNext(nextCheckDelay("no-update"));
			await candidate.close().catch((error: unknown) => {
				console.warn("ctxmoor updater release failed", error);
			});
		};

		const retry = () => {
			const candidate = update;
			if (!candidate || phaseName !== "error") return;
			setSnoozedUntil(0);
			void beginDownload(candidate);
		};

		controlsRef.current = {
			install: () => {
				void install();
			},
			retry,
			skip: () => {
				void skip();
			},
		};

		const onFocus = () => {
			if (shouldCheckOnFocus(lastCheckStartedAt, Date.now())) {
				void runCheck();
			}
		};
		window.addEventListener("focus", onFocus);
		scheduleNext(UPDATER_TIMING.startupDelayMs);

		return () => {
			disposed = true;
			clearTimer();
			window.removeEventListener("focus", onFocus);
			controlsRef.current = NOOP_CONTROLS;
			const candidate = update;
			update = null;
			void candidate?.close().catch(() => undefined);
		};
	}, []);

	useEffect(
		() => () => {
			if (snoozeTimerRef.current !== null) {
				window.clearTimeout(snoozeTimerRef.current);
			}
		},
		[],
	);

	function snooze() {
		setConfirmingBlocked(false);
		setSnoozedUntil(Date.now() + SNOOZE_MS);
		if (snoozeTimerRef.current !== null) {
			window.clearTimeout(snoozeTimerRef.current);
		}
		snoozeTimerRef.current = window.setTimeout(() => {
			snoozeTimerRef.current = null;
			setSnoozedUntil(0);
		}, SNOOZE_MS);
	}

	function requestInstall() {
		if (blockingCount > 0) {
			setConfirmingBlocked(true);
			return;
		}
		setConfirmingBlocked(false);
		controlsRef.current.install();
	}

	function forceInstall() {
		setConfirmingBlocked(false);
		controlsRef.current.install();
	}

	function describeBlockers(): string {
		const parts: string[] = [];
		if (activity.active > 0) {
			parts.push(t("blockerActive", { count: activity.active }));
		}
		if (pendingMutations > 0) {
			parts.push(t("blockerWrites", { count: pendingMutations }));
		}
		return parts.join(t("blockerJoin"));
	}

	if (
		phase.name === "idle" ||
		phase.name === "checking" ||
		(snoozedUntil > Date.now() && phase.name !== "installing")
	) {
		return null;
	}

	let title: string;
	let description: string;
	switch (phase.name) {
		case "downloading":
			title = t("downloadingTitle", { version: phase.version });
			description = t("downloadingDesc");
			break;
		case "ready":
			title = t("readyTitle", { version: phase.version });
			description = phase.notes ?? t("readyDesc");
			break;
		case "installing":
			title = t("installingTitle");
			description = t("installingDesc");
			break;
		default:
			title = t("errorTitle", { version: phase.version });
			description = t("errorDesc");
	}

	const percent =
		phase.name === "downloading" && phase.total
			? Math.min(100, Math.round((phase.downloaded / phase.total) * 100))
			: null;

	let footer: ReactNode = null;
	if (phase.name === "downloading") {
		footer = (
			<CardFooter className="flex justify-end">
				<Button variant="ghost" size="sm" onClick={snooze}>
					{t("later")}
				</Button>
			</CardFooter>
		);
	} else if (phase.name === "error") {
		footer = (
			<CardFooter className="flex justify-end gap-2">
				<Button variant="ghost" size="sm" onClick={snooze}>
					{t("later")}
				</Button>
				<Button size="sm" onClick={() => controlsRef.current.retry()}>
					{t("retryDownload")}
				</Button>
			</CardFooter>
		);
	} else if (phase.name === "ready") {
		footer = confirmingBlocked ? (
			<CardFooter className="flex justify-end gap-2">
				<Button variant="ghost" size="sm" onClick={snooze}>
					{t("laterUpdate")}
				</Button>
				<Button size="sm" onClick={forceInstall}>
					{t("updateAnyway")}
				</Button>
			</CardFooter>
		) : (
			<CardFooter className="flex justify-end gap-2">
				<Button
					variant="ghost"
					size="sm"
					onClick={() => controlsRef.current.skip()}
				>
					{t("skipVersion")}
				</Button>
				<Button variant="ghost" size="sm" onClick={snooze}>
					{t("later")}
				</Button>
				<Button size="sm" onClick={requestInstall}>
					{t("installRestart")}
				</Button>
			</CardFooter>
		);
	}

	return (
		<Card
			size="sm"
			className="bg-card/95 fixed right-4 bottom-4 z-50 w-88 max-w-[calc(100vw-2rem)] shadow-xl backdrop-blur-xl"
		>
			<CardHeader>
				<CardTitle>{title}</CardTitle>
				<CardDescription>{description}</CardDescription>
			</CardHeader>
			{phase.name === "downloading" ? (
				<CardContent>
					<div
						role="progressbar"
						aria-label={t("progressAria")}
						aria-valuemin={0}
						aria-valuemax={100}
						aria-valuenow={percent ?? undefined}
						className="bg-muted h-1.5 w-full overflow-hidden rounded-full"
					>
						<div
							className="bg-primary h-full rounded-full transition-[width]"
							style={{ width: percent === null ? "30%" : `${percent}%` }}
						/>
					</div>
					<p className="text-muted-foreground mt-2 text-xs">
						{percent === null
							? t("downloadedBytes", {
									size: formatBytes(phase.downloaded),
								})
							: t("downloadedPercent", { percent })}
					</p>
				</CardContent>
			) : null}
			{phase.name === "ready" && confirmingBlocked ? (
				<CardContent>
					<p className="text-sm text-amber-600 dark:text-amber-400">
						{t("blockedNote", { blockers: describeBlockers() })}
					</p>
				</CardContent>
			) : null}
			{phase.name === "installing" ? (
				<CardContent>
					<p className="text-muted-foreground text-sm">{t("installingNote")}</p>
				</CardContent>
			) : null}
			{footer}
		</Card>
	);
}
