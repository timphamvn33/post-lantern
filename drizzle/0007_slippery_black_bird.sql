ALTER TABLE "businesses" ADD COLUMN "holidays" text[] DEFAULT '{}' NOT NULL;--> statement-breakpoint
ALTER TABLE "photos" ADD COLUMN "generated" boolean DEFAULT false NOT NULL;