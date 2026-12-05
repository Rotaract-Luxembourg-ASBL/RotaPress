# Architecture

RotaPress is a modular monolith: one Next.js App Router application, one package
manifest, one Better Auth integration and one reviewed migration history per
supported database engine (PostgreSQL 17 by default, MariaDB 11.4 opt-in).
Each installation serves one club. Multi-tenant SaaS administration is outside
its current scope.

## Directory layout

```text
.github/                 Issue and pull-request templates
src/
  app/                   Routes, layouts and HTTP entry points
  core/                  Identity, authorization, installation and club settings
  features/              CMS, forms, members, events, calendars and related domains
  integrations/          External provider adapters and protected configuration
  infrastructure/        Database, storage, email and other infrastructure adapters
  composition/           Explicit wiring of concrete services
  ui/                    Shared interface components and styling
  locales/               Interface dictionaries
db/
  schema/                Feature-owned Drizzle definitions (PostgreSQL)
  migrations/            Ordered SQL migrations and generated schema metadata
  drizzle.config.ts      Drizzle Kit configuration (PostgreSQL)
  mariadb/               MariaDB schema, connection policy, migration stream,
                         Drizzle Kit configuration and tsconfig.json
scripts/                 Project bootstrap, services, migrations, jobs and checks
deploy/                  Container hosting: production and MariaDB Compose files, proxy
tests/
  critical/              Scoped security and data-integrity checks
  browser/               Two principal browser journeys and their helpers
  installer/             The shared-hosting installer journey
  config/                Vitest and Playwright configuration
public/                  Application assets, template images and asset notices
docs/
  guides/                User and operator workflows
  development/           Setup, architecture, testing, UX and roadmap
  contributing/          Extension contracts
skills/                  Focused repository guidance for coding agents
```

Private runtime files belong in ignored `.env.local`, `.local/` and `.data/`.
Dependencies, build output, screenshots, backups and local session records do
not belong in the distributed source tree.

Hosted operation uses the same application and migrations in a portable Docker
image. The root startup supervisor prepares database roles and forward migrations,
then runs web and bounded jobs as an unprivileged user with restricted credentials.
PostgreSQL and uploads use persistent volumes; HTTPS terminates at the configured
proxy. See the [hosting contract](hosting.md) for secrets, origins and recovery.
Shared Node hosting instead receives a prebuilt MariaDB release
(`scripts/release`): a startup file that serves a key-gated installer until private
settings exist, checks the schema against the release, then starts Next's traced
standalone server. A stable application folder starts the release named in
`current.json`; a second cron task runs the updater outside the website process,
which installs signed GitHub releases with the installer account and makes the
backups owners request in Settings. See
[shared hosting](../guides/shared-hosting.md).

## Request and dependency flow

Routes, server components and actions call application services. Services resolve
trusted actor context, enforce current permissions, validate inputs, and use
feature repositories or narrow infrastructure adapters. Database models are not
automatically response DTOs.

Use ordinary constructor injection and composition. Domain services, repositories
and substantial adapters use classes; React components and small transformations
use functions. There is no DI container, universal repository or inherited service
hierarchy. Shared UI components receive values and callbacks; they do not own
feature authorization.

External providers remain behind explicit adapters. Core identity and permissions
must not depend on Luma or a particular club's branding. Extensions are reviewed,
build-time code contributions, not uploaded executable plugins.

## Identity and authorization

Better Auth owns email OTP, Google flows, sessions and account linking. An
expiring one-use setup claim also requires the nominated verified identity before
an installation can acquire its first owner. No default password or hidden local
login bypass exists. On shared hosting, until the first owner exists, the status
page can email a replacement claim to the nominated address only: the restricted
account updates the claim columns in a locked transaction that commits only once
the server sender accepted the email. Claims younger than ten minutes are kept,
and the page answers the same for any address. After setup, `/recovery` likewise
emails the recorded owner a one-hour recovery link. Once the owner opens it and
signs in with that verified email under the normal sign-in policy, the website
records a request in the private data folder; the scheduled task, which holds the
installer account, revokes the owner's other sessions, API keys and OAuth tokens
and issues the 15-minute claim (the link's secret), because the runtime account
cannot insert recovery claims. The existing recovery service then redeems it for
the confirming session only, without changing the club's sign-in method. Limits
and progress on that page are per session, so a session left on a lost device
cannot hold up the owner's fresh one.

The operator enters the initial SMTP/Resend account before owner sign-in (the
shared-hosting installer, or Docker hosting settings that the supervisor saves on
start). It is stored like every other email account: a database row whose password
or key is sealed with the installation's encryption key (`credential_envelope.mjs`,
shared by the website and the release scripts), with no club yet until owner setup
assigns it. The website reads senders only from the database and never returns a
saved secret. Until installation completes, email codes can only be sent to the
nominated owner with a valid claim; every other address gets the same answer at
the same speed, because the owner's code is sent after the answer. The owner can
change or replace the account
after installation; a missing or failing account never falls back to development
capture. The optional development provider is restricted to explicit
development/test mode and loopback origins/databases.

