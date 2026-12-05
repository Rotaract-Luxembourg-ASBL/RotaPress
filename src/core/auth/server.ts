import "server-only";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { emailOTP } from "better-auth/plugins";
import { apiKey } from "@better-auth/api-key";
import { oauthProvider } from "@better-auth/oauth-provider";
import {
  APIError,
  addOAuthServerContext,
  createAuthMiddleware,
  getOAuthState,
} from "better-auth/api";
import { authDatabaseProvider } from "@engine";
import * as schema from "@schema/auth";
import * as oauthSchema from "@schema/oauth";
import { automationOAuthValidation, oauthOptions } from "./automation_oauth";
import { config } from "@/core/config";
import { db } from "@/infrastructure/database/client";
import { mailer } from "@/composition/email";
import {
  googleFlowIsCurrent,
  sessionAuthenticationMethod,
  validateProviderIdentity,
} from "./session_policy";
import { googleAuthStore } from "./google_configuration";
import type { GoogleProviderConfiguration } from "./GoogleAuthStore";
import { DomainError } from "../DomainError";
import { signInPolicy } from "./sign_in_policy";
import {
  sendVerificationEmail,
  withVerificationDelivery,
} from "./verification_delivery";
import { RequestLimiter } from "../RequestLimiter";
import { authenticationRateRules, VisitorLimits } from "./visitor_limits";
import { EmailCodeLimits } from "./email_code_limits";
import { emailCodePolicy } from "./email_code_policy";
import { limiterRetention } from "./limiter_retention";

/** Sign-in, OAuth and automation limits for visitors who are not signed in. */
export const visitorLimits = new VisitorLimits(
  new RequestLimiter(db),
  config.ROTAPRESS_PROXY,
);
const emailCodeLimits = new EmailCodeLimits(
  visitorLimits,
  config.BETTER_AUTH_SECRET,
  config.APP_URL.startsWith("https:"),
);

function createAuth(google: GoogleProviderConfiguration | null) {
  async function currentGoogleFlow() {
    const state = await getOAuthState();
    return googleFlowIsCurrent(google?.version, state, (version) =>
      googleAuthStore.accepts(version),
    );
  }
  return betterAuth({
    appName: "RotaPress",
    baseURL: config.APP_URL,
    secret: config.BETTER_AUTH_SECRET,
    trustedOrigins: [config.APP_URL],
    advanced: { ipAddress: { ipAddressHeaders: ["x-real-ip"] } },
    database: drizzleAdapter(db, {
      provider: authDatabaseProvider,
      schema: { ...schema, ...oauthSchema },
      transaction: true,
    }),
    emailAndPassword: { enabled: false },
    socialProviders: google
      ? {
          google: {
            clientId: google.clientId,
            clientSecret: google.clientSecret,
            accessType: "online",
            prompt: "select_account",
            // Better Auth supplies the chooser hint AND checks Google's verified hd claim.
            hd: google.hostedDomain || undefined,
          },
        }
      : {},
    user: {
      validateUserInfo: async ({ user, source }) => {
        const invalid = validateProviderIdentity(user, source);
        if (invalid) return invalid;
        if (source.method === "oauth" && !(await currentGoogleFlow()))
          return {
            error: "GOOGLE_CONFIGURATION_CHANGED",
            errorDescription: "Google settings changed. Start sign-in again.",
          };
      },
    },
    account: {
      accountLinking: {
        enabled: true,
        trustedProviders: ["google"],
        requireLocalEmailVerified: true,
        allowDifferentEmails: false,
        allowUnlinkingAll: false,
      },
      encryptOAuthTokens: true,
      storeStateStrategy: "database",
      skipStateCookieCheck: false,
    },
    session: {
      expiresIn: 60 * 60 * 24 * 7,
      updateAge: 60 * 60 * 24,
      cookieCache: { enabled: false },
      additionalFields: {
        authMethod: { type: "string", input: false, defaultValue: "unknown" },
        authProviderVersion: {
          type: "string",
          input: false,
          returned: false,
          required: false,
        },
      },
    },
    databaseHooks: {
      session: {
        create: {
          before: async (value, context) => {
            const method = sessionAuthenticationMethod(context);
            if (method === "email-otp") await signInPolicy.requireEmailSignIn();
            if (method === "google" && !(await currentGoogleFlow()))
              throw new APIError("FORBIDDEN", {
                message: "Google settings changed. Start sign-in again.",
              });
            return {
              data: {
                ...value,
                authMethod: method,
                authProviderVersion:
                  method === "google" ? google!.version : null,
              },
            };
          },
          after: async (_value, context) => {
            if (google && sessionAuthenticationMethod(context) === "google")
              await googleAuthStore.markVerified(google.version);
          },
        },
      },
    },
    hooks: {
      before: createAuthMiddleware(async (context) => {
        if (
          google &&
          context.path === "/sign-in/social" &&
          context.body?.provider === "google"
        ) {
          await addOAuthServerContext({ googleAuthVersion: google.version });
        }
      }),
    },
    onAPIError: { errorURL: new URL("/sign-in", config.APP_URL).href },
    rateLimit: {
      enabled: true,
      storage: "database",
      window: 60,
      max: 100,
      // Per client address behind the trusted proxy; otherwise installation-wide
      // caps, with per-target buckets checked first (see visitor_limits.ts).
      customRules: authenticationRateRules(config.ROTAPRESS_PROXY),
    },
    plugins: [
      oauthProvider(oauthOptions),
      automationOAuthValidation(),
      apiKey({
        defaultPrefix: "rp_",
        enableMetadata: true,
        enableSessionForAPIKeys: false,
        keyExpiration: {
          defaultExpiresIn: 3600,
          minExpiresIn: 1 / 288,
          maxExpiresIn: 1 / 3,
        },
        rateLimit: { enabled: true, timeWindow: 60000, maxRequests: 120 },
      }),
      emailOTP({
        otpLength: emailCodePolicy.length,
        expiresIn: emailCodePolicy.expiresInSeconds,
        allowedAttempts: emailCodePolicy.attempts,
        storeOTP: "hashed",
        async sendVerificationOTP({ email, otp }) {
          await sendVerificationEmail(() =>
            mailer.sendVerificationCode(email, otp),
          );
        },
      }),
      limiterRetention,
    ],
    logger: { disabled: true },
  });
}

