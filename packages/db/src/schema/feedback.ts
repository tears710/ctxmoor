import {
	index,
	jsonb,
	pgTable,
	text,
	timestamp,
	uniqueIndex,
} from "drizzle-orm/pg-core";

import { user } from "./auth";

export const feedback = pgTable(
	"feedback",
	{
		id: text("id").primaryKey(),
		userId: text("user_id")
			.notNull()
			.references(() => user.id, { onDelete: "cascade" }),
		requestId: text("request_id").notNull(),
		category: text("category").notNull(),
		message: text("message").notNull(),
		contact: text("contact"),
		diagnostics: jsonb("diagnostics")
			.$type<Record<string, unknown>>()
			.notNull(),
		createdAt: timestamp("created_at", { withTimezone: true })
			.defaultNow()
			.notNull(),
	},
	(table) => [
		uniqueIndex("feedback_userId_requestId_idx").on(
			table.userId,
			table.requestId,
		),
		index("feedback_createdAt_idx").on(table.createdAt),
	],
);
