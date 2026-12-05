import { useEffect } from "react";

import { authClient } from "@/lib/auth-client";
import { flushFeedbackOutbox } from "@/lib/feedback/outbox";
import {
	currentUserId,
	sendFeedbackSubmission,
} from "@/lib/feedback/transport";

export function FeedbackOutboxFlusher() {
	const { data: session } = authClient.useSession();
	const userId = session?.user.id ?? null;

	useEffect(() => {
		if (!userId) return;
		const flush = () => {
			void flushFeedbackOutbox({
				userId,
				send: sendFeedbackSubmission,
				getUserId: currentUserId,
			}).catch(() => undefined);
		};
		flush();
		window.addEventListener("online", flush);
		return () => window.removeEventListener("online", flush);
	}, [userId]);

	return null;
}
