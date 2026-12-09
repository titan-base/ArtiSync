ALTER TABLE "document_save_requests" ADD COLUMN "expires_at" timestamp with time zone DEFAULT statement_timestamp() + interval '48 hours' NOT NULL;--> statement-breakpoint
CREATE INDEX "document_save_requests_expires_at_idx" ON "document_save_requests" USING btree ("expires_at");
