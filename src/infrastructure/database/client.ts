import "server-only";
import { config } from "@/core/config";
import {
  createDatabase,
  databaseEngine,
  type Database,
  type DatabaseHandle,
} from "@engine";

export type { Database } from "@engine";

// Each build compiles one engine (tsconfig.json or db/mariadb/tsconfig.json).
if (config.DATABASE_ENGINE !== databaseEngine)
  throw new Error(
    `This RotaPress build serves ${databaseEngine}; use a ${config.DATABASE_ENGINE} build or set DATABASE_ENGINE=${databaseEngine}.`,
  );

// One pool per process; development reloads reuse it instead of leaking connections.
const globalDatabase = globalThis as typeof globalThis & {
  rotapressDatabase?: DatabaseHandle;
};
const handle =
  globalDatabase.rotapressDatabase ?? createDatabase(config.DATABASE_URL);
if (process.env.NODE_ENV !== "production")
  globalDatabase.rotapressDatabase = handle;

export const db: Database = handle.db;
export const pingDatabase = () => handle.ping();
export const closeDatabase = () => handle.close();
