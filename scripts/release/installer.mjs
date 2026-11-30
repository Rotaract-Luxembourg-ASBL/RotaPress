import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, unlinkSync } from "node:fs";
import { createServer } from "node:http";
import { userInfo } from "node:os";
import { cpanelClient, findUapi, processesArePrivate } from "./cpanel.mjs";
import { addToCrontab, describeOutcome, inspectCrontab, taskIds } from "./crontab.mjs";
import { sendSetupEmail, sendTestEmail } from "./owner_email.mjs";
import { httpsToken, runHostingChecks } from "./hosting_checks.mjs";
import { failureMessage, InstallBusy, InstallFailure, readJob, startJob } from "./install_job.mjs";
import {
  clearPending,
  completeInstallation,
  readPending,
  savePending,
  secretFields,
  validateDatabaseAccess,
  validateSite,
} from "./install_steps.mjs";
import { insecureForm, pageHeaders, readForm, sameOrigin, sessions } from "./installer_http.mjs";
import { detailsPage, manualPage, messagePage, reviewPage } from "./installer_pages.mjs";
import { checksPage, closedPage, donePage, progressPage } from "./installer_status_pages.mjs";
import { layoutOf } from "./layout.mjs";
import { applyProvisioning, finishProvisioning, planProvisioning } from "./provisioning.mjs";
import {
  cronCommand,
  dataDirectory,
  dataFiles,
  displayPath,
  ensurePrivateDirectory,
  installerSecret,
  issueInstallKey,
  releaseRoot,
  sameSecret,
  updateCommand,
} from "./settings.mjs";

/*
 * Guided installer for a prebuilt release, served by server.js until private
 * settings exist. It opens with "Check your hosting", run on the server; account
 * details and settings need the one-time install key, which only someone with
 * access to the hosting account's files can read. On cPanel it creates the
 * database and both accounts after the owner reviews them; elsewhere the owner
 * enters accounts they created. Installation runs as a background job whose
 * progress every application process can show.
 */

const maximumKeyFailures = 10;
const provisionWindowMs = 15 * 60_000;
const maximumProvisionAttempts = 6;
const maximumEmailTests = 10;
const freshness = { server: 60_000, full: 120_000 };
// "Check again" waits this long after the last start: before the key, longer, as a rate limit.
const recheckGapMs = { server: 10_000, full: 2_000 };
const serverRunGapMs = 3_000;

/** Whether cPanel can create the database here, with the plan or the reason why not. */
async function automaticSetup(files, env) {
  const command = findUapi(env);
  if (!command)
    return { reason: "This hosting account does not offer cPanel's database tools to RotaPress, so create the database yourself." };
  if (!processesArePrivate())
    return { reason: "Other hosting accounts on this server can see running programs, so RotaPress will not pass generated passwords to cPanel here. Create the database yourself." };
  const cpanel = cpanelClient(command);
  try {
    const plan = await planProvisioning(cpanel, files);
    if (plan.database.action === "create") {
      const quota = await cpanel.databaseQuota();
      if (quota?.max && quota.count >= quota.max)
        return { reason: `Your plan allows ${quota.max} databases and all of them are in use. Delete one you no longer need in cPanel → MySQL Databases, or ask your host to raise the limit, then check again.` };
    }
    return { cpanel, plan };
  } catch (error) {
    const message = failureMessage(error);
    // Plain words first; cPanel's own text stays behind "Technical details" for the host.
    if (/^cPanel did not answer/u.test(message))
      return { detail: message, reason: "cPanel's database tools cannot run from Node.js applications on this hosting, so RotaPress cannot create the database for you. Create it in cPanel and connect it here." };
    if (/^cPanel refused/u.test(message))
      return { detail: message, reason: "cPanel refused RotaPress's request for your database settings. Create the database in cPanel and connect it here, or ask your host to turn on MySQL Databases." };
    return { reason: `${message} Create the database yourself.` };
  }
}

