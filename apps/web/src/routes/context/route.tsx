import { Button } from "@ctxmoor/ui/components/button";
import { cn } from "@ctxmoor/ui/lib/utils";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
	createFileRoute,
	Link,
	Outlet,
	redirect,
	useRouterState,
} from "@tanstack/react-router";
import {
	Blocks,
	BookOpen,
	Bot,
	Brain,
	Database,
	Download,
	FileStack,
	Fingerprint,
	FolderOpen,
	Gauge,
	Gavel,
	Globe,
	History,
	KeyRound,
	LayoutDashboard,
	MessagesSquare,
	Moon,
	Network,
	Package,
	Palette,
	PlugZap,
	ShieldCheck,
	Sparkles,
	Sun,
	User,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useTheme } from "@/components/theme-provider";
import {
	bindOwner,
	fetchOwnerStatus,
	type OwnerStatus,
} from "@/features/context/daemon-client";
import { MockStateProvider, useSnapshot } from "@/features/context/mock-state";
import {
	readUiPreferences,
	UI_PREFS_EVENT,
} from "@/features/context/preferences";
import { ConsoleUserMenu, initialsOf } from "@/features/context/user-menu";
import { authClient } from "@/lib/auth-client";
import { useT } from "@/lib/i18n";
import "@/styles/context-shell.css";

type SessionData = Awaited<ReturnType<typeof authClient.getSession>>["data"];

// beforeLoad 在每次子路由切换时都会重跑；命中缓存，避免每点一次菜单就请求一次远端会话
const SESSION_TTL_MS = 30_000;
const ANON_TTL_MS = 5_000;
let sessionCache: { at: number; data: SessionData } | null = null;
let sessionInflight: Promise<SessionData> | null = null;

async function loadSession(): Promise<SessionData> {
	const ttl = sessionCache?.data ? SESSION_TTL_MS : ANON_TTL_MS;
	if (sessionCache && Date.now() - sessionCache.at < ttl) {
		return sessionCache.data;
	}
	if (sessionInflight) return sessionInflight;
	sessionInflight = (async () => {
		try {
			const { data } = await authClient.getSession();
			sessionCache = { at: Date.now(), data };
			return data;
		} catch {
			// 身份服务不可达时同样走登录页，避免整页错误边界
			return null;
		} finally {
			sessionInflight = null;
		}
	})();
	return sessionInflight;
}

export const Route = createFileRoute("/context")({
	beforeLoad: async ({ location }) => {
		const sessionData = await loadSession();
		if (!sessionData) {
			throw redirect({
				to: "/login",
				search: { next: location.pathname },
			});
		}
		return { session: sessionData };
	},
	component: ContextLayout,
});

