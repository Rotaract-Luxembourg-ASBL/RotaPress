# Testing

Run local [setup](local-development.md) first. The development database is
`rotapress`; critical and browser checks use the separate disposable
`rotapress_test` database. Never point tests at a real club's installation.
The PostgreSQL content reset regression also keeps a local `rotapress_reset_permissions`
database owned by the bootstrap role, migrated forward on each run. When another branch
has migrated it, the next run drops and recreates it (that one run is slower).

## Commands

Run from the repository root:

```sh
node scripts/pnpm.mjs check:files
node scripts/pnpm.mjs check
node scripts/pnpm.mjs test:critical
node scripts/pnpm.mjs browser:install
node scripts/pnpm.mjs build
node scripts/pnpm.mjs test:smoke
```

`check` runs source size, the shared API/MCP contract, strict types for both
database engines and lint. The [contract receipt](automation.md#when-any-feature-changes)
keeps one block per domain, so only pull requests that change the same domain
conflict there.
`browser:install` downloads Chromium into the project's ignored local directory and is needed only once per
browser version. `test:smoke` expects an existing production build and launches
its own server on loopback port 3001. That server logs `[smoke-watchdog]` lines for
requests open longer than 3 s and event-loop stalls (paths only), which Playwright
prints next to the failing step. A job run a journey starts reports a failure by its
exit code, the last job it finished and its last line with environment values,
addresses and long tokens removed. When a browser journey fails in CI, the job
uploads `test-results/` as `browser-failure-<engine>` with the failing pages'
snapshots and screenshots.

The Vitest and Playwright configurations live in `tests/config/`; the package scripts pass them
explicitly, so use `node scripts/pnpm.mjs test:critical` or `test:smoke` (with optional file filters)
rather than running `vitest` or `playwright` bare.

The normal application completion check combines these steps:

```sh
node scripts/pnpm.mjs verify
node scripts/pnpm.mjs doctor
```

`verify` runs checks, critical tests, build and browser journeys in order.
`doctor` separately checks local prerequisites, services and runtime configuration.
A documentation-only change needs file-size, relative-link and diff inspection;
it does not require repeating unchanged application tests.

For a focused change, use the owning test group, for example:

```sh
node scripts/pnpm.mjs test:critical tests/critical/cms.test.ts -t C03
node scripts/pnpm.mjs test:smoke tests/browser/cms.spec.ts
```

If the default browser port is unavailable, set `ROTAPRESS_SMOKE_PORT` to an
unused port for the command. In PowerShell:

```powershell
$env:ROTAPRESS_SMOKE_PORT = '4101'
node scripts/pnpm.mjs verify
```

## Critical scenarios

These identifiers group risks, not quotas or one test per class. Test at the
layer owning the behavior, with real PostgreSQL for constraints and scoped data.

| Group | Boundary                                                                                                                                                                                              |
| ----- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| C01   | Protected owner setup: identity, expiry, replay and races; before setup a sign-in code only to the nominated owner while the setup link is valid, with the same answer and timing for every address (the code leaves after the answer) and the setup link untouched by other addresses; a new setup link from the shared-hosting status page only to the recorded owner email, one answer for every address, requests limited per address in one-minute windows so others cannot block the owner, replacing claims at least ten minutes old, kept on a failed email, at most three emails an hour and ten a day from the data folder's records; owner recovery by email from `/recovery` only to the recorded owner email with one answer for every address, per-address limits under a club cap checked first, three emails an hour and ten a day, nothing revoked or issued without the opened link and the owner's verified recent sign-in, no claim the website account could issue, links that work once for an hour, the link kept in an HttpOnly cookie, replay refused and the claim redeemed once by the confirming session without changing the sign-in method; limits and progress per session, so another session of the owner (a lost device) cannot block or see a recovery; a signed-in owner's own link allowance that anonymous requests cannot use up |
| C02   | Current membership, roles, staff authentication method and settings scope; the owner-only, audited "sign in again before sensitive changes" option (every 12 hours by default, once a day, once a week, never) that needs a recent sign-in and is read and enforced on the server, and that also guards turning automatic updates off, adding or removing a domain (checking its DNS needs none), adding a scheduled task, a form's own webhook, deleting a form or responses and exporting responses; a version-only user-agent change is the same browser, any other change asks even with never, and the address check stays limited to the trusted proxy |
| C03   | Draft privacy, stale edits, publication and revision restoration                                                                                                                                      |
| C04   | CMS sanitization, uploads and private media                                                                                                                                                           |
| C05   | Form versions, submission replay, delivery persistence, protected exports and spam checks                                                                                                                    |
| C06   | Event scope, publication, features and preserved lifecycle history; an event manager without member administration sees members by name only, never a nameless member's email, and adds others by exact email with one answer for every other address and a few tries per person |
| C07   | Registration capacity, uniqueness and concurrent request replay; check-in only by the event's response managers, with undo, never for cancelled bookings, and booking QR references that are opaque and resolve only for that event's staff |
| C08   | Provider scope, credentials, pagination, replay and partial failures; email accounts never return a saved password or key, the account from installation is listed and edited like any other, and changing the account in use sends a test first (`email-cases.ts`); Luma webhook calls use the club-wide limit only once their signature verifies (`luma-webhook-cases.ts`, and the composed wiring in `luma-webhook-limit.test.ts`) |
| C09   | Durable job replay, cancellation and stale publication work                                                                                                                                           |
| C10   | Explicit guest ownership, grants and immutable purchase evidence                                                                                                                                      |
| C11   | Demonstration entry decisions, frozen draws, replay and public winner privacy                                                                                                                         |
| C12   | Portable container startup, migration replay, restricted roles, claim expiry, HTTPS, database-plus-files restore and overwrite refusal; public deployment acceptance is separate                      |
| C13   | Calendar audiences, time zones, recurrence, import safety and owned subscriptions                                                                                                                     |
| C14   | API/MCP availability, scoped keys and OAuth, current-session revocation, access that follows the holder's current role, owner revocation of other people's connections, per-client limits and locks only for authenticated callers, strict PKCE and callbacks, refresh-token reuse, apps that name themselves (recognised callbacks only, approval every time, forged or edited client IDs, declined requests), cross-origin protocol answers, tool definitions every well-known AI app can read, safe source reads, private imports/media/previews, event preparation and direct scoped actions, closed outputs and contract parity |
| C15   | Shared Node hosting: cron endpoint with key-only access, rate-limited refusals, one bounded batch at a time and no details in responses; Settings → Updates requests and switches by owners only, status without owner addresses or backup paths; Check for updates in the website (`update-check.test.ts`): only the feed named in the installed release, signatures checked with the release's own keys (untrusted key, wrong signature, unsigned, changed after signing), a 10-second limit and a size cap, one check at a time, an answer reused for 15 seconds without another audit, busy only during an update or a backup (a short check by the update task is waited out), the update task's Node.js version, the update lock respected and a stale one taken over once and released only by its holder, the same status fields as the update task, a check on opening only after an hour, owners only and audited; Settings → Backups requests and downloads by owners only (downloads need a recent sign-in, are never cached and use identifiers that cannot be built from a date), a fixed request file that replaces a link instead of writing through it, a request older than a day shown as expired, a check before each download, listings without paths and downloads without the installer account, the database password, sessions, sign-in codes or connection tokens (digests and row counts recomputed); scheduled tasks in Settings → Updates: whether each task ran for owners and administrators, commands and adding them to Cron Jobs for owners only, only the lines the owner agreed to, never a task that runs and fails, audited, never claimed as working before a run, and the status page naming a task the installer added without asking for it again; after setup the status page's details only for owners and administrators, everyone else a minimal "installed" page; restoring a backup in the installer (`installer-restore.test.ts`): only a Settings → Backups download in its exact shape (no links, names outside its folder, extra, duplicate or oversized members, changed contents, more than 10 KiB of padding or other data after its end, backups from a newer release or from before owner setup, listed sessions or tokens, a cron key that does not match the website's hash, email settings that cannot move), unpacking bounded by the free space, upload pieces only with the installer session, its form token and the same origin, rate limited with a wait the page follows and size bounded, continued where they stopped, refused (409) while a job runs and once installed, never replaced once a restore began loading or by a request whose job started meanwhile, nothing from the archive in the upload record or pages, and no restore over existing settings or uploads |