/** Step names that say what this attempt will actually do. */
const labelsFor = (plan) => ({
  database: {
    create: `Create the database ${plan.names.database}`,
    resume: `Continue with the database ${plan.names.database}`,
    reuse: `Use the existing empty database ${plan.names.database}`,
  }[plan.database.action],
  accounts: Object.values(plan.accounts).every((account) => account.exists)
    ? "Continue with the two database accounts"
    : "Create the two database accounts",
});

/**
 * The names the owner creates by hand, from the hosting account's name: cPanel's
 * database prefix is the account name and an underscore (for example rotaract_).
 * Without a usable account name the form shows examples instead.
 */
export function manualNames(account = (() => {
  try {
    return userInfo().username;
  } catch {
    return "";
  }
})()) {
  if (!/^[a-z][a-z0-9]{0,15}$/u.test(account)) return {};
  return {
    databaseName: `${account}_rotapress`,
    migratorUser: `${account}_rotapressmigrator`,
    runtimeUser: `${account}_rotapressapp`,
  };
}

/**
 * The owner's consent to add the scheduled tasks, from the review or manual page.
 * Without those pages' fields (Try again after a stopped installation), the
 * consent given with the first attempt applies.
 */
function consentFrom(form, pending) {
  if (form.scheduleOffered !== "1") return pending?.schedule ?? null;
  const tasks = String(form.scheduleTasks ?? "").split(",");
  if (form.schedule !== "yes" || !tasks.every((id) => taskIds.includes(id)) || new Set(tasks).size !== tasks.length ||
      !/^[a-f0-9]{64}$/u.test(form.scheduleFingerprint ?? ""))
    return null;
  return { tasks, fingerprint: form.scheduleFingerprint };
}

