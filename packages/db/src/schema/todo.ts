import { boolean, index, integer, pgTable, text } from "drizzle-orm/pg-core";

import { user } from "./auth";

export const todo = pgTable(
	"todo",
	{
		id: integer("id").primaryKey().generatedAlwaysAsIdentity(),
		text: text("text").notNull(),
		completed: boolean("completed").default(false).notNull(),
		userId: text("user_id").references(() => user.id, { onDelete: "cascade" }),
	},
	(table) => [index("todo_userId_idx").on(table.userId)],
);
