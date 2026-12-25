import { randomInt } from "node:crypto";

// 紛らわしい 0・o・1・l を除いた英小文字と数字。
const alphabet = "abcdefghijkmnpqrstuvwxyz23456789";

export function createSlug() {
  return Array.from({ length: 10 }, () => alphabet[randomInt(alphabet.length)]).join("");
}

// slug が重なったら作り直す。
export async function withUniqueSlug<T>(create: (slug: string) => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await create(createSlug());
    } catch (error) {
      if (attempt === 3 || !isUniqueViolation(error, "organization_slug_unique")) throw error;
    }
  }
}

// Drizzle は PostgreSQL のエラーを cause に入れて投げる。
export function isUniqueViolation(error: unknown, constraint: string) {
  for (let current = error; current instanceof Error; current = current.cause) {
    if ("code" in current && current.code === "23505") return "constraint" in current && current.constraint === constraint;
  }
  return false;
}
