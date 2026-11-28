import { defineConfig } from "drizzle-kit";

// MariaDB 11.4 migration stream. PostgreSQL keeps drizzle.config.ts and db/migrations.
export default defineConfig({
  schema: "./db/mariadb/schema/*.ts",
  out: "./db/mariadb/migrations",
  dialect: "mysql",
});
