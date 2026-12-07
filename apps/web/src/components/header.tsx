import { Link } from "@tanstack/react-router";
import { Network } from "lucide-react";
import { useT } from "@/lib/i18n";
import { LanguageToggle } from "./language-toggle";
import { ModeToggle } from "./mode-toggle";
import UserMenu from "./user-menu";

export default function Header() {
	const t = useT();
	const links = [
		{ to: "/", label: t("nav.home") },
		{ to: "/context", label: t("nav.console") },
		{ to: "/context/ontology", label: t("nav.ontology") },
		{ to: "/context/audit", label: t("nav.audit") },
	] as const;

	return (
		<header className="px-3 pt-3 pb-1 sm:px-5">
			<div className="glass-nav mx-auto flex w-full max-w-6xl flex-col gap-2 rounded-2xl px-3 py-2.5 sm:flex-row sm:items-center sm:gap-3">
				<div className="flex items-center justify-between gap-3">
					<Link to="/" className="group flex items-center gap-2.5">
						<span className="accent-gradient grid size-8 place-items-center rounded-xl text-white shadow-lg">
							<Network className="size-4" />
						</span>
						<span className="font-heading text-[15px] font-semibold tracking-tight">
							ctx<span className="text-muted-foreground">moor</span>
						</span>
					</Link>

					<div className="flex items-center gap-2 sm:hidden">
						<LanguageToggle />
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
				</nav>

				<div className="hidden items-center gap-2 sm:ml-auto sm:flex">
					<LanguageToggle />
					<ModeToggle />
					<UserMenu />
				</div>
			</div>
		</header>
	);
}
