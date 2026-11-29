import { describe, expect, it } from "vitest";
import { runtimeConfiguration } from "../../src/core/runtime_configuration";
import { databaseTarget } from "../../src/infrastructure/database/database_target";

const local = {
  DATABASE_URL: "postgresql://rotapress_app:synthetic@127.0.0.1:55432/rotapress",
  BETTER_AUTH_SECRET: "synthetic-authentication-key-00000000000000",
  APP_URL: "http://127.0.0.1:3000",
};

describe("C12 explicit database engine selection", () => {
  it("defaults to PostgreSQL and keeps its fixed restricted runtime role", () => {
    expect(runtimeConfiguration(local).DATABASE_ENGINE).toBe("postgresql");
    for (const change of [
      { DATABASE_ENGINE: "mysql" },
      { DATABASE_URL: "mariadb://rotapress_app:synthetic@127.0.0.1:53306/rotapress" },
      { DATABASE_URL: "postgresql://cpuser_rotapress_app:synthetic@127.0.0.1:55432/rotapress" },
    ])
      expect(() => runtimeConfiguration({ ...local, ...change })).toThrow();
  });

  it("accepts MariaDB runtime accounts with a matching cPanel-style hosting prefix", () => {
    expect(databaseTarget("mariadb", "mariadb://cpuser_rotapress_app:s@localhost:3306/cpuser_rotapress"))
      .toEqual({ engine: "mariadb", database: "rotapress", loopback: true });
    expect(databaseTarget("mariadb", "mariadb://rotapress_app:s@db.internal:3306/rotapress"))
      .toEqual({ engine: "mariadb", database: "rotapress", loopback: false });
    expect(databaseTarget("mariadb", "mariadb://cpuser_rotapressapp:s@localhost/cpuser_rotapress"))
      .toEqual({ engine: "mariadb", database: "rotapress", loopback: true });
    for (const connection of [
      "postgresql://rotapress_app:s@127.0.0.1:55432/rotapress",
      "mysql://rotapress_app:s@127.0.0.1:3306/rotapress",
      "mariadb://cpuser_rotapress_migrator:s@localhost/cpuser_rotapress",
      "mariadb://root:s@localhost/rotapress",
      "mariadb://cpuser_rotapress_app:s@localhost/other_rotapress",
      "mariadb://cpuser_rotapressapp:s@localhost/other_rotapress",
      "mariadb://CPUSER_rotapress_app:s@localhost/CPUSER_rotapress",
      "mariadb://rotapress_app:s@localhost/rotapress?ssl=false",
    ])
      expect(() => databaseTarget("mariadb", connection), connection).toThrow();
  });

  it("applies the same local and hosted installation rules to MariaDB", () => {
    const mariaDbLocal = {
      ...local,
      DATABASE_ENGINE: "mariadb",
      DATABASE_URL: "mariadb://rotapress_app:synthetic@127.0.0.1:53306/rotapress",
    };
    expect(runtimeConfiguration(mariaDbLocal).DATABASE_ENGINE).toBe("mariadb");
    const hosted = {
      ...mariaDbLocal,
      ROTAPRESS_DEPLOYMENT: "hosted",
      APP_URL: "https://club.example.org",
      DATABASE_URL: "mariadb://cpuser_rotapressapp:synthetic@localhost:3306/cpuser_rotapress",
      INTEGRATION_ENCRYPTION_KEY: "a".repeat(64),
      ROTAPRESS_DATA_DIR: "/home/cpuser/rotapress-data",
    };
    expect(runtimeConfiguration(hosted)).toMatchObject({
      DATABASE_ENGINE: "mariadb",
      APP_URL: "https://club.example.org",
    });
    for (const change of [
      { DATABASE_URL: "mariadb://cpuser_rotapressapp:synthetic@localhost:3306/cpuser_other" },
      { DATABASE_URL: "mariadb://cpuser_rotapressmigrator:synthetic@localhost:3306/cpuser_rotapress" },
      { INTEGRATION_ENCRYPTION_KEY: undefined },
      { APP_URL: "http://club.example.org" },
      { ROTAPRESS_DATA_DIR: "relative/rotapress-data" },
      { EMAIL_PROVIDER: "development" },
    ])
      expect(() => runtimeConfiguration({ ...hosted, ...change }), JSON.stringify(change)).toThrow();
    expect(() => runtimeConfiguration({
      ...mariaDbLocal,
      DATABASE_URL: "mariadb://rotapress_app:synthetic@db.example.org:3306/rotapress",
    })).toThrow("dedicated local RotaPress database");
  });
});
