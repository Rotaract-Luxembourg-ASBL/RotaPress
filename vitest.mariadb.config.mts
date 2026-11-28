import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";

// Real MariaDB 11.4 checks; run `node scripts/pnpm.mjs mariadb:prepare` first.
export default defineConfig({
  resolve: { alias: {
    "@": fileURLToPath(new URL("./src", import.meta.url)),
    "server-only": fileURLToPath(new URL("./tests/server-only.ts", import.meta.url)),
  } },
  test: { include: ["tests/mariadb/**/*.test.ts"], fileParallelism: false, testTimeout: 30_000, hookTimeout: 60_000 },
});
