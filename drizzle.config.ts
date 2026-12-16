import { defineConfig } from "drizzle-kit";

const presetDatabaseUrl = process.env.DATABASE_URL;

try {
    process.loadEnvFile(".env");
} catch {}

const { DATABASE_URL, POSTGRES_USER, POSTGRES_PASSWORD, POSTGRES_DB, POSTGRES_PORT } = process.env;
const port = POSTGRES_PORT || "5432";
function databaseUrl() {
    if (DATABASE_URL && !DATABASE_URL.includes("${")) {
        try {
            const url = new URL(DATABASE_URL);
            // Compose injects the container URL before .env is loaded.
            if (presetDatabaseUrl || url.hostname !== "db") return DATABASE_URL;
        } catch {
            // Fall back to the local PostgreSQL settings.
        }
    }
    return `postgresql://${encodeURIComponent(POSTGRES_USER ?? "")}:${encodeURIComponent(POSTGRES_PASSWORD ?? "")}@localhost:${port}/${encodeURIComponent(POSTGRES_DB ?? "")}`;
}

export default defineConfig({
    schema: "./src/db/schema.ts",
    out: "./drizzle",
    dialect: "postgresql",
    dbCredentials: {
        url: databaseUrl(),
    },
});
