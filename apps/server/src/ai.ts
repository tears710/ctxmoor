import type { Session } from "@ctxmoor/auth";
import {
	convertToModelMessages,
	createUIMessageStreamResponse,
	streamText,
	toUIMessageStream,
	validateUIMessages,
	type wrapLanguageModel,
} from "ai";
import { createAILogger, createEvlogIntegration } from "evlog/ai";
import type { EvlogVariables } from "evlog/hono";
import type { Context } from "hono";
import { z } from "zod";

import {
	AI_MAX_OUTPUT_TOKENS,
	AI_REQUEST_TIMEOUT_MS,
	type AIReservation,
} from "./ai-quota";

export const AI_MAX_BODY_BYTES = 96 * 1024;

const textPart = z.object({
	type: z.literal("text"),
	text: z.string().max(20_000),
});
const reasoningPart = z.object({
	type: z.literal("reasoning"),
	text: z.string().max(20_000),
});
const filePart = z
	.object({
		type: z.literal("file"),
		mediaType: z.enum([
			"image/png",
			"image/jpeg",
			"image/webp",
			"application/pdf",
		]),
		url: z.string().max(80_000),
		filename: z.string().max(256).optional(),
	})
	.refine(
		(part) =>
			part.url.startsWith(`data:${part.mediaType};base64,`) &&
			/^[A-Za-z0-9+/]*={0,2}$/.test(part.url.split(",")[1] ?? ""),
		{
			message: "Only inline uploaded files are accepted",
		},
	);

export const aiRequestSchema = z
	.object({
		messages: z
			.array(
				z.object({
					id: z.string().min(1).max(128),
					role: z.enum(["user", "assistant"]),
					parts: z
						.array(
							z.union([
								textPart,
								reasoningPart,
								filePart,
								z.object({ type: z.literal("step-start") }),
							]),
						)
						.min(1)
						.max(30),
				}),
			)
			.min(1)
			.max(50),
	})
	.refine(({ messages }) => messages.at(-1)?.role === "user", {
		message: "A user message is required",
	})
	.refine(
		({ messages }) =>
			messages.reduce(
				(sum, message) =>
					sum +
					message.parts.reduce(
						(length, part) => length + ("text" in part ? part.text.length : 0),
						0,
					),
				0,
			) <= 20_000,
		{ message: "Conversation is too large" },
	);

type AIHandlerOptions = {
	getSession: (headers: Headers) => Promise<Session | null>;
	model: Parameters<typeof wrapLanguageModel>[0]["model"];
	trustedOrigins: readonly string[];
	reserveRequest: (userId: string) => Promise<AIReservation>;
	releaseRequest: (id: string) => Promise<void>;
};

export function createAIHandler(options: AIHandlerOptions) {
	return async (c: Context<EvlogVariables>) => {
		const session = await options.getSession(c.req.raw.headers);
		if (!session) return c.json({ error: "Authentication required" }, 401);
		const origin = c.req.header("origin");
		if (origin && !options.trustedOrigins.includes(origin)) {
			return c.json({ error: "Origin is not allowed" }, 403);
		}
		if (
			c.req.header("content-type")?.split(";")[0]?.trim().toLowerCase() !==
			"application/json"
		) {
			return c.json({ error: "JSON content type is required" }, 415);
		}
		let body: unknown;
		try {
			body = await c.req.json();
		} catch {
			return c.json({ error: "Invalid JSON request" }, 400);
		}
		const parsed = aiRequestSchema.safeParse(body);
		if (!parsed.success)
			return c.json({ error: "Invalid or oversized conversation" }, 400);
		let messages: Awaited<ReturnType<typeof convertToModelMessages>>;
		try {
			messages = await convertToModelMessages(
				await validateUIMessages({ messages: parsed.data.messages }),
			);
		} catch {
			return c.json({ error: "Invalid message content" }, 400);
		}
		const reservation = await options.reserveRequest(session.user.id);
		if (!reservation.allowed) {
			c.header("Retry-After", String(reservation.retryAfter));
			return c.json({ error: reservation.message }, 429);
		}
		let releasePromise: Promise<void> | undefined;
		const release = () =>
			(releasePromise ??= options.releaseRequest(reservation.id));
		const controller = new AbortController();
		try {
			const ai = createAILogger(c.get("log"));
			const result = streamText({
				model: ai.wrap(options.model),
				messages,
				maxOutputTokens: AI_MAX_OUTPUT_TOKENS,
				maxRetries: 0,
				abortSignal: AbortSignal.any([
					c.req.raw.signal,
					controller.signal,
					AbortSignal.timeout(AI_REQUEST_TIMEOUT_MS),
				]),
				onEnd: release,
				onError: () => controller.abort(),
				onAbort: release,
				telemetry: {
					isEnabled: true,
					integrations: [createEvlogIntegration(ai)],
				},
			});
			const reader = toUIMessageStream({
				stream: result.stream,
				onError: () => "AI service unavailable. Please retry.",
			}).getReader();
			return createUIMessageStreamResponse({
				stream: new ReadableStream({
					async pull(streamController) {
						try {
							const { done, value } = await reader.read();
							if (done) {
								await release();
								streamController.close();
							} else {
								streamController.enqueue(value);
							}
						} catch (error) {
							await release();
							streamController.error(error);
						}
					},
					async cancel(reason) {
						controller.abort(reason);
						try {
							await reader.cancel(reason);
						} finally {
							await release();
						}
					},
				}),
			});
		} catch {
			controller.abort();
			await release();
			return c.json({ error: "AI service unavailable" }, 503);
		}
	};
}
