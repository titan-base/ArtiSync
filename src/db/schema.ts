import { sql } from "drizzle-orm";
import { type AnyPgColumn, doublePrecision, primaryKey, bigint, boolean, check, foreignKey, index, integer, jsonb, pgTable, serial, text, timestamp, unique, uniqueIndex, uuid, varchar } from "drizzle-orm/pg-core";

// テスト用ユーザーテーブル。
export const users = pgTable("users", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

// Better Auth が管理するユーザー。
export const user = pgTable("user", {
  id: text().primaryKey(),
  name: text().notNull(),
  email: text().notNull().unique(),
  emailVerified: boolean("email_verified").default(false).notNull(),
  image: text(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

// ログイン状態と有効期限。
export const session = pgTable("session", {
  id: text().primaryKey(),
  expiresAt: timestamp("expires_at").notNull(),
  token: text().notNull().unique(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
  ipAddress: text("ip_address"),
  userAgent: text("user_agent"),
  userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
  // organization プラグインが必要とする列。今開いているワークスペースは URL に持つので使わない。
  activeOrganizationId: text("active_organization_id"),
}, (table) => [index("session_user_id_idx").on(table.userId)]);

// Google・GitHub のアカウントと認証ユーザーの紐付け。
export const account = pgTable("account", {
  id: text().primaryKey(),
  accountId: text("account_id").notNull(),
  providerId: text("provider_id").notNull(),
  userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
  accessToken: text("access_token"),
  refreshToken: text("refresh_token"),
  idToken: text("id_token"),
  accessTokenExpiresAt: timestamp("access_token_expires_at"),
  refreshTokenExpiresAt: timestamp("refresh_token_expires_at"),
  scope: text(),
  password: text(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (table) => [
  index("account_user_id_idx").on(table.userId),
  uniqueIndex("account_provider_identity_idx").on(table.providerId, table.accountId),
]);

// 認証処理で使う期限付きの検証データ。
export const verification = pgTable("verification", {
  id: text().primaryKey(),
  identifier: text().notNull(),
  value: text().notNull(),
  expiresAt: timestamp("expires_at").notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (table) => [index("verification_identifier_idx").on(table.identifier)]);

// 登録されたパスキーの公開鍵と認証器情報。
export const passkey = pgTable("passkey", {
  id: text().primaryKey(),
  name: text(),
  publicKey: text("public_key").notNull(),
  userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
  credentialID: text("credential_id").notNull().unique(),
  // WebAuthn の符号なし 32 ビット値を number のまま保存する。
  counter: bigint({ mode: "number" }).notNull(),
  deviceType: text("device_type").notNull(),
  backedUp: boolean("backed_up").notNull(),
  transports: text(),
  createdAt: timestamp("created_at"),
  aaguid: text(),
}, (table) => [index("passkey_user_id_idx").on(table.userId)]);

// ワークスペース（個人用またはチーム）。Better Auth の organization プラグインが管理する。
export const organization = pgTable("organization", {
  id: text().primaryKey(),
  name: text().notNull(),
  slug: text().notNull().unique(),
  // チームのアイコンに使う images.id。
  logo: text(),
  metadata: text(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  kind: text({ enum: ["personal", "team"] }).notNull().default("team"),
  // 個人用ワークスペースの持ち主。一意にして 1 人 1 つに限る。
  personalOwnerId: text("personal_owner_id").unique().references((): AnyPgColumn => user.id, { onDelete: "cascade" }),
}, (table) => [
  check("organization_kind_check", sql`${table.kind} in ('personal', 'team')`),
  check("organization_personal_owner_check", sql`(${table.kind} = 'personal') = (${table.personalOwnerId} is not null)`),
]);

// ワークスペースのメンバー。プラグインは複数のロールを許すため、DB 側でも 1 人 1 ロールに限る。
export const member = pgTable("member", {
  id: text().primaryKey(),
  organizationId: text("organization_id").notNull().references(() => organization.id, { onDelete: "cascade" }),
  userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
  role: text({ enum: ["owner", "admin", "member", "observer"] }).notNull().default("member"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (table) => [
  uniqueIndex("member_organization_user_idx").on(table.organizationId, table.userId),
  index("member_user_id_idx").on(table.userId),
  check("member_role_check", sql`${table.role} in ('owner', 'admin', 'member', 'observer')`),
]);

// プラグインの招待テーブル。招待は invite_links で扱うため行は作らないが、チームの削除時にプラグインが参照する。
export const invitation = pgTable("invitation", {
  id: text().primaryKey(),
  organizationId: text("organization_id").notNull().references(() => organization.id, { onDelete: "cascade" }),
  email: text().notNull(),
  role: text(),
  status: text().notNull().default("pending"),
  expiresAt: timestamp("expires_at").notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  inviterId: text("inviter_id").notNull().references(() => user.id, { onDelete: "cascade" }),
}, (table) => [index("invitation_organization_id_idx").on(table.organizationId)]);

// 招待リンク。トークンは検索用のハッシュと、再コピー用の暗号文だけを持つ。
export const inviteLinks = pgTable("invite_links", {
  id: uuid().defaultRandom().primaryKey(),
  workspaceId: text("workspace_id").notNull().references(() => organization.id, { onDelete: "cascade" }),
  tokenHash: text("token_hash").notNull().unique(),
  tokenEncrypted: text("token_encrypted").notNull(),
  // 空なら誰でも使えるリンク。
  email: text(),
  // 空なら期限なし。
  expiresAt: timestamp("expires_at", { withTimezone: true }),
  revokedAt: timestamp("revoked_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [index("invite_links_workspace_idx").on(table.workspaceId)]);

// 誰でも使えるリンクから届いた、承認待ちの参加申請。承認か却下で行を消す。
export const joinRequests = pgTable("join_requests", {
  id: uuid().defaultRandom().primaryKey(),
  workspaceId: text("workspace_id").notNull().references(() => organization.id, { onDelete: "cascade" }),
  userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [uniqueIndex("join_requests_workspace_user_idx").on(table.workspaceId, table.userId)]);

// 保存した画像の情報。中身は ImageStorage に id をキーとして置く。
export const images = pgTable("images", {
  id: uuid().primaryKey(),
  workspaceId: text("workspace_id").notNull().references(() => organization.id, { onDelete: "cascade" }),
  contentType: text("content_type").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [index("images_workspace_idx").on(table.workspaceId)]);

export const projects = pgTable("projects", {
  id: uuid().defaultRandom().primaryKey(),
  workspaceId: text("workspace_id").notNull().references(() => organization.id, { onDelete: "cascade" }),
  name: text().notNull(),
  position: integer().notNull().default(0),
}, (table) => [unique("projects_workspace_id_unique").on(table.workspaceId, table.id)]);

// parentId が空のフォルダは、プロジェクトの一番上に並ぶ。
export const documentFolders = pgTable("document_folders", {
  id: uuid().defaultRandom().primaryKey(),
  workspaceId: text("workspace_id").notNull(),
  projectId: uuid("project_id").notNull(),
  parentId: uuid("parent_id"),
  name: text().notNull(),
  position: integer().notNull().default(0),
}, (table) => [
  unique("document_folders_project_id_unique").on(table.projectId, table.id),
  index("document_folders_parent_idx").on(table.projectId, table.parentId),
  foreignKey({
    name: "document_folders_project_fk",
    columns: [table.workspaceId, table.projectId],
    foreignColumns: [projects.workspaceId, projects.id],
  }).onDelete("cascade"),
  // フォルダを別のプロジェクトへ移すと、配下のフォルダと文書の project_id も連動して変わる。
  foreignKey({
    name: "document_folders_parent_fk",
    columns: [table.projectId, table.parentId],
    foreignColumns: [table.projectId, table.id],
  }).onUpdate("cascade"),
]);

export const documents = pgTable("documents", {
  id: uuid().defaultRandom().primaryKey(),
  workspaceId: text("workspace_id").notNull(),
  projectId: uuid("project_id").notNull(),
  folderId: uuid("folder_id"),
  title: text().notNull(),
  body: text().notNull().default(""),
  revision: integer().notNull().default(1),
  position: integer().notNull().default(0),
  // 今の内容を最後に編集した人。版を記録するときに document_versions.edited_by へ写す。
  updatedBy: text("updated_by").references(() => user.id, { onDelete: "set null" }),
  deletedAt: timestamp("deleted_at", { withTimezone: true }),
}, (table) => [
  index("documents_folder_idx").on(table.projectId, table.folderId),
  index("documents_project_deleted_at_idx").on(table.projectId, table.deletedAt),
  foreignKey({
    name: "documents_project_fk",
    columns: [table.workspaceId, table.projectId],
    foreignColumns: [projects.workspaceId, projects.id],
  }).onDelete("cascade"),
  foreignKey({
    name: "documents_folder_fk",
    columns: [table.projectId, table.folderId],
    foreignColumns: [documentFolders.projectId, documentFolders.id],
  }).onUpdate("cascade"),
]);

export const documentVersions = pgTable("document_versions", {
  documentId: uuid("document_id").notNull().references(() => documents.id, { onDelete: "cascade" }),
  revision: integer().notNull(),
  message: varchar({ length: 240 }),
  restoredFromRevision: integer("restored_from_revision"),
  title: text().notNull(),
  body: text().notNull(),
  editedBy: text("edited_by").references(() => user.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  uniqueIndex("document_versions_revision_idx").on(table.documentId, table.revision),
]);

export const documentSaveRequests = pgTable("document_save_requests", {
  documentId: uuid("document_id").notNull().references(() => documents.id, { onDelete: "cascade" }),
  userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
  requestId: uuid("request_id").notNull(),
  fingerprint: text().notNull(),
  revision: integer().notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull().default(sql`statement_timestamp() + interval '48 hours'`),
}, (table) => [
  uniqueIndex("document_save_requests_key_idx").on(table.documentId, table.userId, table.requestId),
  index("document_save_requests_expires_at_idx").on(table.expiresAt),
]);


const ideaTime = () => timestamp("updated_at", { withTimezone: true }).defaultNow().notNull();
const ideaFile = () => ({
  id: uuid().primaryKey(),
  workspaceId: text("workspace_id").notNull(),
  projectId: uuid("project_id").notNull(),
  name: text().notNull(),
  position: integer().notNull(),
  updatedAt: ideaTime(),
  deletedAt: timestamp("deleted_at", { withTimezone: true }),
});

export const ideaFolders = pgTable("idea_folders", {
  ...ideaFile(),
  parentId: uuid("parent_id"),
}, t => [
  foreignKey({ columns: [t.workspaceId, t.projectId], foreignColumns: [projects.workspaceId, projects.id] }).onDelete("cascade"),
  unique().on(t.projectId, t.id),
  foreignKey({ columns: [t.projectId, t.parentId], foreignColumns: [t.projectId, t.id] }),
]);

export const ideaBoards = pgTable("idea_boards", {
  ...ideaFile(),
  folderId: uuid("folder_id"),
  revision: integer().notNull().default(0),
}, t => [
  foreignKey({ columns: [t.workspaceId, t.projectId], foreignColumns: [projects.workspaceId, projects.id] }).onDelete("cascade"),
  index().on(t.projectId),
  foreignKey({ columns: [t.projectId, t.folderId], foreignColumns: [ideaFolders.projectId, ideaFolders.id] }),
]);

const boardKey = () => uuid("board_id").notNull().references(() => ideaBoards.id, { onDelete: "cascade" });
export const ideaGroups = pgTable("idea_groups", {
  id: uuid().primaryKey(),
  boardId: boardKey(),
  parentId: uuid("parent_id"),
  name: text().notNull(),
  version: integer().notNull().default(1),
}, t => [
  unique().on(t.boardId, t.id),
  foreignKey({ columns: [t.boardId, t.parentId], foreignColumns: [t.boardId, t.id] }),
]);

export const ideaNodes = pgTable("idea_nodes", {
  id: uuid().primaryKey(),
  boardId: boardKey(),
  authorId: text("author_id").references(() => user.id, { onDelete: "set null" }),
  title: text().notNull(),
  body: text().notNull().default(""),
  category: text().notNull().default(""),
  groupId: uuid("group_id"),
  x: doublePrecision().notNull(),
  y: doublePrecision().notNull(),
  version: integer().notNull().default(1),
  updatedBy: text("updated_by").references(() => user.id, { onDelete: "set null" }),
  updatedAt: ideaTime(),
}, t => [
  unique().on(t.boardId, t.id),
  foreignKey({ name: "idea_nodes_group_fk", columns: [t.boardId, t.groupId], foreignColumns: [ideaGroups.boardId, ideaGroups.id] }),
]);

export const ideaEdges = pgTable("idea_edges", {
  id: uuid().primaryKey().defaultRandom(),
  boardId: boardKey(),
  sourceId: uuid("source_id").notNull(),
  targetId: uuid("target_id").notNull(),
  sourceHandle: text("source_handle"),
  targetHandle: text("target_handle"),
  bidirectional: boolean().notNull().default(false),
}, t => [
  foreignKey({ columns: [t.boardId, t.sourceId], foreignColumns: [ideaNodes.boardId, ideaNodes.id] }).onDelete("cascade"),
  foreignKey({ columns: [t.boardId, t.targetId], foreignColumns: [ideaNodes.boardId, ideaNodes.id] }).onDelete("cascade"),
  check("idea_edge_distinct", sql`${t.sourceId} <> ${t.targetId}`),
  uniqueIndex("idea_edge_pair").on(t.boardId, sql`least(${t.sourceId}, ${t.targetId})`, sql`greatest(${t.sourceId}, ${t.targetId})`),
]);

export const ideaAuthorColors = pgTable("idea_author_colors", {
  projectId: uuid("project_id").notNull().references(() => projects.id, { onDelete: "cascade" }),
  userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
  colorId: integer("color_id").notNull(),
}, t => [
  primaryKey({ columns: [t.projectId, t.userId] }),
  check("idea_color_range", sql`${t.colorId} between 0 and 7`),
]);

export const ideaOperations = pgTable("idea_operations", {
  boardId: boardKey(),
  operationId: uuid("operation_id").notNull(),
  actorId: text("actor_id").references(() => user.id, { onDelete: "set null" }),
  revision: integer().notNull(),
  diff: jsonb().$type<import("../server/domain/ideas/operations").EventDiff>().notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, t => [
  primaryKey({ columns: [t.boardId, t.operationId] }),
  uniqueIndex("idea_history").on(t.boardId, t.revision),
]);
