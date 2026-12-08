# Automatic updates on shared hosting

RotaPress installed on shared Node hosting ([cPanel guide](shared-hosting.md))
can update itself, like WordPress: it installs new versions on its own, or when
you choose **Update now**, and emails the club's owner after each update. You
never need Terminal or SSH, and you never change Setup Node.js App again.

Docker installations update with a new image instead ([Host your club](hosting.md)).

## How it works

- **Where new versions come from.** The RotaPress maintainers publish each
  version on the project's GitHub Releases page. Every version is signed with
  the project's signing key. Your installation checks the signature with the
  public key that came with it, and refuses anything unsigned, changed, older
  than what you run, for another database engine or for another Node.js version.
- **Who installs them.** A scheduled task (a second line in cPanel's Cron Jobs)
  runs the updater every minute, separately from the website. A run with nothing
  to do ends at once, and a lock in `rotapress-data` keeps a run from starting
  while another one (an update or a backup) is still working. Only the updater
  can read the database account that changes tables; the website keeps its
  restricted account, as during installation.
- **Who checks.** **Check for updates** in Settings asks GitHub Releases right
  away and shows the answer within seconds; opening **Settings → Updates** does
  the same when the last check is over an hour old. The website verifies the
  signature exactly like the updater, asks only the address named in the
  installed version, and gives up after 10 seconds. Otherwise the updater looks
  every hour.
- **What it does.** When a new version is available and automatic updates are
  on (the default), the updater:
  1. checks that the website answers and that there is enough free disk space;
  2. downloads the new version and checks its size and signed checksum;
  3. backs up the database, uploaded files and keys to `rotapress-data/backups`;
  4. applies the new version's database changes;
  5. switches the website to the new version and restarts it (where the web
     server keeps the old process, such as LiteSpeed, the updater ends it);
  6. checks that the new version answers within three minutes.

  The website keeps working during steps 1–3. It shows a short maintenance page
  while the database changes and the website restarts.
- **If the new version does not start.** When the database was not changed, the
  updater goes back to the version you had, which keeps working, and does not
  try that version again on its own. When the database was already changed, it
  cannot go back automatically (database changes only go forward); it keeps
  checking and emails the owner. See [When an update fails](#when-an-update-fails).
- **Your files.** Updates never touch `rotapress-data`: settings, uploads and
  backups stay where they are. The updater keeps the current and the previous
  version in `rotapress/releases` and the three newest update backups, which the
  owner can download in Settings → Backups.

## The application folder

Updates need the RotaPress application folder, which new installations get from
the archive. In your home folder it looks like this:

| Item | What it is |
| --- | --- |
| `rotapress/server.js` | The startup file Setup Node.js App runs. It starts the current version |
| `rotapress/current.json` | Names the current version. Updates change only this file |
| `rotapress/releases/` | The current and previous versions |
| `rotapress/rotapress.mjs` | The updater and operator commands |
| `rotapress/tmp/restart.txt` | Changed by updates to restart the application |

Setup Node.js App points at `rotapress` once and never needs changing. Older
installations that point at a version folder such as
`rotapress/rotapress-0.1.0-a4ab4350fb3c-mariadb` move once:
[Move to automatic updates](#move-to-automatic-updates).

## Add the update task

The installer can add it for you (tick **Add these lines to Cron Jobs** on its
review page). Otherwise, after the owner has set up the club, open **Settings →
Updates** in the administration. Until both scheduled tasks run, it shows **Set up
the scheduled tasks**: whether the website's jobs and the update task have run,
and for the owner the exact commands for your hosting account.

- **Let RotaPress add them.** When RotaPress can read your hosting account's
  scheduled tasks, the page shows the exact lines it would append to Cron Jobs in
  a marked block. **Add these lines to Cron Jobs** appends them and changes
  nothing else there; it never adds a task that Cron Jobs already lists, in any
  form, and each addition is recorded in the audit log. If the scheduled tasks
  changed after the page showed the lines, nothing is added and the page shows
  them again. The page then says *Added to Cron Jobs …; it has not run yet* until
  the task has run. A task that runs but fails is not offered: the page explains
  how to check its line and error instead.
- **Add them yourself.** Under **Add them yourself in cPanel** (open by default
  when RotaPress cannot change Cron Jobs, with the reason):
  1. In cPanel, open **Cron Jobs**.
  2. Under **Add New Cron Job**, choose the common setting shown with each
     command: **Once Per Minute (* * * * *)** for the update task, **Once Per
     Five Minutes (*/5 * * * *)** for the website's jobs.
  3. Paste the command and choose **Add New Cron Job**.

An update task added earlier every five minutes keeps working; change it to
**Once Per Minute** in Cron Jobs (**Edit** on its line) so **Update now** and
backups start sooner.

After five minutes, reload **Settings → Updates**: the box disappears once both
tasks have run, and **Last checked** shows the result. Administrators see whether the
tasks run; only the owner sees the commands and can add them.

The command looks like this (your Node.js path and home folder appear instead):

```sh
"/opt/alt/alt-nodejs24/root/usr/bin/node" "/home/cpuser/rotapress/rotapress.mjs" update --scheduled --data "/home/cpuser/rotapress-data"
```

It holds no password. Keep the existing RotaPress task (`curl … cron.curl`): it
runs the website's scheduled jobs, such as emails and scheduled publication.
The update task prints nothing when it works, so cPanel's Cron Email stays quiet;
results reach the owner by email and appear in Settings.

## Settings → Updates

The club's owner and administrators see:

- **Installed version** and whether RotaPress is up to date, or which version is
  available, with a link to its release notes;
- **Last checked** (when, and what it found) and **Last update**, with what
  happened and whether the owner was emailed. If no check has run for more than
  three hours, the page says when it last checked instead of "up to date";
- the progress of a running update (it refreshes on its own).

Only the owner can change anything:

- **Check for updates** asks GitHub Releases now and shows the answer on the page:
  up to date, the version available, or why RotaPress could not check. Opening
  the page checks by itself when the last check is over an hour old. A failed or
  unsigned answer never shows a version.
- **Update to … now** asks the update task to install the available version. It
  starts within a minute; you can leave the page.
- **Install new versions automatically** switches automatic updates on or off.
  When off, RotaPress still checks and shows new versions, and installs one only
  when you choose **Update now**. Each change is recorded in the audit log.

## Emails to the owner

The updater emails every approved owner with a verified address, with the email
account in use in **Settings → Email sending** (at first, the one set up during
installation). It reads that account from the database with the website's
account and decrypts its password or key with the installation's key; no file
holds a copy. When the database cannot be read (for example after an update
stopped), no email can be sent, and **Last update** in Settings says that the
owner was not emailed and why. When no email account is in use, it says so too.

| Email | When |
| --- | --- |
| Your website now runs RotaPress … | An update finished and the website answers |
| RotaPress could not update your website | An update stopped before changing anything, or went back to the previous version |
| Action may be needed: … | The database changed but the website did not answer afterwards |
| Your website works again | After such a problem, once the website answers |

Emails never contain passwords, keys or links that sign you in.

## Email settings move into the database

Installations made before RotaPress kept the email account in the database have
its sender, password or API key in `rotapress-data/rotapress.env`. The first
update to a release that keeps it in the database moves it, once:

1. Before anything changes, the update checks that those settings are complete.
   If not, it stops with a plain reason and changes nothing: correct them in File
   Manager, then choose **Update now** again.
2. After the backup and the database update, the new release saves the account
   in the database with the installer account, encrypted with the installation's
   key and labelled **Set up during installation**, and reads it back. It is in use
   unless the owner had already chosen another account. The website then reads it
   only from the database.
3. The next run of the update task (within a minute) finds it saved, adds
   nothing, and rewrites `rotapress.env` without the email lines (a new private
   file, mode 0600, replacing the old one in one step). Until then the running
   update task can still email the owners about this update.

Running it again changes nothing, and email settings added to the file later never
override the database unless `EMAIL_REPLACE="yes"` is added with them
([when nobody can sign in](email-setup.md#when-nobody-can-sign-in-because-email-stopped-working)).
The file is changed only by the update task while it holds the update lock, so an
update still running (and about to email the owners) keeps its settings.
**Settings → Updates** shows what the last move did. **Going back:** the release that moves the
settings also changes the database, so older releases refuse it and going back
means restoring the backup taken before the update together with the previous
release ([advanced operation](shared-hosting.md#advanced-operation)). That backup
still holds the email settings in its `rotapress.env`, so the restored older
release sends email as before. A backup from before the move restored on a newer
release brings the settings back; the next update task run moves them again.

## When an update fails

| What the email or Settings says | What happened | What to do |
| --- | --- | --- |
| Nothing was changed | The check, download or backup stopped (for example no connection to GitHub or not enough disk space) | Usually nothing: RotaPress tries again the next day. For disk space, delete old files or backups in File Manager |
| Went back to the previous version | The new version did not start, and the database was not changed | Nothing: your website works as before. RotaPress tries the next published version, or choose **Update now** later |
| The update did not finish | The database changed, but the switch stopped | Visitors see a maintenance page. RotaPress tries again every 15 minutes; if the website is not back within an hour, ask your hosting support or the maintainers |
| The website did not answer after the update | The new version runs on the changed database but does not answer | Wait for the next email; if the website is not back within an hour, ask for help and mention the backup named in the email |

A backup downloaded in Settings → Backups can be restored from the installer
([Restore a backup](shared-hosting.md#restore-a-backup)). When the website no
longer opens, a backup folder on the server needs Terminal or SSH (see
[advanced operation](shared-hosting.md#advanced-operation)); ask your hosting
support if your plan has neither. The same update task also makes the backups
the owner asks for in [Settings → Backups](shared-hosting.md#back-up) and finishes
an [owner recovery](shared-hosting.md#recover-owner-access) started on `/recovery`.

## Update by uploading a version

Without the update task, or to install a version yourself:

1. Download the new `rotapress-<version>-<commit>-mariadb.tar.gz` from the
   project's GitHub Releases page.
2. In File Manager, upload it to your **home folder** (the folder that contains
   `rotapress`) and choose **Extract**. It adds the version to
   `rotapress/releases` and points `rotapress/current.json` at it.
3. Wait a minute or two: the update task applies any database change (with a
   backup first) and makes the website run the new version.

Some web servers, such as LiteSpeed on Krystal, keep the old version's process
running: **Restart** in Setup Node.js App does not replace it. The update task
ends that process, and the web server then starts the selected version. Until
then, the website keeps showing the old version, or "RotaPress is finishing an
update" while a database change is pending. Without the update task, run
`node rotapress.mjs upgrade` from the `rotapress` folder in Terminal.

## Move to automatic updates

For installations created before automatic updates, whose Setup Node.js App
points at a version folder (for example `dev.rotaract.lu` on Krystal, at
`rotapress/rotapress-0.1.0-a4ab4350fb3c-mariadb`). It takes a few minutes, in
File Manager and Setup Node.js App only:

1. Download the newest `rotapress-<version>-<commit>-mariadb.tar.gz`.
2. In File Manager, open your **home folder**, upload the archive and choose
   **Extract**. It adds `server.js`, `rotapress.mjs`, `current.json` and
   `releases/` inside your existing `rotapress` folder. Your current version
   folder and `rotapress-data` stay untouched.
3. In cPanel, open **Setup Node.js App** and write down the RotaPress
   application's settings: Node.js version, mode, Application URL and any
   environment variables. Do not edit its Application root: CloudLinux then moves
   the old folder's files into the new one and stops halfway, which can break the
   website. Instead:
   1. Choose the trash (remove) button of the RotaPress application and
      **Agree**. This removes only the panel entry; your version folders and
      `rotapress-data` stay. The website is offline until the next step.
   2. Choose **Create Application** with the same settings: **Node.js version
      24**, **Production**, **Application root** `rotapress`, the same
      **Application URL** and **Application startup file** `server.js`. Add the
      environment variables again if there were any, then choose **Create**. Do
      not run "NPM install".

   The website is back within about a minute, possibly still on the old version
   (LiteSpeed keeps the old process; the next step replaces it).
4. In cPanel, open **Cron Jobs** and add the update task, **Once Per Minute
   (* * * * *)**, with the [command above](#add-the-update-task) and your own
   account name in place of `cpuser`. The Node.js path is the one Setup Node.js
   App uses for Node 24, `/opt/alt/alt-nodejs24/root/usr/bin/node` on CloudLinux.
5. Within a minute or two, the update task applies any database change and ends
   the old version's process, so the website runs the new version. Sign in and
   open **Settings → Updates**: it shows the installed version, and the
   "Set up the scheduled tasks" box is gone once both tasks have run.
6. Once **Settings → Updates** shows a check, delete the old version folder (for
   example `rotapress/rotapress-0.1.0-a4ab4350fb3c-mariadb`) in File Manager.

To undo before step 6, remove the application again and create it with the old
version folder as its Application root (same settings and variables).

## Publish releases (maintainers)

Every change merged to `main` reaches the clubs on its own: once CI passes for
it, the **Publish release** workflow builds the archive of that exact commit,
signs `rotapress-mariadb-update.json` and publishes it on GitHub Releases with the
archive and its `.sha256`. Installations check within an hour. Versions are
numbered automatically: the major and minor version from `package.json`, then
the number of commits on `main` (for example `0.1.214`, then `0.1.215`). Raise
the minor version in `package.json` (for example to `0.2.0`) only to mark a
larger change; the numbering continues from there.

Installations trust only releases signed with the project's key, so publishing
stays off until a maintainer sets up that key once.

**Once: set up signing.** It needs the GitHub CLI signed in as a maintainer with
admin rights on the repository (`gh auth login`), and this change on `main`.
From the repository on your own computer:

```sh
node scripts/release/signing.mjs setup --backup /path/outside/the/repository
```

The command:

1. creates the project's signing key and saves a backup copy in the folder you
   name (keep it offline, for example in a password manager or on a USB key, then
   delete it from the computer);
2. stores the key as the secret `RELEASE_SIGNING_KEY` of a GitHub environment
   named `release`;
3. opens a pull request that adds the matching public key to
   [`scripts/release/update-keys.json`](../../scripts/release/update-keys.json);
4. switches publishing on (repository variable `RELEASE_PUBLISHING_ENABLED`).

Merge that pull request. From then on every merge to `main` that passes CI is
published. The private key never enters the repository, and it reaches GitHub
only as a secret. To review each publication before it goes out, add yourself as
a required reviewer of the `release` environment (Settings → Environments).

**When something goes wrong.** A bad change reaches clubs within an hour.
Installations back up before each update and go back to the previous version
when the new one does not start, unless its database changes already ran. Fix
forward: merge the correction, which is published as the next version. A
published version is never replaced. To pause publishing, set
`RELEASE_PUBLISHING_ENABLED` to `false` under Settings → Secrets and variables →
Actions → Variables.

**Changing keys.** Add the new public entry next to the old one in
`update-keys.json` and let that change publish, still signed with the old key.
Installations that updated to it trust both; then replace the secret
`RELEASE_SIGNING_KEY` with the new key and remove the old entry later.

## Limits

- Only signed releases from the project's GitHub repository (or the fork that
  built the release) are installed. The first version with automatic updates is
  uploaded by hand ([Move to automatic updates](#move-to-automatic-updates)).
- Going back is automatic only when the database was not changed. Recovery after
  a database change is a restore: of a downloaded backup from the installer, or
  of a backup folder on the server with Terminal, SSH or hosting support.
- Update emails need the database: the email account is kept only there.
- The updater checks the website through its public address. Hosts that block a
  server from opening its own address cannot use automatic updates; the
  installer's HTTPS check shows this as Unavailable.
- The bootstrap files in the application folder stay the same across updates.
- Proven on `dev.rotaract.lu` (Krystal): the move to the application folder, the
  update task in Cron Jobs, switching versions on LiteSpeed, and an update to the
  first signed release (0.1.39) through **Update now**, with backup, website check
  and owner email. Not yet proven: an update started by the hourly schedule
  alone, an update task running every minute on Krystal, and one with database
  changes
  ([portable hosting plan](../development/portable-hosting.md)).
