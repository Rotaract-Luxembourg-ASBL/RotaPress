import { accountChecks, serverChecks } from "./hosting_checks.mjs";
import { backupChips, csrfField, errorList, escape, page, technicalDetails } from "./installer_pages.mjs";

/*
 * Pages that show state: the hosting checks (step 1), installation progress
 * (step 4) and the finished installation. Status is always written out, never
 * shown by colour alone.
 */

const badges = {
  pass: ["✓", "Passed"],
  attention: ["!", "Needs attention"],
  unavailable: ["–", "Unavailable"],
  running: ["…", "Checking"],
  waiting: ["·", "Waiting"],
  done: ["✓", "Done"],
  failed: ["✕", "Stopped"],
};
const badge = (status, label) => {
  const [icon, text] = badges[status] ?? badges.unavailable;
  const kind = { done: "pass", failed: "failed", waiting: "waiting" }[status] ?? status;
  return `<span class="badge badge-${kind}"><span aria-hidden="true">${icon}</span> ${escape(label ?? text)}</span>`;
};

function checkRow(id, title, result, finished) {
  const shown = result ?? (finished
    ? { status: "unavailable", summary: "This check could not finish. Choose Check again." }
    : { status: "running", summary: "Checking…" });
  const tag = shown.status === "attention"
    ? `<span class="tag">${shown.blocks === "install" ? "Required before installing" : shown.blocks === "automatic" ? "Needed for automatic database setup" : "Recommended"}</span>`
    : "";
  return `<li class="check" data-check="${escape(id)}" data-status="${escape(shown.status)}">
<div class="check-head"><span class="check-title">${escape(title)}</span>${badge(shown.status)}</div>
<p>${escape(shown.summary)}</p>${technicalDetails(shown.detail)}${tag ? `<p>${tag}</p>` : ""}
${shown.action ? `<p class="todo"><strong>What to do:</strong> ${escape(shown.action)}</p>` : ""}
</li>`;
}

/** Overall verdict of a finished run for one audience. */
function verdict(results, { full, mode }) {
  const values = Object.values(results);
  const blocked = values.filter((check) => check.status === "attention" && check.blocks === "install");
  if (blocked.length)
    return ["attention", `Fix ${blocked.length === 1 ? "the item" : `the ${blocked.length} items`} marked “Required before installing”, then choose Check again.`];
  if (!full) return ["pass", "The server checks are complete. Enter your install key below to check your hosting account and continue."];
  if (mode === "automatic") return ["pass", "Your hosting is ready. RotaPress can create the database and its accounts for you."];
  return ["attention", "You can install, but RotaPress cannot create the database for you on this hosting. You will create it in cPanel → MySQL Databases; the installer shows how."];
}

const keyForm = ({ keyFile, errors }) => `<form method="post" action="/install/key" aria-labelledby="key-heading">
<h2 id="key-heading">Continue with your install key</h2>
<p>The key proves that you can open this hosting account's files. It works once and expires after a day.</p>
<ol class="instructions">
<li>In cPanel, open <strong>File Manager</strong>.</li>
<li>Open <code>${escape(keyFile)}</code> (the folder <code>rotapress-data</code> in your home folder) and choose <strong>View</strong>.</li>
<li>Copy the first line and paste it here.</li>
</ol>
${errorList(errors, "The key was not accepted:")}
<label for="key">Install key</label>
<input id="key" name="key" autocomplete="off" spellcheck="false" required minlength="43" maxlength="43">
<p class="hint">No file, or the key expired? In cPanel, open Setup Node.js App and select Restart for this application: a new key is saved in the same file.</p>
<button type="submit">Continue</button>
</form>`;

/**
 * Step 1: "Check your hosting". Before the key only server checks are shown; with
 * an installer session the account checks follow, then Continue.
 */
