import { cn } from "@ctxmoor/ui/lib/utils";
import { cva, type VariantProps } from "class-variance-authority";
import type * as React from "react";

const statusPillVariants = cva(
	"inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[10.5px] leading-none font-medium whitespace-nowrap",
	{
		variants: {
			tone: {
				healthy:
					"border-emerald-400/25 bg-emerald-400/10 text-emerald-700 dark:text-emerald-300",
				syncing:
					"border-cyan-400/25 bg-cyan-400/10 text-cyan-700 dark:text-cyan-300",
				attention:
					"border-amber-400/25 bg-amber-400/10 text-amber-700 dark:text-amber-300",
				risk: "border-rose-400/25 bg-rose-400/10 text-rose-700 dark:text-rose-300",
				neutral: "border-border/60 bg-foreground/5 text-muted-foreground",
				violet:
					"border-violet-400/25 bg-violet-400/10 text-violet-700 dark:text-violet-300",
			},
		},
		defaultVariants: {
			tone: "neutral",
		},
	},
);

export type StatusTone = NonNullable<
	VariantProps<typeof statusPillVariants>["tone"]
>;

const dotByTone: Record<StatusTone, string> = {
	healthy: "bg-emerald-400",
	syncing: "bg-cyan-400",
	attention: "bg-amber-400",
	risk: "bg-rose-400",
	neutral: "bg-muted-foreground/70",
	violet: "bg-violet-400",
};

function StatusPill({
	tone,
	dot = true,
	className,
	children,
	...props
}: React.ComponentProps<"span"> &
	VariantProps<typeof statusPillVariants> & { dot?: boolean }) {
	const resolvedTone: StatusTone = tone ?? "neutral";
	return (
		<span
			data-slot="status-pill"
			className={cn(statusPillVariants({ tone: resolvedTone }), className)}
			{...props}
		>
			{dot ? (
				<span
					aria-hidden="true"
					className={cn(
						"size-1.5 shrink-0 rounded-full",
						dotByTone[resolvedTone],
					)}
				/>
			) : null}
			{children}
		</span>
	);
}

export { StatusPill, statusPillVariants };
