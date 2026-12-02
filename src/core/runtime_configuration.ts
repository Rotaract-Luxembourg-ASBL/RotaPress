import { isAbsolute } from "node:path";
import { z } from "zod";
import {
  databaseEngines,
  databaseTarget,
} from "@/infrastructure/database/database_target";

const schema = z.object({
  ROTAPRESS_DEPLOYMENT: z.enum(["local", "hosted"]).default("local"),
  ROTAPRESS_PROXY: z.enum(["none", "trusted"]).default("none"),
  DATABASE_ENGINE: z.enum(databaseEngines).default("postgresql"),
  DATABASE_URL: z.url(),
  BETTER_AUTH_SECRET: z.string().min(32),
  APP_URL: z.url().default("http://127.0.0.1:3000"),
  INTEGRATION_ENCRYPTION_KEY: z
    .string()
    .regex(/^[a-f0-9]{64}$/i)
    .optional(),
  LUMA_API_REQUESTS_ENABLED: z.enum(["true", "false"]).default("false"),
  FORM_WEBHOOK_REQUESTS_ENABLED: z.enum(["true", "false"]).default("false"),
  CALENDAR_FEED_REQUESTS_ENABLED: z.enum(["true", "false"]).default("false"),
  EMAIL_REMOTE_DELIVERY_ENABLED: z.enum(["true", "false"]).default("false"),
  LUMA_FIXTURE_ORIGIN: z.url().optional(),
  // Private data folder outside the application, for releases that are replaced on
  // update (shared Node hosting). Defaults to the project's .data folder.
  ROTAPRESS_DATA_DIR: z
    .string()
    .refine((value) => isAbsolute(value), "Use an absolute data folder path.")
    .optional(),
  // SHA-256 of the cron key that may start the scheduled jobs through /api/jobs.
  // Unset (Docker supervisor and local development): the endpoint does not exist.
  ROTAPRESS_CRON_KEY_SHA256: z
    .string()
    .regex(/^[a-f0-9]{64}$/)
    .optional(),
  // Set by a prebuilt release's startup file: the folder holding its RELEASE.json.
  // With a data folder, Settings shows Updates (shared Node hosting only).
  ROTAPRESS_RELEASE_ROOT: z
    .string()
    .refine((value) => isAbsolute(value), "Use an absolute release folder path.")
    .optional(),
  // A loopback stand-in for the release feed (release rehearsals and browser checks).
  // Its manifest is still verified with the keys shipped in the release.
  // An empty value counts as unset.
  ROTAPRESS_UPDATE_FEED: z.preprocess(
    (value) => (value === "" ? undefined : value),
    z
      .url({ protocol: /^http$/u, hostname: /^(127\.0\.0\.1|localhost|\[::1\])$/u })
      .optional(),
  ),
});

/** Startup policy is explicit; hosting never relaxes development/test targeting. */
export function runtimeConfiguration(env: Record<string, string | undefined>) {
  const parsed = schema.safeParse(env);
  if (!parsed.success)
    throw new Error(
      `Invalid server configuration: ${parsed.error.issues.map((issue) => issue.path.join(".")).join(", ")}.`,
    );
  const config = parsed.data;
  const database = databaseTarget(config.DATABASE_ENGINE, config.DATABASE_URL);
  const origin = new URL(config.APP_URL);
  if (
    !["http:", "https:"].includes(origin.protocol) ||
    origin.username ||
    origin.password ||
    origin.search ||
    origin.hash ||
    origin.pathname !== "/"
  )
    throw new Error(
      "APP_URL must be the website origin, without credentials, a path or a query.",
    );
  const loopbackOrigin = ["localhost", "127.0.0.1", "[::1]"].includes(
    origin.hostname,
  );
  if (config.ROTAPRESS_DEPLOYMENT === "local") {
    if (
      !database.loopback ||
      !["rotapress", "rotapress_test"].includes(database.database)
    )
      throw new Error(
        "This local release requires a dedicated local RotaPress database.",
      );
    if (!loopbackOrigin || config.ROTAPRESS_PROXY !== "none")
      throw new Error(
        "Local development requires a loopback application origin without a proxy.",
      );
    if (config.LUMA_FIXTURE_ORIGIN && database.database !== "rotapress_test")
      throw new Error(
        "Provider fixtures require the disposable test database.",
      );
  } else {
    if (
      origin.protocol !== "https:" ||
      loopbackOrigin ||
      !origin.hostname.includes(".")
    )
      throw new Error(
        "Hosted RotaPress requires the public HTTPS website address.",
      );
    if (
      database.database !== "rotapress" ||
      !config.INTEGRATION_ENCRYPTION_KEY
    )
      throw new Error(
        "Hosted RotaPress requires its dedicated database and encryption key.",
      );
    if (
      config.LUMA_FIXTURE_ORIGIN ||
      env.EMAIL_PROVIDER === "development" ||
      (env.ROTAPRESS_ENVIRONMENT && env.ROTAPRESS_ENVIRONMENT !== "production")
    )
      throw new Error(
        "Development providers and fixtures cannot run in a hosted installation.",
      );
  }
  // Both engines follow the same rules above. MariaDB parity is proven by the
  // critical suite and both browser journeys on each engine (CI matrix); see
  // docs/development/portable-hosting.md.
  return { ...config, APP_URL: origin.origin };
}
