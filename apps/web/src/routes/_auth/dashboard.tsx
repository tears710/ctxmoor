import { Button } from "@ctxmoor/ui/components/button";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import {
	Activity,
	ArrowUpRight,
	CreditCard,
	Link2Icon,
	ListChecks,
	ShieldCheck,
	Sparkles,
} from "lucide-react";

import { trpc } from "@/utils/trpc";

export const Route = createFileRoute("/_auth/dashboard")({
	component: RouteComponent,
});

const shortcuts = [
	{
		to: "/todos",
		icon: ListChecks,
		title: "Todos",
		description: "Keep the next actions close.",
	},
	{
		to: "/ai",
		icon: Sparkles,
		title: "AI Chat",
		description: "Think out loud with your server.",
	},
	{
		to: "/billing",
		icon: CreditCard,
		title: "Billing",
		description: "Check plans and subscriptions.",
	},
	{
		to: "/settings",
		icon: Link2Icon,
		title: "Connected accounts",
		description: "Manage GitHub and Google links.",
	},
] as const;

function RouteComponent() {
	const { session } = Route.useRouteContext();
	const user = session.data?.user;
	const privateData = useQuery(trpc.privateData.queryOptions());
	const firstName = user?.name?.trim().split(/\s+/)[0] || "there";

	return (
		<div className="mx-auto w-full max-w-5xl px-4 py-10">
			<div className="mb-8 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
				<div>
					<p className="text-muted-foreground text-[10px] font-medium tracking-[0.2em] uppercase">
						Workspace
					</p>
					<h1 className="font-heading mt-2 text-3xl font-semibold tracking-tight">
						Good to see you, {firstName}.
					</h1>
					<p className="text-muted-foreground mt-2 max-w-xl text-sm/relaxed">
						Everything is connected. Pick up a task, open a conversation, or
						check how the services are doing.
					</p>
				</div>
				<Link to="/todos">
					<Button variant="outline" className="gap-2">
						Go to todos
						<ArrowUpRight className="size-3.5" />
					</Button>
				</Link>
			</div>

			<div className="grid gap-4 lg:grid-cols-[1.35fr_0.65fr]">
				<div className="glass-panel hero-ring rounded-3xl p-6">
					<div className="flex items-start justify-between gap-4">
						<div>
							<p className="text-muted-foreground text-[10px] font-medium tracking-[0.18em] uppercase">
								Private API
							</p>
							<h2 className="font-heading mt-1.5 text-lg font-medium">
								Session verified
							</h2>
						</div>
						<span className="flex items-center gap-1.5 rounded-full border border-emerald-400/20 bg-emerald-400/10 px-2.5 py-1 text-[10px] font-medium text-emerald-600 dark:text-emerald-300">
							<Activity className="size-3" />
							Live
						</span>
					</div>

					<div className="border-border/50 bg-background/30 mt-6 rounded-2xl border p-4 backdrop-blur-md">
						<p className="text-muted-foreground text-[10px] tracking-[0.16em] uppercase">
							Server response
						</p>
						<p className="text-foreground/90 mt-2 font-mono text-sm">
							{privateData.isLoading
								? "Requesting private data…"
								: (privateData.data?.message ?? "No response")}
						</p>
					</div>

					<div className="mt-4 grid gap-2 sm:grid-cols-2">
						<InfoRow label="Auth" value="Better Auth session" />
						<InfoRow label="Transport" value="tRPC + React Query" />
						<InfoRow label="Database" value="Drizzle ORM" />
						<InfoRow label="Payments" value="Polar ready" />
					</div>
				</div>

				<div className="glass-panel flex flex-col rounded-3xl p-6">
					<div className="accent-gradient grid size-12 place-items-center rounded-2xl text-lg font-semibold text-white shadow-xl">
						{user?.name?.trim().charAt(0).toUpperCase() || "U"}
					</div>
					<div className="mt-4 min-w-0">
						<h2 className="font-heading truncate text-base font-medium">
							{user?.name ?? "Workbench user"}
						</h2>
						<p className="text-muted-foreground mt-1 truncate text-xs">
							{user?.email ?? "No email on session"}
						</p>
					</div>
					<div className="border-border/50 bg-card/30 text-muted-foreground mt-4 flex items-center gap-2 rounded-xl border px-3 py-2 text-xs">
						<ShieldCheck className="size-3.5 text-emerald-400" />
						Active session
					</div>
					<Link to="/settings" className="mt-auto pt-4">
						<Button variant="outline" className="w-full justify-between">
							Manage sign-in methods
							<ArrowUpRight className="size-3.5" />
						</Button>
					</Link>
				</div>
			</div>

			<div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
				{shortcuts.map(({ to, icon: Icon, title, description }) => (
					<Link
						key={to}
						to={to}
						className="glass-panel group rounded-2xl p-4 transition-[transform,border-color,box-shadow] duration-300 hover:-translate-y-0.5 hover:border-white/20"
					>
						<div className="flex items-center justify-between">
							<div className="border-border/60 bg-card/40 text-primary grid size-9 place-items-center rounded-xl border">
								<Icon className="size-4" />
							</div>
							<ArrowUpRight className="text-muted-foreground group-hover:text-foreground size-3.5 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
						</div>
						<p className="font-heading mt-3 text-sm font-medium">{title}</p>
						<p className="text-muted-foreground mt-1 text-[11px]">
							{description}
						</p>
					</Link>
				))}
			</div>
		</div>
	);
}

function InfoRow({ label, value }: { label: string; value: string }) {
	return (
		<div className="border-border/40 bg-card/25 rounded-xl border px-3 py-2.5">
			<p className="text-muted-foreground text-[10px] tracking-[0.12em] uppercase">
				{label}
			</p>
			<p className="mt-1 truncate text-xs font-medium">{value}</p>
		</div>
	);
}