const SPACES = [
	{
		id: "today",
		labelKey: "console.groups.today",
		icon: LayoutDashboard,
		items: [
			{
				to: "/context",
				labelKey: "console.items.overview",
				icon: LayoutDashboard,
			},
			{
				to: "/context/onboarding",
				labelKey: "console.items.onboarding",
				icon: PlugZap,
			},
		],
	},
	{
		id: "connect",
		labelKey: "console.groups.connect",
		icon: PlugZap,
		items: [
			{
				to: "/context/connect",
				labelKey: "console.items.connect",
				icon: Database,
			},
			{
				to: "/context/im",
				labelKey: "console.items.im",
				icon: MessagesSquare,
			},
			{
				to: "/context/local-files",
				labelKey: "console.items.localFiles",
				icon: FolderOpen,
			},
			{
				to: "/context/cookie-bridge",
				labelKey: "console.items.cookieBridge",
				icon: Globe,
			},
			{
				to: "/context/skills-mcp",
				labelKey: "console.items.skills",
				icon: Blocks,
			},
			{
				to: "/context/memory-knowledge",
				labelKey: "console.items.memoryKnowledge",
				icon: Brain,
			},
			{
				to: "/context/knowledge-bases",
				labelKey: "console.items.knowledgeBases",
				icon: BookOpen,
			},
		],
	},
	{
		id: "assets",
		labelKey: "console.groups.assets",
		icon: Package,
		items: [
			{
				to: "/context/sources",
				labelKey: "console.items.sources",
				icon: Network,
			},
			{
				to: "/context/packs",
				labelKey: "console.items.packs",
				icon: Package,
			},
			{
				to: "/context/raw-data",
				labelKey: "console.items.rawData",
				icon: FileStack,
			},
			{
				to: "/context/identity",
				labelKey: "console.items.identity",
				icon: Fingerprint,
			},
			{
				to: "/context/memory",
				labelKey: "console.items.memory",
				icon: BookOpen,
			},
			{
				to: "/context/twins",
				labelKey: "console.items.twins",
				icon: Sparkles,
			},
		],
	},
	{
		id: "evidence",
		labelKey: "console.groups.evidence",
		icon: FileStack,
		items: [
			{
				to: "/context/ontology",
				labelKey: "console.items.ontology",
				icon: Network,
			},
			{
				to: "/context/audit",
				labelKey: "console.items.audit",
				icon: History,
			},
			{
				to: "/context/exports",
				labelKey: "console.items.exports",
				icon: Download,
			},
		],
	},
	{
		id: "govern",
		labelKey: "console.groups.govern",
		icon: Gavel,
		items: [
			{
				to: "/context/governance",
				labelKey: "console.items.governance",
				icon: Gavel,
			},
			{
				to: "/context/agents",
				labelKey: "console.items.agents",
				icon: Bot,
			},
			{
				to: "/context/capabilities",
				labelKey: "console.items.capabilities",
				icon: ShieldCheck,
			},
			{
				to: "/context/persona",
				labelKey: "console.items.persona",
				icon: Sparkles,
			},
			{
				to: "/context/quality",
				labelKey: "console.items.quality",
				icon: Gauge,
			},
		],
	},
	{
		id: "account",
		labelKey: "console.groups.account",
		icon: User,
		items: [
			{
				to: "/context/account/profile",
				labelKey: "console.items.profile",
				icon: User,
			},
			{
				to: "/context/account/security",
				labelKey: "console.items.security",
				icon: ShieldCheck,
			},
			{
				to: "/context/account/tokens",
				labelKey: "console.items.tokens",
				icon: KeyRound,
			},
			{
				to: "/context/account/appearance",
				labelKey: "console.items.appearance",
				icon: Palette,
			},
			{
				to: "/context/remote",
				labelKey: "console.items.remote",
				icon: Globe,
			},
		],
	},
] as const;

type Space = (typeof SPACES)[number];
type SpaceItem = Space["items"][number];

const ALL_ITEMS: SpaceItem[] = SPACES.flatMap((space) => [...space.items]);

function isActive(pathname: string, to: string) {
	return to === "/context"
		? pathname === "/context" || pathname === "/context/"
		: pathname === to || pathname.startsWith(`${to}/`);
}

function currentSpace(pathname: string) {
	return (
		SPACES.find((space) =>
			space.items.some((item) => isActive(pathname, item.to)),
		) ?? SPACES[0]
	);
}

function currentItem(pathname: string) {
	const matches = ALL_ITEMS.filter((item) => isActive(pathname, item.to));
	return matches.sort((a, b) => b.to.length - a.to.length)[0] ?? ALL_ITEMS[0];
}

function RailThemeToggle() {
	const { resolvedTheme, setTheme } = useTheme();
	const dark = resolvedTheme === "dark";
	return (
		<button
			type="button"
			className="ctx-rail-item"
			title={dark ? "切换到浅色" : "切换到深色"}
			aria-label={dark ? "切换到浅色" : "切换到深色"}
			onClick={() => setTheme(dark ? "light" : "dark")}
		>
			{dark ? (
				<Sun className="size-[18px]" strokeWidth={1.8} />
			) : (
				<Moon className="size-[18px]" strokeWidth={1.8} />
			)}
		</button>
	);
}

function ContextRail({ spaceId }: { spaceId: string }) {
	const t = useT();
	return (
		<aside className="ctx-rail">
			<Link
				to="/"
				className="ctx-rail-brand"
				title="ctxmoor"
				aria-label={`ctxmoor ${t("nav.home")}`}
			>
				<span className="text-[13px] font-semibold">c</span>
			</Link>
			{SPACES.filter((space) => space.id !== "account").map((space) => {
				const Icon = space.icon;
				const active = space.id === spaceId;
				return (
					<Link
						key={space.id}
						to={space.items[0].to}
						title={t(space.labelKey)}
						aria-label={t(space.labelKey)}
						aria-current={active ? "page" : undefined}
						data-active={active}
						className="ctx-rail-item"
					>
						<Icon className="size-[18px]" strokeWidth={1.8} />
					</Link>
				);
			})}
			<div className="ctx-rail-spacer" />
			<div className="flex flex-col items-center gap-1.5">
				<RailThemeToggle />
				<ConsoleUserMenu active={spaceId === "account"} />
			</div>
		</aside>
	);
}

