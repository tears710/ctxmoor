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
import { type Locale, useI18n } from "@/lib/i18n";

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
	{ id: "iso", label: "2026-12-05（ISO）", labelEn: "2026-12-05 (ISO)" },
	{ id: "zh", label: "2026 年 12 月 5 日", labelEn: "December 5, 2026" },
	{ id: "en", label: "Dec 5, 2026", labelEn: "Dec 5, 2026" },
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
	const { t, locale, setLocale } = useI18n();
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
							THEME_LABEL[theme ?? "system"] ?? "console.userMenu.themeSystem",
						)}
					</StatusPill>
				}
			/>

			<AccountBody>
				<AccountCard
					title={t("console.appearance.themeTitle")}
					description={t("console.appearance.themeDescription")}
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
										toast.success(
											t("console.appearance.themeSwitched", {
												theme: t(option.labelKey),
											}),
										);
									}}
								>
									<span
										className={`theme-swatch ${option.swatch}`}
										aria-hidden="true"
									/>
									<span className="theme-label">
										{t(option.labelKey)}
										<Check className="theme-check size-3.5" />
									</span>
								</button>
							);
						})}
					</div>
				</AccountCard>

				<AccountCard
					title={t("console.appearance.languageTitle")}
					description={t("console.appearance.languageDescription")}
				>
					<div className="acct-grid">
						<div className="space-y-1.5">
							<div className="text-muted-foreground text-[11px]">
								{t("console.appearance.languageLabel")}
							</div>
							<select
								value={locale}
								onChange={(event) => setLocale(event.target.value as Locale)}
								className="border-input bg-background h-8 w-full rounded-lg border px-2 text-[12px]"
							>
								<option value="zh-CN">
									{t("console.appearance.languageChinese")}
								</option>
								<option value="en">
									{t("console.appearance.languageEnglish")}
								</option>
							</select>
						</div>
						<div className="space-y-1.5">
							<div className="text-muted-foreground text-[11px]">
								{t("console.appearance.dateLabel")}
							</div>
							<select
								value={dateFormat}
								onChange={(event) => changeDateFormat(event.target.value)}
								className="border-input bg-background h-8 w-full rounded-lg border px-2 text-[12px]"
							>
								{DATE_FORMATS.map((format) => (
									<option key={format.id} value={format.id}>
										{locale === "en" ? format.labelEn : format.label}
									</option>
								))}
							</select>
						</div>
					</div>
				</AccountCard>

				<AccountCard
					title={t("console.appearance.prefsTitle")}
					description={t("console.appearance.prefsDescription")}
				>
					<AccountRow
						title={t("console.appearance.compactTitle")}
						subtitle={t("console.appearance.compactSubtitle")}
						action={
							<Switch
								label={t("console.appearance.compactTitle")}
								checked={prefs.compact}
								onChange={(value) => togglePref("compact", value)}
							/>
						}
					/>
					<AccountRow
						title={t("console.appearance.reduceTitle")}
						subtitle={t("console.appearance.reduceSubtitle")}
						action={
							<Switch
								label={t("console.appearance.reduceTitle")}
								checked={prefs.reduceMotion}
								onChange={(value) => togglePref("reduceMotion", value)}
							/>
						}
					/>
				</AccountCard>

				<AccountCard title={t("console.appearance.shortcutsTitle")}>
					<div className="space-y-1">
						{[
							{
								labelKey: "console.appearance.openPalette" as const,
								keys: ["⌘", "K"],
							},
							{
								labelKey: "console.appearance.closeLayer" as const,
								keys: ["Esc"],
							},
							{
								labelKey: "console.appearance.shortcutHelp" as const,
								keys: ["⇧", "?"],
							},
						].map((row) => (
							<div
								key={row.labelKey}
								className="border-border flex items-center justify-between border-b py-2 text-[12.5px] last:border-b-0"
							>
								<span>{t(row.labelKey)}</span>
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
							{t("console.appearance.shortcutsFooter")}
						</span>
						<Button
							variant="ghost"
							size="sm"
							onClick={() => toast.info(t("console.appearance.changelogNote"))}
						>
							<History className="size-3.5" />
							{t("console.appearance.viewChangelog")}
						</Button>
					</div>
				</AccountCard>
			</AccountBody>
		</div>
	);
}
