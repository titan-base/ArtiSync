CREATE TABLE "idea_author_colors" (
	"project_id" uuid NOT NULL,
	"user_id" text NOT NULL,
	"color_id" integer NOT NULL,
	CONSTRAINT "idea_author_colors_project_id_user_id_pk" PRIMARY KEY("project_id","user_id"),
	CONSTRAINT "idea_color_range" CHECK ("idea_author_colors"."color_id" between 0 and 7)
);
--> statement-breakpoint
CREATE TABLE "idea_boards" (
	"id" uuid PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"project_id" uuid NOT NULL,
	"name" text NOT NULL,
	"position" integer NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	"folder_id" uuid,
	"revision" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "idea_edges" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"board_id" uuid NOT NULL,
	"source_id" uuid NOT NULL,
	"target_id" uuid NOT NULL,
	"source_handle" text,
	"target_handle" text,
	"bidirectional" boolean DEFAULT false NOT NULL,
	CONSTRAINT "idea_edge_distinct" CHECK ("idea_edges"."source_id" <> "idea_edges"."target_id")
);
--> statement-breakpoint
CREATE TABLE "idea_folders" (
	"id" uuid PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"project_id" uuid NOT NULL,
	"name" text NOT NULL,
	"position" integer NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	"parent_id" uuid,
	CONSTRAINT "idea_folders_project_id_id_unique" UNIQUE("project_id","id")
);
--> statement-breakpoint
CREATE TABLE "idea_groups" (
	"id" uuid PRIMARY KEY NOT NULL,
	"board_id" uuid NOT NULL,
	"parent_id" uuid,
	"name" text NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "idea_groups_board_id_id_unique" UNIQUE("board_id","id")
);
--> statement-breakpoint
CREATE TABLE "idea_nodes" (
	"id" uuid PRIMARY KEY NOT NULL,
	"board_id" uuid NOT NULL,
	"author_id" text,
	"title" text NOT NULL,
	"body" text DEFAULT '' NOT NULL,
	"category" text DEFAULT '' NOT NULL,
	"group_id" uuid,
	"x" double precision NOT NULL,
	"y" double precision NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"updated_by" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "idea_nodes_board_id_id_unique" UNIQUE("board_id","id")
);
--> statement-breakpoint
CREATE TABLE "idea_operations" (
	"board_id" uuid NOT NULL,
	"operation_id" uuid NOT NULL,
	"actor_id" text,
	"revision" integer NOT NULL,
	"diff" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "idea_operations_board_id_operation_id_pk" PRIMARY KEY("board_id","operation_id")
);
--> statement-breakpoint
ALTER TABLE "idea_author_colors" ADD CONSTRAINT "idea_author_colors_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "idea_author_colors" ADD CONSTRAINT "idea_author_colors_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "idea_boards" ADD CONSTRAINT "idea_boards_workspace_id_project_id_projects_workspace_id_id_fk" FOREIGN KEY ("workspace_id","project_id") REFERENCES "public"."projects"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "idea_boards" ADD CONSTRAINT "idea_boards_project_id_folder_id_idea_folders_project_id_id_fk" FOREIGN KEY ("project_id","folder_id") REFERENCES "public"."idea_folders"("project_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "idea_edges" ADD CONSTRAINT "idea_edges_board_id_idea_boards_id_fk" FOREIGN KEY ("board_id") REFERENCES "public"."idea_boards"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "idea_edges" ADD CONSTRAINT "idea_edges_board_id_source_id_idea_nodes_board_id_id_fk" FOREIGN KEY ("board_id","source_id") REFERENCES "public"."idea_nodes"("board_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "idea_edges" ADD CONSTRAINT "idea_edges_board_id_target_id_idea_nodes_board_id_id_fk" FOREIGN KEY ("board_id","target_id") REFERENCES "public"."idea_nodes"("board_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "idea_folders" ADD CONSTRAINT "idea_folders_workspace_id_project_id_projects_workspace_id_id_fk" FOREIGN KEY ("workspace_id","project_id") REFERENCES "public"."projects"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "idea_folders" ADD CONSTRAINT "idea_folders_project_id_parent_id_idea_folders_project_id_id_fk" FOREIGN KEY ("project_id","parent_id") REFERENCES "public"."idea_folders"("project_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "idea_groups" ADD CONSTRAINT "idea_groups_board_id_idea_boards_id_fk" FOREIGN KEY ("board_id") REFERENCES "public"."idea_boards"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "idea_groups" ADD CONSTRAINT "idea_groups_board_id_parent_id_idea_groups_board_id_id_fk" FOREIGN KEY ("board_id","parent_id") REFERENCES "public"."idea_groups"("board_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "idea_nodes" ADD CONSTRAINT "idea_nodes_board_id_idea_boards_id_fk" FOREIGN KEY ("board_id") REFERENCES "public"."idea_boards"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "idea_nodes" ADD CONSTRAINT "idea_nodes_author_id_user_id_fk" FOREIGN KEY ("author_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "idea_nodes" ADD CONSTRAINT "idea_nodes_updated_by_user_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "idea_nodes" ADD CONSTRAINT "idea_nodes_group_fk" FOREIGN KEY ("board_id","group_id") REFERENCES "public"."idea_groups"("board_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "idea_operations" ADD CONSTRAINT "idea_operations_board_id_idea_boards_id_fk" FOREIGN KEY ("board_id") REFERENCES "public"."idea_boards"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "idea_operations" ADD CONSTRAINT "idea_operations_actor_id_user_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idea_boards_project_id_index" ON "idea_boards" USING btree ("project_id");--> statement-breakpoint
CREATE UNIQUE INDEX "idea_edge_pair" ON "idea_edges" USING btree ("board_id",least("source_id", "target_id"),greatest("source_id", "target_id"));--> statement-breakpoint
CREATE UNIQUE INDEX "idea_history" ON "idea_operations" USING btree ("board_id","revision");