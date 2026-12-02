import { Button } from "@open-workbench/ui/components/button";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import {
	ArrowRight,
	CreditCard,
	Database,
	ShieldCheck,
	Sparkles,
	Terminal,
} from "lucide-react";

import { trpc } from "@/utils/trpc";

export const Route = createFileRoute("/")({
	component: HomeComponent,
});

const stack = [
	{ label: "Better Auth", tone: "bg-indigo-400" },
	{ label: "tRPC", tone: "bg-cyan-400" },
	{ label: "Drizzle", tone: "bg-emerald-400" },
	{ label: "Polar", tone: "bg-violet-400" },
];

const features = [
	{
		icon: ShieldCheck,
		title: "Auth that fits",
		description:
			"Email, GitHub and Google sign-in share one session model, with connected-account controls built in.",
	},
	{
		icon: Sparkles,
		title: "AI-native surface",
		description:
			"A streaming chat workspace wired to your server, ready for tools, prompts and model experiments.",
	},
	{
		icon: CreditCard,
		title: "Billing in one click",
		description:
			"Polar checkout and customer portal are already connected to the same auth identity.",
	},
];

function HomeComponent() {
	const healthCheck = useQuery(trpc.healthCheck.queryOptions());

	return (
		<div className="mx-auto w-full max-w-6xl px-4 py-10 sm:py-16">
			<section className="grid items-center gap-8 lg:grid-cols-[1.08fr_0.92fr] lg:gap-12">
				<div className="space-y-7">
					<div className="border-border/60 bg-card/40 text-muted-foreground inline-flex items-center gap-2 rounded-full border px-3 py-1.5 text-[11px] font-medium tracking-[0.14em] uppercase backdrop-blur-xl">
						<span className="relative flex size-2">
							<span className="absolute inline-flex size-full animate-ping rounded-full bg-emerald-400/60" />
							<span className="relative inline-flex size-2 rounded-full bg-emerald-400" />
						</span>
						Open source · production ready
					</div>

					<div className="space-y-5">
						<h1 className="font-heading text-4xl leading-[1.04] font-semibold tracking-[-0.03em] text-balance sm:text-5xl lg:text-6xl">
							Ship your next idea from{" "}
							<span className="text-aurora">one open workbench.</span>
						</h1>
						<p className="text-muted-foreground max-w-xl text-sm/relaxed sm:text-base/relaxed">
							A full-stack starter that already speaks auth, APIs, billing and
							AI. Keep the pieces you like, replace the rest, and stay in flow.
						</p>
					</div>

					<div className="flex flex-wrap items-center gap-3">
						<Link to="/dashboard">
							<Button size="lg" className="group">
								Open dashboard
								<ArrowRight className="size-4 transition-transform group-hover:translate-x-0.5" />
							</Button>
						</Link>
						<Link to="/ai">
							<Button size="lg" variant="outline">
								<Sparkles />
								Try AI chat
							</Button>
						</Link>
					</div>

					<div className="flex flex-wrap items-center gap-2 pt-1">
						{stack.map((item) => (
							<span
								key={item.label}
								className="border-border/50 bg-card/30 text-muted-foreground inline-flex items-center gap-2 rounded-full border px-2.5 py-1 text-[11px] backdrop-blur-md"
							>
								<span className={`size-1.5 rounded-full ${item.tone}`} />
								{item.label}
							</span>
						))}
					</div>
				</div>

				<div className="glass-panel hero-ring relative rounded-3xl p-1.5">
					<div className="border-border/40 bg-background/35 rounded-[calc(var(--radius-3xl)-0.375rem)] border p-5 backdrop-blur-xl sm:p-6">
						<div className="mb-5 flex items-start justify-between gap-4">
							<div>
								<p className="text-muted-foreground text-[10px] font-medium tracking-[0.18em] uppercase">
									Live workspace
								</p>
								<h2 className="font-heading mt-1 text-lg font-medium">
									System overview
								</h2>
							</div>
							<span className="flex items-center gap-1.5 rounded-full border border-emerald-400/20 bg-emerald-400/10 px-2.5 py-1 text-[10px] font-medium text-emerald-600 dark:text-emerald-300">
								<span className="size-1.5 rounded-full bg-emerald-400" />
								Online
							</span>
						</div>

						<div className="space-y-2">
							<StatusRow
								icon={Database}
								label="API health"
								value={
									healthCheck.isLoading
										? "Checking…"
										: healthCheck.data
											? "Connected"
											: "Offline"
								}
								ok={Boolean(healthCheck.data)}
							/>
							<StatusRow
								icon={ShieldCheck}
								label="Auth providers"
								value="Email · GitHub · Google"
								ok
							/>
							<StatusRow
								icon={CreditCard}
								label="Billing"
								value="Polar checkout"
								ok
							/>
						</div>

						<div className="border-border/50 text-muted-foreground mt-5 rounded-xl border bg-black/20 p-3.5 font-mono text-[11px] leading-relaxed dark:bg-black/30">
							<div className="mb-2 flex items-center gap-1.5">
								<span className="size-2 rounded-full bg-red-400/70" />
								<span className="size-2 rounded-full bg-amber-400/70" />
								<span className="size-2 rounded-full bg-emerald-400/70" />
								<span className="ml-auto flex items-center gap-1 text-[10px]">
									<Terminal className="size-3" />
									terminal
								</span>
							</div>
							<p>
								<span className="text-cyan-400">➜</span> bun run dev
							</p>
							<p className="text-foreground/80">
								auth:3003 <span className="text-muted-foreground">·</span>{" "}
								web:3001 <span className="text-muted-foreground">·</span>{" "}
								api:3000
							</p>
							<p className="text-emerald-400">ready in 412ms</p>
						</div>
					</div>
				</div>
			</section>

			<section className="mt-16 grid gap-4 sm:grid-cols-3">
				{features.map(({ icon: Icon, title, description }) => (
					<div
						key={title}
						className="glass-panel group rounded-2xl p-5 transition-transform duration-300 hover:-translate-y-0.5"
					>
						<div className="border-border/60 bg-card/50 text-primary mb-4 grid size-10 place-items-center rounded-xl border shadow-[inset_0_1px_0_rgb(255_255_255/0.08)]">
							<Icon className="size-4" />
						</div>
						<h3 className="font-heading text-sm font-medium">{title}</h3>
						<p className="text-muted-foreground mt-2 text-xs/relaxed">
							{description}
						</p>
					</div>
				))}
			</section>
		</div>
	);
}

function StatusRow({
	icon: Icon,
	label,
	value,
	ok,
}: {
	icon: typeof Database;
	label: string;
	value: string;
	ok: boolean;
}) {
	return (
		<div className="border-border/40 bg-card/25 flex items-center gap-3 rounded-xl border px-3 py-2.5 backdrop-blur-md">
			<div className="border-border/50 bg-background/30 text-muted-foreground grid size-7 place-items-center rounded-lg border">
				<Icon className="size-3.5" />
			</div>
			<p className="text-muted-foreground text-xs">{label}</p>
			<p className="text-foreground/90 ml-auto text-right text-[11px] font-medium">
				{value}
			</p>
			<span
				className={`size-1.5 rounded-full ${ok ? "bg-emerald-400" : "bg-amber-400"}`}
			/>
		</div>
	);
}
