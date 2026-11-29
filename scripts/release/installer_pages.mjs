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

export function settingsPage({ values, errors, csrf }) {
  const provider = values.emailProvider || "smtp";
  return page("Install", `<h1>Connect your hosting</h1>
<p>Create the database and both accounts in the hosting panel first. RotaPress checks them, prepares the database and saves private settings outside the website folder.</p>
${errorList(errors)}
<form method="post" action="/install/settings">
<input type="hidden" name="csrf" value="${escape(csrf)}">
<h2>Website</h2>
${field("siteUrl", "Website address", values, { type: "url", hint: "For example https://club.example.org. HTTPS must already work for this address." })}
${field("ownerEmail", "Owner email", values, { type: "email", autocomplete: "email", hint: "The owner verifies this address before setting up the club." })}
<h2>Database</h2>
${field("databaseHost", "Database server", values, { hint: "Usually localhost." })}
${field("databasePort", "Port", values, { inputmode: "numeric", pattern: "[0-9]{1,5}" })}
${field("databaseName", "Database name", values, { hint: "With the hosting prefix, for example cpuser_rotapress." })}
${field("migratorUser", "Installer account", values, { hint: "All privileges on this database, for example cpuser_rotapressmigrator." })}
${field("migratorPassword", "Installer account password", values, { type: "password", autocomplete: "new-password" })}
${field("runtimeUser", "Website account", values, { hint: "Only SELECT, INSERT, UPDATE and DELETE, for example cpuser_rotapressapp." })}
${field("runtimePassword", "Website account password", values, { type: "password", autocomplete: "new-password" })}
<h2>Email</h2>
<label for="emailProvider">Email service</label>
<select id="emailProvider" name="emailProvider">
<option value="smtp"${provider === "smtp" ? " selected" : ""}>SMTP</option>
<option value="resend"${provider === "resend" ? " selected" : ""}>Resend</option>
</select>
${field("senderName", "Sender name", values, { required: false })}
${field("senderEmail", "Sender email", values, { type: "email", hint: "An address your email service is allowed to send from." })}
<fieldset><h2>SMTP</h2><p class="hint">Fill in for SMTP.</p>
${field("smtpHost", "SMTP server", values, { required: false })}
${field("smtpPort", "SMTP port", values, { required: false, inputmode: "numeric", hint: "465 or 587." })}
${field("smtpUsername", "SMTP username", values, { required: false })}
${field("smtpPassword", "SMTP password", values, { type: "password", required: false, autocomplete: "new-password" })}
</fieldset>
<fieldset><h2>Resend</h2><p class="hint">Fill in for Resend.</p>
${field("resendKey", "Resend API key", values, { type: "password", required: false, autocomplete: "new-password" })}
</fieldset>
<button type="submit">Check and install</button>
<p class="hint">Checking the database accounts and preparing tables can take a minute.</p>
</form>`);
}

export function donePage({ setupLink, cron, files }) {
  return page("Installed", `<h1>RotaPress is installed</h1>
<section>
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
