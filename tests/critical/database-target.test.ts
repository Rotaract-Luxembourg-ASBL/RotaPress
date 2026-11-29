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

  it("keeps the web application on PostgreSQL until MariaDB has feature parity", () => {
    expect(() => runtimeConfiguration({
      ...local,
      DATABASE_ENGINE: "mariadb",
      DATABASE_URL: "mariadb://rotapress_app:synthetic@127.0.0.1:53306/rotapress",
    })).toThrow("not yet available");
  });
});