Fix a confirmed authorization bypass, exposure or corruption with a focused
regression. Do not disable a security assertion to complete a slice.
The [security testing guide](security-testing.md) maps attack surfaces to the
regressions, dependency checks and evidence needed for an assessment.

## Browser journeys

- **B01**, `tests/browser/identity.spec.ts`: protected installation, real email OTP,
  private setup-link exchange, membership, AI/API/MCP connections and scoped administration/event/guest workflows,
  ending with Settings → Updates (a check on opening and from Check for updates against a signed loopback feed,
  including an answer changed after signing that shows no version; adding both scheduled tasks to a stand-in
  crontab by keyboard after reading the exact lines, at desktop and phone widths) and Settings → Backups (Back up now by keyboard, the list at desktop and phone
  widths and a keyboard download through the owner-only route), then owner recovery by email from a signed-out
  browser: one answer for any address at desktop and phone widths, the emailed link moved into an HttpOnly cookie,
  sign-in, keyboard confirmation, the update task's step (the real task on MariaDB) and the earlier session signed out.
- **B02**, `tests/browser/cms.spec.ts`: visual editing, publication, media, forms,
  website templates and calendar interactions.

- **B03**, `tests/installer/installer.spec.ts`: the shared-hosting installer on
  MariaDB at desktop and phone widths: "Check your hosting", the install key, club
  details, the reviewed database, progress and the finished status, with missing
  cPanel tools, the scheduled tasks added to a stand-in crontab after the owner ticks the exact lines (kept across
  Try again) or shown as Cron Jobs steps where crontab is unavailable, a refused cPanel step and retry, existing resources, an
  interrupted installation, and a club restored from its Settings → Backups download after a synthetic owner setup
  (a file that is not a backup refused, every club table back with the restore's audit entry, no key on any page). It runs the installer from the source checkout with
  the `uapi` stand-in (`node scripts/pnpm.mjs mariadb:prepare`, then
  `node scripts/pnpm.mjs test:installer`); screenshots stay in `test-results/`.

Confirmations are the application's own dialog, not the browser's confirm box, so
`page.on("dialog")` no longer sees them. Use `tests/browser/app-confirm.ts`:
`answerConfirm(page)` (or `"dismiss"`) answers the one the last click opened and
returns its question; B02 calls `acceptConfirms(page)` once and steps that need
to read or dismiss one wrap themselves in `stopAcceptingConfirms` /
`acceptConfirms`. The browser's own "leave this page" warning on reload is
still a browser dialog.

Helpers extend these journeys rather than creating a browser matrix. Check
changed workflows at desktop and phone widths, including keyboard navigation,
errors, persisted values and draft/public boundaries. Screenshots use synthetic
data and remain local; a screenshot alone does not establish feature correctness.

Mailpit exercises actual local email delivery. Injected Luma, calendar and email
transports exercise adapter behavior without real provider calls. Google policy
checks do not simulate a successful live callback. Report these distinctions in
the pull request and retain exact command outcomes in local handover notes.

## MariaDB engine

The critical suite and both browser journeys also run on real MariaDB 11.4.
`mariadb:prepare` starts the loopback-only MariaDB service, creates cPanel-shaped
accounts (database-level grants) and applies the MariaDB migrations to the
`rotapress_test` database. The disposable `rotapress_rehearsal` database is
emptied by the migration recovery checks. Tests share one harness
(`tests/support/database.ts`) that opens the build's engine and truncates, checks
privileges and recognizes constraint errors on either engine.

```sh
node scripts/pnpm.mjs mariadb:prepare
node scripts/pnpm.mjs test:mariadb
node scripts/pnpm.mjs test:critical:mariadb
DATABASE_ENGINE=mariadb DATABASE_URL=mariadb://rotapress_app:unused@127.0.0.1:53306/rotapress_test node scripts/pnpm.mjs build
DATABASE_ENGINE=mariadb node scripts/pnpm.mjs test:smoke
node scripts/pnpm.mjs mariadb:stop
```

The build's `DATABASE_URL` is a placeholder; the smoke server passes the test
database. CI builds both engines with a placeholder password and fails when the
build log shows a refused query ("Failed query", "Access denied" or "password
authentication failed"): building must not query the database. The MariaDB critical run leaves out the PostgreSQL Docker hosting stack
(C12) and the PostgreSQL content reset. CI runs the critical suite and B01/B02 on
both engines.

| Group | Boundary |
| ----- | -------- |
| M01   | Forward migrations: exact schema check, replay, interruption recovery per DDL kind, changed or newer history, serialized migrators, drift |
| M02   | Runtime account with data privileges only; guard triggers protect history; migrator maintenance path |
| M03   | Session policy, JSON/UTF-8/UUID/UTC round trips past 2038, exact comparison |
| M04   | Transaction locks last until commit; a waiter sees committed writes; fixed lock rows are protected; shared row locks |
| M05   | JSON helpers read booleans and scalar text as the PostgreSQL helpers do |
| M06   | Installer database setup through a `uapi` stand-in: exact grants, resume without new accounts or passwords, approved reuse of an inspected empty database, refusal of tables and foreign accounts, refused cPanel steps without secrets, completion after an interrupted migration, the email account saved encrypted in the database (no email setting in `rotapress.env`) and readable only with the installation's key, a website account that can replace the setup claim but not create or remove the installation |
| M07   | Installer hosting checks: MariaDB version from the server greeting, storage and quota, process isolation, HTTPS proof without private addresses, cPanel prefix, limits, quotas and conflicts, no account details before the key; installation progress with sanitized failures, one job at a time and interruption; the installer's setup email names the status page for a new link |
| M08   | Automatic updates with a local release feed (`tests/release/release-feed.mjs`): Ed25519 manifest signatures and trusted keys, refusal of older versions, other builds, pre-releases, Node mismatches and changed history, signed checksum, GitHub-only redirects, installation and owner email, return to the previous release when no migration ran, no return after migrations, retry after a stopped activation, automatic updates off with Update now, finishing a pending database update, one updater at a time, an idle run each minute that reads only local files (no database connection or process scan), an hourly check that installs at once what the website's Check for updates found while automatic updates are on; email settings in an older `rotapress.env` imported once into the database (encrypted, read back) and then removed from the file, refusal of incomplete ones before anything changes, update notices sent with the database account and recorded as not sent when the database cannot be read (`email-import.test.ts`); the maintainer's signing setup against a GitHub CLI stand-in (backup first, key on standard input only, public-key pull request, publishing switched on last, refusal when a key exists) |
| M09   | Backups requested in Settings (`backup_task.mjs`): only a regular, recent request file is taken and a link is never followed; free disk space checked first; at most 10 backups, deleting only the oldest taken before updates but never the newest of those or the one a stopped database update needs, and refusing when the backups it keeps fill the limit; the free-space advice names unfinished folders; an interrupted run's unfinished folder is removed; waits while an update holds the lock; progress and plain results without paths; an unexpected stop reported by its code only; a stopped backup removes its unfinished folder; backups started in the same second get their own folders (`-02` … `-99`) that list, prune and download in time order |
| M10   | Owner recovery started on `/recovery` and finished by the scheduled task (`owner_recovery_task.mjs`): only a regular, fresh, well-formed request file is taken and a link is never followed; the claim is issued with the installer account for the one verified, approved owner with the recorded email; only the confirming session is kept and every API key and OAuth token of the owner is revoked; other users and replayed requests are refused without changes; refusals are shown as written, other failures by code only; `recover-owner` in Terminal still ends every session and API key |
| M11   | Scheduled tasks in the crontab (`crontab.mjs`) with a fake `crontab` on PATH (`tests/release/fake-crontab.mjs`; through `ROTAPRESS_CRONTAB` on Windows): no crontab or a refusing one, unrelated lines kept byte for byte (no final line break, CRLF, bytes that are not UTF-8), tasks already listed exactly or in another form never added again, a refused, unconfirmed or unanswered `crontab`, more than 512 KB, a failure before writing, the update task every minute and the jobs task every five minutes, only the agreed lines shown with an unchanged crontab and only RotaPress's own commands for this data folder (not its other `rotapress.mjs` commands), a minimal environment for `crontab`, a private file removed afterwards, one change at a time with a lock only its holder removes, success when only the note of the addition fails |
| M12   | Restoring a backup in the installer (`restore_steps.mjs`): an installed club backed up, downloaded and uploaded in pieces is restored into an empty database with the installer's steps (every club table back without sessions, the restore's audit entry, the club's keys with the new database account and cron command, email settings moved into the database, earlier recovery links expired, the uploaded file removed); a stop after the load committed continues on Try again because the database records it, even without the installer's record; an emptied database is loaded again; a failed email import leaves no website settings; sessions hidden in the database file roll the load back; a database that holds other data is refused and left unchanged; a backup from an older release is migrated forward |
| Parity | Both Drizzle schema trees expose the same tables, properties, nullability, defaults, keys and constraints |
| C01   | Better Auth email OTP and persisted session; protected owner setup, claim races and rollback |

Run the MariaDB group and the MariaDB critical suite when a change touches SQL,
the schema or the shared connection policy. Schema changes need both schema trees
and migration streams; see the [portable hosting plan](portable-hosting.md).

### Release rehearsal

`node scripts/pnpm.mjs release:build` builds the prebuilt MariaDB release for
shared Node hosting into `.local/release/` (archive and checksum), and
`node scripts/pnpm.mjs release:check` rehearses it on the local
MariaDB container with cPanel-shaped accounts. It extracts the archive as the
stable application folder and covers the key-gated installer with automatic
database setup through `tests/release/fake-uapi.mjs` (a refused cPanel step, then
a retry), website start and `/api/health`, the cron endpoint, status, backup, a
backup requested as Settings → Backups does and made by the real scheduled-task
command, its download archive (extracted with `tar`, without the installer account,
database password, sessions or tokens), a fresh restore of that download in
Terminal and the refusals, and in the browser (`check_restore.mjs`): that download,
made before owner setup, refused by a fresh installer; then, after a synthetic
owner setup, a new download uploaded in pieces and restored into a database
created by hand. The installer adds the scheduled tasks to a stand-in crontab after the review's consent (nothing
while a cPanel step is refused) and the status page says so. It then rehearses automatic updates
(`scripts/release/check_updates.mjs`) with a throwaway signing key, the local
release feed and a Passenger stand-in that restarts on `tmp/restart.txt`: a newer
signed release is installed through the real `update` command (backup,
migrations, switch, restart, health check), and a newer release that never answers
is rolled back. CI runs it on Linux. It binds to loopback, uses synthetic data,
drops its databases and accounts afterwards, and writes a receipt to
`.local/release-check/last.json`. It also checks the hosting
checks before and after the key, that progress records hold no secrets, and the
website's `/install` status page before and after a cron run, including **Email a
new setup link** (one answer for every address; the minutes-old installer link is
kept; an email that cannot be sent keeps the installer's link and logs no address
or link). It does not prove a
live host, cPanel's real `uapi`, the host's `crontab`, Passenger, cron, GitHub
Releases, public TLS or email delivery.

## Migrations and generated files

For a hosting change, also run the isolated Docker rehearsal described in the
[hosting contract](hosting.md#recovery-and-validation). It uses real PostgreSQL
17 and persistent upload volumes in unique disposable stacks, internal test TLS,
and synthetic sender configuration without sending email. It leaves the normal
development/test databases alone. It does not prove public TLS or live delivery.

Schema changes need a clean replay in an explicitly disposable project target.
Do not drop developer data, alter unrelated volumes or rewrite applied migrations.
The normal setup/migration commands preserve existing data.

Keep the lockfile and Drizzle metadata. Do not add generated application output,
local browser captures or test reports to Git. The 800-line checker includes
untracked authored files and SQL; documented generated exceptions remain narrow.
