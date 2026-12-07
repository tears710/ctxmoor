import { Link, useRouterState } from "@tanstack/react-router";
import {
	ArrowUpRight,
	Check,
	ChevronDown,
	Globe,
	HelpCircle,
	History,
	Keyboard,
	LogOut,
	MessageSquare,
	Monitor,
	Moon,
	Palette,
	Sun,
	User,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import { useTheme } from "@/components/theme-provider";
import { authClient } from "@/lib/auth-client";
import { useT } from "@/lib/i18n";

import { Modal } from "./dialog";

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

export function initialsOf(
	name?: string | null,
	email?: string | null,
): string {
	const source = name?.trim() || email?.trim() || "U";
	const parts = source.split(/[\s@._-]+/).filter(Boolean);
	const letters = parts.slice(0, 2).map((part) => part.charAt(0));
	return letters.join("").toUpperCase() || "U";
}

export function ConsoleUserMenu({
	variant = "rail",
	className,
	active,
}: {
	variant?: "rail" | "chip";
	className?: string;
	active?: boolean;
}) {
	const t = useT();
	const { data } = authClient.useSession();
	const user = data?.user;
	const { theme, setTheme } = useTheme();
	const pathname = useRouterState({
		select: (state) => state.location.pathname,
	});

	const triggerRef = useRef<HTMLButtonElement>(null);
	const panelRef = useRef<HTMLDivElement>(null);
	const [open, setOpen] = useState(false);
	const [themeOpen, setThemeOpen] = useState(false);
	const [languageOpen, setLanguageOpen] = useState(false);
	const [shortcutsOpen, setShortcutsOpen] = useState(false);
	const [signingOut, setSigningOut] = useState(false);
	const [position, setPosition] = useState<{
		left: number;
		top?: number;
		bottom?: number;
	} | null>(null);

	const place = useCallback(() => {
		const rect = triggerRef.current?.getBoundingClientRect();
		if (!rect) return;
		const width = 272;
		if (variant === "rail") {
			setPosition({
				left: rect.right + 10,
				bottom: Math.max(8, window.innerHeight - rect.bottom),
			});
			return;
		}
		const left = Math.max(
			8,
			Math.min(rect.right - width, window.innerWidth - width - 8),
		);
		setPosition({ left, top: rect.bottom + 6 });
	}, [variant]);

	const close = useCallback(() => {
		setOpen(false);
		setThemeOpen(false);
		setLanguageOpen(false);
	}, []);

	useEffect(() => {
		if (open) place();
	}, [open, place]);

	useEffect(() => {
		if (!open) return;
		const onPointerDown = (event: PointerEvent) => {
			const target = event.target as Node;
			if (panelRef.current?.contains(target)) return;
			if (triggerRef.current?.contains(target)) return;
			close();
		};
		const onKeyDown = (event: KeyboardEvent) => {
			if (event.key === "Escape") close();
		};
		const onResize = () => place();
		document.addEventListener("pointerdown", onPointerDown);
		document.addEventListener("keydown", onKeyDown);
		window.addEventListener("resize", onResize);
		return () => {
			document.removeEventListener("pointerdown", onPointerDown);
			document.removeEventListener("keydown", onKeyDown);
			window.removeEventListener("resize", onResize);
		};
	}, [open, close, place]);

	useEffect(() => {
		close();
	}, [pathname, close]);

	const signOut = async () => {
		setSigningOut(true);
		await authClient.signOut();
		window.location.replace("/login");
	};

	const name = user?.name?.trim() || t("common.notSignedIn");
	const email = user?.email ?? "";
	const themeLabel = t(
		THEME_LABEL[theme ?? "system"] ?? "console.userMenu.themeSystem",
	);

	const trigger =
		variant === "rail" ? (
			<button
				ref={triggerRef}
				type="button"
				className="ctx-rail-avatar"
				aria-haspopup="menu"
				aria-expanded={open}
				aria-label={t("console.userMenu.accountLabel", { name })}
				title={t("console.userMenu.title")}
				data-active={open || active}
				onClick={() => (open ? close() : setOpen(true))}
			>
				{initialsOf(user?.name, user?.email)}
			</button>
		) : (
			<button
				ref={triggerRef}
				type="button"
				className={className ?? "ctx-user-chip"}
				aria-haspopup="menu"
				aria-expanded={open}
				aria-label={t("console.userMenu.accountLabel", { name })}
				onClick={() => (open ? close() : setOpen(true))}
			>
				<span className="ctx-rail-avatar">
					{initialsOf(user?.name, user?.email)}
				</span>
				<span className="truncate">{name}</span>
			</button>
		);

	return (
		<>
			{trigger}
			{position ? (
				<div
					ref={panelRef}
					role="menu"
					aria-label={t("console.userMenu.menuLabel")}
					className="umenu"
					data-align={variant === "chip" ? "right" : undefined}
					data-open={open}
					style={position}
				>
					<div className="umenu-head">
						<span className="umenu-avatar">
							{initialsOf(user?.name, user?.email)}
						</span>
						<div className="umenu-id">
							<div className="umenu-name">{name}</div>
							<div className="umenu-mail">{email || t("common.noEmail")}</div>
						</div>
					</div>
					<Link
						to="/context/account/profile"
						role="menuitem"
						className="umenu-item"
					>
						<User className="size-4" strokeWidth={1.8} />
						<span>{t("console.userMenu.profile")}</span>
					</Link>
					<button
						type="button"
						role="menuitem"
						className="umenu-item"
						aria-expanded={themeOpen}
						onClick={() => setThemeOpen((value) => !value)}
					>
						<Palette className="size-4" strokeWidth={1.8} />
						<span>{t("console.userMenu.theme")}</span>
						<span className="umenu-value">{themeLabel}</span>
						<ChevronDown className="umenu-caret size-3.5" />
					</button>
					<div className="umenu-sub" data-open={themeOpen}>
						{[
							{
								id: "system" as const,
								labelKey: "console.userMenu.themeSystem" as const,
								icon: Monitor,
							},
							{
								id: "light" as const,
								labelKey: "console.userMenu.themeLight" as const,
								icon: Sun,
							},
							{
								id: "dark" as const,
								labelKey: "console.userMenu.themeDark" as const,
								icon: Moon,
							},
						].map((option) => {
							const Icon = option.icon;
							const active = (theme ?? "system") === option.id;
							return (
								<button
									key={option.id}
									type="button"
									role="menuitemradio"
									aria-checked={active}
									data-active={active}
									className="umenu-item"
									onClick={() => {
										setTheme(option.id);
										toast.success(
											t("console.userMenu.themeChanged", {
												label: t(option.labelKey),
											}),
										);
									}}
								>
									<Icon className="size-3.5" strokeWidth={1.8} />
									<span>{t(option.labelKey)}</span>
									<Check className="umenu-check size-3.5" />
								</button>
							);
						})}
					</div>
					<button
						type="button"
						role="menuitem"
						className="umenu-item"
						aria-expanded={languageOpen}
						onClick={() => setLanguageOpen((value) => !value)}
					>
						<Globe className="size-4" strokeWidth={1.8} />
						<span>{t("console.userMenu.language")}</span>
						<span className="umenu-value">
							{t("console.userMenu.languageZh")}
						</span>
						<ChevronDown className="umenu-caret size-3.5" />
					</button>
					<div className="umenu-sub" data-open={languageOpen}>
						<button
							type="button"
							role="menuitemradio"
							aria-checked="true"
							data-active="true"
							className="umenu-item"
							onClick={() => toast.success(t("console.userMenu.languageSet"))}
						>
							<Check className="size-3.5" />
							<span>{t("console.userMenu.languageZh")}</span>
						</button>
						<button
							type="button"
							role="menuitemradio"
							aria-checked="false"
							disabled
							className="umenu-item"
						>
							<Globe className="size-3.5" />
							<span>English</span>
							<span className="umenu-value">{t("common.planned")}</span>
						</button>
					</div>
					<button
						type="button"
						role="menuitem"
						className="umenu-item"
						onClick={() => {
							close();
							setShortcutsOpen(true);
						}}
					>
						<Keyboard className="size-4" strokeWidth={1.8} />
						<span>{t("console.userMenu.shortcuts")}</span>
						<span className="umenu-value">⇧ ?</span>
					</button>
					<div className="umenu-sep" />
					<button
						type="button"
						role="menuitem"
						className="umenu-item"
						onClick={() => toast.info(t("console.userMenu.helpUnavailable"))}
					>
						<HelpCircle className="size-4" strokeWidth={1.8} />
						<span>{t("console.userMenu.helpDocs")}</span>
						<ArrowUpRight className="umenu-ext size-3.5" />
					</button>
					<button
						type="button"
						role="menuitem"
						className="umenu-item"
						onClick={() =>
							toast.info(t("console.userMenu.changelogUnavailable"))
						}
					>
						<History className="size-4" strokeWidth={1.8} />
						<span>{t("console.userMenu.changelog")}</span>
						<ArrowUpRight className="umenu-ext size-3.5" />
					</button>
					<button
						type="button"
						role="menuitem"
						className="umenu-item"
						onClick={() =>
							toast.info(t("console.userMenu.communityUnavailable"))
						}
					>
						<MessageSquare className="size-4" strokeWidth={1.8} />
						<span>{t("console.userMenu.community")}</span>
						<ArrowUpRight className="umenu-ext size-3.5" />
					</button>
					<div className="umenu-sep" />
					<button
						type="button"
						role="menuitem"
						className="umenu-item is-danger"
						disabled={signingOut}
						onClick={signOut}
					>
						<LogOut className="size-4" strokeWidth={1.8} />
						<span>
							{signingOut
								? t("console.userMenu.signingOut")
								: t("console.userMenu.signOut")}
						</span>
					</button>
				</div>
			) : null}
			<Modal
				open={shortcutsOpen}
				onClose={() => setShortcutsOpen(false)}
				title={t("console.userMenu.shortcutsTitle")}
				description={t("console.userMenu.shortcutsDescription")}
			>
				<div className="space-y-1">
					{(
						[
							{ label: "console.userMenu.openPalette", keys: ["⌘", "K"] },
							{ label: "console.userMenu.closeOverlay", keys: ["Esc"] },
							{ label: "console.userMenu.shortcutHelp", keys: ["⇧", "?"] },
						] as const
					).map((row) => (
						<div
							key={row.label}
							className="flex items-center justify-between py-1.5 text-[12.5px]"
						>
							<span>{t(row.label)}</span>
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
			</Modal>
		</>
	);
}
