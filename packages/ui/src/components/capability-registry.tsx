import {
	StatusPill,
	type StatusTone,
} from "@ctxmoor/ui/components/status-pill";
import { cn } from "@ctxmoor/ui/lib/utils";
import { KeyRound, Server, Zap } from "lucide-react";
import * as React from "react";

export type CapabilityKind = "skill" | "mcp" | "credential";

export interface CapabilityRegistryItem {
	id: string;
	kind: CapabilityKind;
	name: string;
	/** Source · last used, shown under the name. */
	subtitle?: string;
	/** Version, transport or handle summary for the second column. */
	version?: string;
	/** Agent initials reusing this capability. */
	agents?: string[];
	/** Space-separated scope summary. */
	scopeLabel?: string;
	statusTone: StatusTone;
	statusLabel: string;
}

interface KindMeta {
	label: string;
	icon: React.ComponentType<{ className?: string }>;
	columns: [string, string, string, string, string];
}

const KIND_META: Record<CapabilityKind, KindMeta> = {
	skill: {
		label: "Skills",
		icon: Zap,
		columns: ["能力", "版本", "Agent", "数据范围", "状态"],
	},
	mcp: {
		label: "MCP 服务",
		icon: Server,
		columns: ["MCP 服务", "传输", "工具", "授权 Agent", "状态"],
	},
	credential: {
		label: "本地凭据",
		icon: KeyRound,
		columns: ["凭据", "来源", "Scope", "使用 Agent", "状态"],
	},
};

const KIND_ORDER: CapabilityKind[] = ["skill", "mcp", "credential"];

const KIND_TILE: Record<CapabilityKind, string> = {
	skill:
		"border-violet-400/25 bg-violet-400/10 text-violet-600 dark:text-violet-300",
	mcp: "border-cyan-400/25 bg-cyan-400/10 text-cyan-600 dark:text-cyan-300",
	credential:
		"border-amber-400/25 bg-amber-400/10 text-amber-600 dark:text-amber-300",
};

const AGENT_TONE = [
	"bg-indigo-400/20 text-indigo-600 dark:text-indigo-300",
	"bg-amber-400/20 text-amber-600 dark:text-amber-300",
	"bg-cyan-400/20 text-cyan-600 dark:text-cyan-300",
	"bg-emerald-400/20 text-emerald-600 dark:text-emerald-300",
];

const GRID =
	"grid-cols-[minmax(0,2.1fr)_0.6fr_0.8fr_1.3fr_auto] items-center gap-3";

export interface CapabilityRegistryProps {
	items: CapabilityRegistryItem[];
	selectedId?: string;
	onSelect?: (id: string) => void;
	className?: string;
	emptyLabel?: string;
}

function AgentStack({ agents }: { agents?: string[] }) {
	if (!agents?.length) {
		return <span className="text-muted-foreground text-xs">—</span>;
	}
	return (
		<span className="flex items-center">
			{agents.map((agent, index) => (
				<span
					key={agent}
					title={agent}
					className={cn(
						"border-background -ml-1 flex size-5 items-center justify-center rounded-full border-2 text-[9px] font-semibold first:ml-0",
						AGENT_TONE[index % AGENT_TONE.length],
					)}
				>
					{agent}
				</span>
			))}
		</span>
	);
}

function CapabilityRegistry({
	items,
	selectedId,
	onSelect,
	className,
	emptyLabel = "暂无已注册能力",
}: CapabilityRegistryProps) {
	const presentKinds = React.useMemo(
		() => KIND_ORDER.filter((kind) => items.some((item) => item.kind === kind)),
		[items],
	);
	const selectedKind = items.find((item) => item.id === selectedId)?.kind;
	const [activeKind, setActiveKind] = React.useState<CapabilityKind>(
		selectedKind ?? presentKinds[0] ?? "skill",
	);

	React.useEffect(() => {
		if (selectedKind) {
			setActiveKind(selectedKind);
		}
	}, [selectedKind]);

	const activeItems = items.filter((item) => item.kind === activeKind);
	const meta = KIND_META[activeKind];
	const ActiveIcon = meta.icon;

	if (items.length === 0) {
		return (
			<div
				className={cn(
					"border-border/50 bg-card/20 rounded-xl border border-dashed p-6 text-center",
					className,
				)}
			>
				<p className="text-muted-foreground text-xs">{emptyLabel}</p>
			</div>
		);
	}

	return (
		<div data-slot="capability-registry" className={cn("space-y-3", className)}>
			<div
				role="tablist"
				aria-label="能力类型"
				className="border-border/50 bg-background/25 flex items-center gap-1 overflow-x-auto rounded-lg border p-1"
			>
				{KIND_ORDER.map((kind) => {
					const Icon = KIND_META[kind].icon;
					const count = items.filter((item) => item.kind === kind).length;
					const active = kind === activeKind;
					return (
						<button
							key={kind}
							type="button"
							role="tab"
							aria-selected={active}
							disabled={count === 0}
							onClick={() => setActiveKind(kind)}
							className={cn(
								"flex flex-1 items-center justify-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors",
								active
									? "bg-foreground/8 text-foreground shadow-[inset_0_1px_0_rgb(255_255_255/0.08)]"
									: "text-muted-foreground hover:bg-foreground/5 hover:text-foreground",
								count === 0 && "pointer-events-none opacity-40",
							)}
						>
							<Icon className="size-3.5" />
							{KIND_META[kind].label}
							<span className="text-muted-foreground font-mono text-[10px]">
								{count}
							</span>
						</button>
					);
				})}
			</div>

			<div className="overflow-x-auto">
				<div className="min-w-[560px]">
					<div
						className={cn(
							"text-muted-foreground border-border/40 grid border-b px-2 pb-2 text-[10px] font-medium tracking-[0.08em] uppercase",
							GRID,
						)}
					>
						{meta.columns.map((column) => (
							<span key={column}>{column}</span>
						))}
					</div>
					<div className="divide-border/30 divide-y">
						{activeItems.map((item) => {
							const selected = item.id === selectedId;
							return (
								<button
									key={item.id}
									type="button"
									onClick={() => onSelect?.(item.id)}
									aria-pressed={selected}
									className={cn(
										"group/row grid w-full px-2 py-2.5 text-left transition-colors",
										GRID,
										selected
											? "bg-primary/8 ring-primary/25 rounded-lg ring-1"
											: "hover:bg-foreground/4",
									)}
								>
									<span className="flex min-w-0 items-center gap-2.5">
										<span
											className={cn(
												"grid size-8 shrink-0 place-items-center rounded-lg border",
												KIND_TILE[item.kind],
											)}
										>
											<ActiveIcon className="size-3.5" />
										</span>
										<span className="min-w-0">
											<span className="text-foreground/90 block truncate text-xs font-medium">
												{item.name}
											</span>
											{item.subtitle ? (
												<span className="text-muted-foreground block truncate text-[10.5px]">
													{item.subtitle}
												</span>
											) : null}
										</span>
									</span>
									<span className="text-muted-foreground truncate font-mono text-[11px]">
										{item.version ?? "—"}
									</span>
									<AgentStack agents={item.agents} />
									<span className="text-muted-foreground truncate font-mono text-[10.5px]">
										{item.scopeLabel ?? "—"}
									</span>
									<StatusPill tone={item.statusTone}>
										{item.statusLabel}
									</StatusPill>
								</button>
							);
						})}
					</div>
				</div>
			</div>
		</div>
	);
}

export { CapabilityRegistry, KIND_META };
