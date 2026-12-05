import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
export function AccountNav() {
	return (
		<nav className="ctx-inline" aria-label="个人中心">
			<Link to="/context/account/profile">个人资料</Link>
			<Link to="/context/account/security">安全与会话</Link>
			<Link to="/context/account/tokens">个人 MCP 令牌</Link>
			<Link to="/context/account/appearance">外观</Link>
		</nav>
	);
}
export function AccountSection({ children }: { children: ReactNode }) {
	return (
		<div className="ctx-stack">
			<AccountNav />
			{children}
		</div>
	);
}
export function authSuccess<T extends { error?: { message?: string } | null }>(
	result: T,
): T {
	if (result.error) throw new Error(result.error.message ?? "账户操作失败");
	return result;
}
