# Portable hosting plan

RotaPress should install on the hosting a club already has. That includes a VPS or
container platform with Docker, and ordinary shared Node hosting such as cPanel,
which has no Docker and only a hosting control panel. Each installation chooses
PostgreSQL or MariaDB. Installing should feel like WordPress: download a release,
open the website and follow the installer, which sets up the database through the
hosting panel where it can.

**Status:** MariaDB 11.4 has feature parity with PostgreSQL 17 for the web
application: the critical suite and both principal browser journeys pass on real
databases of both engines, and CI runs them on every change. Shared Node hosting
uses a prebuilt release with a guided installer, a cron endpoint, backup and
restore, and a gated deployment workflow ([operator guide](../guides/shared-hosting.md)).
On cPanel the installer checks the hosting in the browser, then creates the
database and both accounts through the panel's `uapi`; that path is rehearsed
against a local stand-in only. Installations update themselves from signed GitHub
releases through a second cron task that runs outside the website. On the `dev`
site the move, the update task and version switches work, and `dev` installs the
signed release published on every merge to `main`.
No live host has been accepted yet: Phase 1's live proofs and Phase 4 remain.
Docker hosting with PostgreSQL 17 stays the default path.

## Goals

1. **Install where Node runs.** Support two runtime shapes: the existing Docker
   image, and a plain Node process started by the host (cPanel Node Selector and
   Passenger, Plesk, systemd or a platform service).
2. **Choose the database per installation.** PostgreSQL 17 stays the default.
   MariaDB 11.4 is the opt-in engine for hosts that offer it. Both engines get the
   same features, permissions and data protection.
3. **Guided installation without Docker.** No build on the host, no database
   commands and no manual migrations. On cPanel the installer creates the database
   and accounts through the panel's API as the hosting account; elsewhere the
   hosting panel does. RotaPress checks requirements and applies its own migrations.
4. **Safe updates.** Back up, migrate, switch, then verify, with a documented
   recovery path. Shared hosting installs signed releases automatically, like
   WordPress, without Terminal; the maintainers' `dev` site can also deploy `main`.
5. **Fit shared hosting.** One process with bounded memory, scheduled work through
   cron, no Redis, workers or extra services.
6. **Keep the security model.** Restricted runtime credentials, protected history,
   private files and the verified owner claim apply on every profile.

## What "any hosting" requires