Identity, approved membership, staff capability, event assignment and guest
entitlement are separate. Every private operation checks current trusted scope;
client roles, organization IDs and feature flags cannot grant authority. A linked
Google account cannot satisfy Google-only policy without a current Google
session. The saved login choice applies to staff, members and guests; email-code
endpoints and existing email sessions are rejected while Google only is selected.
Initial protected owner setup precedes this policy. The existing `staffAuthPolicy`
storage/API name is retained for compatibility; its choice is platform-wide.
Sensitive owner and integration changes require recent authentication. The owner
chooses one club-wide option in Settings → Sign-in options: every 12 hours (the
default), once a day, once a week or never. `getActor` and `scheduledActor` read
that saved choice with the sign-in policy on the server and carry it on the trusted
actor; `requireRecentActor` enforces it. A different browser, or a changed address
behind the trusted proxy, asks sooner, even with never; a change of version numbers
only (a browser or system update) does not.

The content automation layer exposes versioned REST and MCP through one operation
catalogue. Each transport defaults to disabled. Better Auth owns session-bound
connection keys and OAuth tokens; operations recheck current scope and call the
existing domain services. Draft content, uploads and metadata writes remain private.
Separately granted publication targets exact reviewed saved content or image batches
and reuses current authority, version checks and domain transactions. Settings that
lack a draft model use explicit operational grants and transaction-safe receipts. See the
[workflow architecture](automation-workflows.md) and
[API/MCP extension contract](automation.md).

## PostgreSQL and migrations

Application tables live in the private `club` schema. The web process uses a
restricted runtime role, separate from schema ownership and migration credentials.
Browsers never connect directly to the database. Authorization is enforced by the
backend; this project does not claim per-user database RLS coverage.

Services use parameterized queries, deliberate transactions and constraints for
scope, uniqueness and concurrency. Migrations are ordered, reviewed SQL applied
through the project's locked migration command. Do not rewrite migrations merely
to tidy their generated filenames: existing databases depend on that history.
Runtime feature toggles never install or drop tables.

Keep schema snapshots and the migration journal with their SQL. They are required
migration tooling artifacts, not disposable documentation. Generated SQL remains
subject to the 800-line authored-file limit.

### Database engines

`DATABASE_ENGINE` selects PostgreSQL (default) or MariaDB for one installation; it
is never switched at runtime. MariaDB keeps its own schema modules in
`db/mariadb/schema`, migrations in `db/mariadb/migrations` and runner in
`scripts/mariadb`.

Each build compiles for one engine. Shared services import the schema tree through
`@schema/*` and the engine module through `@engine`; `tsconfig.json` points both at
PostgreSQL and `db/mariadb/tsconfig.json` at MariaDB, and `next.config.ts`, Vitest,
Playwright and the jobs command select the matching configuration from
`DATABASE_ENGINE`. The engine modules
(`src/infrastructure/database/{postgresql,mariadb}/engine.ts`) export the same
names: the client, transaction types and the dialect helpers for what SQL spells
differently (returned rows, upserts, JSON reads, transaction locks, shared row
locks). Services above them are written once. The database facade refuses to start
when the configured engine differs from the build's. On MariaDB the runtime account
holds data privileges only, and guard triggers defined by the migrator protect the
same history that PostgreSQL protects with per-table revokes. See the
[portable hosting plan](portable-hosting.md) for conventions and status.

## Publication and files

CMS pages, shared parts and settings separate editable drafts from explicit
published snapshots. Expected versions prevent silent overwrites. Restoring a
revision creates a draft; it does not republish. Public readers project published
fields only, while private previews require current authorization and avoid shared
caching. Event pages reuse the CMS schema, renderer and revision services.

Images uploaded through the administration library default to public, with an
explicit Private option. Automation uploads remain private under their existing
write grant. Images are validated, normalized and stored outside the web root.
Publication checks ownership and public visibility.
Automation can publish 1–50 exact reviewed images through a separate grant,
confirmation and current metadata fingerprints in one authorized transaction.
Content publication never changes its dependencies' visibility automatically.
Retained references protect media used by earlier revisions. Storage metadata is
in PostgreSQL; actual file bytes are separate and must be included in recovery.

## Feature lifecycle

Built-in availability and event feature activation are server-enforced. Effective
availability also requires permissions, dependencies and any active provider
connection. Disabling preserves records and history while stopping new operations.
Re-enabling cannot silently replay old queued notifications or imports.

Copying a template or event creates editable configuration and content. It does
not copy participants, purchases, credentials or guest entitlements, and does not
automatically publish the result.

## Jobs and provider boundaries

The database holds bounded durable notification and scheduling work. The development
launcher and hosted supervisor periodically invoke the application's `jobs:run`
command. The standalone `start` command runs only the web server; an operator
using it outside the hosted supervisor must invoke jobs separately. On shared Node
hosting, cron calls the key-protected `/api/jobs` endpoint, which runs the same
bounded batch (`runScheduledJobs`) inside the web process. There is no Redis or
separate task platform. See [local development](local-development.md), the
[hosting contract](hosting.md) and [shared hosting](../guides/shared-hosting.md).

Workers recheck current scope and lifecycle, lease work, bound retries and preserve
failure state. External requests have time/size limits and constrained destinations.
Integration credentials remain server-only and encrypted with a separate key.
Provider notifications and purchase observations cannot by themselves establish
membership, payment or prize eligibility.

## Project constraints

TypeScript is strict. Boundaries use validation and narrow DTOs. Every authored
source, script, configuration, SQL migration, test and Markdown file has an
800-physical-line maximum. The checker excludes documented machine lockfiles,
Drizzle JSON metadata, marked generated types and generated/private directories;
its exceptions must not hide authored logic.

Use [testing](testing.md), [product UX rules](product-ux.md) and
[Contributing](../../CONTRIBUTING.md) for change practices. See the
[roadmap](roadmap.md) for current limits and planned work.