function PanelUserCard() {
	const { data } = authClient.useSession();
	const user = data?.user;
	const name = user?.name?.trim() || "未登录";
	return (
		<div className="ctx-panel-foot">
			<div className="ctx-panel-user-row">
				<span className="ctx-rail-avatar" aria-hidden="true">
					{initialsOf(user?.name, user?.email)}
				</span>
				<span className="ctx-panel-user-id">
					<span className="ctx-panel-user-name block">{name}</span>
					<span className="ctx-panel-user-mail block">
						{user?.email || "未绑定邮箱"}
					</span>
				</span>
				<Link
					to="/context/account/profile"
					className="text-muted-foreground hover:text-foreground text-[11px]"
				>
					管理
				</Link>
			</div>
			<div className="ctx-panel-user-meta">个人中心 · 账号与偏好设置</div>
		</div>
	);
}

function DaemonStatus({ compact }: { compact?: boolean }) {
	const { status, source } = useSnapshot();
	const tone =
		status === "ready"
			? "bg-emerald-500"
			: status === "loading"
				? "bg-amber-500"
				: "bg-rose-500";
	const label =
		status === "ready" ? "在线" : status === "loading" ? "连接中" : "不可用";
	return (
		<span
			className={cn(
				"inline-flex items-center gap-2 text-[12px]",
				compact ? "" : "text-muted-foreground",
			)}
		>
			<span className={cn("size-1.5 rounded-full", tone)} />
			{compact
				? label
				: `本机 daemon · ${label} · ${source === "live" ? "实时" : "演示"}`}
		</span>
	);
}

function ContextPanel({ space }: { space: (typeof SPACES)[number] }) {
	const t = useT();
	const pathname = useRouterState({
		select: (state) => state.location.pathname,
	});

	return (
		<aside className="ctx-panel">
			<div className="ctx-panel-head">
				<span className="ctx-panel-title">{t(space.labelKey)}</span>
				<span className="ctx-panel-count">{space.items.length}</span>
			</div>
			<div className="ctx-panel-body">
				<div className="ctx-section-label">{t("console.sectionLabel")}</div>
				{space.items.map((item) => {
					const Icon = item.icon;
					return (
						<Link
							key={item.to}
							to={item.to}
							className="ctx-nav-row"
							data-active={isActive(pathname, item.to)}
							aria-current={isActive(pathname, item.to) ? "page" : undefined}
						>
							<Icon className="size-4" strokeWidth={1.8} />
							<span className="truncate">{t(item.labelKey)}</span>
						</Link>
					);
				})}
			</div>
			{space.id === "account" ? <PanelUserCard /> : null}
		</aside>
	);
}

