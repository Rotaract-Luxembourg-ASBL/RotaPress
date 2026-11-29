import { databaseEngine } from "@engine";

/**
 * Configuration for boundary tests that mock every data operation. The placeholder
 * URL matches the build's engine; its pool is created lazily and never connects.
 */
export function boundaryConfig(overrides: Record<string, unknown> = {}) {
  return {
    config: {
      APP_URL: "http://127.0.0.1:3000",
      DATABASE_ENGINE: databaseEngine,
      DATABASE_URL:
        databaseEngine === "mariadb"
          ? "mariadb://rotapress_app:unused@127.0.0.1:1/rotapress_test"
          : "postgres://rotapress_app:unused@127.0.0.1:1/rotapress_test",
      ...overrides,
    },
  };
}
