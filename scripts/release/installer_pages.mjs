import { createHash } from "node:crypto";

/*
 * Server-rendered installer pages. Every value is HTML-escaped and nothing loads
 * from elsewhere. One small inline script, allowed by its hash in the
 * Content-Security-Policy, refreshes progress in place, adds copy buttons, shows
 * only the chosen email service's fields and runs the email test in place;
 * without scripts the pages refresh themselves and remain fully usable.
 */

export const escape = (value) =>
  String(value ?? "").replace(/[&<>"']/gu, (c) => `&#${c.charCodeAt(0)};`);

const script = `(function(){
var shown=function(root){root.querySelectorAll("[data-copy]").forEach(function(b){b.hidden=!navigator.clipboard})};
shown(document);
document.addEventListener("click",function(e){var b=e.target.closest&&e.target.closest("[data-copy]");var t=b&&document.getElementById(b.getAttribute("data-copy"));
if(t)navigator.clipboard.writeText(t.textContent.trim()).then(function(){b.textContent="Copied";setTimeout(function(){b.textContent="Copy"},2000)})});
var provider=document.getElementById("emailProvider");
var sync=function(){document.querySelectorAll("[data-provider]").forEach(function(f){f.hidden=f.getAttribute("data-provider")!==provider.value})};
if(provider){provider.addEventListener("change",sync);sync()}
document.addEventListener("click",function(e){var b=e.target.closest&&e.target.closest("[data-email-test]");if(!b)return;e.preventDefault();
var out=document.getElementById("email-test-result");out.className="test-result";out.textContent="Sending a test email…";b.disabled=true;
fetch("/install/test-email",{method:"POST",credentials:"same-origin",headers:{"X-Installer-Fetch":"1"},body:new URLSearchParams(new FormData(b.form))})
.then(function(r){return r.json()}).then(function(j){out.textContent=j.message;out.className="test-result "+(j.ok?"test-pass":"test-fail")})
.catch(function(){out.textContent="The test could not run. Try again.";out.className="test-result test-fail"}).finally(function(){b.disabled=false})});
var up=document.querySelector("[data-restore-upload]");
if(up){var file=up.querySelector("input[type=file]"),box=up.querySelector("[data-upload-progress]"),bar=box.querySelector("progress"),said=box.querySelector("[data-upload-status]"),
err=document.getElementById("upload-error"),go=up.querySelector("button[type=submit]"),token=up.querySelector("[name=csrf]").value,piece=Number(up.getAttribute("data-piece"));
var post=function(path,body,type){return fetch(path,{method:"POST",credentials:"same-origin",headers:{"X-Installer-Fetch":"1","X-Installer-Csrf":token,"Content-Type":type},body:body})
.then(function(r){return r.json()})};
var stop=function(m,keep){err.textContent=m;box.hidden=!keep;go.disabled=false;file.disabled=false};
up.addEventListener("submit",function(e){e.preventDefault();var f=file.files&&file.files[0];err.textContent="";if(!f){stop("Choose the backup file first.");return}
go.disabled=true;file.disabled=true;box.hidden=false;var tries=0;
var begin=function(){post("/install/restore/upload",JSON.stringify({name:f.name,size:f.size}),"application/json").then(send,retry)};
var retry=function(){if(++tries>5){stop("The upload stopped. Choose Upload backup to continue where it stopped.",true);return}setTimeout(begin,3000)};
var send=function(r){if(r.busy){setTimeout(begin,2000);return}if(r.wait){said.textContent="Waiting a moment…";setTimeout(begin,r.wait*1000);return}if(r.error){stop(r.error);return}
bar.max=f.size;bar.value=r.received;said.textContent=Math.floor(r.received*100/f.size)+"% uploaded";
if(r.complete){said.textContent="Uploaded";location.href="/install/restore";return}
post("/install/restore/piece?offset="+r.received,f.slice(r.received,Math.min(r.received+piece,f.size)),"application/octet-stream").then(function(n){tries=0;send(n)},retry)};
begin()})}
var region=document.querySelector("[data-poll]");if(!region)return;
var poll=function(){fetch(location.href,{credentials:"same-origin",cache:"no-store"}).then(function(r){return r.text()}).then(function(html){
var next=new DOMParser().parseFromString(html,"text/html");var fresh=next.querySelector("[data-poll]");
if(fresh){region.innerHTML=fresh.innerHTML;var a=document.querySelector("[data-poll-status]"),b=next.querySelector("[data-poll-status]");
if(a&&b&&a.textContent!==b.textContent)a.textContent=b.textContent;setTimeout(poll,1500);return}
var main=next.querySelector("main");if(!main){setTimeout(poll,3000);return}
document.querySelector("main").replaceWith(main);document.title=next.title;shown(main);
var h=main.querySelector("h1");if(h){h.tabIndex=-1;h.focus()}}).catch(function(){setTimeout(poll,3000)})};
setTimeout(poll,1500)})();`;
export const scriptHash = `sha256-${createHash("sha256").update(script).digest("base64")}`;

const style = `
*{box-sizing:border-box}body{margin:0;font:16px/1.5 system-ui,sans-serif;color:#1d2433;background:#f4f5f7}
main{max-width:44rem;margin:0 auto;padding:2rem 1rem 3rem}h1{font-size:1.6rem;line-height:1.25;margin:0 0 .5rem}
h2{font-size:1.15rem;margin:1.75rem 0 .5rem}h3{font-size:1rem;margin:1.25rem 0 .25rem}p{margin:.5rem 0}
form,section{background:#fff;border:1px solid #d8dbe2;border-radius:.5rem;padding:1.25rem;margin-top:1rem}
form.inline{display:inline;background:none;border:0;padding:0;margin:0}
section>h2:first-child,form>h2:first-child{margin-top:0}main>.hint:first-child{margin-bottom:.25rem}
label{display:block;font-weight:600;margin:1rem 0 .25rem}
input,select{width:100%;padding:.6rem;border:1px solid #9aa1ae;border-radius:.375rem;font:inherit;background:#fff}
input:focus,select:focus,button:focus,a:focus,h1:focus{outline:3px solid #2457c5;outline-offset:2px}
.hint{color:#4a5263;font-size:.9rem;margin:.25rem 0 0}
button,.button{display:inline-block;margin-top:1.5rem;padding:.7rem 1.2rem;border:0;border-radius:.375rem;background:#2457c5;color:#fff;font:inherit;font-weight:600;cursor:pointer;text-decoration:none;min-height:2.75rem}
.secondary{background:#fff;color:#2457c5;border:1px solid #2457c5}
.errors{border:1px solid #b42318;background:#fef3f2;color:#7a1a12;border-radius:.375rem;padding:.75rem 1rem;margin:1rem 0}
.errors ul{margin:.25rem 0 0;padding-left:1.25rem}
code,pre{font:14px/1.45 ui-monospace,monospace;background:#eef0f4;border-radius:.25rem;overflow-wrap:anywhere}
pre{padding:.75rem;white-space:pre-wrap;word-break:break-all;margin:.5rem 0}fieldset{border:0;padding:0;margin:0}
.actions{display:flex;flex-wrap:wrap;gap:1rem;align-items:center;margin-top:1.5rem}.actions button,.actions .button{margin-top:0}
.resources,.checks,.steps{margin:0;padding:0;list-style:none}
.resource,.check,.step{padding:.85rem 0;border-bottom:1px solid #e4e6eb}.resource:last-child,.check:last-child,.step:last-child{border-bottom:0}
.resource dt{font-weight:600}.resource dd{margin:.25rem 0 0;overflow-wrap:anywhere}
.check-head{display:flex;flex-wrap:wrap;gap:.25rem .75rem;align-items:baseline;justify-content:space-between}
.check-title{font-weight:600}.check p{margin:.35rem 0 0}.check .todo{color:#1d2433}
.badge{display:inline-flex;gap:.35rem;align-items:center;padding:.1rem .6rem;border-radius:1rem;font-size:.85rem;font-weight:600;border:1px solid;white-space:nowrap}
.badge-pass{color:#1f5130;background:#ecf7ef;border-color:#a9d6b5}.badge-attention{color:#7a2e0b;background:#fff4e5;border-color:#f0b97a}
.badge-unavailable{color:#3e4554;background:#f0f1f4;border-color:#c5c9d2}.badge-running,.badge-waiting{color:#1d3f8a;background:#eef3fd;border-color:#b3c6ef}
.badge-failed{color:#7a1a12;background:#fef3f2;border-color:#f1aaa3}
.tag{font-size:.8rem;font-weight:600;color:#7a2e0b}
.summary{border-radius:.5rem;padding:1rem 1.25rem;margin:1rem 0;border:1px solid #c5c9d2;background:#fff}
.summary-pass{border-color:#a9d6b5;background:#ecf7ef}.summary-attention{border-color:#f0b97a;background:#fff4e5}
progress{width:100%;height:.6rem;margin-top:.5rem}
.check-label{display:flex;gap:.6rem;align-items:flex-start;font-weight:400}.check-label input{width:auto;margin-top:.3rem;min-width:1.1rem;min-height:1.1rem}
ol.instructions{padding-left:1.25rem}ol.instructions li{margin:.35rem 0}
legend{font-size:1.15rem;font-weight:700;padding:0;margin:1.75rem 0 .5rem}.schedule-offer pre{max-height:12rem;overflow:auto}
.copy-row{display:flex;gap:.5rem;align-items:flex-start}.copy-row pre{flex:1;margin:0}.copy-row button{margin:0;padding:.45rem .8rem;min-height:2.25rem}
details{margin:.5rem 0 0}details summary{cursor:pointer;color:#2457c5;font-size:.9rem}details p{font:13px/1.45 ui-monospace,monospace;overflow-wrap:anywhere;color:#3e4554}
.test-result{margin:.75rem 0 0;font-weight:600}.test-pass{color:#1f5130}.test-fail{color:#7a1a12}.email-test{margin-top:1rem}.email-test button{margin-top:0}
a{color:#2457c5}.sr-only{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}
.choices{display:grid;gap:1rem;margin-top:1.25rem;grid-template-columns:repeat(auto-fit,minmax(16rem,1fr))}
.choice{display:block;background:#fff;border:1px solid #d8dbe2;border-radius:.5rem;padding:1.25rem;color:#1d2433;text-decoration:none}
.choice:hover{border-color:#2457c5;box-shadow:0 0 0 1px #2457c5}.choice strong{display:block;font-size:1.1rem;color:#2457c5}.choice span{display:block;margin-top:.25rem;color:#4a5263}
.chips{display:flex;flex-wrap:wrap;gap:.5rem;margin:.75rem 0 0;padding:0;list-style:none}.chips li{padding:.15rem .65rem;border-radius:1rem;background:#eef0f4;font-size:.9rem}
.file-head{display:flex;flex-wrap:wrap;gap:.5rem 1rem;align-items:center;justify-content:space-between}.file-head h2{margin:0;overflow-wrap:anywhere}.file-head button{margin:0}
input[type=file]{padding:.5rem;background:#fff}
@media (max-width:30rem){main{padding:1.25rem .75rem 2rem}form,section{padding:1rem}.copy-row{flex-direction:column}.actions button,.actions .button{width:100%;text-align:center}}
`;

/** Content-Security-Policy of every installer page. */
export const contentSecurityPolicy =
  `default-src 'none'; style-src 'unsafe-inline'; script-src '${scriptHash}'; connect-src 'self'; ` +
  "form-action 'self'; frame-ancestors 'none'; base-uri 'none'";

export function page(title, body, { poll = false } = {}) {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex">${poll ? '<noscript><meta http-equiv="refresh" content="3"></noscript>' : ""}
<title>${escape(title)} · RotaPress</title><style>${style}</style></head>
<body><main>${body}</main><script>${script}</script></body></html>`;
}

export const errorList = (errors, heading = "Check these details:") =>
  errors?.length
    ? `<div class="errors" role="alert"><p><strong>${escape(heading)}</strong></p><ul>${errors
        .map((error) => `<li>${escape(error)}</li>`)
        .join("")}</ul></div>`
    : "";

export const csrfField = (csrf) => `<input type="hidden" name="csrf" value="${escape(csrf)}">`;

const field = (name, label, values, { type = "text", hint = "", required = true, autocomplete = "off", ...rest } = {}) => `
<label for="${name}">${escape(label)}</label>
<input id="${name}" name="${name}" type="${type}" value="${type === "password" ? "" : escape(values[name])}"
 autocomplete="${autocomplete}"${required ? " required" : ""}${Object.entries(rest).map(([k, v]) => ` ${k}="${escape(v)}"`).join("")}>
${hint ? `<p class="hint">${escape(hint)}</p>` : ""}`;

const emailFields = (values, emailTest) => {
  const provider = values.emailProvider || "smtp";
  return `<h2>Email</h2>
<p class="hint">RotaPress sends sign-in codes and notifications through your email service.</p>
<label for="emailProvider">Email service</label>
<select id="emailProvider" name="emailProvider">
<option value="smtp"${provider === "smtp" ? " selected" : ""}>SMTP (for example your hosting mailbox)</option>
<option value="resend"${provider === "resend" ? " selected" : ""}>Resend</option>
</select>
${field("senderEmail", "Sender email", values, { type: "email", hint: "An address your email service is allowed to send from." })}
<fieldset data-provider="smtp"><h3>SMTP</h3>
<p class="hint">In cPanel, Email Accounts → Connect Devices shows these details for a hosting mailbox.</p>
${field("smtpHost", "SMTP server", values, { required: false, hint: "For example mail.your-club.org." })}
${field("smtpPort", "SMTP port", values, { required: false, inputmode: "numeric", hint: "465 or 587." })}
${field("smtpUsername", "SMTP username", values, { required: false })}
${field("smtpPassword", "SMTP password", values, { type: "password", required: false, autocomplete: "new-password" })}
</fieldset>
<fieldset data-provider="resend"><h3>Resend</h3>
<p class="hint">Create a key with sending access at resend.com → API Keys, for a domain verified in Resend.</p>
${field("resendKey", "Resend API key", values, { type: "password", required: false, autocomplete: "new-password" })}
</fieldset>
<div class="email-test">
<button type="submit" class="secondary" formaction="/install/test-email" formnovalidate data-email-test>Send test email</button>
<p class="hint">Sends a short message to the owner email with these settings, before anything is installed.</p>
${emailTest ? `<p id="email-test-result" role="status" class="test-result ${emailTest.ok ? "test-pass" : "test-fail"}">${escape(emailTest.message)}</p>` : '<p id="email-test-result" role="status" class="test-result"></p>'}
</div>`;
};

/** Step 2: club details, owner email and email sender. */
export function detailsPage({ values, errors, csrf, emailTest }) {
  return page("Your club", `<p class="hint">Step 2 of 4</p>
<h1>Tell RotaPress about your club</h1>
<p>Next you review the database RotaPress will create. Nothing is created until you choose <strong>Create and install</strong>.</p>
${errorList(errors)}
<form method="post" action="/install/settings">
${csrfField(csrf)}
<h2>Website and club</h2>
${field("siteUrl", "Website address", values, { type: "url", hint: "For example https://club.example.org. HTTPS must already work for this address." })}
${field("clubName", "Club name", values, { autocomplete: "organization", maxlength: "100", hint: "Shown as the sender of club emails. You complete the club profile after signing in." })}
${field("ownerEmail", "Owner email", values, { type: "email", autocomplete: "email", hint: "The owner confirms this address with an emailed code before managing the club." })}
${emailFields(values, emailTest)}
<div class="actions"><button type="submit">Continue to review</button><a href="/install">Back to the checks</a></div>
<p class="hint">Passwords and keys you enter here are kept only in the private settings folder.</p>
</form>`);
}

/**
 * Opt-in, inside the form that installs: the installer adds RotaPress's scheduled
 * tasks to Cron Jobs at the end, showing first exactly which lines it appends.
 * Shown only when the hosting account's crontab can be read here.
 */
function scheduleOffer(schedule, chosen) {
  if (!schedule?.available) return "";
  if (!schedule.consent)
    return `<h2>Scheduled tasks</h2><p class="hint">Cron Jobs already lists RotaPress's scheduled tasks for this installation, so the installer does not add them again.</p>`;
  const both = schedule.consent.tasks.length > 1;
  return `<fieldset class="schedule-offer" aria-describedby="schedule-about">
<legend>Scheduled tasks</legend>
<input type="hidden" name="scheduleOffered" value="1">
<input type="hidden" name="scheduleTasks" value="${escape(schedule.consent.tasks.join(","))}">
<input type="hidden" name="scheduleFingerprint" value="${escape(schedule.consent.fingerprint)}">
<p id="schedule-about">RotaPress needs ${both
    ? "two tasks: one runs the website's scheduled work (emails, calendar imports and scheduled publication) every five minutes; the other, every minute, installs updates and makes backups"
    : "a task that runs every five minutes for the website's scheduled work (emails, calendar imports and scheduled publication)"}. The installer can add ${both ? "them" : "it"} to your hosting account's <strong>Cron Jobs</strong> when it finishes. It appends exactly these lines and changes nothing else there:</p>
<pre id="schedule-lines">${escape(schedule.lines.join("\n"))}</pre>
<label class="check-label"><input type="checkbox" name="schedule" value="yes"${chosen ? " checked" : ""}> <span>Add these lines to Cron Jobs</span></label>
<p class="hint">You can see and delete them later in cPanel → Cron Jobs. Without this, the last page shows how to add the task yourself.</p>
</fieldset>`;
}

const resourceRow = (label, name, status) =>
  `<div class="resource"><dt>${escape(label)}</dt><dd><code>${escape(name)}</code> · ${escape(status)}</dd></div>`;

const clubSummary = (values) => `<section aria-labelledby="club-heading">
<h2 id="club-heading">Your club</h2>
<dl class="resources">
${[["Website address", values.siteUrl], ["Club name", values.clubName], ["Owner email", values.ownerEmail], ["Sender email", values.senderEmail]]
    .map(([label, value]) => `<div class="resource"><dt>${escape(label)}</dt><dd>${escape(value)}</dd></div>`).join("")}
</dl>
<p><a href="/install/details">Change these details</a></p>
</section>`;

const when = (iso) => `${new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" }).format(new Date(iso))} UTC`;
const count = (value, one, many) => `${new Intl.NumberFormat("en-GB").format(value)} ${value === 1 ? one : many}`;
export const bytes = (value) => value >= 1024 ** 3 ? `${(value / 1024 ** 3).toFixed(1)} GB`
  : value >= 1024 ** 2 ? `${Math.max(1, Math.round(value / 1024 ** 2))} MB` : `${Math.max(1, Math.round(value / 1024))} KB`;

/** The uploaded backup as chips: when it was made, its version and what it holds. */
export const backupChips = (upload) => {
  const summary = upload.summary;
  return `<ul class="chips">${[`Made ${when(summary.createdAt)}`, summary.version ? `RotaPress ${summary.version}` : null,
    count(summary.rows, "record", "records"), count(summary.uploads, "file", "files"), upload.size ? bytes(upload.size) : null]
    .filter(Boolean).map((chip) => `<li>${escape(chip)}</li>`).join("")}</ul>`;
};

const backupSummary = (upload) => `<section aria-labelledby="backup-heading">
<h2 id="backup-heading">Backup to restore</h2>
<p><strong>${escape(upload.name)}</strong></p>
${backupChips(upload)}
<p><a href="/install/restore">Change</a></p>
</section>`;

/** Step 2: start a new club or restore one from a backup. */
export function startPage() {
  return page("Start", `<p class="hint">Step 2 of 4</p>
<h1>How do you want to start?</h1>
<div class="choices">
<a class="choice" href="/install/details"><strong>Start fresh</strong><span>Set up a new club website.</span></a>
<a class="choice" href="/install/restore"><strong>Restore a backup</strong><span>Bring back a club from a backup file you downloaded in Settings → Backups.</span></a>
</div>
<p><a href="/install">Back to the checks</a></p>`);
}

/**
 * Step 2 when restoring: upload the backup file in pieces (the page's script), then
 * confirm the website address. `upload` is the current upload, if any.
 */
export function restorePage({ upload, csrf, siteUrl, errors, piece, started = false }) {
  const head = `<p class="hint">Step 2 of 4</p>
<h1>Restore a backup</h1>`;
  if (upload?.complete && upload.summary)
    return page("Restore a backup", `${head}
${errorList(errors)}
<section aria-label="Backup file">
<div class="file-head"><h2>${escape(upload.name)}</h2>
${started ? "" : `<form method="post" action="/install/restore/discard" class="inline">${csrfField(csrf)}<button type="submit" class="secondary">Choose another file</button></form>`}</div>
${backupChips(upload)}
</section>
<form method="post" action="/install/restore/continue">
${csrfField(csrf)}
${field("siteUrl", "Website address", { siteUrl }, { type: "url", hint: "Where the restored website will answer. HTTPS must already work for this address." })}
<div class="actions"><button type="submit">Continue</button><a href="/install/start">Back</a></div>
</form>`);
  const stopped = upload && !upload.complete && upload.received > 0
    ? `<p class="hint">The upload of <strong>${escape(upload.name)}</strong> stopped at ${Math.floor((upload.received * 100) / upload.size)}%. Choose the same file to continue.</p>`
    : "";
  return page("Restore a backup", `${head}
<p>Upload the backup file you downloaded in Settings → Backups. Its name ends in .tar.gz.</p>
<form method="get" action="/install/restore" data-restore-upload data-piece="${escape(piece)}">
${csrfField(csrf)}
<label for="backup">Backup file</label>
<input id="backup" name="backup" type="file" accept=".gz,.tgz,application/gzip" required>
${stopped}
<div data-upload-progress hidden><progress max="1" value="0"></progress><p class="hint" data-upload-status role="status"></p></div>
<p id="upload-error" class="test-result test-fail" role="alert">${escape(errors?.[0] ?? "")}</p>
<noscript><div class="errors"><p>Turn on JavaScript in your browser to upload the backup.</p></div></noscript>
<div class="actions"><button type="submit">Upload backup</button><a href="/install/start">Back</a></div>
</form>`);
}

/** Step 3: what automatic setup will create or reuse, shown before anything changes. */
export function reviewPage({ plan, values, errors, csrf, schedule, chosen, restore }) {
  const { names, database, accounts, problems } = plan;
  const status = {
    create: "New",
    resume: "Prepared earlier by this installer",
    reuse: "Already exists and will be reused after your confirmation",
  }[database.action];
  const account = (role, purpose) =>
    resourceRow(purpose, names[role], accounts[role].ours && accounts[role].exists ? "Prepared earlier by this installer" : "New");
  const contents = database.inspected
    ? "It holds no tables, and no other account can open it."
    : "No other account can open it. cPanel could not show what it holds.";
  const reuse = database.action === "reuse"
    ? `<p class="hint">The database ${escape(names.database)} already exists in your account. ${contents} RotaPress checks again that it is empty before installing, and stops without changing it otherwise.</p>
<label class="check-label"><input type="checkbox" name="reuse" value="yes" required> <span>Use the existing empty database ${escape(names.database)}</span></label>`
    : "";
  const action = problems.length
    ? `<p><a class="button" href="/install/manual">Enter database details myself</a></p>`
    : `<form method="post" action="/install/provision">
${csrfField(csrf)}
${reuse}
${scheduleOffer(schedule, chosen)}
<div class="actions"><button type="submit">${restore ? "Create and restore" : "Create and install"}</button><a href="${restore ? "/install/restore" : "/install/details"}">Back</a></div>
<p class="hint">Only this button creates anything in your hosting account. ${restore ? "Creating the database and restoring the backup can take a few minutes." : "Creating the database and preparing its tables can take a minute."}</p>
</form>
<p class="hint">Already created a database for RotaPress? <a href="/install/manual">Enter its details yourself</a>.</p>`;
  return page("Review", `<p class="hint">Step 3 of 4</p>
<h1>${restore ? "Review and restore" : "Review and install"}</h1>
${errorList([...problems, ...(errors ?? [])])}
${restore ? backupSummary(restore) : values ? clubSummary(values) : ""}
<section aria-labelledby="database-heading">
<h2 id="database-heading">Database RotaPress will set up</h2>
<p>RotaPress generates both passwords and keeps them in the private settings folder; you never need to note them.</p>
<dl class="resources">
${resourceRow("Database", names.database, status)}
${account("migrator", "Account for installation and updates (all privileges on this database only)")}
${account("runtime", "Account for the website (reads and changes club data only)")}
</dl>
</section>
${action}`);
}

/** Technical text behind a plain explanation, for the owner's host if needed. */
export const technicalDetails = (detail) =>
  detail ? `<details><summary>Technical details</summary><p>${escape(detail)}</p></details>` : "";

/**
 * For hosts without automatic setup, or when the owner prefers it. `values` carries
 * the names for this hosting account when its cPanel prefix is known, so each step
 * shows exactly what to type.
 */
export function manualPage({ values, errors, csrf, reason, detail, schedule, chosen, restore }) {
  const names = {
    database: values.databaseName || "cpuser_rotapress",
    migrator: values.migratorUser || "cpuser_rotapressmigrator",
    runtime: values.runtimeUser || "cpuser_rotapressapp",
  };
  const short = (name) => name.replace(/^[a-z0-9]{1,16}_/u, "");
  const known = Boolean(values.databaseName);
  const user = (name) => `<li>Under <strong>Add New User</strong>, type <code>${escape(short(name))}</code>${known ? ` (cPanel shows <code>${escape(name)}</code>)` : ""}. Choose <strong>Password Generator</strong>, copy the password into a safe place, tick that you copied it, choose <strong>Use Password</strong>, then <strong>Create User</strong>.</li>`;
  return page("Database", `<p class="hint">Step 3 of 4</p>
<h1>Connect your database</h1>
${reason ? `<p>${escape(reason)}</p>${technicalDetails(detail)}` : ""}
${errorList(errors)}
<section aria-labelledby="create-heading">
<h2 id="create-heading">Create it in cPanel</h2>
<p>In cPanel, open <strong>MySQL Databases</strong> (or <strong>Manage My Databases</strong>), then:</p>
<ol class="instructions">
<li>Under <strong>Create New Database</strong>, type <code>${escape(short(names.database))}</code>${known ? ` (cPanel shows <code>${escape(names.database)}</code>)` : "; cPanel adds your account prefix"} and choose <strong>Create Database</strong>.</li>
${user(names.migrator)}
${user(names.runtime)}
<li>Under <strong>Add User To Database</strong>, choose <code>${escape(names.migrator)}</code> and <code>${escape(names.database)}</code>, choose <strong>Add</strong>, tick <strong>ALL PRIVILEGES</strong> and choose <strong>Make Changes</strong>.</li>
<li>Do the same for <code>${escape(names.runtime)}</code>, but tick only <strong>SELECT, INSERT, UPDATE and DELETE</strong>.</li>
</ol>
<details><summary>Why two accounts?</summary><p>The installation account creates and updates RotaPress's tables. The website uses the second account, which can only read and change club data, so a fault in the website cannot change the tables or the club's protected history.</p></details>
</section>
<form method="post" action="/install/manual">
${csrfField(csrf)}
${field("databaseHost", "Database server", values, { hint: "Usually localhost." })}
${field("databasePort", "Port", values, { inputmode: "numeric", pattern: "[0-9]{1,5}" })}
${field("databaseName", "Database name", values, { hint: known ? "Filled in for your account." : "With the hosting prefix, for example cpuser_rotapress." })}
${field("migratorUser", "Installation account", values, { hint: known ? "Filled in for your account." : "All privileges on this database, for example cpuser_rotapressmigrator." })}
${field("migratorPassword", "Installation account password", values, { type: "password", autocomplete: "new-password", hint: `The password you generated for ${short(names.migrator)}.` })}
${field("runtimeUser", "Website account", values, { hint: known ? "Filled in for your account." : "Only SELECT, INSERT, UPDATE and DELETE, for example cpuser_rotapressapp." })}
${field("runtimePassword", "Website account password", values, { type: "password", autocomplete: "new-password", hint: `The password you generated for ${short(names.runtime)}.` })}
${scheduleOffer(schedule, chosen)}
<div class="actions"><button type="submit">${restore ? "Check and restore" : "Check and install"}</button><a href="/install/review">Back</a></div>
</form>`);
}

export function messagePage(title, heading, text) {
  return page(title, `<h1>${escape(heading)}</h1><p>${escape(text)}</p><p><a href="/install">Open the installer</a></p>`);
}
