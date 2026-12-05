import { useQueryClient } from "@tanstack/react-query";
import {
	createFileRoute,
	Link,
	Outlet,
	redirect,
	useRouterState,
} from "@tanstack/react-router";
import {
	BookOpen,
	Boxes,
	CircleDot,
	Command,
	Fingerprint,
	Home,
	Layers,
	Search,
	ShieldCheck,
	Users,
} from "lucide-react";
import { useState } from "react";
import { clearContext, useRpc } from "@/features/context/api";
import { Notice, QueryState } from "@/features/context/ui";
import { authClient } from "@/lib/auth-client";
import { safeNext } from "@/utils/safe-next";
import "@/features/context/context-shell.css";

export const Route = createFileRoute("/context")({
	beforeLoad: async ({ location }) => {
		const session = await authClient.getSession();
		if (!session.data)
			throw redirect({
				to: "/login",
				search: {
					next: safeNext(location.href, window.location.origin) ?? "/context",
				},
			});
		return { session: session.data };
	},
	component: ContextLayout,
});
const navigation = [
	{ to: "/context", label: "驾驶舱", icon: Home },
	{ to: "/context/onboarding", label: "首次激活", icon: CircleDot },
	{ to: "/context/capabilities", label: "能力与授权", icon: Boxes },
	{ to: "/context/agents", label: "Agent 客户端", icon: Users },
	{ to: "/context/packs", label: "Context Pack", icon: Layers },
	{ to: "/context/audit", label: "审计与回放", icon: Search },
] as const;
const future = [
	"sources",
	"persona",
	"memory",
	"twins",
	"ontology",
	"governance",
] as const;
const futureNames = [
	"数据来源",
	"人设",
	"记忆",
	"数字分身",
	"业务本体",
	"治理",
];
function ContextLayout() {
	const { data: session } = authClient.useSession();
	const owner = useRpc("owner.status", undefined);
	const pathname = useRouterState({
		select: (state) => state.location.pathname,
	});
	const client = useQueryClient();
	const [signingOut, setSigningOut] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const personal =
		pathname.startsWith("/context/account/") && !pathname.endsWith("/tokens");
	const onboarding = pathname.endsWith("/onboarding");
	async function signOut() {
		setSigningOut(true);
		setError(null);
		try {
			const result = await authClient.signOut();
			if (result.error) throw new Error(result.error.message ?? "退出失败");
			await clearContext(client);
			window.location.replace("/login");
		} catch (cause) {
			setError(
				cause instanceof Error ? cause.message : "令牌回收失败，尚未退出",
			);
		} finally {
			setSigningOut(false);
		}
	}
	return (
		<div className="ctx-shell">
			<aside className="ctx-rail" aria-label="工作区快捷导航">
				<Link to="/context" className="ctx-brand" aria-label="ctxmoor 控制台">
					c
				</Link>
				<Link to="/context" className="ctx-rail-link" aria-label="控制台">
					<Command size={18} />
				</Link>
				<Link to="/context/audit" className="ctx-rail-link" aria-label="审计">
					<ShieldCheck size={18} />
				</Link>
				<Link
					to="/context/account/profile"
					className="ctx-rail-link"
					aria-label="个人中心"
				>
					<Fingerprint size={18} />
				</Link>
			</aside>
			<div className="ctx-workspace">
				<aside className="ctx-sidebar">
					<h2>
						ctxmoor <span className="ctx-muted">/ Context</span>
					</h2>
					<div className="ctx-nav-label">工作台</div>
					<nav className="ctx-nav" aria-label="Context 主导航">
						{navigation.map(({ to, label, icon: Icon }) => (
							<Link
								key={to}
								to={to}
								activeOptions={{ exact: to === "/context" }}
							>
								<Icon size={15} />
								{label}
							</Link>
						))}
					</nav>
					<div className="ctx-nav-label">后续里程碑</div>
					<nav className="ctx-nav ctx-future" aria-label="后续功能导航">
						{future.map((name, index) => (
							<Link key={name} to="/context/$future" params={{ future: name }}>
								<BookOpen size={14} />
								{futureNames[index]}
							</Link>
						))}
					</nav>
					<details className="ctx-user">
						<summary>
							{session?.user.image ? (
								<img className="ctx-avatar" src={session.user.image} alt="" />
							) : (
								<span className="ctx-avatar">
									{session?.user.name.charAt(0) ?? "U"}
								</span>
							)}
							<div>
								<strong>{session?.user.name ?? "个人中心"}</strong>
								<p className="ctx-muted">账户与偏好</p>
							</div>
						</summary>
						<nav className="ctx-user-menu" aria-label="用户菜单">
							<Link to="/context/account/profile">个人资料</Link>
							<Link to="/context/account/security">安全与会话</Link>
							<Link to="/context/account/tokens">个人 MCP 令牌</Link>
							<Link to="/context/account/appearance">外观</Link>
							<button
								type="button"
								disabled={signingOut}
								onClick={() => void signOut()}
							>
								{signingOut ? "回收令牌并退出…" : "回收令牌并退出"}
							</button>
						</nav>
					</details>
				</aside>
				<main className="ctx-main">
					<div className="ctx-topbar">
						<span>个人 Context 工作区</span>
						<span>
							<i className="ctx-dot" data-online={owner.isSuccess} />
							daemon{" "}
							{owner.isPending
								? "连接中"
								: owner.isError
									? "不可达 / 验证失败"
									: owner.data?.isOwner
										? "已连接 · Owner"
										: owner.data?.bound
											? "已连接 · 非 Owner"
											: "已连接 · 待绑定"}
						</span>
					</div>
					{error && <Notice danger>未完成退出：{error}</Notice>}
					{personal ? (
						<Outlet />
					) : (
						<QueryState pending={owner.isPending} error={owner.error}>
							{owner.data?.bound && !owner.data.isOwner ? (
								<div className="ctx-page">
									<Notice danger>
										拒绝访问：当前人类账户不是此 daemon 的
										Owner。未读取控制台数据。
									</Notice>
								</div>
							) : !owner.data?.bound && !onboarding ? (
								<div className="ctx-page">
									<Notice>
										先完成本机 Owner 确认。人类登录不能替代本机绑定。
									</Notice>
									<Link to="/context/onboarding">进入首次激活 →</Link>
								</div>
							) : (
								<Outlet />
							)}
						</QueryState>
					)}
				</main>
			</div>
		</div>
	);
}
