import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { existsSync, unlinkSync } from "node:fs";
import { createServer } from "node:http";
import {
  assertFreshDatabase,
  installationChecks,
  prepareDatabase,
  saveSettings,
  secretFields,
  validateInstallation,
} from "./install_steps.mjs";
import { closedPage, donePage, keyPage, page, settingsPage } from "./installer_pages.mjs";
import {
  dataDirectory,
  dataFiles,
  displayPath,
  ensurePrivateDirectory,
  installerSecret,
  issueInstallKey,
  sameSecret,
} from "./settings.mjs";

/*
 * Guided installer for a prebuilt release, served by server.js until private
 * settings exist. It accepts no settings before the one-time install key, which
 * only someone with access to the hosting account's files can read. Sessions are
 * signed with a per-installation secret, so several application processes agree.
 */

const sessionSeconds = 30 * 60;
const maximumKeyFailures = 10;
const pageHeaders = {
  "Content-Type": "text/html; charset=utf-8",
  "Cache-Control": "no-store",
  "Content-Security-Policy":
    "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "no-referrer",
};

async function readForm(request, limit) {
  if (!/^application\/x-www-form-urlencoded\b/u.test(request.headers["content-type"] ?? ""))
    throw Object.assign(new Error("form"), { status: 415 });
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > limit) throw Object.assign(new Error("form"), { status: 413 });
    chunks.push(chunk);
  }
  return Object.fromEntries(new URLSearchParams(Buffer.concat(chunks).toString("utf8")));
}

/** A database or network failure as an error code only, never a message or credential. */
const failureCode = (error) =>
  /^[A-Z][A-Z0-9_]{2,40}$/u.test(error?.code ?? "") ? error.code : "INSTALL_STEP_FAILED";

