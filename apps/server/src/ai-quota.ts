import type { Database } from "@ctxmoor/db";
import { aiRequest } from "@ctxmoor/db/schema/ai-request";
import { user } from "@ctxmoor/db/schema/auth";
import { and, eq, gt, gte, isNull, or, sql } from "drizzle-orm";

export const AI_DAILY_REQUEST_LIMIT = 50;
export const AI_CONCURRENT_REQUEST_LIMIT = 2;
export const AI_REQUEST_TIMEOUT_MS = 60_000;
export const AI_MAX_OUTPUT_TOKENS = 2048;

export type AIReservation =
	| { allowed: true; id: string }
	| { allowed: false; retryAfter: number; message: string };

export async function reserveAIRequest(
	database: Database,
	userId: string,
	now = new Date(),
): Promise<AIReservation> {
	const day = new Date(now);
	day.setUTCHours(0, 0, 0, 0);
	return database.transaction(async (tx) => {
		await tx
			.select({ id: user.id })
			.from(user)
			.where(eq(user.id, userId))
			.for("update");
		const [usage] = await tx
			.select({
				daily:
					sql<number>`count(*) filter (where ${aiRequest.createdAt} >= ${day})`.mapWith(
						Number,
					),
				active:
					sql<number>`count(*) filter (where ${aiRequest.finishedAt} is null and ${aiRequest.expiresAt} > ${now})`.mapWith(
						Number,
					),
			})
			.from(aiRequest)
			.where(
				and(
					eq(aiRequest.userId, userId),
					or(
						gte(aiRequest.createdAt, day),
						and(isNull(aiRequest.finishedAt), gt(aiRequest.expiresAt, now)),
					),
				),
			);
		if (usage!.daily >= AI_DAILY_REQUEST_LIMIT) {
			return {
				allowed: false,
				retryAfter: Math.ceil(
					(day.getTime() + 86_400_000 - now.getTime()) / 1000,
				),
				message: "Daily AI request limit reached",
			};
		}
		if (usage!.active >= AI_CONCURRENT_REQUEST_LIMIT) {
			return {
				allowed: false,
				retryAfter: 60,
				message: "Too many concurrent AI requests",
			};
		}
		const id = crypto.randomUUID();
		await tx.insert(aiRequest).values({
			id,
			userId,
			createdAt: now,
			expiresAt: new Date(now.getTime() + AI_REQUEST_TIMEOUT_MS + 30_000),
		});
		return { allowed: true, id };
	});
}

export async function releaseAIRequest(database: Database, id: string) {
	await database
		.update(aiRequest)
		.set({ finishedAt: new Date() })
		.where(eq(aiRequest.id, id));
}
