import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";

const local = (path: string) => fileURLToPath(new URL(path, import.meta.url));

// Real MariaDB 11.4 checks; run `node scripts/pnpm.mjs mariadb:prepare` first.
export default defineConfig({
  resolve: { alias: {
    "@schema": local("../../db/mariadb/schema"),
    "@engine": local("../../src/infrastructure/database/mariadb/engine.ts"),
    "@": local("../../src"),
    "server-only": local("../server-only.ts"),
  } },
  test: { include: ["tests/mariadb/**/*.test.ts"], fileParallelism: false, testTimeout: 30_000, hookTimeout: 60_000 },
});
