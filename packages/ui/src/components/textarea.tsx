import { cn } from "@open-workbench/ui/lib/utils";
import type * as React from "react";

function Textarea({ className, ...props }: React.ComponentProps<"textarea">) {
	return (
		<textarea
			data-slot="textarea"
			className={cn(
				"border-border/70 bg-card/35 placeholder:text-muted-foreground/70 hover:border-border focus-visible:border-primary/60 focus-visible:bg-card/55 focus-visible:ring-primary/20 disabled:bg-input/40 aria-invalid:border-destructive aria-invalid:ring-destructive/20 dark:aria-invalid:border-destructive/50 dark:aria-invalid:ring-destructive/30 flex field-sizing-content min-h-16 w-full resize-none rounded-xl border px-3 py-2.5 text-sm shadow-[inset_0_1px_0_rgb(255_255_255/0.04)] backdrop-blur-md transition-[border-color,box-shadow,background-color] outline-none focus-visible:ring-2 disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:ring-2 dark:bg-white/[0.04] dark:disabled:bg-white/[0.06]",
				className,
			)}
			{...props}
		/>
	);
}

export { Textarea };
