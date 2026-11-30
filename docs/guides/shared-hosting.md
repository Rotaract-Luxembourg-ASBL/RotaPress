# Host on shared Node hosting (cPanel)

RotaPress can run on ordinary shared hosting that offers Node.js and MariaDB,
such as cPanel with the Node.js Selector (Passenger). You upload a prebuilt
release: nothing compiles on the host, there is no Docker, and RotaPress applies
its own database migrations. Docker hosting with PostgreSQL stays available
([Host your club](hosting.md)).

The first target is the maintainers' `dev` site on Krystal. Recheck your host's
versions before installing; the [portable hosting plan](../development/portable-hosting.md)
records what has and has not been proven on a live host.

## What you need

| Requirement | Detail |
| --- | --- |
| Node.js | 24.21 or a newer 24.x release in the hosting panel |
| Database | MariaDB 11.4 with InnoDB (not MySQL) |
| Database accounts | Created by the installer through cPanel's MySQL Databases feature. Without it: one database, an installation account with all privileges on it, and a website account with only `SELECT, INSERT, UPDATE, DELETE` |
| Storage | A private folder outside `public_html` (default `~/rotapress-data`) |
| Web | HTTPS for your domain, routed to the Node.js application |
| Scheduled task | Cron every 5 minutes, with `curl` |
| Email | SMTP (port 465 or 587) or Resend, with a verified sender |

## Install

1. **Upload the release.** Download `rotapress-<version>-<commit>-mariadb.tar.gz`
   and its `.sha256` file from the release or CI artifact, check the checksum, and
   extract it outside `public_html`, for example into `~/rotapress/releases/`.
   Point a `current` link at it (`ln -s releases/<name> ~/rotapress/current`) if
   you will use automated deployments.
2. **Create the Node.js application.** Choose Node 24, set the application root
   to the release folder (or `rotapress/current`), the application URL to your
   domain and the startup file to `server.js`. Do not run "NPM install": the
   release already contains its dependencies inside `app/`. To keep private data
   somewhere other than `~/rotapress-data`, add the environment variable
   `ROTAPRESS_DATA_DIR` with an absolute path outside `public_html`. If your
   database server is not `localhost:3306`, add `ROTAPRESS_DATABASE_ADDRESS`, for
   example `db.example.net:3306`.
3. **Open the installer.** Visit `https://your-domain/install`. In the File
   Manager, open `rotapress-data/install-key.txt` and copy the first line. The key
   works once and expires after a day; restarting the application issues a new
   one if needed.
4. **Describe your site.** Give the website address, the club name, the owner's
   email and your email service with its sender address.
5. **Review the database.** The installer asks cPanel, through cPanel's own `uapi`
   command running as your hosting account, which database and accounts it can set
   up. It needs no cPanel password or API token. It shows them with your account
   prefix, and changes nothing yet:

   | Shown as | Name | Access |
   | --- | --- | --- |
   | Database | `cpuser_rotapress` | |
   | Account for installation and updates | `cpuser_rotapressmigrator` | All privileges on that database only |
   | Account for the website | `cpuser_rotapressapp` | `SELECT, INSERT, UPDATE, DELETE` only |

   Choose **Create and install**. The installer creates the database and both
   accounts with generated 40-character passwords and grants exactly these
   privileges. It then:
   - runs the host probe's database checks (version, InnoDB, triggers, generated
     keys, the website account's limited privileges and protected records);
   - applies the reviewed migrations with the installation account;
   - nominates the owner with an expiring setup claim;
   - saves private settings (mode 0600) in the data folder. The website only ever
     receives the restricted account.

   You never see or type the database passwords; they stay in the data folder.
6. **Add the cron job** shown on the final page, every 5 minutes:

   ```sh
   curl --silent --show-error --fail --max-time 240 --config "/home/cpuser/rotapress-data/cron.curl"
   ```

   The key stays in the private `cron.curl` file, not in the cron line. The task
   runs RotaPress's bounded jobs (notifications, imports, scheduled publication)
   inside the website process. Failures are reported by cron email.
7. **Restart the application**, then open the private setup link from the final
   page (also saved in `rotapress-data/setup-link.txt`) within one hour, sign in
   with the owner email and enter the emailed code.

The installer closes once it has saved the settings. It never replaces the owner
claim or the verified-email requirement.

### Existing databases, retries and refusals

- **An existing `cpuser_rotapress`.** Before offering it, the installer inspects
  it through cPanel: no other database account may open it, and it must hold no
  tables, views or routines. To use it, tick **Use the existing empty database**.
  The installer checks again with the new accounts before installing, and stops
  without changing the database if anything is there.
- **Accounts that RotaPress did not create.** If an account with one of the names
  above already exists, the installer leaves it unchanged, explains how to remove
  it and offers to connect the database yourself.
- **Interruptions.** Each step is recorded in `rotapress-data/provisioning.json`
  (mode 0600) before it runs, including the generated passwords. If cPanel refuses
  a step, the connection drops or a migration fails, the installer says what
  happened; choose **Create and install** again to continue with the same
  database, accounts and passwords. After installation the record keeps only the
  names.
- **Rate limit.** Six database setup attempts are allowed per 15 minutes.

### Connect the database yourself

The review page links to **Enter database details myself**. The installer
switches to it when automatic setup is not possible on this host:

| Message | Cause |
| --- | --- |
| "does not offer cPanel's database tools" | The application cannot run `uapi` |
| "Other hosting accounts on this server can see running programs" | `uapi` takes passwords as command arguments, so RotaPress uses it only where other accounts cannot list your processes (CloudLinux CageFS or a private `/proc`) |
| "cPanel refused …" | The account lacks the MySQL Databases feature or reached a quota |

