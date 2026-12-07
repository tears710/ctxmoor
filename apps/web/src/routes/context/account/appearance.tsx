import { Button } from "@ctxmoor/ui/components/button";
import { StatusPill } from "@ctxmoor/ui/components/status-pill";
import { createFileRoute } from "@tanstack/react-router";
import { Check, History, Keyboard } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";

import { useTheme } from "@/components/theme-provider";

import {
	AccountBody,
	AccountCard,
	AccountRow,
} from "@/features/context/account-ui";
import {
	readUiPreferences,
	writeUiPreferences,
} from "@/features/context/preferences";
import { PageHeader, Switch } from "@/features/context/ui";
import { useT } from "@/lib/i18n";

export const Route = createFileRoute("/context/account/appearance")({
	component: AppearanceScreen,
});

const THEME_OPTIONS = [
	{
		id: "system",
		labelKey: "console.userMenu.themeSystem",
		swatch: "split",
	},
	{ id: "light", labelKey: "console.userMenu.themeLight", swatch: "light" },
	{ id: "dark", labelKey: "console.userMenu.themeDark", swatch: "dark" },
] as const;

const DATE_FORMAT_KEY = "ctxmoor.ui.date-format";

const DATE_FORMATS = [
	{ id: "iso", label: "2026-12-05（ISO）" },
	{ id: "zh", label: "2026 年 12 月 5 日" },
	{ id: "en", label: "Dec 5, 2026" },
];

const THEME_LABEL: Record<
	string,
	| "console.userMenu.themeSystem"
	| "console.userMenu.themeLight"
	| "console.userMenu.themeDark"
> = {
	system: "console.userMenu.themeSystem",
	light: "console.userMenu.themeLight",
	dark: "console.userMenu.themeDark",
};

function AppearanceScreen() {
	const t = useT();
	const { theme, setTheme } = useTheme();
	const [prefs, setPrefs] = useState(() => readUiPreferences());
	const [dateFormat, setDateFormat] = useState("iso");

	useEffect(() => {
		try {
			const stored = window.localStorage.getItem(DATE_FORMAT_KEY);
			if (stored) setDateFormat(stored);
		} catch {
			// Storage may be unavailable; the default ISO format stays.
		}
	}, []);

	const togglePref = (key: "compact" | "reduceMotion", value: boolean) => {
		const next = { ...prefs, [key]: value };
		setPrefs(next);
		writeUiPreferences(next);
		toast.success(
			key === "compact"
				? value
					? t("console.appearance.toast.compactOn")
					: t("console.appearance.toast.compactOff")
				: value
					? t("console.appearance.toast.motionOn")
					: t("console.appearance.toast.motionOff"),
		);
	};

	const changeDateFormat = (value: string) => {
		setDateFormat(value);
		try {
			window.localStorage.setItem(DATE_FORMAT_KEY, value);
		} catch {
			// Non-persistent browsers still get the toast confirmation.
		}
		toast.success(t("console.appearance.toast.dateSaved"));
	};

	return (
		<div className="space-y-4">
			<PageHeader
				eyebrow={t("console.appearance.eyebrow")}
				title={t("console.appearance.title")}
				description={t("console.appearance.description")}
				actions={
					<StatusPill tone="neutral" dot={false}>
						{t(
							THEME_LABEL[theme ?? "system"] ??
								"console.userMenu.themeSystem",
						)}
					</StatusPill>
				}
			/>

			<AccountBody>
				<AccountCard
					title="主题"
					description="深色适合长时间审阅；跟随系统会随设备外观自动切换。"
				>
					<div className="theme-options">
						{THEME_OPTIONS.map((option) => {
							const active = (theme ?? "system") === option.id;
							return (
								<button
									key={option.id}
									type="button"
									className="theme-option"
									data-active={active}
									onClick={() => {
										setTheme(option.id);
										toast.success(`已切换到${option.label}`);
									}}
								>
									<span
										className={`theme-swatch ${option.swatch}`}
										aria-hidden="true"
									/>
									<span className="theme-label">
										{option.label}
										<Check className="theme-check size-3.5" />
									</span>
								</button>
							);
						})}
					</div>
				</AccountCard>

				<AccountCard
					title="语言与区域"
					description="界面语言当前仅提供简体中文；English 正在制作中。"
				>
					<div className="acct-grid">
						<div className="space-y-1.5">
							<div className="text-muted-foreground text-[11px]">界面语言</div>
							<select
								defaultValue="zh-CN"
								className="border-input bg-background h-8 w-full rounded-lg border px-2 text-[12px]"
							>
								<option value="zh-CN">简体中文</option>
								<option value="en" disabled>
									English（规划）
								</option>
							</select>
						</div>
						<div className="space-y-1.5">
							<div className="text-muted-foreground text-[11px]">日期格式</div>
							<select
								value={dateFormat}
								onChange={(event) => changeDateFormat(event.target.value)}
								className="border-input bg-background h-8 w-full rounded-lg border px-2 text-[12px]"
							>
								{DATE_FORMATS.map((format) => (
									<option key={format.id} value={format.id}>
										{format.label}
									</option>
								))}
							</select>
						</div>
					</div>
				</AccountCard>

				<AccountCard
					title="界面偏好"
					description="仅保存在本机浏览器，不同步到其他设备。"
				>
					<AccountRow
						title="紧凑列表"
						subtitle="减少表格与列表的行高，一屏显示更多记录"
						action={
							<Switch
								label="紧凑列表"
								checked={prefs.compact}
								onChange={(value) => togglePref("compact", value)}
							/>
						}
					/>
					<AccountRow
						title="减少动效"
						subtitle="关闭页面切换与浮层的过渡动画"
						action={
							<Switch
								label="减少动效"
								checked={prefs.reduceMotion}
								onChange={(value) => togglePref("reduceMotion", value)}
							/>
						}
					/>
				</AccountCard>

				<AccountCard title="键盘快捷键">
					<div className="space-y-1">
						{[
							{ label: "打开命令面板", keys: ["⌘", "K"] },
							{ label: "关闭当前浮层", keys: ["Esc"] },
							{ label: "快捷键帮助", keys: ["⇧", "?"] },
						].map((row) => (
							<div
								key={row.label}
								className="border-border flex items-center justify-between border-b py-2 text-[12.5px] last:border-b-0"
							>
								<span>{row.label}</span>
								<span className="text-muted-foreground flex items-center gap-1 font-mono text-[11px]">
									{row.keys.map((key) => (
										<kbd
											key={key}
											className="border-border bg-muted rounded border px-1.5 py-0.5"
										>
											{key}
										</kbd>
									))}
								</span>
							</div>
						))}
					</div>
					<div className="mt-3 flex flex-wrap items-center justify-between gap-2">
						<span className="text-muted-foreground flex items-center gap-1.5 text-[11.5px]">
							<Keyboard className="size-3.5" />
							ctxmoor 控制台 · M1 · 本机 daemon
						</span>
						<Button
							variant="ghost"
							size="sm"
							onClick={() => toast.info("更新日志将在 M2 随部署包发布")}
						>
							<History className="size-3.5" />
							查看更新日志
						</Button>
					</div>
				</AccountCard>
			</AccountBody>
		</div>
	);
}
