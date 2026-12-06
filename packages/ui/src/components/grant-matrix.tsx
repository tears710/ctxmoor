import { cn } from "@ctxmoor/ui/lib/utils";

export type GrantModeView = "allow" | "readonly" | "draft" | "deny";

export interface GrantMatrixAgent {
	id: string;
	name: string;
	/** One-character avatar label. */
	initial?: string;
}

export interface GrantMatrixCapability {
	id: string;
	name: string;
	kindLabel?: string;
}

export interface GrantMatrixCell {
	agentId: string;
	capabilityId: string;
	mode: GrantModeView;
	scopes?: string[];
}

export interface GrantMatrixProps {
	agents: GrantMatrixAgent[];
	capabilities: GrantMatrixCapability[];
	cells: GrantMatrixCell[];
	onCellClick?: (
		agent: GrantMatrixAgent,
		capability: GrantMatrixCapability,
		mode: GrantModeView,
	) => void;
	className?: string;
	emptyLabel?: string;
}

const MODE_META: Record<
	GrantModeView,
	{ label: string; className: string; dot: string }
> = {
	allow: {
		label: "允许",
		className:
			"border-emerald-400/30 bg-emerald-400/12 text-emerald-700 dark:text-emerald-300",
		dot: "bg-emerald-400",
	},
	readonly: {
		label: "只读",
		className:
			"border-cyan-400/30 bg-cyan-400/12 text-cyan-700 dark:text-cyan-300",
		dot: "bg-cyan-400",
	},
	draft: {
		label: "草稿",
		className:
			"border-amber-400/30 bg-amber-400/12 text-amber-700 dark:text-amber-300",
		dot: "bg-amber-400",
	},
	deny: {
		label: "未授权",
		className:
			"border-rose-400/25 bg-rose-400/8 text-rose-700 dark:text-rose-300",
		dot: "bg-rose-400/70",
	},
};

const MODE_ORDER: GrantModeView[] = ["allow", "readonly", "draft", "deny"];

export function GrantModeLegend({ className }: { className?: string }) {
	return (
		<div
			className={cn(
				"text-muted-foreground flex flex-wrap items-center gap-3 text-[10.5px]",
				className,
			)}
		>
			{MODE_ORDER.map((mode) => (
				<span key={mode} className="inline-flex items-center gap-1.5">
					<span
						aria-hidden="true"
						className={cn("size-1.5 rounded-full", MODE_META[mode].dot)}
					/>
					{MODE_META[mode].label}
				</span>
			))}
		</div>
	);
}

function GrantMatrix({
	agents,
	capabilities,
	cells,
	onCellClick,
	className,
	emptyLabel = "还没有授权记录。默认拒绝，按任务逐项放开。",
}: GrantMatrixProps) {
	if (agents.length === 0 || capabilities.length === 0) {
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

	const cellMap = new Map(
		cells.map((cell) => [`${cell.agentId}::${cell.capabilityId}`, cell]),
	);

	return (
		<div data-slot="grant-matrix" className={cn("space-y-2.5", className)}>
			<div className="overflow-x-auto">
				<table className="w-full min-w-[520px] border-separate border-spacing-0">
					<thead>
						<tr>
							<th className="text-muted-foreground border-border/40 sticky left-0 border-b pr-3 pb-2 text-left text-[10px] font-medium tracking-[0.08em] uppercase">
								Agent
							</th>
							{capabilities.map((capability) => (
								<th
									key={capability.id}
									scope="col"
									className="border-border/40 border-b px-2 pb-2 text-center align-bottom"
								>
									<span className="text-foreground/80 block text-[11px] leading-tight font-medium">
										{capability.name}
									</span>
									{capability.kindLabel ? (
										<span className="text-muted-foreground block text-[10px] font-normal">
											{capability.kindLabel}
										</span>
									) : null}
								</th>
							))}
						</tr>
					</thead>
					<tbody>
						{agents.map((agent) => (
							<tr key={agent.id} className="group/agent">
								<td className="border-border/30 sticky left-0 border-b py-2 pr-3">
									<span className="flex items-center gap-2 whitespace-nowrap">
										<span className="bg-foreground/10 text-foreground/80 grid size-6 place-items-center rounded-full text-[10px] font-semibold">
											{agent.initial ?? agent.name.slice(0, 1)}
										</span>
										<span className="text-xs font-medium">{agent.name}</span>
									</span>
								</td>
								{capabilities.map((capability) => {
									const cell = cellMap.get(`${agent.id}::${capability.id}`);
									const mode = cell?.mode ?? "deny";
									const meta = MODE_META[mode];
									const label = `${agent.name} × ${capability.name}：${meta.label}${cell?.scopes?.length ? `（${cell.scopes.join("、")}）` : ""}`;
									return (
										<td
											key={capability.id}
											className="border-border/30 border-b px-1 py-2 text-center"
										>
											<button
												type="button"
												aria-label={label}
												title={label}
												disabled={!onCellClick}
												onClick={() => onCellClick?.(agent, capability, mode)}
												className={cn(
													"inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[10.5px] font-medium whitespace-nowrap transition-colors",
													meta.className,
													onCellClick &&
														"focus-visible:ring-ring/50 hover:brightness-110 focus-visible:ring-2 focus-visible:outline-none",
													!onCellClick && "cursor-default",
												)}
											>
												<span
													aria-hidden="true"
													className={cn("size-1.5 rounded-full", meta.dot)}
												/>
												{meta.label}
											</button>
										</td>
									);
								})}
							</tr>
						))}
					</tbody>
				</table>
			</div>
			<GrantModeLegend />
		</div>
	);
}

export { GrantMatrix, MODE_META };
