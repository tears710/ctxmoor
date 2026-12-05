export type FeedbackCategory = "bug" | "idea" | "other";

export interface FeedbackDiagnostics {
	surface: "web" | "desktop";
	productVersion: string;
	protocolVersion: number;
	platform?: string;
	locale?: string;
	timezone?: string;
	viewport?: string;
	route?: string;
	userAgent?: string;
}

export interface FeedbackSubmission {
	requestId: string;
	category: FeedbackCategory;
	message: string;
	contact?: string;
	diagnostics: FeedbackDiagnostics;
}

export interface QueuedFeedback extends FeedbackSubmission {
	userId: string;
	queuedAt: number;
}
