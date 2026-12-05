import { useChat } from "@ai-sdk/react";
import { Bubble, BubbleContent } from "@ctxmoor/ui/components/bubble";
import { Button } from "@ctxmoor/ui/components/button";
import {
	Empty,
	EmptyDescription,
	EmptyHeader,
	EmptyMedia,
	EmptyTitle,
} from "@ctxmoor/ui/components/empty";
import {
	InputGroup,
	InputGroupAddon,
	InputGroupButton,
	InputGroupTextarea,
} from "@ctxmoor/ui/components/input-group";
import {
	Message,
	MessageContent as MessageBody,
	MessageHeader,
} from "@ctxmoor/ui/components/message";
import {
	MessageScroller,
	MessageScrollerButton,
	MessageScrollerContent,
	MessageScrollerItem,
	MessageScrollerProvider,
	MessageScrollerViewport,
} from "@ctxmoor/ui/components/message-scroller";
import {
	Tooltip,
	TooltipContent,
	TooltipTrigger,
} from "@ctxmoor/ui/components/tooltip";
import { createFileRoute, redirect } from "@tanstack/react-router";
import { DefaultChatTransport } from "ai";
import {
	ArrowUpIcon,
	Loader2,
	MessageCircleDashedIcon,
	RotateCwIcon,
} from "lucide-react";
import {
	type FormEvent,
	type KeyboardEvent,
	useEffect,
	useRef,
	useState,
} from "react";
import { toast } from "sonner";
import { Streamdown } from "streamdown";

import { registerActivity } from "@/lib/app-activity";
import { authClient } from "@/lib/auth-client";
import { shouldSubmitPrompt } from "@/utils/ai-input";

import { ENV } from "../env";

export const Route = createFileRoute("/ai")({
	component: RouteComponent,
	beforeLoad: async () => {
		const { data: session } = await authClient.getSession();
		if (!session) throw redirect({ to: "/login", search: { next: "/ai" } });
		return { session };
	},
});

