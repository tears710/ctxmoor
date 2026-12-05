CREATE TABLE "feedback" (
	"id" text PRIMARY KEY,
	"user_id" text NOT NULL,
	"request_id" text NOT NULL,
	"category" text NOT NULL,
	"message" text NOT NULL,
	"contact" text,
	"diagnostics" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "feedback_userId_requestId_idx" ON "feedback" ("user_id","request_id");--> statement-breakpoint
CREATE INDEX "feedback_createdAt_idx" ON "feedback" ("created_at");--> statement-breakpoint
ALTER TABLE "feedback" ADD CONSTRAINT "feedback_user_id_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "user"("id") ON DELETE CASCADE;