const hostOf = (request) => {
  const host = String(request.headers.host ?? "").toLowerCase();
  return /^[a-z0-9.:[\]-]{1,260}$/u.test(host) ? host : "";
};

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
  const session = sessions(signing);
  const runs = { server: null, full: null };
  const attempts = [];
  const emailTests = [];
  let failures = 0;
  let exiting = false;

  // RotaPress's scheduled tasks for this installation, which the owner may let the
  // installer add to Cron Jobs; the review pages show the exact lines first. As in
  // Settings, the update task only from the stable application folder.
  const scheduledTasks = () => {
    const update = layoutOf(releaseRoot).stable ? updateCommand(files) : null;
    return [{ id: "jobs", command: cronCommand(files) }, ...(update ? [{ id: "update", command: update }] : [])];
  };
  const scheduleOffer = () => inspectCrontab({ tasks: scheduledTasks(), dataDirectory: files.directory, env });

  const send = (response, status, html, extra = {}) => {
    response.writeHead(status, { ...pageHeaders, ...extra });
    response.end(html);
  };
  const redirect = (response, location, extra = {}) => send(response, 303, "", { ...extra, Location: location });
  const publicValues = (form) =>
    Object.fromEntries(Object.entries(form).filter(([name]) => !secretFields.has(name) && name !== "csrf"));
  const [databaseHost, databasePort] = address.split(":");
  const manualDefaults = {
    databaseHost,
    databasePort,
    ...(process.platform === "linux" ? manualNames() : {}),
  };
  // The next process serves the website with the restricted account only.
  const exitSoon = (response) => {
    if (!exitAfterInstall || exiting) return;
    exiting = true;
    response.once("finish", () => setTimeout(() => process.exit(0), 500));
  };

  /** The latest check run of a scope, started or restarted when needed. */
  function checks(scope, host, restart = false) {
    const now = Date.now();
    const current = runs[scope];
    if (current) {
      if (!current.finishedAt) return current;
      if (scope === "server" && now - current.startedAt < serverRunGapMs) return current;
      if (current.host === host && (restart ? now - current.startedAt < recheckGapMs[scope] : now - current.finishedAt < freshness[scope]))
        return current;
    }
    const run = { host, startedAt: now, finishedAt: null, results: {}, mode: null, plan: null };
    runs[scope] = run;
    runHostingChecks(scope, { files, env, address, host, signing }, (id, result) => {
      run.results[id] = result;
    })
      .then((outcome) => Object.assign(run, outcome))
      .catch(() => undefined) // A check that could not finish is shown as unavailable.
      .finally(() => {
        run.finishedAt = Date.now();
      });
    return run;
  }
  const publicChecks = (request, errors) =>
    checksPage({ run: checks("server", hostOf(request)), full: false, keyFile, errors });

  async function finishInstall(step, site, access, names, consent) {
    const { failed, result } = await completeInstallation(files, site, access, step);
    if (failed.length) throw new InstallFailure(failed);
    clearPending(files);
    finishProvisioning(files);
    // Never fails the installation: the link is also shown once and saved privately.
    const setupEmail = await step("email", () => sendSetupEmail(site, result.setupLink));
    // Only with the owner's consent, and never failing the installation: otherwise the
    // last page shows how to add the task in cPanel.
    const scheduled = consent
      ? await step("schedule", () => addToCrontab({ tasks: scheduledTasks(), consent, dataDirectory: files.directory, by: "installer", env }))
        // addToCrontab never throws once it may have written: this is a failure before.
        .catch(() => ({ outcome: "failed", reason: "RotaPress could not prepare the change.", detail: null }))
      : null;
    // Leave room to show the result; then the next process serves the website.
    if (exitAfterInstall) setTimeout(() => process.exit(0), 15 * 60_000).unref();
    return {
      names, cron: result.cron, health: result.health, appUrl: site.appUrl,
      setupEmail: { sent: setupEmail.ok, message: setupEmail.message, to: site.ownerEmail },
      schedule: scheduled && {
        outcome: scheduled.outcome, added: scheduled.added ?? [], lines: scheduled.lines ?? [],
        message: describeOutcome(scheduled), detail: scheduled.detail ?? null,
      },
    };
  }
  const begin = (kind, labels, schedule, work) => {
    try {
      startJob(files, { kind, labels, schedule }, work);
    } catch (error) {
      if (!(error instanceof InstallBusy)) throw error; // Already running: show its progress.
    }
  };

  async function key_(request, response) {
    const form = await readForm(request, 4096);
    if (insecureForm(request))
      return send(response, 400, publicChecks(request, [`Open https://${hostOf(request)}/install: the installer works only over HTTPS. Your key has not been used.`]));
    if (failures >= maximumKeyFailures || !existsSync(files.installKey) || key.expiresAt <= Date.now()) {
      // Used, expired or attacked: a restart issues a new key in the private folder.
      if (existsSync(files.installKey) && failures >= maximumKeyFailures) unlinkSync(files.installKey);
      return send(response, 429, publicChecks(request, ["This install key can no longer be used. Open Setup Node.js App and restart the application to issue a new key."]));
    }
    if (!/^[A-Za-z0-9_-]{43}$/u.test(form.key ?? "") || !sameSecret(form.key, key.hash)) {
      failures += 1;
      return send(response, 401, publicChecks(request, ["That install key is not valid. Copy the whole first line of the file."]));
    }
    unlinkSync(files.installKey);
    return redirect(response, "/install", { "Set-Cookie": session.cookie(randomBytes(16).toString("base64url")) });
  }

  /** "Send test email": the entered provider sends one message to the owner email. */
  async function emailTest(request, response, current, form) {
    const scripted = request.headers["x-installer-fetch"] === "1";
    const now = Date.now();
    while (emailTests.length && emailTests[0] < now - provisionWindowMs) emailTests.shift();
    const { errors, site } = validateSite(form);
    let outcome;
    if (errors.length) outcome = { ok: false, message: errors.join(" ") };
    else if (emailTests.length >= maximumEmailTests)
      outcome = { ok: false, message: "Too many test emails. Wait 15 minutes, then try again." };
    else {
      emailTests.push(now);
      outcome = await sendTestEmail(site);
    }
    if (scripted)
      return send(response, 200, JSON.stringify(outcome), { "Content-Type": "application/json; charset=utf-8" });
    return send(response, 200, detailsPage({ values: publicValues(form), csrf: session.csrf(current), emailTest: outcome }));
  }

  async function review(response, current, pending, extra = {}) {
    const csrf = session.csrf(current);
    const [setup, schedule] = await Promise.all([automaticSetup(files, env), scheduleOffer()]);
    const offer = { schedule, chosen: Boolean(pending.schedule) };
    if (setup.reason) return send(response, 200, manualPage({ values: manualDefaults, reason: setup.reason, detail: setup.detail, csrf, ...offer }), extra);
    return send(response, 200, reviewPage({ plan: setup.plan, values: pending.values, csrf, ...offer }), extra);
  }

  async function provision(response, current, form, pending) {
    const csrf = session.csrf(current);
    if (readJob(files)?.state === "running") return redirect(response, "/install/progress");
    const now = Date.now();
    while (attempts.length && attempts[0] < now - provisionWindowMs) attempts.shift();
    if (attempts.length >= maximumProvisionAttempts)
      return send(response, 429, messagePage("Install", "Too many attempts", "Wait 15 minutes, then open the installer again. Nothing else was changed."));
    attempts.push(now);
    const consent = consentFrom(form, pending);
    const offer = async () => ({ schedule: await scheduleOffer(), chosen: Boolean(consent) });
    const setup = await automaticSetup(files, env);
    if (setup.reason) return send(response, 200, manualPage({ values: manualDefaults, reason: setup.reason, detail: setup.detail, csrf, ...await offer() }));
    const { cpanel, plan } = setup;
    const again = async (status, errors) => send(response, status, reviewPage({ plan, values: pending.values, errors, csrf, ...await offer() }));
    if (plan.problems.length) return again(409, []);
    if (plan.database.action === "reuse" && form.reuse !== "yes")
      return again(400, [`Confirm that RotaPress may use the existing empty database ${plan.names.database}.`]);
    // Kept for Try again, which shows no consent field.
    savePending(files, current.nonce, pending.site, pending.values, consent);
    begin("automatic", labelsFor(plan), Boolean(consent), async (step) => {
      const access = await applyProvisioning(cpanel, files, plan, { reuseApproved: form.reuse === "yes", address, step });
      return finishInstall(step, pending.site, access, plan.names, consent);
    });
    return redirect(response, "/install/progress");
  }

  async function manual(response, current, form, pending) {
    const values = { ...manualDefaults, ...publicValues(form) };
    const consent = consentFrom(form, pending);
    const { errors, access } = validateDatabaseAccess(form);
    if (errors.length)
      return send(response, 400, manualPage({ values, errors, csrf: session.csrf(current), schedule: await scheduleOffer(), chosen: Boolean(consent) }));
    savePending(files, current.nonce, pending.site, pending.values, consent);
    begin("manual", {}, Boolean(consent), (step) => finishInstall(step, pending.site, access, null, consent));
    return redirect(response, "/install/progress");
  }

  async function show(request, response, current, url) {
    const path = url.pathname;
    const host = hostOf(request);
    if (path === "/install" && url.searchParams.get("again") === "1") {
      checks(current ? "full" : "server", host, true);
      return redirect(response, "/install");
    }
    if (!current) return path === "/install" ? send(response, 200, publicChecks(request)) : redirect(response, "/install");
    // Activity keeps the session for another 30 minutes.
    const extra = { "Set-Cookie": session.cookie(current.nonce) };
    const csrf = session.csrf(current);
    const job = readJob(files);
    if (path === "/install/progress")
      return job ? send(response, 200, progressPage({ job, csrf }), extra) : redirect(response, "/install/review", extra);
    if (job?.state === "running") return redirect(response, "/install/progress", extra);
    const pending = readPending(files, current.nonce);
    if (path === "/install/details")
      return send(response, 200, detailsPage({ values: pending?.values ?? { siteUrl: `https://${host}`, emailProvider: "smtp" }, csrf }), extra);
    if (path === "/install/review" || path === "/install/manual") {
      if (!pending) return redirect(response, "/install/details", extra);
      if (path === "/install/manual")
        return send(response, 200, manualPage({ values: manualDefaults, csrf, schedule: await scheduleOffer(), chosen: Boolean(pending.schedule) }), extra);
      return review(response, current, pending, extra);
    }
    if (path !== "/install") return redirect(response, "/install", extra);
    return send(response, 200, checksPage({ run: checks("full", host), full: true, keyFile, csrf }), extra);
  }

  /** After the settings exist: the result once, then the website takes over. */
  function installed(request, response, current, path) {
    const job = readJob(files);
    if (job?.state === "running") // The last step is still finishing.
      return send(response, 200, current ? progressPage({ job, csrf: session.csrf(current) }) : closedPage());
    exitSoon(response);
    if (request.method === "GET" && path === "/api/health")
      return send(response, 503, JSON.stringify({ status: "starting" }), { "Content-Type": "application/json" });
    if (current && job?.state === "succeeded" && request.method === "GET" && job.result) {
      let setupLink = "";
      try {
        setupLink = readFileSync(files.setupLink, "utf8").trim();
      } catch {
        // Shown from the private file instead.
      }
      return send(response, 200, donePage({ result: job.result, setupLink, files, displayPath }));
    }
    return send(response, 200, closedPage());
  }

  async function route(request, response) {
    const url = new URL(request.url ?? "/", "http://installer");
    const path = url.pathname;
    const current = session.read(request);
    if (existsSync(files.runtime)) return installed(request, response, current, path);
    if (request.method === "GET" && path === "/api/health")
      return send(response, 503, JSON.stringify({ status: "installing" }), { "Content-Type": "application/json" });
    if (request.method === "GET" && path === "/install/https-check") {
      const nonce = url.searchParams.get("n") ?? "";
      if (!/^[A-Za-z0-9_-]{22}$/u.test(nonce)) return send(response, 400, "", { "Content-Type": "text/plain" });
      return send(response, 200, httpsToken(signing, nonce), { "Content-Type": "text/plain; charset=utf-8" });
    }
    if (request.method === "GET") return show(request, response, current, url);
    const posts = ["/install/key", "/install/again", "/install/settings", "/install/test-email", "/install/provision", "/install/manual"];
    if (request.method !== "POST" || !posts.includes(path))
      return send(response, 404, messagePage("Not found", "Not found", "This address is not part of the installer."));
    if (!sameOrigin(request))
      return send(response, 403, messagePage("Install", "Open the installer directly", "Open the installer directly in your browser, then try again."));
    if (path === "/install/key") return key_(request, response);
    if (!current)
      return send(response, 401, publicChecks(request, ["Your installer session ended. Enter the install key again; if it was already used, restart the application in Setup Node.js App to issue a new key."]));
    const form = await readForm(request, 16_384);
    if (!session.same(form.csrf ?? "", session.csrf(current)))
      return send(response, 403, messagePage("Install", "Open the installer directly", "Open the installer directly in your browser, then try again."));
    if (path === "/install/again") {
      checks("full", hostOf(request), true);
      return redirect(response, "/install");
    }
    if (path === "/install/test-email") return emailTest(request, response, current, form);
    if (path === "/install/settings") {
      const { errors, site } = validateSite(form);
      if (errors.length) return send(response, 400, detailsPage({ values: publicValues(form), errors, csrf: session.csrf(current) }));
      savePending(files, current.nonce, site, publicValues(form));
      return redirect(response, "/install/review");
    }
    const pending = readPending(files, current.nonce);
    if (!pending) return redirect(response, "/install/details");
    if (path === "/install/provision") return provision(response, current, form, pending);
    return manual(response, current, form, pending);
  }

  const server = createServer((request, response) => {
    route(request, response).catch((error) => {
      if (!response.headersSent)
        send(response, Number.isInteger(error?.status) ? error.status : 500, messagePage("Install", "Something went wrong", "The request could not be completed. Open the installer again; nothing was lost."));
      else response.destroy();
    });
  });
  // Passenger intercepts listen(); HOSTNAME binds elsewhere, as for Next.js.
  if (listen) server.listen(Number(env.PORT) || 3000, env.HOSTNAME || undefined);
  return server;
}