In the hosting panel's MySQL Databases page, create a database named `rotapress`
(the panel adds your account prefix, for example `cpuser_rotapress`). Create two
users with the same prefix: `rotapressmigrator` with **all privileges** on that
database, and `rotapressapp` with only **SELECT, INSERT, UPDATE and DELETE**. Enter
them in the installer, which then runs the same checks and steps.

### Check a host before installing

These read-only commands, run in the panel's Terminal, show what the installer
will see. Replace `cpuser_rotapress` with your database:

```sh
uapi --output=jsonpretty Mysql get_restrictions      # prefix and name limits
uapi --output=jsonpretty Mysql list_databases        # databases and the accounts that can open them
uapi --output=jsonpretty Mysql list_users            # existing database accounts
uapi --output=jsonpretty Mysql dump_database_schema dbname=cpuser_rotapress   # no CREATE lines when empty
ps -eo user= | sort | uniq -c                        # your account and system users only
```

## Operate

Run operator commands from the release folder in the panel's Terminal or over SSH
(use the panel's Node 24 binary if `node` is not on your path):

```sh
node rotapress.mjs status                 # release, data folder and database state
node rotapress.mjs backup                 # database, uploads and keys to rotapress-data/backups
node rotapress.mjs cron                   # print the cron command again
node rotapress.mjs recover-owner owner@your-club.org
```

**Backups** contain every table from one consistent snapshot, the private uploads
and the keys needed to decrypt stored credentials. Treat a backup folder as
secret, keep copies off the server, and include `rotapress-data` in your host's
own backups.

**Owner recovery** revokes the owner's sessions and writes a 15-minute claim to
`rotapress-data/recovery-claim.txt`. The owner signs in again with their verified
email, opens `/recovery` and pastes the claim. It never creates an owner or
changes permissions.

## Update

1. Extract the new release beside the old one.
2. From the **new** release folder run `node rotapress.mjs upgrade`. It takes a
   backup, then applies the new database migrations with the installer account.
3. Point the application root (or the `current` link) at the new release and
   restart the application.

Until the database matches the release, the website answers with a maintenance
page and `/api/health` returns 503; an older release also refuses a newer
database. Migrations are forward-only: to go back after an update, restore the
backup taken by `upgrade` together with the previous release.

## Restore

A restore goes into an **empty** database with fresh accounts (create them as in
[Connect the database yourself](#connect-the-database-yourself)), an empty uploads
folder and no existing settings. From the release folder:

```sh
ROTAPRESS_RESTORE_MIGRATOR_URL='mariadb://cpuser_rotapressmigrator:…@localhost:3306/cpuser_rotapress' \
ROTAPRESS_RESTORE_RUNTIME_URL='mariadb://cpuser_rotapressapp:…@localhost:3306/cpuser_rotapress' \
node rotapress.mjs restore ~/rotapress-data/backups/rotapress-20261129T153000Z
```

Set `ROTAPRESS_RESTORE_SITE_URL` to move the club to another address. RotaPress
migrates the empty database to the backup's schema, loads every row, applies any
newer migrations, restores the uploads and writes settings with the backup's keys
and the new accounts. It refuses to overwrite an existing installation.

## Automated deployment from GitHub

The repository's **Deploy dev** workflow deploys `main` to one site after CI
passes for that exact commit. It is off until a maintainer configures the `dev`
environment:

| Setting | Kind | Value |
| --- | --- | --- |
| `DEV_DEPLOY_ENABLED` | variable | `true` to enable |
| `DEV_SITE_URL` | variable | `https://dev.example.org` |
| `DEV_APP_PATH` | variable | Folder holding `releases/` and `current`, for example `/home/cpuser/rotapress` |
| `DEV_DATA_DIR` | variable | Optional absolute data folder |
| `DEV_NODE_PATH` | variable | Optional Node 24 binary, for example `/opt/alt/alt-nodejs24/root/usr/bin/node` |
| `DEV_SSH_PORT` | variable | Optional, default 22 |
| `DEV_SSH_TARGET` | secret | `cpuser@host` |
| `DEV_SSH_PRIVATE_KEY` | secret | A deployment key allowed only for this account |
| `DEV_SSH_KNOWN_HOSTS` | secret | The host's verified SSH host key line |

Each run builds the release of the tested commit and refuses a stale revision
or an out-of-order deployment. Runs never overlap. It then uploads the archive and,
on the host, backs up, migrates with the installer account, switches `current`
and restarts Passenger (`tmp/restart.txt`), then checks HTTPS and
`/api/health`. If the check fails and no migration ran, it switches back; after a
migration, recovery is a restore of the backup taken by that run. Install the site
through `/install` once before enabling automated deployments.

## Limits

- Automatic database setup is rehearsed against a local stand-in for cPanel's
  `uapi`; it has not yet run on a live cPanel account. RotaPress does not accept
  cPanel passwords or API tokens.
- One application process with bounded memory; no Redis, workers or extra
  services. The cron task wakes the application if the host stopped it.
- Client addresses: behind the host's proxy, RotaPress counts sign-in and form
  limits per installation (`ROTAPRESS_PROXY=none`) until the host is proven to
  overwrite `X-Real-IP`.
- Visual previews need the sandboxed Chromium that many shared hosts cannot run;
  the editor reports when previews are unavailable.
- Content reset is available on PostgreSQL installations only.
