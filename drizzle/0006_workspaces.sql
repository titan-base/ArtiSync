-- 文書の持ち主をユーザーからワークスペース内のプロジェクトへ替える。
-- 既存の文書の移行は作らない。文書やフォルダが残っている DB では NOT NULL の列を足せずに失敗するので、開発用の DB を作り直す。
CREATE TABLE "images" (
	"id" uuid PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"content_type" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "invitation" (
	"id" text PRIMARY KEY NOT NULL,
	"organization_id" text NOT NULL,
	"email" text NOT NULL,
	"role" text,
	"status" text DEFAULT 'pending' NOT NULL,
	"expires_at" timestamp NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"inviter_id" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "invite_links" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" text NOT NULL,
	"token_hash" text NOT NULL,
	"token_encrypted" text NOT NULL,
	"email" text,
	"expires_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "invite_links_token_hash_unique" UNIQUE("token_hash")
);
--> statement-breakpoint
CREATE TABLE "join_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" text NOT NULL,
	"user_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "member" (
	"id" text PRIMARY KEY NOT NULL,
	"organization_id" text NOT NULL,
	"user_id" text NOT NULL,
	"role" text DEFAULT 'member' NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "member_role_check" CHECK ("member"."role" in ('owner', 'admin', 'member', 'observer'))
);
--> statement-breakpoint
CREATE TABLE "organization" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"slug" text NOT NULL,
	"logo" text,
	"metadata" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"kind" text DEFAULT 'team' NOT NULL,
	"personal_owner_id" text,
	CONSTRAINT "organization_slug_unique" UNIQUE("slug"),
	CONSTRAINT "organization_personal_owner_id_unique" UNIQUE("personal_owner_id"),
	CONSTRAINT "organization_kind_check" CHECK ("organization"."kind" in ('personal', 'team')),
	CONSTRAINT "organization_personal_owner_check" CHECK (("organization"."kind" = 'personal') = ("organization"."personal_owner_id" is not null))
);
--> statement-breakpoint
CREATE TABLE "projects" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" text NOT NULL,
	"name" text NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "projects_workspace_id_unique" UNIQUE("workspace_id","id")
);
--> statement-breakpoint
ALTER TABLE "document_folders" DROP CONSTRAINT "document_folders_owner_id_user_id_fk";
--> statement-breakpoint
ALTER TABLE "document_folders" DROP CONSTRAINT "document_folders_parent_fk";
--> statement-breakpoint
ALTER TABLE "document_save_requests" DROP CONSTRAINT "document_save_requests_owner_id_user_id_fk";
--> statement-breakpoint
ALTER TABLE "documents" DROP CONSTRAINT "documents_owner_id_user_id_fk";
--> statement-breakpoint
ALTER TABLE "documents" DROP CONSTRAINT "documents_folder_fk";
--> statement-breakpoint
ALTER TABLE "document_folders" DROP CONSTRAINT "document_folders_owner_id_unique";
--> statement-breakpoint
DROP INDEX "documents_owner_deleted_at_idx";
--> statement-breakpoint
DROP INDEX "document_folders_parent_idx";
--> statement-breakpoint
DROP INDEX "document_save_requests_key_idx";
--> statement-breakpoint
DROP INDEX "documents_folder_idx";
--> statement-breakpoint
ALTER TABLE "document_folders" ADD COLUMN "workspace_id" text NOT NULL;
--> statement-breakpoint
ALTER TABLE "document_folders" ADD COLUMN "project_id" uuid NOT NULL;
--> statement-breakpoint
ALTER TABLE "document_folders" ADD CONSTRAINT "document_folders_project_id_unique" UNIQUE("project_id","id");
--> statement-breakpoint
ALTER TABLE "document_save_requests" ADD COLUMN "user_id" text NOT NULL;
--> statement-breakpoint
ALTER TABLE "document_versions" ADD COLUMN "edited_by" text;
--> statement-breakpoint
ALTER TABLE "documents" ADD COLUMN "workspace_id" text NOT NULL;
--> statement-breakpoint
ALTER TABLE "documents" ADD COLUMN "project_id" uuid NOT NULL;
--> statement-breakpoint
ALTER TABLE "documents" ADD COLUMN "updated_by" text;
--> statement-breakpoint
ALTER TABLE "session" ADD COLUMN "active_organization_id" text;
--> statement-breakpoint
ALTER TABLE "images" ADD CONSTRAINT "images_workspace_id_organization_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "invitation" ADD CONSTRAINT "invitation_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "invitation" ADD CONSTRAINT "invitation_inviter_id_user_id_fk" FOREIGN KEY ("inviter_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "invite_links" ADD CONSTRAINT "invite_links_workspace_id_organization_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "join_requests" ADD CONSTRAINT "join_requests_workspace_id_organization_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "join_requests" ADD CONSTRAINT "join_requests_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "member" ADD CONSTRAINT "member_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "member" ADD CONSTRAINT "member_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "organization" ADD CONSTRAINT "organization_personal_owner_id_user_id_fk" FOREIGN KEY ("personal_owner_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "projects" ADD CONSTRAINT "projects_workspace_id_organization_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "images_workspace_idx" ON "images" USING btree ("workspace_id");
--> statement-breakpoint
CREATE INDEX "invitation_organization_id_idx" ON "invitation" USING btree ("organization_id");
--> statement-breakpoint
CREATE INDEX "invite_links_workspace_idx" ON "invite_links" USING btree ("workspace_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "join_requests_workspace_user_idx" ON "join_requests" USING btree ("workspace_id","user_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "member_organization_user_idx" ON "member" USING btree ("organization_id","user_id");
--> statement-breakpoint
CREATE INDEX "member_user_id_idx" ON "member" USING btree ("user_id");
--> statement-breakpoint
ALTER TABLE "document_folders" ADD CONSTRAINT "document_folders_project_fk" FOREIGN KEY ("workspace_id","project_id") REFERENCES "public"."projects"("workspace_id","id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "document_folders" ADD CONSTRAINT "document_folders_parent_fk" FOREIGN KEY ("project_id","parent_id") REFERENCES "public"."document_folders"("project_id","id") ON DELETE no action ON UPDATE cascade;
--> statement-breakpoint
ALTER TABLE "document_save_requests" ADD CONSTRAINT "document_save_requests_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "document_versions" ADD CONSTRAINT "document_versions_edited_by_user_id_fk" FOREIGN KEY ("edited_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "documents" ADD CONSTRAINT "documents_updated_by_user_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "documents" ADD CONSTRAINT "documents_project_fk" FOREIGN KEY ("workspace_id","project_id") REFERENCES "public"."projects"("workspace_id","id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "documents" ADD CONSTRAINT "documents_folder_fk" FOREIGN KEY ("project_id","folder_id") REFERENCES "public"."document_folders"("project_id","id") ON DELETE no action ON UPDATE cascade;
--> statement-breakpoint
CREATE INDEX "documents_project_deleted_at_idx" ON "documents" USING btree ("project_id","deleted_at");
--> statement-breakpoint
CREATE INDEX "document_folders_parent_idx" ON "document_folders" USING btree ("project_id","parent_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "document_save_requests_key_idx" ON "document_save_requests" USING btree ("document_id","user_id","request_id");
--> statement-breakpoint
CREATE INDEX "documents_folder_idx" ON "documents" USING btree ("project_id","folder_id");
--> statement-breakpoint
ALTER TABLE "document_folders" DROP COLUMN "owner_id";
--> statement-breakpoint
ALTER TABLE "document_save_requests" DROP COLUMN "owner_id";
--> statement-breakpoint
ALTER TABLE "documents" DROP COLUMN "owner_id";