export function checksPage({ run, full, keyFile, errors, csrf }) {
  const groups = full
    ? [["server", "This server", serverChecks], ["account", "Your hosting account", accountChecks]]
    : [["server", "This server", serverChecks]];
  const total = groups.reduce((sum, [, , list]) => sum + list.length, 0);
  const finished = Boolean(run.finishedAt);
  const done = Object.keys(run.results).length;
  const status = finished ? "Checks complete." : `Checking your hosting: ${Math.min(done, total)} of ${total} checks done.`;
  const rows = groups.map(([key, heading, list]) => `<section aria-labelledby="${key}-heading">
<h2 id="${key}-heading">${escape(heading)}</h2>
<ul class="checks">${list.map(([id, title]) => checkRow(id, title, run.results[id], finished)).join("")}</ul>
</section>`).join("");
  const locked = full ? "" : `<section aria-labelledby="account-heading">
<h2 id="account-heading">Your hosting account</h2>
<p>After you enter the install key, RotaPress checks your account's database prefix, name limits, quotas and any existing RotaPress database or accounts.</p>
</section>`;
  let next = "";
  if (finished) {
    const [kind, text] = verdict(run.results, { full, mode: run.mode });
    const blocked = Object.values(run.results).some((check) => check.status === "attention" && check.blocks === "install");
    const again = full
      ? `<form method="post" action="/install/again" class="inline">${csrfField(csrf)}<button type="submit" class="secondary">Check again</button></form>`
      : `<a class="button secondary" href="/install?again=1">Check again</a>`;
    const proceed = full && !blocked ? `<a class="button" href="/install/start">Continue</a>` : "";
    next = `<div class="summary summary-${kind}" role="status"><p><strong>${escape(text)}</strong></p></div>
<div class="actions">${proceed}${again}</div>`;
  }
  const live = finished ? "" : `<p data-poll-status role="status">${escape(status)}</p>
<progress max="${total}" value="${Math.min(done, total)}">${Math.min(done, total)} of ${total}</progress>`;
  return page("Check your hosting", `<p class="hint">Step 1 of 4</p>
<h1>Check your hosting</h1>
<p>RotaPress checks what it needs on this server. You do not need Terminal, SSH or database commands.</p>
${live}
<div${finished ? "" : " data-poll"}>${rows}${locked}</div>
${next}
${full ? "" : keyForm({ keyFile, errors })}`, { poll: !finished });
}

/** Step 4: installation progress, a failure with its retry, or an interruption. */
export function progressPage({ job, csrf }) {
  const running = job.state === "running";
  const step = (item) => `<li class="step" data-step="${escape(item.id)}" data-status="${escape(item.status)}">
<div class="check-head"><span class="check-title">${escape(item.label)}</span>${badge(
    { done: "done", failed: "failed", running: "running", pending: "waiting" }[item.status],
    { done: "Done", failed: "Stopped", running: "In progress", pending: "Waiting" }[item.status],
  )}</div></li>`;
  const current = job.steps.find((item) => item.status === "running");
  const restore = job.kind.startsWith("restore");
  const words = restore ? { doing: "Restoring", noun: "restore" } : { doing: "Installing", noun: "installation" };
  const status = running ? `${words.doing}: ${current?.label ?? "starting"}…` : "";
  const another = restore && job.failure?.step === "backup" ? `<a href="/install/restore">Choose another file</a>` : "";
  const failure = job.failure && !running ? `${errorList(job.failure.messages, `The ${words.noun} ${job.state === "interrupted" ? "was interrupted" : "stopped"}:`)}
<p><strong>Can I try again?</strong> ${escape(job.failure.advice)}</p>
<div class="actions">${job.kind.endsWith("automatic")
    ? `<form method="post" action="/install/provision" class="inline">${csrfField(csrf)}<button type="submit">Try again</button></form><a href="/install/review">Back to review</a>`
    : `<a class="button" href="/install/manual">Enter the database details again</a>`}
${another}<a href="/install">Check your hosting again</a></div>` : "";
  const heading = restore
    ? running ? "Restoring your club" : job.state === "interrupted" ? "Restore interrupted" : "Restore stopped"
    : running ? "Installing RotaPress" : job.state === "interrupted" ? "Installation interrupted" : "Installation stopped";
  return page(heading, `<p class="hint">Step 4 of 4</p>
<h1>${escape(heading)}</h1>
${running ? `<p data-poll-status role="status">${escape(status)}</p><p class="hint">Keep this page open; it updates by itself. This can take ${restore ? "a few minutes" : "a minute"}.</p>` : ""}
<section aria-label="${restore ? "Restore steps" : "Installation steps"}"><ol class="steps"${running ? " data-poll" : ""}>${job.steps.map(step).join("")}</ol></section>
${failure}`, { poll: running });
}

