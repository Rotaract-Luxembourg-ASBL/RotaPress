import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { parseEnv } from "node:util";

/*
 * Runs the bounded scheduled jobs once (scripts/jobs.ts). Shared services compile
 * for one engine, like the web build (next.config.ts): DATABASE_ENGINE from the
 * environment, or from .env.local outside hosting, selects the tsconfig whose
 * @engine and @schema aliases tsx resolves.
 */
const localEngine =
  process.env.ROTAPRESS_DEPLOYMENT !== "hosted" && existsSync(".env.local")
    ? parseEnv(readFileSync(".env.local", "utf8")).DATABASE_ENGINE
    : undefined;
const engine = process.env.DATABASE_ENGINE ?? localEngine ?? "postgresql";
const result = spawnSync(
  process.execPath,
  ["--conditions=react-server", "--import", "tsx", "scripts/jobs.ts"],
  {
    stdio: "inherit",
    windowsHide: true,
    env: {
      ...process.env,
      TSX_TSCONFIG_PATH: engine === "mariadb" ? "db/mariadb/tsconfig.json" : "tsconfig.json",
    },
  },
);
process.exitCode = result.status ?? 1;
