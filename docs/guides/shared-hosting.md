# Host on shared Node hosting (cPanel)

RotaPress can run on ordinary shared hosting that offers Node.js and MariaDB,
such as cPanel with **Setup Node.js App** (CloudLinux Node.js Selector). You upload
a prebuilt release with File Manager and finish in your browser, like a WordPress
installer: nothing compiles on the host, there is no Docker, and you never need
Terminal, SSH or database commands. Afterwards RotaPress updates itself from
signed releases ([automatic updates](automatic-updates.md)). Docker hosting with
PostgreSQL stays available ([Host your club](hosting.md)).

The first target is the maintainers' `dev` site on Krystal. The
[portable hosting plan](../development/portable-hosting.md) records what has and
has not been proven on a live host.

## What you need

| Requirement | Detail |
| --- | --- |
| Node.js | 24.21 or a newer 24.x release in Setup Node.js App |
| Database | MariaDB 11.4 with InnoDB (not MySQL) |
| Database tools | cPanel's MySQL Databases feature. The installer uses it to create the database; without it you create the database yourself |
| Storage | At least 100 MB free (1 GB for photos and backups) |
| Web | A domain or subdomain with HTTPS (cPanel's AutoSSL is enough) |
| Scheduled task | cPanel's Cron Jobs page |
| Email | SMTP (port 465 or 587), for example a hosting mailbox, or Resend |

The installer checks all of these for you before it changes anything.

## Install

### 1. Upload the release

1. Download `rotapress-<version>-<commit>-mariadb.tar.gz` from the release or CI
   artifact. Its `.sha256` file holds the checksum; on Windows,
   `Get-FileHash <archive>` in PowerShell shows the same value.
2. In cPanel, open **File Manager** and your home folder (not `public_html`).
3. Choose **Upload**, select the archive and wait until it finishes.
4. Back in File Manager, select the archive and choose **Extract**. This creates
   the application folder `rotapress`, with the startup file `server.js`,
   `current.json` and the release in `rotapress/releases`. You can delete the
   archive afterwards.

### 2. Create the Node.js application

1. In cPanel, open **Setup Node.js App** and choose **Create Application**.
2. Choose **Node.js version 24** (cPanel may suggest a newer "recommended" version;
   RotaPress needs 24) and **Production** mode.
3. **Application root:** `rotapress`. Updates never change it.
4. **Application URL:** your domain or subdomain.
5. **Application startup file:** `server.js`.
6. Choose **Create**. Do not run "NPM install": the release already contains
   everything it needs.

Optional environment variables, added on the same page (then **Save** and
**Restart**):

| Variable | When |
| --- | --- |
| `ROTAPRESS_DATA_DIR` | To keep private data somewhere other than `~/rotapress-data`. An absolute path outside `public_html` |
| `ROTAPRESS_DATABASE_ADDRESS` | When your host's database server is not `localhost:3306`, for example `db.example.net:3306` |

If your domain has no padlock yet, open **SSL/TLS Status** in cPanel and choose
**Run AutoSSL** for it.

### 3. Check your hosting

Open `https://your-domain/install`. RotaPress checks the server and shows each
result as **Passed**, **Needs attention** or **Unavailable**, with what to do:

| Check | What RotaPress looks at | Usual action when it needs attention |
| --- | --- | --- |
| Node.js version | The version running this application | Choose Node.js 24 in Setup Node.js App, save and restart |
| MariaDB 11.4 and InnoDB | The database server's version, read without signing in; InnoDB and the other database features are confirmed with RotaPress's own accounts before any table is created | Ask your host for MariaDB 11.4, or set `ROTAPRESS_DATABASE_ADDRESS` |
| Private storage and disk space | That `~/rotapress-data` is writable and private, and the free space (your plan's quota after the key) | Free up space, or fix the folder's permissions (0700) in File Manager |
| HTTPS | That `https://your-domain` has a valid certificate and reaches this installer | Run AutoSSL in SSL/TLS Status |
| cPanel database tools | Whether RotaPress can use cPanel's MySQL Databases feature | None: without it you create the database yourself |
| Process isolation | That other hosting accounts cannot see this account's programs, which protects generated passwords | Ask your host for CageFS, or create the database yourself |
| Account prefix, name limits and quotas | Your database prefix (for example `cpuser_`), name length limits and how many databases your plan allows | Delete an unused database or ask your host for more |
| Existing RotaPress database and accounts | Whether `cpuser_rotapress` or its accounts already exist, and whether an earlier attempt prepared them | See [existing databases and conflicts](#existing-databases-and-conflicts) |

The last two checks, and every name and size in your account, appear only after
you enter the install key. **Check again** repeats the checks after you change
something. Items marked "Required before installing" must pass; the others
explain what will happen instead.

### 4. Enter the install key

In File Manager, open the folder `rotapress-data` in your home folder, select
`install-key.txt` and choose **View**. Copy the first line into the installer.
The key works once and expires after a day. If the file is missing or the key
expired, restart the application in Setup Node.js App: a new key is saved in the
same file.

After the checks, **Continue** asks how you want to start. **Start fresh** sets
up a new club (the steps below). **Restore a backup** brings back a club from a
file downloaded in Settings → Backups ([Restore a backup](#restore-a-backup)).

### 5. Describe your club

Enter the website address, the club's name, the owner's email and your email
service with its sender address. The form shows only the chosen service's
fields: an API key for Resend (for a domain verified in Resend), or server, port,
username and password for SMTP. For a hosting mailbox, cPanel's **Email Accounts →
Connect Devices** shows them. **Send test email** sends one message to the owner
email with these settings before anything is installed. The installer saves this
email account in the database, with the password or API key encrypted, and labels
it **Set up during installation**; no file on the server holds the password. The
owner can change it later in **Settings → Email sending**.

### 6. Review and install

The installer shows the database and the two accounts it will set up, named with
your account prefix. Nothing is created until you choose **Create and install**:

| Shown as | Name | Access |
| --- | --- | --- |
| Database | `cpuser_rotapress` | |
| Account for installation and updates | `cpuser_rotapressmigrator` | All privileges on that database only |
| Account for the website | `cpuser_rotapressapp` | `SELECT, INSERT, UPDATE, DELETE` only |

**Scheduled tasks.** When RotaPress can read your hosting account's scheduled
tasks from the application, the same page (and **Connect your database**) shows
the exact lines it would add to cPanel's **Cron Jobs**: the website's scheduled
work every five minutes and the update task every minute, in a block marked
`# BEGIN RotaPress scheduled tasks …` / `# END …`. Tick **Add these lines to Cron
Jobs** to let the installer add them at the end. It appends only those lines and
changes nothing else there; it never adds a task that Cron Jobs already lists, in
any form. Leave the box unticked to add the task yourself in step 7. Hosts that do
not let applications use `crontab` show no box.

RotaPress then shows each step as it runs: create the database, create the two
accounts, set permissions, check the database (MariaDB version, InnoDB, triggers,
generated keys, the website account's limited privileges and protected records),
prepare the tables, save the email account and settings, and email the setup link to the owner. It
generates both 40-character passwords
and keeps them in `rotapress-data` (mode 0600); you never see or type them, and
the website only ever receives the restricted account. It uses cPanel's own
`uapi` command as your hosting account, so it needs no cPanel password or API
token.

If a step stops, the page says what happened and whether trying again is safe:

- **Creating the database, accounts or permissions:** anything already created
  is kept; **Try again** continues from there without duplicate accounts or new
  passwords.
- **Checking the database:** nothing inside the database changed; fix the item
  shown and try again.
- **Preparing the tables or saving settings:** **Try again** continues where it
  stopped.
- **Interrupted** (for example the application restarted): the page says which
  step was running; **Try again** resumes it safely.

Six installation attempts are allowed per 15 minutes.

### 7. Finish

The last page shows the installation, the database's health and the scheduled
task:

1. **The scheduled task.** If you ticked **Add these lines to Cron Jobs**, the
   page shows the lines the installer added (*Added, not run yet*); nothing else
   to do here. Otherwise, or if adding them was not possible (the page says why),
   add the task yourself: in cPanel, open **Cron Jobs**. Under **Add New Cron
   Job**, choose **Once Per Five Minutes (*/5 * * * *)** and paste the command
   shown, for example:

   ```sh
   curl --silent --show-error --fail --max-time 240 --config "/home/cpuser/rotapress-data/cron.curl"
   ```

   Choose **Add New Cron Job**. The command holds no password: the key stays in
   the private `cron.curl` file. It is also saved in
   `rotapress-data/cron-command.txt`.
2. **Check that it works.** After five minutes, open `https://your-domain/install`.
   This installation status page shows the installation, database health, club
   setup and when the scheduled task last ran. It names no accounts or paths.
   Once the club is set up, only signed-in owners and administrators see these
   details; everyone else sees only "This website is installed." with links to
   the website and to sign in. If a run fails, cPanel emails the error to the Cron Email address at the top
   of the Cron Jobs page.
3. **Set up your club within one hour.** The installer emails the private setup
   link to the owner email through the email service you chose. Open it, sign in
   with that address and enter the code RotaPress sends. If the email does not
   arrive, the last page shows the same link, and it is saved in
   `rotapress-data/setup-link.txt` as a backup. If the hour passes, get a new
   link from the status page ([below](#if-the-setup-link-expired)).
4. **Turn on automatic updates.** If the installer added the update task, it
   starts on its own. Otherwise, after setting up the club, open **Settings →
   Updates**: it can add the task for you or shows the second Cron Jobs line
   ([automatic updates](automatic-updates.md#add-the-update-task)).

The installer closes once the last page is shown, and the website starts on the
next visit. It never replaces the owner claim or the verified-email requirement.

### If the setup link expired

A setup link works for one hour. Until the owner has set up the club, the status
page can email a new one, without Terminal and without installing again:

1. Open `https://your-domain/install`. Under **Club setup** it says *Waiting for
   the owner to finish setup*.
2. In **Email a new setup link**, enter the owner email that was entered in the
   installer and choose **Email a new setup link**.
3. Open the new link from that mailbox within one hour, sign in with the same
   address and enter the code RotaPress sends.

The page shows the same confirmation for any address, so it never reveals the
owner email. The link goes only to the owner email recorded by the installer,
through the email account saved during installation (if that account stopped
working, see [when nobody can sign in](email-setup.md#when-nobody-can-sign-in-because-email-stopped-working)); it is never shown on the
page or written to logs. A new link stops every earlier one from working, and
`rotapress-data/setup-link.txt` then holds a note instead of the old link. Setup
still needs the owner to verify that email address.

A link less than ten minutes old is kept, because the owner may be using it: ask
again after ten minutes if it did not arrive. If the email cannot be sent, nothing
changes and the earlier link keeps working. RotaPress sends at most three new
links an hour and ten a day; it notes the times of these emails (no addresses) in
`rotapress-data/setup-link-emails.json`. Each address can be entered five times a
minute, so requests with other addresses never block the owner's. After the
owner has set up the club, the page no longer offers new links; use
[owner recovery](#recover-owner-access) instead.

## Existing databases and conflicts

- **An existing `cpuser_rotapress`.** The installer inspects it through cPanel:
  no other database account may open it, and it must hold no tables, views or
  routines. To use it, tick **Use the existing empty database** on the review
  page. The installer checks again with the new accounts before installing, and
  stops without changing the database if anything is there.
- **Accounts that RotaPress did not create.** If an account with one of the names
  above already exists, the installer leaves it and its data unchanged, explains
  how to remove it and offers to connect the database yourself.
- **A full database quota.** Delete a database you no longer use in MySQL
  Databases, or ask your host to raise the limit, then choose **Check again**.

## Without cPanel's database tools

When automatic setup is not possible (no MySQL Databases feature, cPanel's tools
cannot run from applications as on Krystal, other accounts can see running
programs, or you prefer it), the installer shows **Connect your database** with
these steps, using the exact names for your account and filling them in for you.
In cPanel's **MySQL Databases**:

1. Create a database named `rotapress` (cPanel adds your prefix, for example
   `cpuser_rotapress`).
2. Create two users, `rotapressmigrator` and `rotapressapp`, each with a password
   from **Password Generator** that you copy somewhere safe.
3. Add `rotapressmigrator` to the database with **All privileges**.
4. Add `rotapressapp` with only **SELECT, INSERT, UPDATE and DELETE**.

Paste the two passwords into the installer, which runs the same checks and steps.

## Update

Once the update task is added, RotaPress installs new signed releases itself, or
when the owner chooses **Update now**, and emails the owner each result. See
[automatic updates](automatic-updates.md), which also covers updating by uploading
a version and moving installations from before automatic updates (whose
application root is a version folder) to the `rotapress` folder.

Do not edit the application root of an existing application. On CloudLinux,
Setup Node.js App then moves the old folder's files into the new folder and stops
with `shutil.Error: Destination path … already exists` at the first file both
contain, which can leave the old folder incomplete. To change the folder, remove
the application with its trash icon (**Agree** removes only the panel's entry;
release folders and `rotapress-data` stay) and
[create it again](#2-create-the-nodejs-application) with the same settings.

Until the database matches the release, the website answers with a maintenance
page and `/api/health` returns 503; an older release also refuses a newer
database. Migrations are forward-only: to go back after an update that changed
the database, restore the backup taken before it together with the previous
release. Installations from before email accounts moved into the database keep
their email password in `rotapress.env` until the first update to a release that
moves it; that backup still holds it, so a restored older release sends email as
before.

## Back up

The owner makes backups in **Settings → Backups**, without Terminal. They run
from the update task ([Add the update task](automatic-updates.md#add-the-update-task)),
so add it first; administrators see the same page without its buttons.

1. Choose **Back up now**. Within a minute or two the update task checks the free
   disk space and saves the database, the uploaded files and the website's keys
   from one moment to `rotapress-data/backups`. The page shows its progress; you
   can leave it. The website keeps working.
2. The backup appears under **Saved backups** with its date, size and what it
   holds. **Download** saves it to your computer as
   `rotapress-backup-<date>.tar.gz`. Downloading needs a sign-in from the last 12
   hours (choose **Confirm your identity** otherwise) and is recorded in the
   audit log, as is each request.

The list also shows the backups taken automatically before updates and those
made with `node rotapress.mjs backup`. RotaPress keeps at most 10. When there are
more, it deletes the oldest backups taken before updates, but never the newest of
those or one that a stopped update still needs. It never deletes backups made with
**Back up now** or in Terminal. When the backups it keeps reach 10, **Back up now**
explains that you need to delete some first: download the ones you want to keep,
then delete their folders in File Manager under `rotapress-data/backups`. A folder
there without a `manifest.json` is an unfinished backup; RotaPress removes the one
an interrupted backup was writing on its next run.

A download is private: it holds every member's details and the keys a
restored website cannot work without: the sign-in secret (it encrypts the
credentials of connected AI assistants) and the key that protects stored service
passwords (`INTEGRATION_ENCRYPTION_KEY`). The email accounts, including the one
set up during installation, are in the database copy with their passwords and API
keys encrypted; the download includes that key because a restored website must
read them to send sign-in codes. Backups taken before email accounts moved into
the database hold the email password in their settings instead; `restore` moves it
into the database right away and removes it from the restored settings. It also holds the scheduled-jobs key, which a
[restore](#restore-a-backup) reuses. It leaves out everyone's sign-in sessions,
sign-in codes and connection tokens and Google's tokens for linked accounts, so
members sign in again after a restore; it also leaves out the database passwords
and the installer account, which a restore creates anew. Keep downloads offline
or in encrypted storage. If one is lost or shared by mistake, change the email
account's password or API key with your email provider and enter the new one with
**Edit** under **Settings → Email sending**, reconnect your apps under **Settings →
Apps**, and ask
your hosting support to replace `BETTER_AUTH_SECRET` in `rotapress-data/rotapress.env`
(connected AI assistants then connect again). Downloads are streamed from the
private data folder through an owner-only address that cannot be guessed and is
never cached; nothing is placed under `public_html`.

Docker installations do not show Backups; they use the
[hosting guide's backup and restore](hosting.md#updates-and-backups).

## Restore a backup

The installer restores a backup downloaded in [Settings → Backups](#back-up),
without Terminal, on new hosting or after the website's data was lost. It runs
only while `rotapress-data/rotapress.env` does not exist, and it never writes into
a database that holds data.

1. Install the release and open the installer as in [Install](#install), steps
   1 to 4, then choose **Restore a backup**.
2. Choose the `rotapress-backup-<date>.tar.gz` file and **Upload backup**. If the
   upload stops, choose the same file again: it continues where it stopped.
   RotaPress checks the whole file before anything is created: that it is a
   download from Settings → Backups, complete and unchanged, and that this
   release can read it. A backup from a newer release needs that release or a
   later one.
3. Check the backup's date and contents, enter the website address and choose
   **Continue**.
4. The review shows the database and accounts, as for a new installation. Choose
   **Create and restore**, or **Check and restore** with a database you created
   ([Without cPanel's database tools](#without-cpanels-database-tools)). Each step
   shows as it runs; **Try again** continues safely where a step stopped, also
   after the club's data is already in the database.
5. The last page shows the scheduled task as in [Finish](#7-finish). Then sign in
   with your usual email address. Backups leave out sign-in sessions, so everyone
   signs in again; no setup link is needed. Setup and recovery links emailed
   before the backup stop working.

The upload is kept in the private `rotapress-data/restore` folder, never under
`public_html`, and removed once the restore finishes or you choose **Choose
another file**. Once the restore starts loading the club's data, the file stays
until the restore finishes. RotaPress checks the free disk space before the
upload and again before unpacking the backup. A backup made before the owner set
up the club holds nothing to restore; choose **Start fresh** instead. Backup
folders on the server, such as one taken before an update, are restored with
[Terminal](#advanced-operation).

## Move to a new domain

**Settings → Web address** checks a new domain. Switching the website to it is done
at your hosting, usually by whoever installed RotaPress:

1. Point the domain to your hosting and turn on HTTPS.
2. Set the website address (`APP_URL`) to the new HTTPS address and restart the
   application. Checking a domain in Settings does not change sign-in, canonical
   links or CORS; only `APP_URL` does.
3. If you use Google sign-in, add the new address in Google and check sign-in again.
4. Forward the old domain to the new one at your hosting.

## Recover owner access

If the owner's account may be in someone else's hands, for example on a lost
phone or laptop that is still signed in, the owner can recover it from
`/recovery`, without Terminal. Recovery signs the owner out on every other device
and browser and turns off the owner's API keys and AI connections (connect them
again under **Integrations**). The club's sign-in method, roles and members stay
as they are.

1. Open `https://your-domain/recovery`. Under **Email a recovery link**, enter
   the owner email that was entered in the installer and choose **Email a
   recovery link**.
2. Open the link from that mailbox within one hour, in the browser you will use.
   Choose **Sign in with the owner email** and sign in with the same address as
   usual (with Google if the club allows only Google sign-in).
3. Back on the recovery page, choose **Recover owner access**. On its next run,
   within five minutes, the update task signs you out everywhere else. Keep the
   page open: it then finishes by itself and opens administration.

Asking for a link changes nothing. Nobody is signed out until the link is opened
and the owner signs in with that verified address, so a person without access to
the owner's mailbox cannot use the page against the owner. A session left signed
in on a lost device cannot hold up the recovery either: each signed-in browser
has its own allowance on this page, and only the browser that started a recovery
sees it. The page shows the
same confirmation for any address and never shows the link, which goes only to
the owner email recorded by the installer, through the club's email service (the
one that sends sign-in codes). That address must still belong to one verified,
approved owner. Each link works once, and once a recovery starts every other link
stops working. Recovery never creates an owner or changes anyone's role. The
audit log records each link sent, each recovery started and finished.

Without signing in, RotaPress sends at most three recovery links an hour and ten
a day, and each address can be entered five times a minute. Someone who knows the
owner email can use up that allowance. If links stop arriving, sign in with the
owner email first and ask on the same page: a signed-in owner has a separate
allowance (the same numbers for each signed-in browser) that nobody else can use
up. RotaPress keeps only fingerprints of the links and the times they were sent
(no addresses) in
`rotapress-data/owner-recovery-links.json`, the started recovery in
`owner-recovery-request.json` until the update task takes it, and the task's
result in `owner-recovery-status.json`.

Recovery from the page needs the update task
([Add the update task](automatic-updates.md#add-the-update-task)): the website's
own database account is not allowed to issue a recovery, so the task does it with
the installer account. Without the task, or if the owner email itself is lost,
use `recover-owner` in [Terminal](#advanced-operation) or ask your hosting
support.

## Automated deployment from GitHub

The repository's **Deploy dev** workflow deploys `main` to one site after CI
passes for that exact commit. It is off until a maintainer configures the `dev`
environment:

| Setting | Kind | Value |
| --- | --- | --- |
| `DEV_DEPLOY_ENABLED` | variable | `true` to enable |
| `DEV_SITE_URL` | variable | `https://dev.example.org` |
| `DEV_APP_PATH` | variable | The application folder (Setup Node.js App's root) holding `current.json` and `releases/`, for example `/home/cpuser/rotapress` |
| `DEV_DATA_DIR` | variable | Optional absolute data folder |
| `DEV_NODE_PATH` | variable | Optional Node 24 binary, for example `/opt/alt/alt-nodejs24/root/usr/bin/node` |
| `DEV_SSH_PORT` | variable | Optional, default 22 |
| `DEV_SSH_TARGET` | secret | `cpuser@host` |
| `DEV_SSH_PRIVATE_KEY` | secret | A deployment key allowed only for this account |
| `DEV_SSH_KNOWN_HOSTS` | secret | The host's verified SSH host key line |

Each run builds the release of the tested commit and refuses a stale revision
or an out-of-order deployment. Runs never overlap. It then uploads the archive and,
on the host, backs up, migrates with the installer account, switches
`current.json` and restarts Passenger (`tmp/restart.txt`), then checks HTTPS and
`/api/health`. If the check fails and no migration ran, it switches back; after a
migration, recovery is a restore of the backup taken by that run. It needs SSH;
install the site through `/install` once before enabling it.

## Advanced operation

These commands need Terminal or SSH, which some hosting plans do not offer. Run
them from the `rotapress` application folder (use the panel's Node 24 binary if
`node` is not on your path):

```sh
node rotapress.mjs status                 # release, data folder and database state
node rotapress.mjs backup                 # database, uploads and keys to rotapress-data/backups
node rotapress.mjs upgrade                # back up, then apply this release's database update
node rotapress.mjs update                 # install the latest signed release now
node rotapress.mjs cron                   # print both scheduled task commands again
node rotapress.mjs recover-owner owner@your-club.org
```

**Backups** contain every table from one consistent snapshot, the private uploads
and the keys needed to decrypt stored credentials. Treat a backup folder as
secret, keep copies off the server, and include `rotapress-data` in your host's
own backups. Owners can also make and download backups in
[Settings → Backups](#back-up).

**Owner recovery** in Terminal works for any verified, approved owner. It
revokes all of that owner's sessions, API keys and AI connections at once and
writes a 15-minute claim to `rotapress-data/recovery-claim.txt`. The owner signs
in again with their verified email, opens `/recovery` and pastes the claim (on
shared hosting under **Have a recovery claim from Terminal?**). A claim from
Terminal also turns sign-in with an email code back on if the club allowed only
Google. It never creates an owner or changes permissions. Without Terminal, see
[Recover owner access](#recover-owner-access).

**Restore** in Terminal takes a backup folder, such as one in
`rotapress-data/backups`; a downloaded backup can also be restored from the
installer ([Restore a backup](#restore-a-backup)). It goes into an **empty**
database with fresh accounts (create them as in
[Without cPanel's database tools](#without-cpanels-database-tools)), an empty
uploads folder and no existing settings:

```sh
ROTAPRESS_RESTORE_MIGRATOR_URL='mariadb://cpuser_rotapressmigrator:…@localhost:3306/cpuser_rotapress' \
ROTAPRESS_RESTORE_RUNTIME_URL='mariadb://cpuser_rotapressapp:…@localhost:3306/cpuser_rotapress' \
node rotapress.mjs restore ~/rotapress-data/backups/rotapress-20261129T153000Z
```

To restore a downloaded backup, upload the `.tar.gz` file to your home folder or
another folder outside `public_html` (never into the website's folder, where
visitors could fetch it) and choose **Extract** in File Manager (or run
`tar -xzf rotapress-backup-<date>.tar.gz` there), then pass the extracted
`rotapress-backup-<date>` folder to `restore`. Once the restored website works,
delete both the uploaded `.tar.gz` file and the extracted folder.

Set `ROTAPRESS_RESTORE_SITE_URL` to move the club to another address. RotaPress
migrates the empty database to the backup's schema, loads every row, applies any
newer migrations, restores the uploads and writes settings with the backup's keys
and the new accounts. It refuses to overwrite an existing installation.

## Troubleshooting

The installer's checks cover the normal path. These are for hosting support or
an experienced operator.

| Symptom | Cause and fix |
| --- | --- |
| The install key is refused after it worked once | A key works once. Restart the application in Setup Node.js App for a new key |
| "This setup link has expired, was replaced by a newer one or has already been used" | Email a new link from the status page ([If the setup link expired](#if-the-setup-link-expired)). Only the newest link works |
| No email after choosing Email a new setup link | Check the spam folder and the owner email's spelling. A link sent in the last ten minutes is kept instead of replaced; ask again after ten minutes. RotaPress sends at most three links an hour and ten a day. The status page's other lines show whether the website and database work; a failing email service is the same one the installer tested with **Send test email** |
| No email after choosing Email a recovery link | Use the owner email entered in the installer, and check the spam folder and the spelling. The link comes through the club's email service, like sign-in codes; if codes do not arrive either, check **Integrations → Email**. RotaPress sends at most three links an hour and ten a day |
| "This recovery link has expired, was already used or belongs to another account" | A link works once, for one hour, and only after signing in with the owner email it was sent to. Starting a recovery stops every other link. Ask for a new link on `/recovery` |
| The recovery page keeps waiting, or says the update task did not run | Recovery is finished by the update task. Check the second Cron Jobs line ([automatic updates](automatic-updates.md#add-the-update-task)), then ask for a new link. A started recovery that the task does not take within 30 minutes is dropped |
| "the installer works only over HTTPS" | The page was opened with `http://`. Open `https://your-domain/install` |
| HTTPS shows Unavailable | The server could not open its own address (some hosts block this). If the padlock shows in your browser, continue |
| The website shows "Temporarily unavailable" | The database does not match the release (apply the update) or cannot be reached |
| The installer page appears after installing | Another application process is still starting. Wait a moment or restart the application |
| "RotaPress is finishing an update" for more than 15 minutes | The update task is missing or its database update stopped. Check Settings → Updates (if it opens), the owner's email and the task in Cron Jobs ([automatic updates](automatic-updates.md#when-an-update-fails)) |
| Settings → Backups says there is not enough free disk space | The backup needs about the size of the uploads plus twice the database, and 100 MB more. Download old backups and delete them in File Manager (`rotapress-data/backups`), or ask your host for more space |
| A requested backup does not start | The update task makes it on its next run; while an update runs, it waits. Check that Settings → Updates does not say the task has stopped |
| Restoring says "This backup comes from a newer or different release" | Upload that release or a later one ([Install](#install), step 1), then restore again |
| Restoring says "This file is not a RotaPress backup" | Upload the `.tar.gz` file exactly as downloaded from Settings → Backups, not one extracted and packed again |
| Restoring says there is not enough free disk space | Delete files you no longer need in File Manager or ask your host for more space, then choose **Try again** or upload the file again |
| Restoring says "Restore needs an empty database" or the database "was prepared for a newer release" | The database holds another club or a newer installation's tables. Create a new database, or remove every table from this one in phpMyAdmin, then choose **Try again** |
| The restored page lists files to remove | The installer could not delete its private copy of the backup. Delete the files it names in File Manager |
| Settings → Updates says "A scheduled task needs attention" | A Cron Jobs line was removed or fails; cPanel emails its error to the Cron Email address. If the line is gone, the page can add it again |
| "This hosting account does not let RotaPress use crontab" or "does not let RotaPress read the scheduled tasks" | The host does not let applications change Cron Jobs. Add the lines yourself in Cron Jobs; the page shows them |
| "… runs from Cron Jobs, but its last run did not finish" | The line exists but the task fails. RotaPress does not add another line; compare the line in Cron Jobs with the command shown and read the error cPanel emailed |
| "Cron Jobs has a different line for this task" | A line for this installation's task exists with another schedule or command (for example typed in cPanel). RotaPress leaves it as it is and never adds a second one; compare it with the command shown and correct it in Cron Jobs |
| After re-creating the application, the website still shows the old version | The web server (LiteSpeed) keeps the old process; Restart does not replace it. The update task ends it within five minutes ([automatic updates](automatic-updates.md#update-by-uploading-a-version)) |
| Setup Node.js App says `shutil.Error: Destination path … already exists` | The application root of an existing application was edited. Leave it on the old folder, remove the application and create it again on the new folder ([Update](#update)) |

With Terminal, these read-only commands show what the installer sees. Replace
`cpuser_rotapress` with your database:

```sh
uapi --output=jsonpretty Mysql get_restrictions      # prefix and name limits
uapi --output=jsonpretty Mysql list_databases        # databases and the accounts that can open them
uapi --output=jsonpretty Mysql list_users            # existing database accounts
uapi --output=jsonpretty Mysql dump_database_schema dbname=cpuser_rotapress   # no CREATE lines when empty
uapi --output=jsonpretty StatsBar get_stats display=sqldatabases              # databases used and allowed
ps -eo user= | sort | uniq -c                        # your account and system users only
node app/scripts/hosting/probe.mjs                   # not in releases; see the portable hosting plan
```

The installer keeps its progress in `rotapress-data/install-progress.json`. It
holds step names, sanitized messages and resource names, never passwords, keys,
setup links or email codes.

## Limits

- Automatic database setup needs cPanel's `uapi` to run from the Node.js
  application. On Krystal (CloudLinux CageFS) it cannot: `uapi` starts but cannot
  reach the cPanel program, so the installer says so and you create the database
  in MySQL Databases ([Without cPanel's database tools](#without-cpanels-database-tools)).
  RotaPress does not accept cPanel passwords or API tokens instead.
- Adding the scheduled tasks for you needs the `crontab` program to work from the
  Node.js application. Whether it does inside CloudLinux CageFS (as on Krystal) is
  not yet confirmed; where it does not, the installer and Settings show the Cron
  Jobs steps instead. The tasks count as set up only once `/install` or Settings →
  Updates has seen them run. If the scheduled tasks changed after the lines were
  shown, nothing is added and the page asks again; a change made in cPanel in the
  same instant as RotaPress's (crontab has no lock) could still be lost, so check
  Cron Jobs if you edited it at that moment.
- Owner recovery ([Recover owner access](#recover-owner-access)), backups on
  demand ([Settings → Backups](#back-up)) and updates
  ([automatic updates](automatic-updates.md)) run from the update task, and a
  downloaded backup is restored from the installer
  ([Restore a backup](#restore-a-backup)). A new setup link before the club is
  set up needs neither ([If the setup link expired](#if-the-setup-link-expired)).
  The installer accepts only downloads from Settings → Backups; a backup folder on
  the server is restored with `restore` in Terminal. Recovery from the
  page is only for the owner email entered in the installer; another owner, or
  an owner who lost that mailbox, needs `recover-owner` in Terminal.
- The free-space check reads the server's disk; a hosting plan's quota may be
  lower. A backup that runs out of space stops and removes what it wrote.
- One application process with bounded memory; no Redis, workers or extra
  services. The cron task wakes the application if the host stopped it.
- Client addresses: behind the host's proxy RotaPress cannot learn a visitor's
  address (`ROTAPRESS_PROXY=none`) and ignores forwarding headers until the host
  is proven to overwrite one. Sign-in limits count per inbox and AI clients per
  registered client, each under a larger cap for the whole club, so a flood
  against one address does not stop anyone else signing in. A flood spread over
  many addresses fills that cap while it lasts: browsers that signed in with an
  email code before still get codes, new ones wait. Google sign-in has only one
  cap for the whole club (60 starts a minute), so a flood of 61 a minute blocks
  it for everyone, including staff who must use Google. Keep the host's or
  Cloudflare's abuse protection on. Setup link requests are counted per entered address; only a flood of 60
  requests a minute reaches their shared cap. Someone who knows the owner email
  can trigger the day's ten setup link emails, each replacing a link at least ten
  minutes old. Recovery link requests without signing in are counted the same
  way (five a minute per address, 60 a minute for the club), and someone who
  knows the owner email can use up that day's ten recovery emails, without
  signing anyone out or stopping earlier links; a signed-in owner has a separate
  allowance per browser. Public forms and calendar feeds keep one limit for the club
  ([rate limits](../development/security-testing.md#rate-limits-without-a-trustworthy-address)).
- Visual previews need the sandboxed Chromium that many shared hosts cannot run.
  They are optional, not part of the installer's checks; the editor reports when
  previews are unavailable.
- Content reset is available on PostgreSQL installations only.
