import { cn } from "@open-workbench/ui/lib/utils";

function Skeleton({ className, ...props }: React.ComponentProps<"div">) {
	return (
		<div
			data-slot="skeleton"
			className={cn("bg-muted/70 animate-pulse rounded-xl", className)}
			{...props}
		/>
	);
}

export { Skeleton };
