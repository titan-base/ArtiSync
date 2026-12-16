import { Pool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import * as schema from "./schema";
import "server-only";

type Db = ReturnType<typeof drizzle<typeof schema>>;

// 開発時はHMRでモジュールが再評価されるたびにコネクションプールが増えるため、globalThisに保持して使い回す
const globalForDb = globalThis as unknown as { db?: Db };

function createDb(): Db {
    const pool = new Pool({ connectionString: process.env.DATABASE_URL! });
    pool.on("error", (error) => console.error("Unexpected PostgreSQL pool error", error));
    return drizzle(pool, { schema });
}

export const db: Db = globalForDb.db ?? createDb();

if (process.env.NODE_ENV !== "production") {
    globalForDb.db = db;
}
