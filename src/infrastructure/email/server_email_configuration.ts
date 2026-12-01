import "server-only";
import { z } from "zod";
import type { EmailTransportConnection } from "./EmailTransport";

const environmentSchema = z.object({
  ROTAPRESS_ENVIRONMENT: z
    .enum(["production", "development", "test"])
    .default("production"),
  // "smtp" and "resend" are what older installations wrote; their account is
  // moved into the database by the installer, the update task or Docker start.
  EMAIL_PROVIDER: z
    .enum(["disabled", "smtp", "resend", "development"])
    .default("disabled"),
  EMAIL_REMOTE_DELIVERY_ENABLED: z.enum(["true", "false"]).default("false"),
});

/**
 * The server's email switches. The club's email accounts, including the one set
 * up during installation, live only in the database (Settings → Email); the
 * website never reads a provider password or key from its environment. The only
 * sender configured here is local development capture (Mailpit), restricted to
 * an explicit development or test environment on loopback.
 */
export function serverEmailConfiguration(
  env: Record<string, string | undefined>,
  appUrl: string,
  databaseUrl: string,
): {
  development: EmailTransportConnection | null;
  remoteEnabled: boolean;
  localEnabled: boolean;
} {
  const parsed = environmentSchema.safeParse(env);
  if (!parsed.success)
    throw new Error("Invalid server email environment settings.");
  const settings = parsed.data;
  const remoteEnabled = settings.EMAIL_REMOTE_DELIVERY_ENABLED === "true";
  if (settings.EMAIL_PROVIDER !== "development")
    return { development: null, remoteEnabled, localEnabled: false };
  const database = new URL(databaseUrl);
  if (
    settings.ROTAPRESS_ENVIRONMENT === "production" ||
    !["127.0.0.1", "localhost"].includes(new URL(appUrl).hostname) ||
    !["127.0.0.1", "localhost", "[::1]"].includes(database.hostname) ||
    !["/rotapress", "/rotapress_test"].includes(database.pathname) ||
    (settings.ROTAPRESS_ENVIRONMENT === "test" &&
      database.pathname !== "/rotapress_test")
  )
    throw new Error(
      "Development email requires an explicit local development or test environment.",
    );
  return {
    remoteEnabled,
    localEnabled: true,
    development: {
      provider: "local",
      host: "127.0.0.1",
      port: 11025,
      from: {
        name: "RotaPress development",
        address: "noreply@example.test",
      },
    },
  };
}