| Capability | Requirement |
| --- | --- |
| Application runtime | Node.js 24.21 or a newer 24.x release |
| Database | PostgreSQL 17, or MariaDB 11.4 with InnoDB |
| Accounts | A migration account with full privileges on one database and a runtime account limited to data access |
| Storage | A persistent writable directory outside the public web root |
| Web | HTTPS for the site's domain, routed to the Node process |
| Scheduling | A command every 1–5 minutes (cron or the panel's Cron Jobs page) |
| Email | Outbound SMTP or HTTPS to Resend |

Out of scope unless separately decided:

- **PHP-only hosting.** RotaPress is a Node application; a PHP port would be a new product.
- **Other database versions,** including MySQL 8 and other MariaDB series.
- **Serverless or ephemeral hosting** without a persistent disk.
- **Several application replicas.**

## Hosting profiles

| Profile | Runs through | Database | Scheduled work | Status |
| --- | --- | --- | --- | --- |
| Docker VPS or container platform | `node scripts/host.mjs` or the Dockerfile | PostgreSQL 17 | Hosted supervisor | Supported |
| Shared Node hosting (cPanel; Krystal first) | The host's Node application manager | MariaDB 11.4 | Cron (`/api/jobs`) | Release, installer and deployment implemented; live acceptance pending |
| Node server with PostgreSQL | systemd or a platform process | PostgreSQL 17 | Cron | Planned |
| Docker with MariaDB | The Dockerfile | MariaDB 11.4 | Hosted supervisor | Planned after parity |

The first live target is the maintainers' `dev` site on Krystal Amethyst charity
hosting. On 28 November 2026 the maintainer reported Node.js 24.22.3, MariaDB 11.4.13,
phpMyAdmin, Cron Jobs and Git Version Control on that account. Recheck these before
the live rollout.

On 29 November 2026 the PR #17 release was uploaded with File Manager, run through
Setup Node.js App (Node 24.22.3, Production) on `dev.rotaract.lu`, and its
"Check your hosting" page passed Node.js, MariaDB 11.4.13, private storage, HTTPS
(its own certificate and routing) and process isolation (CageFS). cPanel's `uapi`
exists inside the application's CageFS but fails with "Failed to execute
/usr/local/cpanel/cpanel", so automatic database setup is unavailable on this host
and the installer switches to the MySQL Databases path. The session survived two
application restarts.

On 30 November 2026 the same site was updated to a release without database
changes, using File Manager and Setup Node.js App only. Editing the application
root of the existing application failed: CloudLinux moves the old root's files
into the new root and stops at the first name both contain (`shutil.Error`).
Removing the application and creating it again on the new folder worked; the
website was back within a minute with its settings, data and scheduled task.

Later that night the site moved to the application folder (`rotapress/`) with
the PR #18 release. The web server is LiteSpeed behind Cloudflare: it kept the
previous release's detached Node.js process (titled `next-server`) serving
after the application was re-created, and ignored `tmp/restart.txt`, Restart and
Stop/Start. Ending that process (a one-off cron `kill`) started the new release.
The updater therefore ends stale website processes itself: after a switch, the
process recorded in `release-started.json` if it still serves after 20 seconds,
and on every run any process whose working folder lies in the application
folder but outside the selected release. With that change on the site, a
release extracted by hand at 00:42 UTC replaced the running one without any
manual restart: the update task ended the old process, and the site served the
new build by morning. The update task runs from Cron Jobs with
`/opt/alt/alt-nodejs24/root/usr/bin/node` and reports in Settings → Updates.

On 30 November 2026 the maintainer set up release signing and the first signed
release, 0.1.39, was published by the workflow after CI. The site's release
predated signing and trusted no key, so its `update-keys.json` was given the
project's public key once, and an update request was left in the data folder
(what **Update now** writes). The next five-minute run checked the signed
manifest, downloaded and verified the archive, backed up the database, switched
to 0.1.39, ended the old process, confirmed that the website answered, and
emailed the owner (accepted by the SMTP server; delivery not checked). It took
about 30 seconds, and the oldest release folder was removed. Not yet proven on a
live host: an update started by the six-hour schedule alone, and one with
database changes.

Not yet tried on Krystal: adding the scheduled tasks from the installer or
Settings → Updates. A live check must confirm that the website process (inside
CloudLinux CageFS) can run `crontab -l` and `crontab -`, or else that both pages
fall back to the manual steps with a plain reason; that the added lines appear on
cPanel's Cron Jobs page and run every five minutes with cPanel's `MAILTO` and
`SHELL` lines kept; whether cPanel keeps the block's comment lines after another
job is edited there (the tasks themselves are matched by command, so lost markers
never cause a duplicate); and that `/install` and Settings → Updates switch from
"added, not run yet" to the last run time.

## Target shared-hosting installation

With phases 2 and 3 implemented, an operator needs only the hosting panel's pages
and a browser, never Terminal, SSH or SQL ([full guide](../guides/shared-hosting.md)):

1. In the hosting panel, create the domain or subdomain.
2. Upload the release archive with File Manager and extract it in the home folder
   (outside `public_html`). It creates the application folder `rotapress/`, which
   starts the release named in its `current.json`. The archive is already built,
   so nothing compiles on the host.
3. Create the Node.js application in Setup Node.js App: Node 24, `rotapress` as
   the application root, and `server.js` as the startup file. Updates never change
   these settings.
4. Open `https://your-domain/install`. "Check your hosting" runs on the server and
   shows Node.js, MariaDB 11.4, private storage and space, HTTPS, cPanel's database
   tools and process isolation as Passed, Needs attention or Unavailable, with an
   action in the panel where needed.
5. Enter the one-time install key. RotaPress writes it to a private file in its
   data folder on first start, so only someone with access to the hosting account
   can continue. Only then does the installer show account details: prefix, name
   limits, quotas and existing RotaPress resources.
6. Enter the site address, club name, owner's email address and email sender,
   then review the database and two accounts the installer will create. The
   installer:
   - creates the database, an installation account with all privileges on it and a
     website account with `SELECT, INSERT, UPDATE, DELETE` only, with generated
     passwords. Without cPanel's database tools, the operator creates them in the
     panel and enters them instead;
   - runs the same checks as the host probe;
   - saves private settings outside the web root;
   - applies migrations with the installer account;
   - shows each step's progress, and on failure a sanitized reason and whether
     trying again resumes safely;
   - where the hosting account's crontab can be read from the application, offers
     (unticked) to add both scheduled tasks to Cron Jobs, showing the exact lines;
   - finishes with the installation, database health and either the lines it added
     or the scheduled task's Cron Jobs instructions. The website's `/install` page
     then shows when the task last ran.
7. Continue with the existing owner email verification and club setup.
8. Unless the installer added it, add the update task from Settings → Updates (a
   second Cron Jobs line; the page can add it or shows the command). From then on
   RotaPress installs signed releases automatically, or when the owner chooses
   Update now, and emails the owner each result.

The installer must follow these rules:

- It accepts no settings before the install key is checked.
- The key expires and works once.
- Credentials are stored only in a mode-0600 file outside the web root.
- The website process receives only the restricted runtime account.
- The installer closes once installation completes.
- It never replaces the owner claim or the verified-email requirement.
- Database setup is a privileged installation step: same-origin, CSRF-protected,
  rate limited and bounded. It runs cPanel's `uapi` as the hosting account, never
  stores a cPanel credential, and runs only where other accounts cannot see its
  processes, because `uapi` receives passwords as arguments.
- It shows what it will create before changing anything. It never changes an
  account or database it did not create. It reuses an existing database only when
  the database is empty, no other account can open it and the operator confirmed.
- Each step is recorded before it runs, so a retry continues without duplicate
  accounts or changed passwords.

## Architecture decisions

The maintainer accepted these on 28 November 2026.

- **One engine per installation.** `DATABASE_ENGINE` is `postgresql` (default) or
  `mariadb`, validated together with the runtime URL and account in
  [runtime configuration](../../src/core/runtime_configuration.ts). Engines are not
  switched at runtime. Moving a club between engines is a reviewed data transfer.
- **Shared above the database.** Domain services, authorization, validation, DTOs,
  the interface, job logic and the REST/MCP contract are written once.
- **Engine-specific below it.** Each engine has its own:
  - schema modules (`db/schema` and `db/mariadb/schema`);
  - migration stream (`db/migrations` and `db/mariadb/migrations`);
  - stores or repositories where SQL differs;
  - migration runner and privilege model.
- **One engine per build.** Shared code imports the schema tree as `@schema/*` and
  the engine module as `@engine`. `tsconfig.json` maps both to PostgreSQL and
  `db/mariadb/tsconfig.json` to MariaDB; `next.config.ts`, Vitest, Playwright and the
  jobs command choose from `DATABASE_ENGINE`. The database facade refuses a build
  whose engine differs from the configured one, so release artifacts are per engine.
  (Refined during S2–S7 from per-service stores, which would have duplicated about
  85 services; `DatabaseInstallationStore` replaced the two foundation stores.)
- **Engine modules, not a query framework.** `src/infrastructure/database/postgresql/engine.ts`
  and `.../mariadb/engine.ts` export the same names: client, transaction types and
  narrow dialect helpers (returned rows, upserts, JSON reads, transaction and shared
  row locks, user-visible text order). Each PostgreSQL helper keeps the SQL the
  services used before.
- **Drivers.** `pg` for PostgreSQL and `mysql2` for MariaDB. `mysql2` is pure
  JavaScript, so no native module has to build on a shared host.
- **No third engine.** Other databases need a new decision.

## MariaDB conventions

| PostgreSQL | MariaDB 11.4 |
| --- | --- |
| `club` schema | The selected database, which may carry a cPanel account prefix (`cpuser_rotapress`) |
| Exact `text` comparison | `utf8mb4_nopad_bin`: case, accent and trailing-space sensitive. Shared hosts often default to case-insensitive collations |
| `timestamptz` | `DATETIME(3)` in UTC. Every connection sets `time_zone = '+00:00'`. `TIMESTAMP` would stop at 2038. Creation defaults use the database clock (`CURRENT_TIMESTAMP(3)`), as PostgreSQL's `now()` does |
| `uuid` | `VARCHAR(36)` with random v4 values from Node; triggers use `RANDOM_BYTES` |
| `jsonb` | MariaDB `JSON`, which is `LONGTEXT` with `JSON_VALID`, parsed on read by a custom column type |
| `text[]` | JSON array through a custom column type |
| Partial unique index | A persistent generated column that is `NULL` outside the indexed state, plus a unique key |
| `RETURNING` | `insertReturning`, `updateReturning` and `deleteReturning`: a key generated before the insert, or a locked keyed read and re-read in the same transaction |
| `ON CONFLICT` | `upsert` (`ON DUPLICATE KEY UPDATE`) only where exactly one unique key can match; otherwise a locked read, then a write. `INSERT IGNORE` is never used: it downgrades strict mode |
| Isolation | Every connection uses `READ COMMITTED` with `innodb_snapshot_isolation`. Job runners claim work with `SELECT … FOR UPDATE SKIP LOCKED`, then update |
| Transaction advisory locks | One of 1024 fixed `transaction_lock` rows locked `FOR UPDATE`, so the lock ends with the transaction (migration 0009). Migrators keep `GET_LOCK` on one dedicated connection |
| `FOR SHARE` | `LOCK IN SHARE MODE` (`lockRows`) |
| `OFFSET` alone | MariaDB needs `LIMIT` before `OFFSET` |
| JSON booleans and text | `JSON_VALUE` reads `true` as `'1'`; flags compare the unquoted text, and JSON text is pinned to `utf8mb4_nopad_bin` |
| User-visible order | `textOrder` sorts titles and names with `utf8mb4_uca1400_ai_ci`, close to PostgreSQL's `en_US`; comparisons stay exact |
| Per-table `REVOKE` | The runtime account gets data privileges on the database only. Guard triggers, defined by the migrator, reject protected changes from any other account. The runtime has no `TRIGGER`, `ALTER` or `DROP` |

Every connection, including the runtime pool, the migrator and the probe, applies the
shared [connection policy](../../db/mariadb/connection.mjs): UTC, exact collation,
strict SQL mode with `ONLY_FULL_GROUP_BY`, and `READ COMMITTED` by default.

## MariaDB migrations

[`scripts/mariadb/migrations.mjs`](../../scripts/mariadb/migrations.mjs) applies the
reviewed stream through one migrator connection. MariaDB DDL commits implicitly, so
the runner works as follows:

- **One migrator at a time.** A `GET_LOCK` scoped to the database serializes migrators.
- **Ledger.** `rotapress_migration` records each migration's checksum and
  per-statement progress. Guard triggers protect the ledger itself. A completed
  record is valid only when its statement count and progress match the release.
- **Data statements** commit together with their progress record.
- **Interruptions.** After an interruption, only the one in-flight DDL statement may
  report that its object already exists. MariaDB 10.6+ DDL is atomic. Foreign keys
  are confirmed by name, because InnoDB reports them with a generic error.
- **Schema check.** Before a migration is marked applied, the live schema must match
  that migration's Drizzle snapshot and reviewed trigger definitions. The migrator
  also checks this on an update with no pending migrations. It verifies defaults,
  generated expressions, index prefixes, foreign-key targets and actions, check
  expressions, and trigger bodies and definers. Run migrations and restore triggers
  as the dedicated migrator so their definer matches the target installation.
- **Refusals.** It refuses changed history and databases migrated by a newer release.
- **Runtime gate.** `mariaDbSchemaIsCurrent` lets the runtime serve only against a
  current schema.

The guard bodies identify the migrator by login name. Provision a unique migrator
username for the installation and give each runtime account a distinct username.
The server can report a login host and a matched privilege host differently, so
use the probe to test the actual two accounts before installation.

**Adding a schema change:**
1. Update both schema trees (`tests/mariadb/schema-parity.test.ts` compares them).
2. Run `db:generate` and `db:generate:mariadb`.
3. Write triggers or data changes in a reviewed custom migration.
4. Test on both engines.

A restore migrates an empty database only `through` the backup's last migration,
loads the rows, then applies the newer migrations so they transform the data.

## Cost of two engines

Measured at baseline `ac35ed6`:

- **Schema and migrations.** 39 PostgreSQL schema modules and 48 migrations stay as
  they are. MariaDB gets its own modules and stream, and every later change to a
  ported table is written and reviewed twice. This is the main ongoing cost.
- **Code that talks to the database.** 118 source files use the database client, and
  85 of them use behavior that differs between engines:
  - 56 `.returning()` calls;
  - 25 upserts;
  - 27 row locks;
  - 86 raw SQL fragments, including 35 casts and about 41 JSON operators;
  - 26 `REPEATABLE READ` transactions, 16 of which write.
- **Database-enforced rules.** 9 triggers, 14 partial unique indexes and 18 array
  columns need MariaDB equivalents. MariaDB enforces `CHECK` natively, so about 163
  check constraints port with a syntax review.
- **Tests.** Critical tests and both browser journeys run on both engines, which
  roughly doubles database test time.

## Phases

### Phase 0: decision and plan (done)

The decision is recorded in this guide, [AGENTS.md](../../AGENTS.md),
[architecture](architecture.md) and the [roadmap](roadmap.md).

### Phase 1: host capability proofs (operator action required)

[`scripts/hosting/probe.mjs`](../../scripts/hosting/probe.mjs) reports what a host
can do. It is read-only apart from one uniquely named synthetic table, which it
removes again. It never prints credentials. Run it on the Krystal account with
dedicated synthetic database accounts:

```sh
PROBE_MIGRATOR_URL='mariadb://cpuser_rotapressmigrator:…@localhost:3306/cpuser_rotapress' \
PROBE_RUNTIME_URL='mariadb://cpuser_rotapressapp:…@localhost:3306/cpuser_rotapress' \
node scripts/hosting/probe.mjs --chromium
```

The `rotapressmigrator` and `rotapressapp` suffixes fit panels that require
alphanumeric usernames. The runtime also accepts the `rotapress_migrator` and
`rotapress_app` naming convention for the corresponding accounts. Use the same
hosting prefix on the database and both accounts.

It checks:

- Node, CPU and memory limits, and CloudLinux, cPanel and Passenger markers;
- private writable storage and free space;
- Git and cron;
- user namespaces and the sandboxed pinned Chromium;
- Resend and SMTP reachability;
- the MariaDB version, engine, defaults, binary logging and connection limits;
- named locks, trigger creation, generated unique keys;
- runtime grants, protected updates and `READ COMMITTED` writes.

Use `--json` for machine-readable output. A failed synthetic cleanup is reported
with the temporary table name. For Krystal, server metadata confirmed InnoDB,
`MIXED` binlog format and binary logging off. The scoped account probe and the
manual live checks below are still required.

The probe can't show these, so they still need manual proof on the real account:

- a minimal Next.js deployment through Node Selector, with its startup time, memory,
  restart, HTTPS, secure cookies, headers, static assets and upload size;
- cron frequency and timeouts;
- the SSH or Git deployment channel;
- a backup and restore rehearsal;
- cPanel UAPI from the application's environment, before automatic database setup
  is called supported: the installer's "Check your hosting" page shows the
  read-only `Mysql`, `Quota` and `StatsBar` results and process isolation (the
  same calls are listed under [troubleshooting](../guides/shared-hosting.md#troubleshooting)).

Record each result, operator action and feature limit in this guide. Keep
account-specific receipts in `.local/STATUS.md`.

### Phase 2: database slices

| Slice | Scope | Status |
| --- | --- | --- |
| S1 Foundation | Engine selection, MariaDB client and connection policy, migration runner, privilege model, Better Auth core tables, protected owner setup | Done; web wiring and `/api/health` on both engines |
| S2 Club and members | Club settings, staff sign-in policy, memberships, member portal | Done (migration 0002) |
| S3 Website | CMS, media, publication, revisions, scheduled publication | Done (0004) |
| S4 Forms and email | Forms, submissions, delivery jobs, email connections | Done (0003, 0005) |
| S5 Events | Events, registrations, packages, prizes, guest access | Done (0003, 0006) |
| S6 Calendars and providers | Calendars, feeds, Luma | Done (0005, 0006) |
| S7 Automation and recovery | API keys, OAuth provider, receipts, jobs, owner recovery | Done (0007–0009); owner recovery through the release CLI or by email from `/recovery`, finished by the update task. Content reset remains PostgreSQL-only |
| S8 Enablement | Lift the web-runtime guard; B01/B02 and a CI matrix on both engines | Done: guard lifted after both suites passed locally; `.github/workflows/ci.yml` runs the matrix |

The MariaDB stream has 14 migrations (91 tables, 45 reviewed triggers). The critical
suite, `tests/mariadb` and both browser journeys pass on MariaDB 11.4.14; the
invariants are recorded below.

### Phase 3: installer, releases and deployment

Implemented in `scripts/release`, rehearsed locally with `node scripts/pnpm.mjs release:check`:

- **Release archive** (`build.mjs`): Next's traced standalone server with
  `public` and `.next/static` in `app/`, the CommonJS startup file `server.js`, the
  operator CLI `rotapress.mjs` and `RELEASE.json`. `node_modules` stays inside
  `app/` because CloudLinux's Node.js Selector reserves the application root's.
  The archive holds the stable application folder (`layout.mjs`): `rotapress/`
  with a bootstrap `server.js` and `rotapress.mjs`, `current.json` and
  `releases/<name>/`. Updates add a release and replace `current.json`
  atomically; a plain file instead of a symlink works with File Manager.
- **Installer** (`installer.mjs`, `install_steps.mjs`): the rules above, a signed
  installer session shared by every process, CSRF and same-origin checks, the
  probe's database checks, migrations, the setup claim and mode-0600 settings.
- **Hosting checks and progress** (`hosting_checks.mjs`, `install_job.mjs`): the
  server checks before the key and account checks after it; one background
  installation job whose progress file (heartbeat, sanitized messages, no
  secrets) every process can show, with interruption detected and resumed.
  Pages are server-rendered with one hashed inline script for live progress.
- **Database setup** (`cpanel.mjs`, `provisioning.mjs`): plans from cPanel's
  prefix, name limits, databases, accounts and schema dump; records each step in
  `provisioning.json` before it runs. `tests/release/fake-uapi.mjs` stands in for
  `uapi` on the local MariaDB container in M06 and `release:check`.
- **Schema gate** (`gate.mjs`): the website serves only a database that matches
  the release; otherwise a 503 maintenance page.
- **Cron**: `curl --config <data>/cron.curl` calls `/api/jobs`, which runs the
  bounded jobs in the website process with the cron key (stored hashed).
- **Scheduled tasks in Cron Jobs** (`crontab.mjs`): with the owner's consent the
  installer, or an owner in Settings → Updates, appends the jobs and update lines
  (the update line only from the stable application folder) to the hosting
  account's crontab in one marked block. It runs `crontab -l` and `crontab <file>`
  with a private file in the data folder (no shell, minimal environment, 10-second
  timeout, 512 KB cap, one change at a time under a lock only its holder removes),
  keeps every other byte, never removes a line and never adds a task that is
  already listed in any form for this data folder, or one that runs and fails. The
  consent covers the lines and the crontab they were shown with: if either changed,
  nothing is written. It writes only RotaPress's own commands for this
  installation's folders. A task counts as working only once it has run. Without a
  usable crontab the manual Cron Jobs steps remain.
  `tests/release/fake-crontab.mjs` stands in for `crontab` in M11, C15, B01, B03
  and `release:check`.
- **Backup and restore** (`backup.mjs`): one consistent snapshot of every table,
  uploads and keys; restore into an empty database only.
- **Restore from the installer** (`restore_upload.mjs`, `restore_archive.mjs`,
  `restore_steps.mjs`): on a fresh installation the owner chooses Restore a backup
  and uploads a Settings → Backups download in 4 MiB pieces (installer session,
  form token in a header, same origin, 240 requests a minute, at most 8 GB, free
  space checked) to the private `restore/` folder; a stopped upload continues at
  the size received. The archive is accepted only in the download's shape: one
  `rotapress-backup-<stamp>` folder with `manifest.json` first, then only
  `database.jsonl`, `uploads/<uuid>.<ext>` and `settings/rotapress.env` and
  `cron.curl`, regular files and folders only, no other names, duplicates or data
  after the end. Sizes are bounded before writing, every file is checked against
  the manifest's digest while unpacking, and the migration history must be the
  start of this release's. The job unpacks first (nothing is created before), then
  creates or checks the database as an installation does and runs `restoreBackup`,
  which refuses data it did not load itself (a Try again after the rows loaded
  continues) and writes `rotapress.env` last. Owners then sign in with their own
  accounts.
- **Activation** (`deploy.mjs`), run from the new release: backs up (a retry keeps
  the first backup), applies its migrations with the installer account, moves the
  release into `releases/`, switches `current.json`, writes `tmp/restart.txt` and
  keeps only the active and previous releases. The maintainers' **Deploy dev**
  workflow (`.github/workflows/deploy-dev.yml`) runs it over SSH after CI on `main`,
  refuses stale or out-of-order revisions and verifies HTTPS and `/api/health`;
  it is off until the `dev` environment enables it.
- **Signed releases** (`.github/workflows/release.yml`, `signing.mjs`,
  `update_manifest.mjs`): every merge to `main` that passes CI is published,
  numbered automatically (`package.json`'s major and minor version, then the
  number of commits on `main`). The workflow builds the archive of that commit and
  publishes it to GitHub Releases with its `.sha256` and
  `rotapress-mariadb-update.json`, an Ed25519-signed manifest (name, version,
  commit, engine, size, SHA-256, Node range, migrations). The private key lives
  only in the `release` environment's secret; releases ship the trusted public
  keys in `update-keys.json`. Off until a maintainer runs
  `signing.mjs setup` once and merges the pull request it opens.
- **Automatic updates** (`updater.mjs`, `update_*.mjs`): a second cron task runs
  `rotapress.mjs update --scheduled` outside the website, so only it reads
  `migrator.env`. It finishes a release's pending database update (manual uploads),
  checks the signed manifest every hour or on the owner's request (the website's
  Check for updates asks the same feed through the shared `update_check.mjs` and
  writes the answer under the update lock), refuses
  other engines, older versions, other builds, Node mismatches and changed
  history, checks the website and disk space, downloads through GitHub hosts only,
  verifies size and checksum, unpacks, runs the new release's activation, waits
  until the new release reports its start and `/api/health` answers, and returns to
  the previous release when it does not and no migration ran. Where the web server
  ignores `tmp/restart.txt` (LiteSpeed), it ends the previous website process
  itself. One updater runs at
  a time; results go to `update-status.json` and to the owners by email. The
  website writes only `update-settings.json` (automatic on or off) and
  `update-request.json` (Update now), from Settings → Updates (owners only).
- **Backups from Settings** (`backup_task.mjs`, `backup_archive.mjs`): the website
  writes `backup-request.json` (Back up now, owners only); the same scheduled run
  takes it after its update work under the update lock, checks free disk space,
  runs `createBackup` with the installer account and records progress and the
  result in `backup-status.json`, including the folder being written so an
  interrupted run's unfinished folder is removed. At most 10 backups are kept by
  deleting only the oldest automatic (before-update) ones, never the newest of
  those or the one `update-status.json` keeps for a stopped migration. The website
  lists finished backups and streams an owner's download (checked first, recent
  sign-in, audited, `no-store`) as a `.tar.gz` that `restore` accepts once
  extracted, without `migrator.env`, the database address and password, sessions,
  verification rows, OAuth tokens or linked accounts' Google tokens (digests and
  row counts recomputed).

