# Email before the first sign-in

Set up one email account before opening owner setup. It delivers the first
owner's verification code, so it cannot depend on access to administration.
Wherever it is entered, RotaPress keeps it in the database, with its password or
API key encrypted, never in a settings file the website reads. After installation,
**Settings → Email sending** lists it with the label **Set up during installation**,
in use, with **Edit** like any other account. The owner can change its details,
or add another account, test it and choose **Send with this**.

```mermaid
flowchart LR
  A[Installer saves the SMTP or Resend account] --> B[Operator nominates owner]
  B --> C[Owner receives email code]
  C --> D[Owner verifies code and submits private claim]
  D --> E[Owner manages the club and email settings]
```

For a hosted installation, start with [Host your club](hosting.md). Its installer
collects sender settings, nominates the owner and creates a private setup link.
For another container platform, use the [container contract](../development/hosting.md).
The examples below explain the sender requirements for either hosting path.

## 1. Set up the email account

Choose **one** provider below and use your own sender and credentials.

- **Shared hosting:** the [installer](shared-hosting.md) asks for them, sends a
  test if you like, and saves the account in the database during installation.
  `rotapress.env` receives no email password or key.
- **Docker hosting:** `node scripts/host.mjs` asks for them and keeps them in the
  hosting settings with the other secrets. On start, the supervisor saves the
  account in the database (once: a saved account from installation is never
  replaced), and the website process never receives the password or key. Change
  it later in **Settings → Email sending**, not in the hosting settings.

The values below are the hosting-settings names (Docker, and what installers
before this change wrote into `rotapress.env`).

Never put credentials in `NEXT_PUBLIC_*`, source control,
browser storage, URLs or a public setup form. Do not paste credentials into issues.
Use a sending credential limited to the intended domain when the provider supports it.

### Resend

```dotenv
EMAIL_PROVIDER=resend
EMAIL_REMOTE_DELIVERY_ENABLED=true
EMAIL_FROM_NAME=Your Club
EMAIL_FROM_ADDRESS=hello@your-club.example
RESEND_API_KEY=re_REPLACE_WITH_YOUR_SENDING_KEY
```

