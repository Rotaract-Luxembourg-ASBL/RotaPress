import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { existsSync, unlinkSync } from "node:fs";
import { createServer } from "node:http";
import { CpanelError, cpanelClient, findUapi, processesArePrivate } from "./cpanel.mjs";
import {
  clearPending,
  completeInstallation,
  readPending,
  savePending,
  secretFields,
  validateDatabaseAccess,
  validateSite,
} from "./install_steps.mjs";
import {
  closedPage,
  donePage,
  keyPage,
  manualPage,
  page,
  reviewPage,
  settingsPage,
} from "./installer_pages.mjs";
import { applyProvisioning, finishProvisioning, planProvisioning } from "./provisioning.mjs";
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
 * On cPanel it creates the database and both accounts itself after the owner
 * reviews them; elsewhere the operator enters accounts they created.
 */

const sessionSeconds = 30 * 60;
const maximumKeyFailures = 10;
const provisionWindowMs = 15 * 60_000;
const maximumProvisionAttempts = 6;
const pageHeaders = {
  "Content-Type": "text/html; charset=utf-8",
  "Cache-Control": "no-store",
  "Content-Security-Policy":
    "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  // same-origin, not no-referrer: with no-referrer, browsers send `Origin: null` on
  // form posts, which the same-origin check below must otherwise refuse.
  "Referrer-Policy": "same-origin",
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

/**
 * A message the operator can act on. RotaPress refusals and cPanel refusals
 * (redacted) are shown; driver and system errors can quote account names, so only
 * their code is shown.
 */
function failureMessage(error) {
  if (error instanceof CpanelError || (error instanceof Error && !("code" in error) && !("errno" in error)))
    return error.message;
  const code = /^[A-Z][A-Z0-9_]{2,40}$/u.test(error?.code ?? "") ? error.code : "INSTALL_STEP_FAILED";
  return `The installation stopped (${code}). Check the database and try again.`;
}

/** Whether cPanel can create the database here, with the plan or the reason why not. */
async function automaticSetup(files, env) {
  const command = findUapi(env);
  if (!command)
    return { reason: "This hosting account does not offer cPanel's database tools to RotaPress, so create the database yourself." };
  if (!processesArePrivate())
    return { reason: "Other hosting accounts on this server can see running programs, so RotaPress will not pass generated passwords to cPanel here. Create the database yourself." };
  const cpanel = cpanelClient(command);
  try {
    return { cpanel, plan: await planProvisioning(cpanel, files) };
  } catch (error) {
    return { reason: `${failureMessage(error)} Create the database yourself.` };
  }
}

export function startInstaller({ env = process.env, listen = true, exitAfterInstall = true } = {}) {
  const files = dataFiles(dataDirectory(env));
  ensurePrivateDirectory(files.directory);
  const signing = installerSecret(files);
  const key = issueInstallKey(files);
  const keyFile = displayPath(files.installKey);
  // The database server as cPanel accounts reach it; localhost unless the host differs.
  const address = /^[A-Za-z0-9.-]{1,253}:\d{1,5}$/u.test(env.ROTAPRESS_DATABASE_ADDRESS ?? "")
    ? env.ROTAPRESS_DATABASE_ADDRESS
    : "localhost:3306";
  let failures = 0;
  let busy = false;
  const attempts = [];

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
    // A privacy-restricted origin counts only when the browser states same-origin.
    if (origin === "null") return request.headers["sec-fetch-site"] === "same-origin";
    try {
      return new URL(origin).host === request.headers.host;
    } catch {
      return false;
    }
  };
  const csrfFor = (current) => sign(`csrf:${current.nonce}`);
  const publicValues = (form) =>
    Object.fromEntries(Object.entries(form).filter(([name]) => !secretFields.has(name) && name !== "csrf"));
  const manualDefaults = { databaseHost: "localhost", databasePort: "3306" };
  const finish = (response, current, result, names) => {
    clearPending(files);
    finishProvisioning(files);
    send(response, 200, donePage({ ...result, files, names }));
    // The next process serves the website with the restricted account only.
    if (exitAfterInstall) response.once("finish", () => setTimeout(() => process.exit(0), 500));
  };

  async function key_(request, response) {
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

  async function settings(request, response, current, form) {
    const { errors, site } = validateSite(form);
    if (errors.length) return send(response, 400, settingsPage({ values: publicValues(form), errors, csrf: csrfFor(current) }));
    savePending(files, current.nonce, site, publicValues(form));
    const setup = await automaticSetup(files, env);
    if (setup.reason) return send(response, 200, manualPage({ values: manualDefaults, reason: setup.reason, csrf: csrfFor(current) }));
    return send(response, 200, reviewPage({ plan: setup.plan, csrf: csrfFor(current) }));
  }

  async function provision(request, response, current, form, pending) {
    const now = Date.now();
    while (attempts.length && attempts[0] < now - provisionWindowMs) attempts.shift();
    if (attempts.length >= maximumProvisionAttempts)
      return send(response, 429, page("Install", "<h1>Too many attempts</h1><p>Wait 15 minutes, then reload the installer.</p>"));
    attempts.push(now);
    const setup = await automaticSetup(files, env);
    if (setup.reason) return send(response, 200, manualPage({ values: manualDefaults, reason: setup.reason, csrf: csrfFor(current) }));
    const { cpanel, plan } = setup;
    const review = (status, errors, shown = plan) =>
      send(response, status, reviewPage({ plan: shown, errors, csrf: csrfFor(current) }));
    // After an attempt, show what exists now, so a retry is reviewed as it will run.
    const reviewAgain = async (errors) => review(422, errors, await planProvisioning(cpanel, files).catch(() => plan));
    if (plan.problems.length) return review(409, []);
    if (plan.database.action === "reuse" && form.reuse !== "yes")
      return review(400, [`Confirm that RotaPress may use the existing empty database ${plan.names.database}.`]);
    try {
      const access = await applyProvisioning(cpanel, files, plan, { reuseApproved: form.reuse === "yes", address });
      const { failed, result } = await completeInstallation(files, pending.site, access);
      if (failed.length) return reviewAgain(failed);
      return finish(response, current, result, plan.names);
    } catch (error) {
      return reviewAgain([`${failureMessage(error)} Anything already created is kept; trying again continues from there.`]);
    }
  }

  async function manual(request, response, current, form, pending) {
    const values = { ...manualDefaults, ...publicValues(form) };
    const { errors, access } = validateDatabaseAccess(form);
    if (errors.length) return send(response, 400, manualPage({ values, errors, csrf: csrfFor(current) }));
    try {
      const { failed, result } = await completeInstallation(files, pending.site, access);
      if (failed.length) return send(response, 422, manualPage({ values, errors: failed, csrf: csrfFor(current) }));
      return finish(response, current, result, null);
    } catch (error) {
      return send(response, 422, manualPage({ values, errors: [failureMessage(error)], csrf: csrfFor(current) }));
    }
  }

  async function route(request, response) {
    const url = new URL(request.url ?? "/", "http://installer");
    const path = url.pathname;
    if (existsSync(files.runtime)) return send(response, 200, closedPage());
    if (request.method === "GET" && path === "/api/health")
      return send(response, 503, JSON.stringify({ status: "installing" }), { "Content-Type": "application/json" });
    if (request.method === "GET") {
      if (path !== "/install") return send(response, 303, "", { Location: "/install" });
      const current = session(request);
      if (!current) return send(response, 200, keyPage({ keyFile }));
      const pending = readPending(files, current.nonce);
      if (url.searchParams.get("manual") === "1" && pending)
        return send(response, 200, manualPage({ values: manualDefaults, csrf: csrfFor(current) }));
      return send(response, 200, settingsPage({
        values: pending?.values ?? { siteUrl: `https://${request.headers.host ?? ""}`, emailProvider: "smtp" },
        csrf: csrfFor(current),
      }));
    }
    const steps = ["/install/key", "/install/settings", "/install/provision", "/install/manual"];
    if (request.method !== "POST" || !steps.includes(path))
      return send(response, 404, page("Not found", "<h1>Not found</h1><p>Open /install to continue.</p>"));
    if (!sameOrigin(request)) return send(response, 403, keyPage({ keyFile, errors: ["Open the installer directly in your browser."] }));
    if (path === "/install/key") return key_(request, response);
    const current = session(request);
    if (!current) return send(response, 401, keyPage({ keyFile, errors: ["Your installer session ended. Restart the Node.js application to issue a new key."] }));
    const form = await readForm(request, 16_384);
    if (!same(form.csrf ?? "", csrfFor(current)))
      return send(response, 403, keyPage({ keyFile, errors: ["Open the installer directly in your browser."] }));
    if (busy) return send(response, 409, page("Install", "<h1>Installation in progress</h1><p>Wait a minute, then reload the installer.</p>"));
    busy = true;
    try {
      if (path === "/install/settings") return await settings(request, response, current, form);
      const pending = readPending(files, current.nonce);
      if (!pending)
        return send(response, 400, settingsPage({ values: {}, errors: ["Enter the website details again."], csrf: csrfFor(current) }));
      if (path === "/install/provision") return await provision(request, response, current, form, pending);
      return await manual(request, response, current, form, pending);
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
