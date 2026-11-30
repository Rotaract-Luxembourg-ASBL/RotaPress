import { defineConfig } from "drizzle-kit";

// MariaDB 11.4 migration stream. PostgreSQL keeps db/drizzle.config.ts and db/migrations.
// Run from the repository root: node scripts/pnpm.mjs db:generate:mariadb
export default defineConfig({
  schema: "./db/mariadb/schema/*.ts",
  out: "./db/mariadb/migrations",
  dialect: "mysql",
});