export function startInstaller({ env = process.env, listen = true, exitAfterInstall = true } = {}) {
  const files = dataFiles(dataDirectory(env));
  ensurePrivateDirectory(files.directory);
  const signing = installerSecret(files);
  const key = issueInstallKey(files);
  let failures = 0;
  let busy = false;
  const keyFile = displayPath(files.installKey);

  const sign = (value) => createHmac("sha256", signing).update(value).digest("base64url");
  const same = (left, right) => {
    const a = Buffer.from(String(left));
    const b = Buffer.from(String(right));
    return a.length === b.length && timingSafeEqual(a, b);
  };
  const session = (request) => {
    const cookie = /(?:^|;\s*)rotapress_install=([A-Za-z0-9_.-]{1,200})/u.exec(request.headers.cookie ?? "")?.[1];
    const [expires, nonce, signature] = cookie?.split(".") ?? [];
    if (!signature || !same(signature, sign(`${expires}.${nonce}`))) return null;
    return Number(expires) > Date.now() / 1000 ? { nonce } : null;
  };
  const send = (response, status, html, extra = {}) => {
    response.writeHead(status, { ...pageHeaders, ...extra });
    response.end(html);
  };
  const sameOrigin = (request) => {
    const origin = request.headers.origin;
    if (!origin) return request.headers["sec-fetch-site"] !== "cross-site";
    try {
      return new URL(origin).host === request.headers.host;
    } catch {
      return false;
    }
  };
  const settingsForm = (response, status, current, values, errors) =>
    send(response, status, settingsPage({ values, errors, csrf: sign(`csrf:${current.nonce}`) }));

  async function route(request, response) {
    const path = new URL(request.url ?? "/", "http://installer").pathname;
    if (existsSync(files.runtime)) return send(response, 200, closedPage());
    if (request.method === "GET" && path === "/api/health")
      return send(response, 503, JSON.stringify({ status: "installing" }), { "Content-Type": "application/json" });
    if (request.method === "GET") {
      if (path !== "/install") return send(response, 303, "", { Location: "/install" });
      const current = session(request);
      return current
        ? settingsForm(response, 200, current, { databaseHost: "localhost", databasePort: "3306", siteUrl: `https://${request.headers.host ?? ""}` }, [])
        : send(response, 200, keyPage({ keyFile }));
    }
    if (request.method !== "POST" || !["/install/key", "/install/settings"].includes(path))
      return send(response, 404, page("Not found", "<h1>Not found</h1><p>Open /install to continue.</p>"));
    if (!sameOrigin(request)) return send(response, 403, keyPage({ keyFile, errors: ["Open the installer directly in your browser."] }));
    if (path === "/install/key") {
      const form = await readForm(request, 4096);
      if (failures >= maximumKeyFailures || !existsSync(files.installKey) || key.expiresAt <= Date.now()) {
        // Used, expired or attacked: a restart issues a new key in the private folder.
        if (existsSync(files.installKey) && failures >= maximumKeyFailures) unlinkSync(files.installKey);
        return send(response, 429, keyPage({ keyFile, errors: ["This install key can no longer be used. Restart the Node.js application to issue a new key."] }));
      }
      if (!/^[A-Za-z0-9_-]{43}$/u.test(form.key ?? "") || !sameSecret(form.key, key.hash)) {
        failures += 1;
        return send(response, 401, keyPage({ keyFile, errors: ["That install key is not valid."] }));
      }
      unlinkSync(files.installKey);
      const expires = Math.floor(Date.now() / 1000) + sessionSeconds;
      const nonce = randomBytes(16).toString("base64url");
      return send(response, 303, "", {
        Location: "/install",
        "Set-Cookie": `rotapress_install=${expires}.${nonce}.${sign(`${expires}.${nonce}`)}; Path=/install; Max-Age=${sessionSeconds}; HttpOnly; Secure; SameSite=Strict`,
      });
    }
    const current = session(request);
    if (!current) return send(response, 401, keyPage({ keyFile, errors: ["Your installer session ended. Restart the Node.js application to issue a new key."] }));
    const form = await readForm(request, 16_384);
    if (!same(form.csrf ?? "", sign(`csrf:${current.nonce}`)))
      return send(response, 403, keyPage({ keyFile, errors: ["Open the installer directly in your browser."] }));
    const values = Object.fromEntries(Object.entries(form).filter(([name]) => !secretFields.has(name) && name !== "csrf"));
    if (busy) return settingsForm(response, 409, current, values, ["An installation is already running. Wait a minute, then reload."]);
    const { errors, settings } = validateInstallation(form);
    if (errors.length) return settingsForm(response, 400, current, values, errors);
    busy = true;
    try {
      const failed = await installationChecks(settings);
      if (failed.length) return settingsForm(response, 422, current, values, failed);
      await assertFreshDatabase(settings);
      const claim = await prepareDatabase(settings);
      const result = saveSettings(files, settings, claim);
      send(response, 200, donePage({ ...result, files }));
      // The next process serves the website with the restricted account only.
      if (exitAfterInstall) response.once("finish", () => setTimeout(() => process.exit(0), 500));
    } catch (error) {
      // RotaPress refusals are actionable and hold no credentials; driver and system
      // errors can quote account names, so only their code is shown.
      const own = error instanceof Error && !("code" in error) && !("errno" in error);
      return settingsForm(response, 422, current, values, [
        own ? error.message : `The installation stopped (${failureCode(error)}). Check the database accounts and try again.`,
      ]);
    } finally {
      busy = false;
    }
  }

  const server = createServer((request, response) => {
    route(request, response).catch((error) => {
      if (!response.headersSent)
        send(response, Number.isInteger(error?.status) ? error.status : 500,
          keyPage({ keyFile, errors: ["The request could not be read. Open the installer directly in your browser."] }));
      else response.destroy();
    });
  });
  // Passenger intercepts listen(); HOSTNAME binds elsewhere, as for Next.js.
  if (listen) server.listen(Number(env.PORT) || 3000, env.HOSTNAME || undefined);
  return server;
}