function RouteComponent() {
	const [input, setInput] = useState("");
	const composing = useRef(false);
	const {
		messages,
		sendMessage,
		status,
		setMessages,
		error,
		regenerate,
		clearError,
	} = useChat({
		transport: new DefaultChatTransport({
			api: `${ENV.VITE_SERVER_URL.replace(/\/$/, "")}/api/ai`,
			credentials: "include",
		}),
		onError: (error) =>
			toast.error(error.message || "Failed to get an AI response"),
	});
	const isSending = status === "submitted" || status === "streaming";

	useEffect(() => {
		if (!isSending) return;
		return registerActivity();
	}, [isSending]);

	const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
		e.preventDefault();
		const text = input.trim();
		if (!text || isSending || composing.current) return;
		setInput("");
		try {
			await sendMessage({ text });
		} catch (error) {
			toast.error(
				error instanceof Error ? error.message : "Failed to send message",
			);
		}
	};

	const handlePromptKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
		if (shouldSubmitPrompt(e, composing.current)) {
			e.preventDefault();
			e.currentTarget.form?.requestSubmit();
		}
	};

	const resetConversation = () => {
		setInput("");
		setMessages([]);
		clearError();
	};

	const retryResponse = async () => {
		if (isSending || messages.length === 0) return;
		try {
			await regenerate();
		} catch (error) {
			toast.error(
				error instanceof Error ? error.message : "Failed to retry response",
			);
		}
	};

	return (
		<MessageScrollerProvider>
			<div className="flex h-full min-h-0 w-full flex-col px-3 pt-2 pb-3 sm:px-5 sm:pb-4">
				<header className="glass-nav mx-auto w-full max-w-3xl shrink-0 rounded-2xl px-4 py-3">
					<div className="mx-auto flex w-full max-w-3xl items-center justify-between gap-3">
						<div className="flex min-w-0 items-center gap-3">
							<div className="accent-gradient grid size-9 shrink-0 place-items-center rounded-xl text-white shadow-lg">
								<MessageCircleDashedIcon className="size-4" />
							</div>
							<div className="min-w-0">
								<h1 className="font-heading text-sm font-medium">New Chat</h1>
								<p className="text-muted-foreground truncate text-[11px]">
									Streaming from your own API route
								</p>
							</div>
						</div>
						<div className="shrink-0">
							<Tooltip>
								<TooltipTrigger
									render={
										<Button
											type="button"
											variant="outline"
											size="icon-sm"
											aria-label="Reset conversation"
											onClick={resetConversation}
											disabled={isSending}
										/>
									}
								>
									<RotateCwIcon />
								</TooltipTrigger>
								<TooltipContent>Reset</TooltipContent>
							</Tooltip>
						</div>
					</div>
				</header>
				<main className="min-h-0 flex-1 py-3">
					{messages.length === 0 && !isSending ? (
						<Empty className="mx-auto h-full max-w-3xl px-4">
							<EmptyHeader>
								<EmptyMedia variant="icon">
									<MessageCircleDashedIcon />
								</EmptyMedia>
								<EmptyTitle>Morning, ctxmoor!</EmptyTitle>
								<EmptyDescription>
									What are we working on today?
								</EmptyDescription>
							</EmptyHeader>
						</Empty>
					) : (
						<MessageScroller>
							<MessageScrollerViewport>
								<MessageScrollerContent
									aria-busy={isSending}
									className="mx-auto w-full max-w-3xl px-4 py-6"
								>
									{messages.map((message) => {
										const isUser = message.role === "user";

										return (
											<MessageScrollerItem
												key={message.id}
												scrollAnchor={isUser}
											>
												<Message align={isUser ? "end" : "start"}>
													<MessageBody>
														<MessageHeader>
															{isUser ? "You" : "AI Assistant"}
														</MessageHeader>
														<Bubble
															align={isUser ? "end" : "start"}
															variant={isUser ? "default" : "secondary"}
														>
															<BubbleContent>
																{message.parts?.map((part, index) => {
																	if (part.type === "text") {
																		return (
																			<Streamdown
																				key={index}
																				isAnimating={
																					status === "streaming" &&
																					message.role === "assistant"
																				}
																			>
																				{part.text}
																			</Streamdown>
																		);
																	}
																	return null;
																})}
															</BubbleContent>
														</Bubble>
													</MessageBody>
												</Message>
											</MessageScrollerItem>
										);
									})}
									{status === "submitted" && (
										<MessageScrollerItem>
											<Message align="start">
												<MessageBody>
													<Bubble variant="secondary">
														<BubbleContent className="flex items-center gap-2">
															<Loader2 className="size-3.5 animate-spin" />
															<span className="shimmer">Thinking...</span>
														</BubbleContent>
													</Bubble>
												</MessageBody>
											</Message>
										</MessageScrollerItem>
									)}
									<MessageScrollerItem scrollAnchor />
								</MessageScrollerContent>
							</MessageScrollerViewport>
							<MessageScrollerButton />
						</MessageScroller>
					)}
				</main>
				<footer className="glass-nav mx-auto w-full max-w-3xl shrink-0 rounded-2xl px-3 py-3">
					<div className="mx-auto flex w-full max-w-3xl flex-col gap-2">
						{error ? (
							<div
								role="alert"
								className="text-destructive flex items-center justify-between gap-3 rounded-xl border border-red-400/20 bg-red-400/[0.06] p-3 text-xs"
							>
								<p className="min-w-0 break-words">
									{error.message || "Failed to get an AI response"}
								</p>
								<Button
									type="button"
									variant="outline"
									size="sm"
									onClick={() => void retryResponse()}
									disabled={isSending || messages.length === 0}
								>
									<RotateCwIcon />
									Retry
								</Button>
							</div>
						) : null}
						<form onSubmit={handleSubmit} className="w-full">
							<InputGroup>
								<InputGroupTextarea
									name="prompt"
									value={input}
									onChange={(e) => setInput(e.target.value)}
									onKeyDown={handlePromptKeyDown}
									onCompositionStart={() => {
										composing.current = true;
									}}
									onCompositionEnd={() => {
										composing.current = false;
									}}
									placeholder="Type your message..."
									className="max-h-32 min-h-14"
									rows={1}
									autoComplete="off"
									autoFocus
									disabled={isSending}
								/>
								<InputGroupAddon align="block-end" className="pt-1">
									<InputGroupButton
										type="submit"
										variant="default"
										size="icon-sm"
										disabled={isSending || !input.trim()}
										className="ml-auto"
									>
										{isSending ? (
											<Loader2 className="animate-spin" />
										) : (
											<ArrowUpIcon />
										)}
										<span className="sr-only">Send</span>
									</InputGroupButton>
								</InputGroupAddon>
							</InputGroup>
						</form>
					</div>
				</footer>
			</div>
		</MessageScrollerProvider>
	);
}