type Auth = ReturnType<typeof createAuth>;
let shared: Auth | undefined;
function sharedAuth() {
  if (shared) return shared;
  const created = createAuth(null);
  shared = created;
  // A start that failed (the database was unavailable at first use) is not kept:
  // the next request creates a new instance. Callers still receive the rejection.
  created.$context.catch(() => {
    if (shared === created) shared = undefined;
  });
  return created;
}

/**
 * Session/OTP operations share the same library, adapter, signing key and cookies.
 * The instance is created on first use: Better Auth starts its plugins as soon as an
 * instance exists, and the OAuth provider then reads and refreshes `oauth_resource`.
 * Importing this module (`next build` collecting page data, a job run with nothing
 * to do) must not query the database or leave that query running at shutdown.
 */
export const auth: Pick<Auth, "api" | "handler" | "$context"> = {
  get api() {
    return sharedAuth().api;
  },
  get handler() {
    return sharedAuth().handler;
  },
  get $context() {
    return sharedAuth().$context;
  },
};

export async function authenticationHandler(
  request: Request,
): Promise<Response> {
  const path = new URL(request.url).pathname;
  if (
    path === "/api/auth/email-otp/send-verification-otp" ||
    path === "/api/auth/sign-in/email-otp"
  ) {
    await signInPolicy.requireEmailSignIn();
    return emailCodeLimits.handle(request, () =>
      path === "/api/auth/email-otp/send-verification-otp"
        ? withVerificationDelivery(() => auth.handler(request))
        : auth.handler(request),
    );
  }
  // Only the scoped, session-bound integration service may manage API keys.
  if (path.startsWith("/api/auth/api-key/"))
    throw new DomainError(
      "API_KEY_ROUTE_DISABLED",
      "Manage connections in Settings → AI assistants or Other apps (API).",
      404,
    );
  if (
    path === "/api/auth/sign-in/social" ||
    path === "/api/auth/callback/google"
  ) {
    const google = await googleAuthStore.runtime();
    if (!google)
      throw new DomainError(
        "GOOGLE_UNCONFIGURED",
        "Google sign-in is unavailable. Contact your club owner.",
        409,
      );
    // Better Auth resolves provider options only once per instance. A fresh
    // request snapshot avoids stale enablement or credentials across workers.
    return createAuth(google).handler(request);
  }
  return auth.handler(request);
}