/**
 * Step 1 of the last page. With the owner's consent the installer added the tasks
 * to Cron Jobs: the page shows the lines and says to check that they run. Otherwise,
 * or when adding was not possible, it shows how to add the task in cPanel.
 */
function cronSection({ result, files, displayPath, statusUrl }) {
  const schedule = result.schedule;
  const check = `<p><strong>Check that it works:</strong> after five minutes, open <a href="${escape(statusUrl)}">${escape(statusUrl)}</a>. Its <em>Scheduled task</em> line shows Passed and when the task last ran. If a run fails, cPanel emails the error to the Cron Email address at the top of the Cron Jobs page.</p>`;
  if (schedule?.outcome === "added")
    return `<h2 id="cron-heading">1. Scheduled tasks</h2>
<p>${escape(schedule.message)} These lines run on their own schedules:</p>
<pre id="schedule-added">${escape(schedule.lines.join("\n"))}</pre>
${check}
<p class="hint">You can see and delete them in cPanel → Cron Jobs. They contain no password: the task's key stays in the private file they name.</p>`;
  const outcome = !schedule ? ""
    : schedule.outcome === "nothing" ? `<p>${escape(schedule.message)} Compare the line in Cron Jobs with the command below if the task does not run.</p>`
      : `<div class="errors" role="alert"><p><strong>The scheduled task was not added.</strong> ${escape(schedule.message)}</p>${technicalDetails(schedule.detail)}</div>`;
  return `<h2 id="cron-heading">1. Add the scheduled task in cPanel</h2>
${outcome}
<ol class="instructions">
<li>In cPanel, open <strong>Cron Jobs</strong> (in the Advanced section).</li>
<li>Under <strong>Add New Cron Job</strong>, choose <strong>Once Per Five Minutes (*/5 * * * *)</strong> in Common Settings.</li>
<li>Paste this into <strong>Command</strong>:
<div class="copy-row"><pre id="cron-command">${escape(result.cron)}</pre><button type="button" class="secondary" data-copy="cron-command" hidden>Copy</button></div></li>
<li>Choose <strong>Add New Cron Job</strong>.</li>
</ol>
${check}
<p class="hint">The command contains no password: the task's key stays in the private file it names. The command is also saved in <code>${escape(displayPath(files.cronCommand))}</code>.</p>`;
}

