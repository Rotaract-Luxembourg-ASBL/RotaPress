import { mysqlTable, smallint } from "drizzle-orm/mysql-core";

/** Rows of `transaction_lock`; migration 0009 inserts slots 0 to 1023. */
export const transactionLockSlots = 1024;

/**
 * MariaDB-only infrastructure: PostgreSQL holds transaction advisory locks, which
 * MariaDB lacks. Its engine locks one of these fixed rows FOR UPDATE instead, so the
 * lock ends with the transaction (see src/infrastructure/database/mariadb/engine.ts).
 * Guard triggers keep the rows fixed for every account except the migrator.
 */
export const transactionLock = mysqlTable("transaction_lock", {
  slot: smallint("slot", { unsigned: true }).primaryKey(),
});
