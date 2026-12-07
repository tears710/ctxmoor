/**
 * 轻量、类型安全的多语言层（零依赖，不引 i18next 之类的框架）。
 *
 * 迁移模式（context/* 控制台页后续接入时照此办理）：
 * 1. 中文文案搬进 locales/zh-CN.ts（canonical），键用点路径命名空间；
 * 2. locales/en.ts 同结构补英文——类型是 Dictionary，漏译会直接编译报错；
 * 3. 组件里 `const { t } = useI18n()`，把硬编码字符串换成 `t("ns.key")`；
 * 4. 变量用 {name} 插值：`t("login.authUnreachable", { host: "auth.example.com" })`；
 * 5. 品牌名（ctxmoor、Better Auth、Polar 等）不进字典，保留在 JSX 里；
 * 6. 复数暂不支持，需要时加显式键（items_one / items_other）。
 *
 * 语言偏好顺序：localStorage(ctxmoor-locale) → 浏览器语言 → zh-CN 默认。
 * 切换即生效（React state），并同步 <html lang> 与 localStorage。
 */
import {
	createContext,
	type ReactNode,
	useCallback,
	useContext,
	useEffect,
	useMemo,
	useState,
} from "react";

import { captureAnalyticsEvent } from "@/lib/analytics";

import { en } from "./locales/en";
import { type Dictionary, zhCN } from "./locales/zh-CN";

export type Locale = "zh-CN" | "en";

export type { Dictionary };

type PathKeys<T> = {
	[K in keyof T & string]: T[K] extends string ? K : `${K}.${PathKeys<T[K]>}`;
}[keyof T & string];

export type TranslationKey = PathKeys<Dictionary>;

export const SUPPORTED_LOCALES: ReadonlyArray<{
	value: Locale;
	label: string;
}> = [
	{ value: "zh-CN", label: "简体中文" },
	{ value: "en", label: "English" },
];

const LOCALES: Record<Locale, Dictionary> = { "zh-CN": zhCN, en };

const DEFAULT_LOCALE: Locale = "zh-CN";
const STORAGE_KEY = "ctxmoor-locale";

function isLocale(value: unknown): value is Locale {
	return value === "zh-CN" || value === "en";
}

function detectInitialLocale(): Locale {
	if (typeof window === "undefined") return DEFAULT_LOCALE;
	try {
		const stored = window.localStorage.getItem(STORAGE_KEY);
		if (isLocale(stored)) return stored;
	} catch {
		// localStorage 不可用（隐私模式等）时静默回退
	}
	for (const language of window.navigator.languages ?? [
		window.navigator.language,
	]) {
		const normalized = language.toLowerCase();
		if (normalized.startsWith("zh")) return "zh-CN";
		if (normalized.startsWith("en")) return "en";
	}
	return DEFAULT_LOCALE;
}

function lookup(dictionary: Dictionary, key: string): string | undefined {
	let node: unknown = dictionary;
	for (const segment of key.split(".")) {
		if (node === null || typeof node !== "object") return undefined;
		node = (node as Record<string, unknown>)[segment];
	}
	return typeof node === "string" ? node : undefined;
}

function interpolate(
	template: string,
	vars?: Record<string, string | number>,
): string {
	if (!vars) return template;
	return template.replace(/\{(\w+)\}/g, (match, name: string) =>
		name in vars ? String(vars[name]) : match,
	);
}

export type TranslateFn = (
	key: TranslationKey,
	vars?: Record<string, string | number>,
) => string;

function createTranslate(locale: Locale): TranslateFn {
	return (key, vars) => {
		const primary = lookup(LOCALES[locale], key);
		// 活动语言缺键时回退 canonical（zh-CN），最后退回键名本身
		const fallback = primary ?? lookup(LOCALES[DEFAULT_LOCALE], key);
		return interpolate(fallback ?? key, vars);
	};
}

interface I18nContextValue {
	locale: Locale;
	setLocale: (locale: Locale) => void;
	t: TranslateFn;
}

const I18nContext = createContext<I18nContextValue | null>(null);

export function I18nProvider({ children }: { children: ReactNode }) {
	const [locale, setLocaleState] = useState<Locale>(detectInitialLocale);

	const activeT = useMemo(() => createTranslate(locale), [locale]);

	useEffect(() => {
		document.documentElement.lang = locale;
		document.title = activeT("app.title");
		try {
			window.localStorage.setItem(STORAGE_KEY, locale);
		} catch {
			// 同上，静默忽略
		}
	}, [locale, activeT]);

	const setLocale = useCallback((next: Locale) => {
		setLocaleState(next);
		captureAnalyticsEvent("locale_changed", { locale: next });
	}, []);

	const value = useMemo(
		() => ({ locale, setLocale, t: activeT }),
		[locale, setLocale, activeT],
	);

	return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nContextValue {
	const context = useContext(I18nContext);
	if (!context) {
		throw new Error("useI18n 必须在 I18nProvider 内使用");
	}
	return context;
}

export function useT(): TranslateFn {
	return useI18n().t;
}

/**
 * Translate outside React (e.g. network error messages). Reads the locale from
 * <html lang>, which I18nProvider keeps in sync with the active locale.
 */
export function translateCurrent(
	key: TranslationKey,
	vars?: Record<string, string | number>,
): string {
	let locale: Locale = DEFAULT_LOCALE;
	if (
		typeof document !== "undefined" &&
		isLocale(document.documentElement.lang)
	) {
		locale = document.documentElement.lang;
	}
	return createTranslate(locale)(key, vars);
}

/**
 * Page-local translations for console pages that are still being migrated.
 * Define both dictionaries at module scope so the callback stays stable.
 */
export function useLocalize<
	Z extends Record<string, string>,
	E extends { [K in keyof Z]: string },
>(
	zh: Z,
	en: E,
): (key: keyof Z & string, vars?: Record<string, string | number>) => string {
	const { locale } = useI18n();
	return useMemo(
		() => (key: keyof Z & string, vars?: Record<string, string | number>) =>
			interpolate(locale === "en" ? en[key] : zh[key], vars),
		[locale, en, zh],
	);
}
