import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";

const local = (path: string) => fileURLToPath(new URL(path, import.meta.url));

// PostgreSQL 17 engine; tests/config/vitest.mariadb.config.mts selects the MariaDB aliases.
export default defineConfig({
  resolve: { alias: {
    "@schema": local("../../db/schema"),
    "@engine": local("../../src/infrastructure/database/postgresql/engine.ts"),
    "@": local("../../src"),
    "server-only": local("../server-only.ts"),
  } },
  test: { include: ["tests/critical/**/*.test.ts"], fileParallelism: false, testTimeout: 20_000, hookTimeout: 30_000 },
});
