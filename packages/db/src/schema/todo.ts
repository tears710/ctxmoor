import { boolean, integer, pgTable, text } from "drizzle-orm/pg-core";

export const todo = pgTable("todo", {
	id: integer("id").primaryKey().generatedAlwaysAsIdentity(),
	text: text("text").notNull(),
	completed: boolean("completed").default(false).notNull(),
});
