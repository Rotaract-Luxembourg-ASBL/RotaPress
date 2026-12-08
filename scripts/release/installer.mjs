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
  siteAddress,
  siteAddressError,
  validateDatabaseAccess,
  validateSite,
} from "./install_steps.mjs";
import { insecureForm, pageHeaders, readForm, readJson, sameOrigin, sessions } from "./installer_http.mjs";
import { detailsPage, manualPage, messagePage, restorePage, reviewPage, startPage } from "./installer_pages.mjs";
import { checksPage, closedPage, donePage, progressPage, restoredPage } from "./installer_status_pages.mjs";
import { layoutOf } from "./layout.mjs";
import { applyProvisioning, finishProvisioning, planProvisioning } from "./provisioning.mjs";
import { completeRestore, tidyRestore, unpackUpload } from "./restore_steps.mjs";
import {
  appendPiece, beginUpload, discardUpload, loadStarted, pieceBytes, readUpload, restorePaths, startedMessage, UploadRefused,
} from "./restore_upload.mjs";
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
// Backup upload requests (pieces of 4 MiB) a minute; the page waits and continues beyond.
const maximumUploadRequests = 240;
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
  const uploadRequests = [];
  /** Counts a request in a sliding window; true once the window is full. */
  const limited = (list, windowMs, maximum) => {
    const now = Date.now();
    while (list.length && list[0] < now - windowMs) list.shift();
    if (list.length >= maximum) return true;
    list.push(now);
    return false;
  };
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

  /**
   * Only with the owner's consent, and never failing the installation: otherwise the
   * last page shows how to add the task in cPanel.
   */
  async function addScheduledTasks(step, consent) {
    if (!consent) return null;
    const scheduled = await step("schedule", () => addToCrontab({ tasks: scheduledTasks(), consent, dataDirectory: files.directory, by: "installer", env }))
      // addToCrontab never throws once it may have written: this is a failure before.
      .catch(() => ({ outcome: "failed", reason: "RotaPress could not prepare the change.", detail: null }));
    return {
      outcome: scheduled.outcome, added: scheduled.added ?? [], lines: scheduled.lines ?? [],
      message: describeOutcome(scheduled), detail: scheduled.detail ?? null,
    };
  }
  // Leave room to show the result; then the next process serves the website.
  const closeLater = () => {
    if (exitAfterInstall) setTimeout(() => process.exit(0), 15 * 60_000).unref();
  };

  async function finishInstall(step, site, access, names, consent) {
    const { failed, result } = await completeInstallation(files, site, access, step);
    if (failed.length) throw new InstallFailure(failed);
    clearPending(files);
    finishProvisioning(files);
    // A backup uploaded before the owner chose to start fresh instead.
    discardUpload(files);
    // Never fails the installation: the link is also shown once and saved privately.
    const setupEmail = await step("email", () => sendSetupEmail(site, result.setupLink));
    const schedule = await addScheduledTasks(step, consent);
    closeLater();
    return {
      names, cron: result.cron, health: result.health, appUrl: site.appUrl,
      setupEmail: { sent: setupEmail.ok, message: setupEmail.message, to: site.ownerEmail },
      schedule,
    };
  }

  /** The restore of the uploaded backup; the owner then signs in with their own account. */
  async function finishRestore(step, site, access, names, consent) {
    const { failed, result } = await completeRestore(files, site, access, step);
    if (failed.length) throw new InstallFailure(failed);
    // rotapress.env exists, so the website takes over: tidying up never fails the restore.
    const warnings = [...result.warnings];
    const tidy = (work, warning) => {
      try {
        work();
      } catch {
        warnings.push(warning);
      }
    };
    tidy(() => clearPending(files), `Delete ${displayPath(files.pending)} in File Manager.`);
    tidy(() => finishProvisioning(files),
      `Delete ${displayPath(files.provisioning)} in File Manager. It holds the database passwords the installer created.`);
    const schedule = await addScheduledTasks(step, consent);
    closeLater();
    return {
      restored: true, names, cron: result.cron, health: result.health, appUrl: site.appUrl,
      summary: result.summary, tables: result.tables, uploads: result.uploads, schedule, warnings,
    };
  }
  /** The installation's work for the chosen path, once the database accounts exist. */
  const finish = (pending) => (pending.mode === "restore" ? finishRestore : finishInstall);
  /** A restore checks and unpacks the whole backup before anything is created. */
  const checkedFirst = (pending, work) => async (step) => {
    if (pending.mode === "restore") await step("backup", () => unpackUpload(files));
    return work(step);
  };
  const kindOf = (pending, kind) => (pending.mode === "restore" ? `restore-${kind}` : kind);
  /** The uploaded backup a restore will use, or null (then the owner uploads it first). */
  const restoreOf = (pending) => {
    if (pending?.mode !== "restore") return null;
    const upload = readUpload(files);
    return upload?.complete && upload.summary ? upload : null;
  };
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
    const offer = { schedule, chosen: Boolean(pending.schedule), restore: restoreOf(pending) };
    if (setup.reason) return send(response, 200, manualPage({ values: manualDefaults, reason: setup.reason, detail: setup.detail, csrf, ...offer }), extra);
    return send(response, 200, reviewPage({ plan: setup.plan, values: pending.values, csrf, ...offer }), extra);
  }

  const tooManyAttempts = (response) =>
    send(response, 429, messagePage("Install", "Too many attempts", "Wait 15 minutes, then open the installer again. Nothing else was changed."));

  async function provision(response, current, form, pending) {
    const csrf = session.csrf(current);
    if (readJob(files)?.state === "running") return redirect(response, "/install/progress");
    const restore = restoreOf(pending);
    if (pending.mode === "restore" && !restore) return redirect(response, "/install/restore");
    if (limited(attempts, provisionWindowMs, maximumProvisionAttempts)) return tooManyAttempts(response);
    const consent = consentFrom(form, pending);
    const offer = async () => ({ schedule: await scheduleOffer(), chosen: Boolean(consent), restore });
    const setup = await automaticSetup(files, env);
    if (setup.reason) return send(response, 200, manualPage({ values: manualDefaults, reason: setup.reason, detail: setup.detail, csrf, ...await offer() }));
    const { cpanel, plan } = setup;
    const again = async (status, errors) => send(response, status, reviewPage({ plan, values: pending.values, errors, csrf, ...await offer() }));
    if (plan.problems.length) return again(409, []);
    if (plan.database.action === "reuse" && form.reuse !== "yes")
      return again(400, [`Confirm that RotaPress may use the existing empty database ${plan.names.database}.`]);
    // Kept for Try again, which shows no consent field.
    savePending(files, current.nonce, pending.site, pending.values, consent, pending.mode);
    begin(kindOf(pending, "automatic"), labelsFor(plan), Boolean(consent), checkedFirst(pending, async (step) => {
      const access = await applyProvisioning(cpanel, files, plan, { reuseApproved: form.reuse === "yes", address, step });
      return finish(pending)(step, pending.site, access, plan.names, consent);
    }));
    return redirect(response, "/install/progress");
  }

  async function manual(response, current, form, pending) {
    const values = { ...manualDefaults, ...publicValues(form) };
    const consent = consentFrom(form, pending);
    const restore = restoreOf(pending);
    if (pending.mode === "restore" && !restore) return redirect(response, "/install/restore");
    const { errors, access } = validateDatabaseAccess(form);
    if (errors.length)
      return send(response, 400, manualPage({ values, errors, csrf: session.csrf(current), schedule: await scheduleOffer(), chosen: Boolean(consent), restore }));
    if (readJob(files)?.state === "running") return redirect(response, "/install/progress");
    if (restore && limited(attempts, provisionWindowMs, maximumProvisionAttempts)) return tooManyAttempts(response);
    savePending(files, current.nonce, pending.site, pending.values, consent, pending.mode);
    begin(kindOf(pending, "manual"), {}, Boolean(consent),
      checkedFirst(pending, (step) => finish(pending)(step, pending.site, access, null, consent)));
    return redirect(response, "/install/progress");
  }

  /**
   * The backup upload, in pieces from the restore page's script: always JSON, with
   * the installer session, its form token in a header, the same origin and a limit.
   */
  async function upload(request, response, current, url) {
    const reply = (status, body) => send(response, status, JSON.stringify(body), {
      "Content-Type": "application/json; charset=utf-8", ...(current ? { "Set-Cookie": session.cookie(current.nonce) } : {}),
    });
    const elsewhere = "Open the installer directly in your browser, then try again.";
    if (!sameOrigin(request)) return reply(403, { error: elsewhere });
    if (!current) return reply(401, { error: "Your installer session ended. Open the installer and enter the install key again." });
    if (!session.same(String(request.headers["x-installer-csrf"] ?? ""), session.csrf(current))) return reply(403, { error: elsewhere });
    if (limited(uploadRequests, 60_000, maximumUploadRequests)) {
      // The page waits this many seconds, then continues where the file has reached.
      const wait = Math.max(1, Math.ceil((uploadRequests[0] + 60_000 - Date.now()) / 1000));
      return reply(429, { error: "Too many upload requests at once.", wait });
    }
    const running = () => readJob(files)?.state === "running";
    if (running()) return reply(409, { error: "A restore or installation is running. Wait until it finishes." });
    const view = (state) => (state?.error ? { error: state.error } : { received: state?.received ?? 0, complete: Boolean(state?.complete) });
    try {
      if (url.pathname === "/install/restore/upload") {
        const body = await readJson(request, 4096);
        return reply(200, view(beginUpload(files, { name: body?.name, size: body?.size }, { busy: running })));
      }
      if (!/^application\/octet-stream\b/u.test(request.headers["content-type"] ?? "") || Number(request.headers["content-length"]) > pieceBytes)
        return reply(413, { error: "The upload sent more than expected. Choose Upload backup again." });
      const offset = /^\d{1,15}$/u.test(url.searchParams.get("offset") ?? "") ? Number(url.searchParams.get("offset")) : -1;
      return reply(200, view(await appendPiece(files, offset, request)));
    } catch (error) {
      if (error instanceof UploadRefused) return reply(error.status, { error: error.message, ...error.extra });
      if (Number.isInteger(error?.status)) return reply(error.status, { error: "Choose Upload backup again." });
      throw error;
    }
  }

  /** After the upload: the address the restored website will use, then the database step. */
  async function restoreForm(response, current, path, form, pending) {
    const csrf = session.csrf(current);
    if (readJob(files)?.state === "running")
      return send(response, 409, messagePage("Restore a backup", "A restore is running", "Open the installer again to follow its progress."));
    const upload = readUpload(files);
    if (path === "/install/restore/discard") {
      // Rows of this backup may already be in the database: only this file may follow them.
      if (loadStarted(files))
        return send(response, 409, restorePage({ upload, csrf, siteUrl: pending?.site?.appUrl ?? "", errors: [startedMessage], piece: pieceBytes, started: true }));
      discardUpload(files);
      return redirect(response, "/install/restore");
    }
    if (!upload?.complete || !upload.summary) return redirect(response, "/install/restore");
    const appUrl = siteAddress(form.siteUrl);
    if (!appUrl)
      return send(response, 400, restorePage({ upload, csrf, siteUrl: String(form.siteUrl ?? ""), errors: [siteAddressError], piece: pieceBytes }));
    savePending(files, current.nonce, { appUrl }, { siteUrl: appUrl }, pending?.mode === "restore" ? pending.schedule : null, "restore");
    return redirect(response, "/install/review");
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
    if (path === "/install/start") return send(response, 200, startPage(), extra);
    if (path === "/install/restore")
      return send(response, 200, restorePage({
        upload: readUpload(files), csrf, piece: pieceBytes, started: loadStarted(files),
        siteUrl: pending?.mode === "restore" ? pending.site.appUrl : `https://${host}`,
      }), extra);
    if (path === "/install/details")
      return send(response, 200, detailsPage({
        values: pending?.mode !== "restore" && pending?.values ? pending.values : { siteUrl: `https://${host}`, emailProvider: "smtp" }, csrf,
      }), extra);
    if (path === "/install/review" || path === "/install/manual") {
      if (!pending) return redirect(response, "/install/start", extra);
      const restore = restoreOf(pending);
      if (pending.mode === "restore" && !restore) return redirect(response, "/install/restore", extra);
      if (path === "/install/manual")
        return send(response, 200, manualPage({ values: manualDefaults, csrf, schedule: await scheduleOffer(), chosen: Boolean(pending.schedule), restore }), extra);
      return review(response, current, pending, extra);
    }
    if (path !== "/install") return redirect(response, "/install", extra);
    return send(response, 200, checksPage({ run: checks("full", host), full: true, keyFile, csrf }), extra);
  }

  /** After the settings exist: the result once, then the website takes over. */
  function installed(request, response, current, path) {
    const job = readJob(files);
    const finishing = job?.state === "running"; // The last step is still finishing.
    if (!finishing) {
      // A restore that stopped between its settings and tidying up leaves its folder behind.
      if (existsSync(restorePaths(files).folder)) tidyRestore(files);
      exitSoon(response);
    }
    if (request.method === "POST") {
      // Nothing more to upload, discard or start: the installation is finished.
      if (path === "/install/restore/upload" || path === "/install/restore/piece")
        return send(response, 409, JSON.stringify({ error: "RotaPress is already installed." }), { "Content-Type": "application/json; charset=utf-8" });
      return send(response, 409, messagePage("Install", "Already installed", "RotaPress is already installed. Open the website to sign in."));
    }
    if (finishing) return send(response, 200, current ? progressPage({ job, csrf: session.csrf(current) }) : closedPage());
    if (request.method === "GET" && path === "/api/health")
      return send(response, 503, JSON.stringify({ status: "starting" }), { "Content-Type": "application/json" });
    if (current && job?.state === "succeeded" && request.method === "GET" && job.result?.restored)
      return send(response, 200, restoredPage({ result: job.result, files, displayPath }));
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
    const posts = ["/install/key", "/install/again", "/install/settings", "/install/test-email", "/install/provision", "/install/manual",
      "/install/restore/discard", "/install/restore/continue"];
    if (request.method === "POST" && (path === "/install/restore/upload" || path === "/install/restore/piece"))
      return upload(request, response, current, url);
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
    if (path.startsWith("/install/restore/")) return restoreForm(response, current, path, form, pending);
    if (!pending) return redirect(response, "/install/start");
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
