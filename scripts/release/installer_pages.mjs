/*
 * Server-rendered installer pages. No scripts or external resources: the server
 * sends a strict Content-Security-Policy, and every value is HTML-escaped.
 */

const escape = (value) =>
  String(value ?? "").replace(/[&<>"']/gu, (c) => `&#${c.charCodeAt(0)};`);

const style = `
*{box-sizing:border-box}body{margin:0;font:16px/1.5 system-ui,sans-serif;color:#1d2433;background:#f4f5f7}
main{max-width:40rem;margin:0 auto;padding:2rem 1rem}h1{font-size:1.6rem;margin:0 0 .5rem}
h2{font-size:1.1rem;margin:1.75rem 0 .5rem}p{margin:.5rem 0}
form,section{background:#fff;border:1px solid #d8dbe2;border-radius:.5rem;padding:1.25rem}
label{display:block;font-weight:600;margin:1rem 0 .25rem}
input,select{width:100%;padding:.6rem;border:1px solid #9aa1ae;border-radius:.375rem;font:inherit}
input:focus,select:focus,button:focus{outline:3px solid #2457c5;outline-offset:2px}
.hint{color:#4a5263;font-size:.9rem;margin:.25rem 0 0}
button{margin-top:1.5rem;padding:.7rem 1.2rem;border:0;border-radius:.375rem;background:#2457c5;color:#fff;font:inherit;font-weight:600;cursor:pointer}
.errors{border:1px solid #b42318;background:#fef3f2;color:#7a1a12;border-radius:.375rem;padding:.75rem 1rem;margin-bottom:1rem}
code,pre{font:14px/1.4 ui-monospace,monospace;background:#eef0f4;border-radius:.25rem}
pre{padding:.75rem;white-space:pre-wrap;word-break:break-all}fieldset{border:0;padding:0;margin:0}
h3{font-size:1rem;margin:1.25rem 0 .25rem}.actions{display:flex;flex-wrap:wrap;gap:1rem;align-items:center;margin-top:1.5rem}
.actions button{margin-top:0}.resources{margin:0}.resource{padding:.75rem 0;border-bottom:1px solid #e4e6eb}
.resource:last-child{border-bottom:0}.resource dt{font-weight:600}.resource dd{margin:.25rem 0 0;overflow-wrap:anywhere}
.status{display:inline-block;margin-left:.25rem;color:#4a5263;font-size:.9rem}
.check{display:flex;gap:.6rem;align-items:flex-start;font-weight:400}.check input{width:auto;margin-top:.3rem}
a{color:#2457c5}
`;

export function page(title, body) {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex"><title>${escape(title)} · RotaPress</title><style>${style}</style></head>
<body><main>${body}</main></body></html>`;
}

const errorList = (errors) =>
  errors?.length
    ? `<div class="errors" role="alert"><p><strong>Check these details:</strong></p><ul>${errors
        .map((error) => `<li>${escape(error)}</li>`)
        .join("")}</ul></div>`
    : "";

export function keyPage({ errors, keyFile }) {
  return page("Install", `<h1>Install RotaPress</h1>
<p>Only someone who can open this hosting account's files can continue.</p>
${errorList(errors)}
<form method="post" action="/install/key">
<label for="key">Install key</label>
<input id="key" name="key" autocomplete="off" spellcheck="false" required minlength="43" maxlength="43">
<p class="hint">Open <code>${escape(keyFile)}</code> in the hosting panel's File Manager and copy the first line. The key works once and expires after a day.</p>
<button type="submit">Continue</button>
</form>`);
}

const field = (name, label, values, { type = "text", hint = "", required = true, autocomplete = "off", ...rest } = {}) => `
<label for="${name}">${escape(label)}</label>
<input id="${name}" name="${name}" type="${type}" value="${type === "password" ? "" : escape(values[name])}"
 autocomplete="${autocomplete}"${required ? " required" : ""}${Object.entries(rest).map(([k, v]) => ` ${k}="${escape(v)}"`).join("")}>
${hint ? `<p class="hint">${escape(hint)}</p>` : ""}`;

const emailFields = (values) => {
  const provider = values.emailProvider || "smtp";
  return `<h2>Email</h2>
<p class="hint">RotaPress sends sign-in codes and notifications through your email service.</p>
<label for="emailProvider">Email service</label>
<select id="emailProvider" name="emailProvider">
<option value="smtp"${provider === "smtp" ? " selected" : ""}>SMTP (for example your hosting mailbox)</option>
<option value="resend"${provider === "resend" ? " selected" : ""}>Resend</option>
</select>
${field("senderEmail", "Sender email", values, { type: "email", hint: "An address your email service is allowed to send from." })}
<fieldset><h3>SMTP</h3>
${field("smtpHost", "SMTP server", values, { required: false, hint: "For example mail.your-club.org." })}
${field("smtpPort", "SMTP port", values, { required: false, inputmode: "numeric", hint: "465 or 587." })}
${field("smtpUsername", "SMTP username", values, { required: false })}
${field("smtpPassword", "SMTP password", values, { type: "password", required: false, autocomplete: "new-password" })}
</fieldset>
<fieldset><h3>Resend</h3>
${field("resendKey", "Resend API key", values, { type: "password", required: false, autocomplete: "new-password" })}
</fieldset>`;
};

export function settingsPage({ values, errors, csrf }) {
  return page("Install", `<h1>Set up your club website</h1>
<p>Tell RotaPress about your website, club and email. Next, it shows the database it will create in your hosting account before changing anything.</p>
${errorList(errors)}
<form method="post" action="/install/settings">
<input type="hidden" name="csrf" value="${escape(csrf)}">
<h2>Website and club</h2>
${field("siteUrl", "Website address", values, { type: "url", hint: "For example https://club.example.org. HTTPS must already work for this address." })}
${field("clubName", "Club name", values, { autocomplete: "organization", maxlength: "100", hint: "Shown as the sender of club emails. You complete the club profile after signing in." })}
${field("ownerEmail", "Owner email", values, { type: "email", autocomplete: "email", hint: "The owner confirms this address with an emailed code before managing the club." })}
${emailFields(values)}
<button type="submit">Continue</button>
<p class="hint">Passwords and keys you enter here are kept only in the private settings folder.</p>
</form>`);
}

const resourceRow = (label, name, status) =>
  `<div class="resource"><dt>${escape(label)}</dt><dd><code>${escape(name)}</code> <span class="status">${escape(status)}</span></dd></div>`;

/** What automatic setup will create or reuse, shown before anything changes. */
export function reviewPage({ plan, errors, csrf }) {
  const { names, database, accounts, problems } = plan;
  const status = { create: "New", resume: "Prepared earlier by this installer", reuse: "Already exists" }[database.action];
  const account = (role, purpose) =>
    resourceRow(purpose, names[role], accounts[role].ours && accounts[role].exists ? "Prepared earlier by this installer" : "New");
  const blocked = problems.length > 0;
  const contents = database.inspected
    ? "It holds no tables, and no other account can open it."
    : "No other account can open it. cPanel could not show what it holds.";
  const reuse = database.action === "reuse"
    ? `<p class="hint">The database ${escape(names.database)} already exists in your account. ${contents} RotaPress checks again that it is empty before installing, and stops without changing it otherwise.</p>
<label class="check"><input type="checkbox" name="reuse" value="yes" required> <span>Use the existing empty database ${escape(names.database)}</span></label>`
    : "";
  const action = blocked
    ? `<p><a href="/install?manual=1">Enter database details myself</a></p>`
    : `<form method="post" action="/install/provision">
<input type="hidden" name="csrf" value="${escape(csrf)}">
${reuse}
<div class="actions"><button type="submit">Create and install</button>
<a href="/install">Back</a></div>
<p class="hint">Creating the database and preparing its tables can take a minute.</p>
</form>
<p class="hint">Already created a database for RotaPress? <a href="/install?manual=1">Enter its details yourself</a>.</p>`;
  return page("Install", `<h1>Review your database</h1>
<p>RotaPress sets these up in your hosting account. It generates both passwords and keeps them in the private settings folder; you do not need to note them.</p>
${errorList([...problems, ...(errors ?? [])])}
<section>
<dl class="resources">
${resourceRow("Database", names.database, status)}
${account("migrator", "Account for installation and updates")}
${account("runtime", "Account for the website (reads and changes club data only)")}
</dl>
</section>
${action}`);
}

/** For hosts without automatic setup, or when the operator prefers it. */
export function manualPage({ values, errors, csrf, reason }) {
  return page("Install", `<h1>Connect your database</h1>
${reason ? `<p>${escape(reason)}</p>` : ""}
<p>In the hosting panel, create a database named <code>rotapress</code> with your account prefix and two database users with the same prefix: <code>rotapressmigrator</code> with all privileges on that database, and <code>rotapressapp</code> with only SELECT, INSERT, UPDATE and DELETE.</p>
${errorList(errors)}
<form method="post" action="/install/manual">
<input type="hidden" name="csrf" value="${escape(csrf)}">
${field("databaseHost", "Database server", values, { hint: "Usually localhost." })}
${field("databasePort", "Port", values, { inputmode: "numeric", pattern: "[0-9]{1,5}" })}
${field("databaseName", "Database name", values, { hint: "With the hosting prefix, for example cpuser_rotapress." })}
${field("migratorUser", "Installation account", values, { hint: "All privileges on this database, for example cpuser_rotapressmigrator." })}
${field("migratorPassword", "Installation account password", values, { type: "password", autocomplete: "new-password" })}
${field("runtimeUser", "Website account", values, { hint: "Only SELECT, INSERT, UPDATE and DELETE, for example cpuser_rotapressapp." })}
${field("runtimePassword", "Website account password", values, { type: "password", autocomplete: "new-password" })}
<div class="actions"><button type="submit">Check and install</button>
<a href="/install">Back</a></div>
</form>`);
}

export function donePage({ setupLink, cron, files, names }) {
  return page("Installed", `<h1>RotaPress is installed</h1>
<section>
${names ? `<p>Database <code>${escape(names.database)}</code> is ready, with its installation and website accounts. Their passwords are in the private settings folder.</p>` : ""}
<h2>1. Add the scheduled task</h2>
<p>In the hosting panel's Cron Jobs page, add this command to run every 5 minutes:</p>
<pre>${escape(cron)}</pre>
<h2>2. Restart the application</h2>
<p>Restart the Node.js application in the hosting panel. The installer has closed; the website starts on its next request.</p>
<h2>3. Set up your club</h2>
<p>Open this private link within one hour, sign in with the owner email and enter the emailed code:</p>
<pre>${escape(setupLink)}</pre>
<p class="hint">The link is also saved in <code>${escape(files.setupLink)}</code>. Private settings are in <code>${escape(files.directory)}</code>; include that folder in your backups and never put it inside public_html.</p>
</section>`);
}

export function closedPage() {
  return page("Install", `<h1>Installer closed</h1>
<p>RotaPress is installed. Restart the Node.js application in the hosting panel.</p>`);
}
