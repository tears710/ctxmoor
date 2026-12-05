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
import {
	jitteredDelay,
	nextCheckDelay,
	shouldCheckOnFocus,
	UPDATER_TIMING,
} from "@/lib/updater/schedule";
import { addSkippedVersion, isVersionSkipped } from "@/lib/updater/skip-store";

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
				toast.error("更新安装失败，请稍后重试");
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
			parts.push(`${activity.active} 个 AI 回复正在生成`);
		}
		if (pendingMutations > 0) {
			parts.push(`${pendingMutations} 个写入尚未完成`);
		}
		return parts.join("，");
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
			title = `正在后台下载 ${phase.version}`;
			description = "下载完成后可一键安装并重启。";
			break;
		case "ready":
			title = `更新已就绪 ${phase.version}`;
			description = phase.notes ?? "包含稳定性与体验改进。";
			break;
		case "installing":
			title = "正在安装更新";
			description = "应用即将重启，请稍候。";
			break;
		default:
			title = `更新下载失败 ${phase.version}`;
			description = "网络异常或校验未通过，可重试下载。";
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
					稍后
				</Button>
			</CardFooter>
		);
	} else if (phase.name === "error") {
		footer = (
			<CardFooter className="flex justify-end gap-2">
				<Button variant="ghost" size="sm" onClick={snooze}>
					稍后
				</Button>
				<Button size="sm" onClick={() => controlsRef.current.retry()}>
					重试下载
				</Button>
			</CardFooter>
		);
	} else if (phase.name === "ready") {
		footer = confirmingBlocked ? (
			<CardFooter className="flex justify-end gap-2">
				<Button variant="ghost" size="sm" onClick={snooze}>
					稍后更新
				</Button>
				<Button size="sm" onClick={forceInstall}>
					仍然更新
				</Button>
			</CardFooter>
		) : (
			<CardFooter className="flex justify-end gap-2">
				<Button
					variant="ghost"
					size="sm"
					onClick={() => controlsRef.current.skip()}
				>
					跳过此版本
				</Button>
				<Button variant="ghost" size="sm" onClick={snooze}>
					稍后
				</Button>
				<Button size="sm" onClick={requestInstall}>
					安装并重启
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
						aria-label="更新下载进度"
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
							? `已下载 ${formatBytes(phase.downloaded)}`
							: `已下载 ${percent}%`}
					</p>
				</CardContent>
			) : null}
			{phase.name === "ready" && confirmingBlocked ? (
				<CardContent>
					<p className="text-sm text-amber-600 dark:text-amber-400">
						有工作正在进行：{describeBlockers()}。更新会重启应用并中断这些工作。
					</p>
				</CardContent>
			) : null}
			{phase.name === "installing" ? (
				<CardContent>
					<p className="text-muted-foreground text-sm">
						正在安装，应用即将自动重启…
					</p>
				</CardContent>
			) : null}
			{footer}
		</Card>
	);
}