### Phase 4: acceptance on `dev`

- A fresh install with automatic database setup, owner verification and the
  principal workflows.
- Repeat deployments that preserve data.
- A failed deployment with recovery, on isolated synthetic data.
- The move of the existing `dev` installation to the application folder (done 30
  November 2026), then an automatic update from a published signed release, with
  the owner email.
- A published operator guide.

## Invariant ledger

| Operation | PostgreSQL | MariaDB | Regression |
| --- | --- | --- | --- |
| Consume the owner setup claim once | `FOR UPDATE` on the singleton row | InnoDB `FOR UPDATE` under `READ COMMITTED` | `tests/mariadb/owner-setup.test.ts` (racing claims) |
| Organization identifier | `RETURNING id` | `randomUUID()` before the insert | `owner-setup.test.ts` |
| One content generation per organization | `AFTER INSERT` PL/pgSQL trigger | `AFTER INSERT` trigger with a `RANDOM_BYTES` v4 UUID | `foundation.test.ts` M03, `owner-setup.test.ts` |
| Audit entries are append-only | `REVOKE UPDATE, DELETE, TRUNCATE` | Guard triggers; runtime lacks `DROP` | `foundation.test.ts` M02 |
| Installation, owner recovery and generation history | Per-table `REVOKE` | Guard triggers on the same operations | `foundation.test.ts` M02 |
| Serialized migrations | `pg_advisory_lock` | `GET_LOCK` per database on one connection | `migrations.test.ts` M01 |
| Exact token, email and slug equality | PostgreSQL `text` | `utf8mb4_nopad_bin` | `foundation.test.ts` M03 |
| Email OTP sessions | Better Auth `pg` adapter | Better Auth `mysql` adapter, same plugin options | `owner-setup.test.ts` |
| Both schema trees expose the same model | Drizzle `db/schema` | Drizzle `db/mariadb/schema` | `schema-parity.test.ts` |
| Feature behavior, permissions and history | PostgreSQL critical suite | Same suite on MariaDB (`test:critical:mariadb`) | `tests/critical`; B01/B02 on both engines |
| Request replay and OAuth consent serialize until commit | `pg_advisory_xact_lock` | `transaction_lock` row `FOR UPDATE` | `engine-locks.test.ts` M04 |
| Guest grants read under a shared organization lock | `FOR SHARE` | `LOCK IN SHARE MODE` | `engine-locks.test.ts` M04, C10 |
| One job claim per runner | `FOR UPDATE SKIP LOCKED` | Same | C08, C09, C13 |
| Work queued before a feature disable never replays after re-enable, even with clock drift | Disable time from the database clock | Same | `inbox-webhooks.test.ts` C05 (application clock ten minutes behind) |
| JSON flags and titles read alike | `->>` text | `JSON_UNQUOTE`/`JSON_VALUE` with pinned collation | `engine-dialect.test.ts` M05 |
| Installed releases serve only a matching schema | Docker supervisor migrates first | Release schema gate | `scripts/release/check.mjs` |
| Installer database setup leaves other resources unchanged and resumes without new accounts or passwords | Not applicable (operator-created roles) | cPanel plan checks and the `provisioning.json` record | `tests/mariadb/provisioning.test.ts` M06, `release:check` |
| Installer shows no account details before the key and never fetches private addresses for its HTTPS check | Not applicable (Docker hosting assistant) | Server and account check scopes; public-address lookup | `hosting-checks.test.ts` M07, B03 |
| One installation job at a time; an interrupted job resumes without duplicates | Not applicable | Lock file, heartbeat and process check, then the `provisioning.json` record | M07, B03 |
| Updates install only signed, newer releases of the same engine; the website never receives installer credentials | Not applicable (Docker image updates) | Ed25519 manifest, signed checksum, version and history checks; updater outside the website, which writes only the owner's request | M08, C15, `release:check` |
| An update returns to the previous release only when no migration ran | Not applicable | Ledger compared before and after activation; `deploy-state.json` | M08, `release:check` |
