import { defineConfig } from "drizzle-kit";

// Run from the repository root: node scripts/pnpm.mjs db:generate
// (paths below are relative to the working directory, not to this file).
export default defineConfig({
  schema: "./db/schema/*.ts",
  out: "./db/migrations",
  dialect: "postgresql",
});
