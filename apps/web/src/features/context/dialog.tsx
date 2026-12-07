import { Button } from "@ctxmoor/ui/components/button";
import { X } from "lucide-react";
import type * as React from "react";
import { useEffect } from "react";

import { useT } from "@/lib/i18n";

export function Modal({
	open,
	onClose,
	title,
	description,
	children,
	footer,
	wide,
}: {
	open: boolean;
	onClose: () => void;
	title: React.ReactNode;
	description?: React.ReactNode;
	children: React.ReactNode;
	footer?: React.ReactNode;
	wide?: boolean;
}) {
	const t = useT();
	useEffect(() => {
		if (!open) {
			return;
		}
		const onKey = (event: KeyboardEvent) => {
			if (event.key === "Escape") {
				onClose();
			}
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, [open, onClose]);

	if (!open) {
		return null;
	}

	return (
		<div className="bg-background/70 fixed inset-0 z-50 grid place-items-center overflow-y-auto p-4 backdrop-blur-sm">
			<div
				role="dialog"
				aria-modal="true"
				className={
					wide
						? "glass-panel w-full max-w-2xl rounded-2xl"
						: "glass-panel w-full max-w-md rounded-2xl"
				}
			>
				<div className="border-border/50 flex items-start justify-between gap-3 border-b px-5 py-4">
					<div className="min-w-0 space-y-1">
						<h2 className="font-heading text-sm font-medium tracking-tight">
							{title}
						</h2>
						{description ? (
							<p className="text-muted-foreground text-[11.5px] leading-relaxed">
								{description}
							</p>
						) : null}
					</div>
					<Button
						variant="ghost"
						size="icon-xs"
						aria-label={t("console.dialog.close")}
						onClick={onClose}
					>
						<X />
					</Button>
				</div>
				<div className="max-h-[70vh] space-y-4 overflow-y-auto px-5 py-4">
					{children}
				</div>
				{footer ? (
					<div className="border-border/50 flex flex-wrap items-center justify-end gap-2 border-t px-5 py-3">
						{footer}
					</div>
				) : null}
			</div>
		</div>
	);
}

export function FormField({
	label,
	hint,
	children,
}: {
	label: React.ReactNode;
	hint?: React.ReactNode;
	children: React.ReactNode;
}) {
	return (
		<div className="space-y-1.5">
			<div className="text-muted-foreground text-[10px] tracking-[0.14em] uppercase">
				{label}
			</div>
			{children}
			{hint ? (
				<p className="text-muted-foreground text-[10.5px] leading-relaxed">
					{hint}
				</p>
			) : null}
		</div>
	);
}

export function FormError({ message }: { message: string | null }) {
	if (!message) {
		return null;
	}
	return (
		<p className="rounded-lg border border-rose-400/25 bg-rose-400/10 px-3 py-2 text-[11px] text-rose-700 dark:text-rose-300">
			{message}
		</p>
	);
}
