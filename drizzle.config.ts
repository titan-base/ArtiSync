import { defineConfig } from "drizzle-kit";

const presetDatabaseUrl = process.env.DATABASE_URL;

// ホストの .env にある未展開の変数は、接続情報から組み立て直す。
try {
    process.loadEnvFile(".env");
} catch {}

const { POSTGRES_USER, POSTGRES_PASSWORD, POSTGRES_DB, POSTGRES_PORT = "5432" } = process.env;

export default defineConfig({
    schema: "./src/db/schema.ts",
    out: "./drizzle",
    dialect: "postgresql",
    dbCredentials: {
        url: presetDatabaseUrl && !presetDatabaseUrl.includes("${")
            ? presetDatabaseUrl
            : `postgresql://${encodeURIComponent(POSTGRES_USER!)}:${encodeURIComponent(POSTGRES_PASSWORD!)}@localhost:${POSTGRES_PORT}/${POSTGRES_DB}`,
    },
});