/** The finished installation: status, the scheduled task and the private setup link. */
export function donePage({ result, setupLink, files, displayPath }) {
  const health = (result.health ?? []).map((item) => `<li>${escape(item)}</li>`).join("");
  const statusUrl = `${result.appUrl}/install`;
  const mail = result.setupEmail;
  const added = result.schedule?.outcome === "added";
  return page("Installed", `<h1>RotaPress is installed</h1>
<section aria-labelledby="status-heading">
<h2 id="status-heading">Status</h2>
<ul class="checks">
<li class="check"><div class="check-head"><span class="check-title">Installation</span>${badge("pass")}</div>
<p>${result.names ? `Database <code>${escape(result.names.database)}</code> and its two accounts are ready. ` : ""}Settings are saved in <code>${escape(displayPath(files.directory))}</code>.</p></li>
<li class="check"><div class="check-head"><span class="check-title">Database health</span>${badge("pass")}</div><ul>${health}</ul></li>
<li class="check"><div class="check-head"><span class="check-title">Scheduled task</span>${added ? badge("waiting", "Added, not run yet") : badge("attention", "Not set up yet")}</div>
<p>RotaPress sends notifications, imports calendars and publishes scheduled pages through a task that runs every five minutes. ${added ? "It was added to Cron Jobs; check below that it runs." : "Add it now."}</p></li>
</ul>
</section>
<section aria-labelledby="cron-heading">
${cronSection({ result, files, displayPath, statusUrl })}
</section>
<section aria-labelledby="setup-heading">
<h2 id="setup-heading">2. Set up your club within one hour</h2>
${mail?.sent
    ? `<p>RotaPress emailed the private setup link to <strong>${escape(mail.to)}</strong>. Open it within one hour, sign in with that address and enter the code RotaPress sends you.</p>
<p class="hint">No email after a few minutes? Check the spam folder, or use the same link here:</p>`
    : `<div class="errors" role="alert"><p><strong>The setup email could not be sent.</strong> ${escape(mail?.message ?? "")}</p></div>
<p>Open this private link within one hour, sign in with the owner email and enter the code RotaPress sends you:</p>`}
<div class="copy-row"><pre id="setup-link">${escape(setupLink)}</pre><button type="button" class="secondary" data-copy="setup-link" hidden>Copy</button></div>
<p class="hint">Do not share it. It is also saved in <code>${escape(displayPath(files.setupLink))}</code> as a backup.</p>
<p><strong>Link expired?</strong> Open <a href="${escape(statusUrl)}">${escape(statusUrl)}</a> and choose <strong>Email a new setup link</strong>. RotaPress emails a new link to the owner email; earlier links then stop working.</p>
</section>
<p class="hint">The installer has closed, and the website starts on your next visit. If it shows an error, open Setup Node.js App and select Restart.</p>`);
}

/** The restored club: status, the scheduled task and signing in with an existing account. */
export function restoredPage({ result, files, displayPath }) {
  const health = (result.health ?? []).map((item) => `<li>${escape(item)}</li>`).join("");
  const added = result.schedule?.outcome === "added";
  const signIn = `${result.appUrl}/sign-in`;
  // What the installer could not remove once the website's settings existed.
  const tidying = result.warnings?.length
    ? `<li class="check"><div class="check-head"><span class="check-title">Files to remove</span>${badge("attention", "Needs you")}</div>
${result.warnings.map((warning) => `<p class="todo">${escape(warning)}</p>`).join("")}</li>
`
    : "";
  return page("Restored", `<h1>Your club is restored</h1>
<section aria-labelledby="status-heading">
<h2 id="status-heading">Status</h2>
<ul class="checks">
<li class="check"><div class="check-head"><span class="check-title">Backup</span>${badge("pass", "Restored")}</div>
${result.summary ? backupChips({ summary: result.summary }) : ""}</li>
<li class="check"><div class="check-head"><span class="check-title">Database health</span>${badge("pass")}</div><ul>${health}</ul></li>
<li class="check"><div class="check-head"><span class="check-title">Scheduled task</span>${added ? badge("waiting", "Added, not run yet") : badge("attention", "Not set up yet")}</div></li>
${tidying}</ul>
</section>
<section aria-labelledby="cron-heading">
${cronSection({ result, files, displayPath, statusUrl: `${result.appUrl}/install` })}
</section>
<section aria-labelledby="sign-in-heading">
<h2 id="sign-in-heading">2. Sign in</h2>
<p>Sign in with your usual email address. Everyone signs in again after a restore.</p>
<p><a class="button" href="${escape(signIn)}">Sign in</a></p>
</section>
<p class="hint">The installer has closed, and the website starts on your next visit. If it shows an error, open Setup Node.js App and select Restart.</p>`);
}

export function closedPage() {
  return page("Installed", `<h1>RotaPress is installed</h1>
<p>The website is starting. <a href="/install">Open the installation status</a> in a moment.</p>
<p class="hint">If it does not open, open Setup Node.js App in cPanel and select Restart for this application.</p>`);
}
