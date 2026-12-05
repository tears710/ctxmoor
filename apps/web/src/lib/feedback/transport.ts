import { authClient } from "@/lib/auth-client";
import { trpcClient } from "@/utils/trpc";

import type { FeedbackSubmission } from "./types";

export function sendFeedbackSubmission(submission: FeedbackSubmission) {
	return trpcClient.feedback.submit.mutate(submission);
}

export async function currentUserId(): Promise<string | null> {
	const { data } = await authClient.getSession();
	return data?.user.id ?? null;
}
