ALTER TABLE "inbox_items" ADD COLUMN "sender_name" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "inbox_items" ADD COLUMN "post_ref" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "page_connections" ADD COLUMN "inbox_checked_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "page_connections" ADD COLUMN "inbox_problem" text DEFAULT '' NOT NULL;