function ContextShell() {
	const t = useT();
	const pathname = useRouterState({
		select: (state) => state.location.pathname,
	});
	const space = currentSpace(pathname);
	const item = currentItem(pathname);
	const bodyRef = useRef<HTMLDivElement>(null);
	const [prefs, setPrefs] = useState(() => readUiPreferences());

	useEffect(() => {
		bodyRef.current?.scrollTo({ top: 0 });
	}, [pathname]);

	useEffect(() => {
		const refresh = () => setPrefs(readUiPreferences());
		window.addEventListener(UI_PREFS_EVENT, refresh);
		window.addEventListener("storage", refresh);
		return () => {
			window.removeEventListener(UI_PREFS_EVENT, refresh);
			window.removeEventListener("storage", refresh);
		};
	}, []);

	return (
		<div
			className="ctx-shell"
			data-compact={prefs.compact}
			data-reduce-motion={prefs.reduceMotion}
		>
			<a
				href="#ctx-main"
				className="bg-background text-foreground border-border sr-only rounded-md border px-3 py-2 text-[12px] focus:not-sr-only focus:absolute focus:top-2 focus:left-2 focus:z-50"
			>
				{t("common.skipToContent")}
			</a>
			<ContextRail spaceId={space.id} />
			<div className="ctx-workspace">
				<div className="ctx-card">
					<ContextPanel space={space} />
					<section className="ctx-page">
						<div className="ctx-page-bar">
							<nav className="ctx-crumb" aria-label={t("console.breadcrumb")}>
								<Link to={space.items[0].to}>{t(space.labelKey)}</Link>
								<span className="text-border">/</span>
								<Link to={item.to} className="ctx-crumb-current">
									{t(item.labelKey)}
								</Link>
							</nav>
							<div className="ml-auto flex items-center gap-2">
								<DaemonStatus compact />
								<ConsoleUserMenu
									variant="chip"
									active={space.id === "account"}
								/>
							</div>
						</div>
						<nav className="ctx-mobile-nav" aria-label={t("console.navLabel")}>
							{ALL_ITEMS.map((entry) => {
								const Icon = entry.icon;
								const active = isActive(pathname, entry.to);
								return (
									<Link
										key={entry.to}
										to={entry.to}
										className="ctx-nav-row shrink-0 whitespace-nowrap"
										data-active={active}
									>
										<Icon className="size-3.5" />
										{t(entry.labelKey)}
									</Link>
								);
							})}
						</nav>
						<div className="ctx-page-body" ref={bodyRef}>
							<div className="ctx-content" id="ctx-main" tabIndex={-1}>
								<Outlet />
							</div>
						</div>
					</section>
				</div>
			</div>
		</div>
	);
}

function OwnerGate() {
	const queryClient = useQueryClient();
	const owner = useQuery({
		queryKey: ["context", "owner"],
		queryFn: fetchOwnerStatus,
		retry: false,
	});
	const [code, setCode] = useState("");
	const [error, setError] = useState<string | null>(null);
	const [binding, setBinding] = useState(false);

	const submit = async () => {
		if (!code.trim()) return;
		setBinding(true);
		setError(null);
		try {
			const status = await bindOwner(code.trim());
			queryClient.setQueryData<OwnerStatus>(["context", "owner"], status);
			setCode("");
		} catch (cause) {
			setError(cause instanceof Error ? cause.message : String(cause));
		} finally {
			setBinding(false);
		}
	};

	if (owner.isPending) {
		return <div className="ctx-owner-gate">正在校验本机 daemon…</div>;
	}
	if (owner.isError) {
		return (
			<div className="ctx-owner-gate">
				<p>无法连接本机 daemon，请确认 `bun run dev:daemon` 已启动。</p>
				<p className="text-muted-foreground text-[12px]">
					{owner.error instanceof Error
						? owner.error.message
						: String(owner.error)}
				</p>
				<Button size="sm" variant="outline" onClick={() => owner.refetch()}>
					重试
				</Button>
			</div>
		);
	}
	if (!owner.data.bound) {
		return (
			<div className="ctx-owner-gate">
				<h2 className="font-heading text-[16px] font-medium">
					先完成本机 Owner 确认
				</h2>
				<p className="text-muted-foreground text-[12px]">
					人类登录不能替代本机绑定。daemon 启动时会在终端打印一次性确认码（5
					分钟内有效）。
				</p>
				<div className="flex w-full max-w-sm gap-2">
					<input
						className="border-border bg-background h-9 flex-1 rounded-md border px-3 font-mono text-[12px]"
						value={code}
						onChange={(event) => setCode(event.target.value)}
						placeholder="粘贴终端中的确认码"
						autoComplete="off"
					/>
					<Button size="sm" onClick={() => void submit()} disabled={binding}>
						{binding ? "绑定中…" : "确认绑定"}
					</Button>
				</div>
				{error ? <p className="text-destructive text-[12px]">{error}</p> : null}
			</div>
		);
	}
	if (!owner.data.isOwner) {
		return (
			<div className="ctx-owner-gate">
				<p>拒绝访问：当前人类账户不是此 daemon 的 Owner。</p>
			</div>
		);
	}
	return null;
}

function ContextLayout() {
	const owner = useQuery({
		queryKey: ["context", "owner"],
		queryFn: fetchOwnerStatus,
		retry: false,
	});
	if (owner.isPending || owner.isError || !owner.data?.isOwner) {
		return (
			<MockStateProvider>
				<OwnerGate />
			</MockStateProvider>
		);
	}
	return (
		<MockStateProvider>
			<ContextShell />
		</MockStateProvider>
	);
}
