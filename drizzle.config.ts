import { defineConfig } from "drizzle-kit";

const presetDatabaseUrl = process.env.DATABASE_URL;

try {
    process.loadEnvFile(".env");
} catch {}

const { DATABASE_URL, POSTGRES_USER, POSTGRES_PASSWORD, POSTGRES_DB, POSTGRES_PORT } = process.env;
const port = POSTGRES_PORT || "5432";
const envDatabaseUrl = DATABASE_URL && !DATABASE_URL.includes("${") && !DATABASE_URL.includes("@db:")
    ? DATABASE_URL : undefined;

export default defineConfig({
    schema: "./src/db/schema.ts",
    out: "./drizzle",
    dialect: "postgresql",
    dbCredentials: {
        url: presetDatabaseUrl && !presetDatabaseUrl.includes("${")
            ? presetDatabaseUrl
            : envDatabaseUrl ?? `postgresql://${encodeURIComponent(POSTGRES_USER!)}:${encodeURIComponent(POSTGRES_PASSWORD!)}@localhost:${port}/${encodeURIComponent(POSTGRES_DB!)}`,
    },
});
