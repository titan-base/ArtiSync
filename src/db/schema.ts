import { sql } from "drizzle-orm";
import { jsonb, bigint, boolean, foreignKey, index, integer, pgTable, serial, text, timestamp, unique, uniqueIndex, uuid, varchar } from "drizzle-orm/pg-core";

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
export const documentFolders = pgTable("document_folders", {
  id: uuid().defaultRandom().primaryKey(),
  ownerId: text("owner_id").notNull().references(() => user.id, { onDelete: "cascade" }),
  parentId: uuid("parent_id"),
  name: text().notNull(),
  position: integer().notNull().default(0),
}, (table) => [
  unique("document_folders_owner_id_unique").on(table.ownerId, table.id),
  index("document_folders_parent_idx").on(table.ownerId, table.parentId),
  foreignKey({
    name: "document_folders_parent_fk",
    columns: [table.ownerId, table.parentId],
    foreignColumns: [table.ownerId, table.id],
  }),
]);

export const documents = pgTable("documents", {
  id: uuid().defaultRandom().primaryKey(),
  ownerId: text("owner_id").notNull().references(() => user.id, { onDelete: "cascade" }),
  folderId: uuid("folder_id"),
  title: text().notNull(),
  body: text().notNull().default(""),
  revision: integer().notNull().default(1),
  position: integer().notNull().default(0),
  deletedAt: timestamp("deleted_at", { withTimezone: true }),
}, (table) => [
  index("documents_folder_idx").on(table.ownerId, table.folderId),
  index("documents_owner_deleted_at_idx").on(table.ownerId, table.deletedAt),
  foreignKey({
    name: "documents_folder_fk",
    columns: [table.ownerId, table.folderId],
    foreignColumns: [documentFolders.ownerId, documentFolders.id],
  }),
]);

export const documentVersions = pgTable("document_versions", {
  documentId: uuid("document_id").notNull().references(() => documents.id, { onDelete: "cascade" }),
  revision: integer().notNull(),
  message: varchar({ length: 240 }),
  restoredFromRevision: integer("restored_from_revision"),
  title: text().notNull(),
  body: text().notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  uniqueIndex("document_versions_revision_idx").on(table.documentId, table.revision),
]);

export const documentSaveRequests = pgTable("document_save_requests", {
  documentId: uuid("document_id").notNull().references(() => documents.id, { onDelete: "cascade" }),
  ownerId: text("owner_id").notNull().references(() => user.id, { onDelete: "cascade" }),
  requestId: uuid("request_id").notNull(),
  fingerprint: text().notNull(),
  revision: integer().notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull().default(sql`statement_timestamp() + interval '48 hours'`),
}, (table) => [
  uniqueIndex("document_save_requests_key_idx").on(table.documentId, table.ownerId, table.requestId),
  index("document_save_requests_expires_at_idx").on(table.expiresAt),
]);

export const ideaProjects = pgTable("idea_projects", {
  id: uuid("id").defaultRandom().primaryKey(),
  owner: text("owner").notNull().references(() => user.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  files: jsonb("files").$type<import("../server/domain/ideas/projects").Item[]>().notNull().default([]),
  revision: integer("revision").notNull().default(0),
  operation: uuid("operation"),
}, t => [index("idea_projects_owner_idx").on(t.owner)]);
