import { Button } from "@ctxmoor/ui/components/button";
import { Input } from "@ctxmoor/ui/components/input";
import { Label } from "@ctxmoor/ui/components/label";
import { Textarea } from "@ctxmoor/ui/components/textarea";
import { cn } from "@ctxmoor/ui/lib/utils";
import { CheckIcon, CopyIcon, XIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import { authClient } from "@/lib/auth-client";
import { collectFeedbackDiagnostics } from "@/lib/feedback/diagnostics";
import {
	enqueueFeedback,
	isRetryableFeedbackError,
} from "@/lib/feedback/outbox";
import { sendFeedbackSubmission } from "@/lib/feedback/transport";
import type { FeedbackCategory } from "@/lib/feedback/types";

const CATEGORIES: Array<{ value: FeedbackCategory; label: string }> = [
	{ value: "bug", label: "Bug" },
	{ value: "idea", label: "Suggestion" },
	{ value: "other", label: "Other" },
];

export function FeedbackDialog({
	open,
	onOpenChange,
}: {
	open: boolean;
	onOpenChange: (open: boolean) => void;
}) {
	const { data: session } = authClient.useSession();
	const [category, setCategory] = useState<FeedbackCategory>("bug");
	const [message, setMessage] = useState("");
	const [contact, setContact] = useState("");
	const [contactEdited, setContactEdited] = useState(false);
	const [sending, setSending] = useState(false);
	const [issueId, setIssueId] = useState<string | null>(null);
	const textareaRef = useRef<HTMLTextAreaElement>(null);

	useEffect(() => {
		if (!open) return;
		const onKey = (event: KeyboardEvent) => {
			if (event.key === "Escape" && !sending) onOpenChange(false);
		};
		window.addEventListener("keydown", onKey);
		const focusTimer = window.setTimeout(
			() => textareaRef.current?.focus(),
			50,
		);
		return () => {
			window.removeEventListener("keydown", onKey);
			window.clearTimeout(focusTimer);
		};
	}, [open, onOpenChange, sending]);

	useEffect(() => {
		if (open || sending) return;
		setIssueId(null);
	}, [open, sending]);

	useEffect(() => {
		if (!open || contactEdited) return;
		setContact(session?.user.email ?? "");
	}, [open, contactEdited, session?.user.email]);

	if (!open) return null;

	const trimmed = message.trim();
	const canSubmit = trimmed.length >= 10 && !sending;

	async function handleSubmit() {
		if (!canSubmit) return;
		const userId = session?.user.id;
		if (!userId) {
			toast.error("Sign in to send feedback.");
			return;
		}
		setSending(true);
		const submission = {
			requestId: crypto.randomUUID(),
			category,
			message: trimmed,
			contact: contact.trim() || undefined,
			diagnostics: collectFeedbackDiagnostics(),
		};
		try {
			const result = await sendFeedbackSubmission(submission);
			setIssueId(result.issueId);
			setMessage("");
			let copied = false;
			try {
				await navigator.clipboard.writeText(result.issueId);
				copied = true;
			} catch {
				// Clipboard access is optional; the ID is still shown below.
			}
			toast.success(
				`Feedback sent — ${result.issueId}${copied ? " (ID copied)" : ""}`,
			);
		} catch (error) {
			if (isRetryableFeedbackError(error)) {
				enqueueFeedback({
					...submission,
					userId,
					queuedAt: Date.now(),
				});
				toast.success(
					"Network unavailable. Your feedback is saved and will retry automatically.",
				);
				onOpenChange(false);
			} else {
				toast.error(
					error instanceof Error ? error.message : "Failed to send feedback.",
				);
			}
		} finally {
			setSending(false);
		}
	}

	async function copyIssueId() {
		if (!issueId) return;
		try {
			await navigator.clipboard.writeText(issueId);
			toast.success("Feedback ID copied");
		} catch {
			toast.error("Couldn't copy the ID. Select it manually.");
		}
	}

	const diagnostics = collectFeedbackDiagnostics();

	return (
		<div className="fixed inset-0 z-[80] grid place-items-center p-4">
			<button
				type="button"
				aria-label="Close feedback dialog"
				className="absolute inset-0 bg-black/50 backdrop-blur-sm"
				disabled={sending}
				onClick={() => onOpenChange(false)}
			/>
			<div
				role="dialog"
				aria-modal="true"
				aria-labelledby="feedback-dialog-title"
				className="bg-card border-border/60 relative w-full max-w-lg rounded-2xl border p-5 shadow-2xl"
			>
				<div className="flex items-start justify-between gap-3">
					<div className="space-y-1">
						<h2
							id="feedback-dialog-title"
							className="font-heading text-lg font-semibold tracking-tight"
						>
							{issueId ? "Feedback sent" : "What would you like to tell us?"}
						</h2>
						<p className="text-muted-foreground text-xs">
							{issueId
								? "Keep this ID handy if you need to follow up."
								: "A short note is enough. Runtime details are attached automatically."}
						</p>
					</div>
					<Button
						variant="ghost"
						size="icon"
						aria-label="Close feedback dialog"
						disabled={sending}
						onClick={() => onOpenChange(false)}
					>
						<XIcon />
					</Button>
				</div>

				{issueId ? (
					<div className="mt-5 space-y-4">
						<div className="border-border/60 bg-card/40 flex items-center gap-3 rounded-xl border p-4">
							<span className="grid size-9 shrink-0 place-items-center rounded-full bg-emerald-500/15 text-emerald-600 dark:text-emerald-300">
								<CheckIcon className="size-4" />
							</span>
							<div className="min-w-0 flex-1">
								<p className="text-muted-foreground text-[11px]">Feedback ID</p>
								<p className="truncate font-mono text-sm">{issueId}</p>
							</div>
							<Button
								variant="outline"
								size="sm"
								onClick={() => void copyIssueId()}
							>
								<CopyIcon />
								Copy
							</Button>
						</div>
						<div className="flex justify-end gap-2">
							<Button
								variant="ghost"
								onClick={() => {
									setIssueId(null);
									setCategory("bug");
									setContactEdited(false);
								}}
							>
								Send another
							</Button>
							<Button onClick={() => onOpenChange(false)}>Done</Button>
						</div>
					</div>
				) : (
					<div className="mt-5 space-y-4">
						<fieldset className="space-y-2">
							<legend className="text-sm font-medium">Type</legend>
							<div className="flex flex-wrap gap-2">
								{CATEGORIES.map((option) => (
									<Button
										key={option.value}
										type="button"
										size="sm"
										variant={category === option.value ? "default" : "outline"}
										onClick={() => setCategory(option.value)}
									>
										{option.label}
									</Button>
								))}
							</div>
						</fieldset>

						<div className="space-y-2">
							<Label htmlFor="feedback-message">Details</Label>
							<Textarea
								id="feedback-message"
								ref={textareaRef}
								rows={5}
								maxLength={4000}
								value={message}
								placeholder="What happened, what did you expect, and the steps that reproduce it."
								onChange={(event) => setMessage(event.target.value)}
							/>
							<p
								className={cn(
									"text-muted-foreground text-[11px]",
									trimmed.length > 0 &&
										trimmed.length < 10 &&
										"text-amber-600 dark:text-amber-400",
								)}
							>
								{trimmed.length}/4000 — at least 10 characters
							</p>
						</div>

						<div className="space-y-2">
							<Label htmlFor="feedback-contact">Contact email (optional)</Label>
							<Input
								id="feedback-contact"
								type="email"
								value={contact}
								placeholder="you@example.com"
								onChange={(event) => {
									setContactEdited(true);
									setContact(event.target.value);
								}}
							/>
						</div>

						<details className="border-border/60 bg-card/30 rounded-xl border px-3 py-2 text-xs">
							<summary className="text-muted-foreground cursor-pointer select-none">
								Runtime details
							</summary>
							<dl className="text-muted-foreground mt-2 grid gap-1">
								<div className="flex justify-between gap-4">
									<dt>Surface</dt>
									<dd>{diagnostics.surface}</dd>
								</div>
								<div className="flex justify-between gap-4">
									<dt>Product version</dt>
									<dd>{diagnostics.productVersion}</dd>
								</div>
								<div className="flex justify-between gap-4">
									<dt>Platform</dt>
									<dd className="truncate">
										{diagnostics.platform ?? "unknown"}
									</dd>
								</div>
								<div className="flex justify-between gap-4">
									<dt>Route</dt>
									<dd className="truncate">{diagnostics.route ?? "unknown"}</dd>
								</div>
							</dl>
						</details>

						<div className="flex items-center justify-end gap-2">
							<Button
								variant="ghost"
								onClick={() => onOpenChange(false)}
								disabled={sending}
							>
								Cancel
							</Button>
							<Button onClick={() => void handleSubmit()} disabled={!canSubmit}>
								{sending ? "Sending…" : "Send feedback"}
							</Button>
						</div>
					</div>
				)}
			</div>
		</div>
	);
}
