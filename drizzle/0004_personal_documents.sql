CREATE TABLE IF NOT EXISTS "document_folders" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner_id" text NOT NULL,
	"parent_id" uuid,
	"name" text NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "document_folders_owner_id_user_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "document_folders_owner_id_idx" ON "document_folders" USING btree ("owner_id","id");
--> statement-breakpoint
DO $$
BEGIN
	IF NOT EXISTS (
		SELECT 1 FROM pg_constraint
		WHERE conrelid = 'document_folders'::regclass AND conname = 'document_folders_parent_fk'
	) THEN
		ALTER TABLE "document_folders" ADD CONSTRAINT "document_folders_parent_fk"
			FOREIGN KEY ("owner_id","parent_id") REFERENCES "public"."document_folders"("owner_id","id") ON DELETE no action ON UPDATE no action;
	END IF;
END $$;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "documents" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner_id" text NOT NULL,
	"folder_id" uuid,
	"title" text NOT NULL,
	"body" text DEFAULT '' NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "documents_owner_id_user_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action,
	CONSTRAINT "documents_folder_fk" FOREIGN KEY ("owner_id","folder_id") REFERENCES "public"."document_folders"("owner_id","id") ON DELETE no action ON UPDATE no action
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "document_versions" (
	"document_id" uuid NOT NULL,
	"revision" integer NOT NULL,
	"title" text NOT NULL,
	"body" text NOT NULL,
	"message" varchar(240),
	"restored_from_revision" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "document_versions_document_id_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."documents"("id") ON DELETE cascade ON UPDATE no action
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "document_save_requests" (
	"document_id" uuid NOT NULL,
	"owner_id" text NOT NULL,
	"request_id" uuid NOT NULL,
	"fingerprint" text NOT NULL,
	"revision" integer NOT NULL,
	"expires_at" timestamp with time zone DEFAULT statement_timestamp() + interval '48 hours' NOT NULL,
	CONSTRAINT "document_save_requests_document_id_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."documents"("id") ON DELETE cascade ON UPDATE no action,
	CONSTRAINT "document_save_requests_owner_id_user_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action
);
--> statement-breakpoint
-- Upgrade databases that ran the earlier document migrations on the feature branch.
ALTER TABLE "document_folders" ADD COLUMN IF NOT EXISTS "position" integer DEFAULT 0 NOT NULL;
ALTER TABLE "documents" ADD COLUMN IF NOT EXISTS "position" integer DEFAULT 0 NOT NULL, ADD COLUMN IF NOT EXISTS "deleted_at" timestamp with time zone;
ALTER TABLE "document_versions" ADD COLUMN IF NOT EXISTS "message" varchar(240), ADD COLUMN IF NOT EXISTS "restored_from_revision" integer;
ALTER TABLE "document_save_requests" ADD COLUMN IF NOT EXISTS "expires_at" timestamp with time zone DEFAULT statement_timestamp() + interval '48 hours' NOT NULL;
--> statement-breakpoint
DO $$
BEGIN
	IF EXISTS (
		SELECT 1 FROM pg_attribute
		WHERE attrelid = 'document_save_requests'::regclass AND attname = 'result' AND NOT attisdropped
	) THEN
		ALTER TABLE "document_save_requests" ADD COLUMN "revision" integer;
		UPDATE "document_save_requests" SET "revision" = ("result" -> 'entry' ->> 'revision')::integer;
		ALTER TABLE "document_save_requests" ALTER COLUMN "revision" SET NOT NULL, DROP COLUMN "result";
	END IF;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "document_folders_parent_idx" ON "document_folders" USING btree ("owner_id","parent_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "documents_folder_idx" ON "documents" USING btree ("owner_id","folder_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "documents_owner_deleted_at_idx" ON "documents" USING btree ("owner_id","deleted_at");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "document_versions_revision_idx" ON "document_versions" USING btree ("document_id","revision");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "document_save_requests_key_idx" ON "document_save_requests" USING btree ("document_id","owner_id","request_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "document_save_requests_expires_at_idx" ON "document_save_requests" USING btree ("expires_at");
