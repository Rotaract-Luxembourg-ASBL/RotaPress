import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";

const local = (path: string) => fileURLToPath(new URL(path, import.meta.url));

// The critical suite on real MariaDB 11.4: the same tests as vitest.config.mts,
// compiled against the MariaDB engine. Run `node scripts/pnpm.mjs mariadb:prepare` first.
export default defineConfig({
  resolve: { alias: {
    "@schema": local("../../db/mariadb/schema"),
    "@engine": local("../../src/infrastructure/database/mariadb/engine.ts"),
    "@": local("../../src"),
    "server-only": local("../server-only.ts"),
  } },
  test: {
    include: ["tests/critical/**/*.test.ts"],
    // PostgreSQL-only operations: the Docker hosting stack and its content reset.
    exclude: ["tests/critical/hosting.test.ts", "tests/critical/content-reset.test.ts"],
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
});