Resend requires an owned, verified sending domain. Follow its
[domain setup instructions](https://resend.com/docs/dashboard/domains/introduction)
before requesting a code. `EMAIL_FROM_ADDRESS` is the sender, not the owner's
sign-in address.

### SMTP

```dotenv
EMAIL_PROVIDER=smtp
EMAIL_REMOTE_DELIVERY_ENABLED=true
EMAIL_FROM_NAME=Your Club
EMAIL_FROM_ADDRESS=hello@your-club.example
SMTP_HOST=smtp.your-provider.example
SMTP_PORT=587
SMTP_USERNAME=REPLACE_WITH_YOUR_SMTP_USERNAME
SMTP_PASSWORD=REPLACE_WITH_YOUR_SMTP_PASSWORD
```

Use your provider's actual public hostname and authenticated sending account.
RotaPress requires STARTTLS on port 587 or TLS on port 465, validates certificates
and rejects private destinations, plaintext delivery and custom ports. See
[Nodemailer's SMTP contract](https://nodemailer.com/smtp).

Both providers accept optional `EMAIL_REPLY_TO`. A blank value omits it.
`EMAIL_REMOTE_DELIVERY_ENABLED=true` is the server's switch that lets emails
leave; it stays in the settings because it holds no secret. Use only an
authorized sender and intended recipients.

## 2. Nominate the owner

For the guided Docker installation, the installer asks for the owner's email and
saves a private setup link. On another container platform, configure
`ROTAPRESS_OWNER_EMAIL` and `ROTAPRESS_SETUP_CLAIM` as described in the
[container contract](../development/hosting.md#protected-settings).

For a local source installation, first generate local infrastructure and secrets:

```sh
node scripts/pnpm.mjs setup
```

A local source installation uses development capture (Mailpit) for email; to
send real email, add an account in **Settings → Email sending** after setup. Then
nominate the owner and start the local application:

```sh
node scripts/pnpm.mjs setup --owner-email your-real-address@example.org
node scripts/pnpm.mjs dev
```

Local setup itself does not send email. The nomination command saves a one-hour installation
claim in `.local/setup-claim.txt` and nomination details in `.local/setup-info.json`.

Use an inbox the owner controls and share the setup link or local claim through a
private channel. Keep these files out of Git and shared screenshots. The web
process cannot issue a claim or change its nominated identity.

Before the installation is claimed, delivery is limited to the nominated email
and requires an unexpired claim. No arbitrary recipient or mail credentials can
be supplied through the setup screen.

## 3. Verify and claim the club

Open the private hosted setup link, or `/setup` for a local source installation.
If no email account is saved or sending is turned off, setup explains what
whoever installed RotaPress must do and does not offer a broken sign-in action.
Saved means the account is present, not that a provider has accepted a message.

Request a code for the nominated owner, read it in that owner's real inbox, then
verify it. Better Auth checks the expiring code and creates the session. Complete
the club details to become owner. Hosted links carry the installation claim;
local source setup asks you to supply the separate claim. Neither the claim nor
sender configuration bypasses email verification.

Setup answers every address the same way and sends the owner's code after the
answer, so it never shows whether an address was nominated. If no code arrives,
check the sender/domain status, provider credential, delivery flag, provider logs
and the website log, which records a failed send as `setup_sign_in_code` with
outcome `undelivered` (never the address or code). There is no automatic
fallback to another provider or development mailbox.

For an expired hosted link, run `node scripts/host.mjs link` or replace the pending
claim using your container platform's protected settings. Restarting with the same
hosted claim does not renew its expiry. For local source setup, rerun the setup
command; an unexpired local claim and nomination are preserved, while explicitly
nominating a different email issues a replacement. Completed installations cannot
be claimed again.

## 4. Manage email after installation

The account set up during installation stays in use until the owner chooses
another one in [Email settings](email.md). Every account is a row in the
database whose password or API key is encrypted with the installation's key
(`INTEGRATION_ENCRYPTION_KEY`, in the private settings). Pages and APIs never
return a saved password or key: they show **Saved**, and the edit form says
**Leave empty to keep the saved key** (or password). Nothing logs them.

- **Change the account in use:** **Edit** it and choose **Test and save changes**.
  RotaPress first sends a test to your signed-in address with the new details
  and saves them only when the email service accepts it, so sign-in emails never
  switch to untested details.
- **Use another account:** add it, send a test, check your inbox, then choose
  **Send with this**. An account in use cannot be deleted; choose another first.

Changing email accounts requires the owner's recent sign-in.

Keep a working owner session while changing the sender. If the account in use
stops working, repair it or switch to another tested account through an existing
session. The local `recover:owner` command is restricted to development
identities. Never reopen ownership setup as a recovery shortcut.

### When nobody can sign in because email stopped working

Sign-in codes and the [owner recovery](shared-hosting.md#recover-owner-access)
link go through the account in use, so a changed mailbox password can lock
everyone out. Whoever can open the hosting account's files can replace the account
from installation without signing in:

- **Shared hosting:** in File Manager, add the new settings to
  `rotapress-data/rotapress.env` with the names shown in step 1 (for example
  `EMAIL_PROVIDER="smtp"`, `EMAIL_FROM_ADDRESS`, `SMTP_HOST`, `SMTP_PORT`,
  `SMTP_USERNAME`, `SMTP_PASSWORD`) and the line `EMAIL_REPLACE="yes"`. Within
  five minutes the update task saves them over the account set up during
  installation, makes it the account in use, reads it back and removes all these
  lines from the file. If that fails, **Settings → Updates** says why.
- **Docker hosting:** put the new values in the hosting settings, add
  `EMAIL_REPLACE=yes`, restart once, then remove `EMAIL_REPLACE`.

Without `EMAIL_REPLACE`, email settings in the file never override the database:
the update task removes them and keeps the saved account. Before the owner has
set up the club, the file's settings always replace the saved account.

Update notices from the scheduled task (shared hosting) use the account in use,
read from the database with the website's account and the encryption key. When
the database cannot be read, no notice can be sent: there is no copy of the
password in a file. **Settings → Updates** then says the owner was not emailed and why.

## Development email

`EMAIL_PROVIDER=development` is the only provider the website reads from its
environment: local capture for development and tests, used while no account is
in use. Production mode is the default when `ROTAPRESS_ENVIRONMENT` is absent.
Production rejects the development provider; it never connects to a local
capture mailbox as an email fallback.

Mailpit is an opt-in development service under Compose's `development` profile.
It captures synthetic test messages locally and cannot verify delivery to a real
inbox. It must not run in a production deployment. Contributor setup is
documented separately in [local development](../development/local-development.md).
