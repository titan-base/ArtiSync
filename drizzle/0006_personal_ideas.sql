CREATE TABLE "idea_projects" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner" text NOT NULL,
	"name" text NOT NULL,
	"files" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"revision" integer DEFAULT 0 NOT NULL,
	"operation" uuid
);
--> statement-breakpoint
ALTER TABLE "idea_projects" ADD CONSTRAINT "idea_projects_owner_user_id_fk" FOREIGN KEY ("owner") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idea_projects_owner_idx" ON "idea_projects" USING btree ("owner");