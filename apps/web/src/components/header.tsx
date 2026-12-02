import { Link } from "@tanstack/react-router";
import { Command, ExternalLink } from "lucide-react";

import { ModeToggle } from "./mode-toggle";
import UserMenu from "./user-menu";

export default function Header() {
	const links = [
		{ to: "/", label: "Home" },
		{ to: "/dashboard", label: "Dashboard" },
		{ to: "/todos", label: "Todos" },
		{ to: "/ai", label: "AI Chat" },
		{ to: "/billing", label: "Billing" },
	] as const;

	return (
		<header className="px-3 pt-3 pb-1 sm:px-5">
			<div className="glass-nav mx-auto flex w-full max-w-6xl flex-col gap-2 rounded-2xl px-3 py-2.5 sm:flex-row sm:items-center sm:gap-3">
				<div className="flex items-center justify-between gap-3">
					<Link to="/" className="group flex items-center gap-2.5">
						<span className="accent-gradient grid size-8 place-items-center rounded-xl text-white shadow-lg">
							<Command className="size-4" />
						</span>
						<span className="font-heading text-[15px] font-semibold tracking-tight">
							open<span className="text-muted-foreground">/</span>workbench
						</span>
					</Link>

					<div className="flex items-center gap-2 sm:hidden">
						<ModeToggle />
						<UserMenu />
					</div>
				</div>

				<nav className="border-border/50 bg-card/25 order-last flex w-full items-center gap-0.5 overflow-x-auto rounded-full border p-1 backdrop-blur-md sm:order-none sm:ml-4 sm:w-auto">
					{links.map(({ to, label }) => (
						<Link
							key={to}
							to={to}
							activeOptions={{ exact: to === "/" }}
							className="text-muted-foreground hover:bg-card/50 hover:text-foreground data-[status=active]:bg-card/80 data-[status=active]:text-foreground shrink-0 rounded-full px-3 py-1.5 text-xs font-medium transition-colors data-[status=active]:shadow-[inset_0_1px_0_rgb(255_255_255/0.08)]"
						>
							{label}
						</Link>
					))}
					<a
						href="/workbench"
						className="text-muted-foreground hover:bg-card/50 hover:text-foreground flex shrink-0 items-center gap-1 rounded-full px-3 py-1.5 text-xs font-medium transition-colors"
					>
						工作台
						<ExternalLink className="size-3" />
					</a>
				</nav>

				<div className="hidden items-center gap-2 sm:ml-auto sm:flex">
					<ModeToggle />
					<UserMenu />
				</div>
			</div>
		</header>
	);
}
