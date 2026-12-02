# Security testing

Assess the application with synthetic data on a loopback installation and the
dedicated `rotapress_test` database. Never point these checks at a live club.
Follow the [security policy](../../SECURITY.md) for private reporting and
[testing guide](testing.md) for local prerequisites.

Use the [OWASP API Security Top 10](https://owasp.org/API-Security/editions/2023/en/0x11-t10/)
as a review checklist, alongside the
[MCP security guidance](https://modelcontextprotocol.io/docs/2025-11-25/tutorials/security/security_best_practices)
and [Better Auth security reference](https://better-auth.com/docs/reference/security).
This is a repeatable review method, not certification or a guarantee that the
application cannot be exploited.

## Review the trust boundaries

Start with the route, operation and data inventories. Trace each private read and
write through current identity, membership, capability and resource ownership to
the database query and response projection. Include anonymous visitors, pending
and suspended members, limited staff, event guests, revoked sessions and scoped
automation connections. A legitimate owner's successful request is only the
positive control; repeat it with an unrelated identity and forged authority fields.

| Surface             | Required checks and existing regression locations                                                                                                                                                                                                 |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Setup and recovery  | Verified nominated identity, expiring one-use claim, replay/races, recent sign-in, per-identity attempt isolation; recovery links only to the recorded owner email with one answer for every address, nothing revoked without the opened link and a verified sign-in, claims issued by the scheduled task only: `membership.test.ts` (`recovery-link-cases.ts`), `recovery-link-endpoint.test.ts`, `hosting.test.ts`, `owner-endpoint-boundary.test.ts`, M10 |
| Authentication      | Better Auth route allowlist, real session lookup, current Google session policy, callback claims, origin checks, revocation, per-target sign-in limits and the owner's recent sign-in window: `auth_boundary.test.ts`, `google-auth.test.ts`, `recent-authentication.test.ts`, `visitor-limits.test.ts`, `shared-hosting-limits.test.ts`, B01 |
| Private API         | Server authorization on every path, organization/event/record scope, strict input, bounded bodies, no-store responses and generic internal errors: B01 `api-security-journey.ts`, owning domain tests                                             |
| REST and MCP        | Shared scopes/services, unknown-tool denial, closed outputs, session/key revocation, exact-target publication, explicit participant grants, current resource scope and connection-bound execution/export receipts; apps that name themselves only for recognised callbacks, approved by a person every time and leaving nothing behind when declined; cross-origin answers on the protocol paths only: C14 (`oauth-app-cases.ts`, `oauth-app-identity.test.ts`, `mcp-protocol.test.ts`) and B01 automation helpers |
| CMS and files       | Private revisions/previews/media, nested sanitization, validated media references, safe upload types, bounded decoding and storage paths: `cms.test.ts`, `media.test.ts`, `media_boundary.test.ts`, B02                                           |
| Custom HTML/JS      | Opaque frame origin, parent/cookie/storage isolation, top-navigation denial and blocked network probes in authenticated draft preview and public desktop/phone pages: B02 `custom-code-security.ts`                                               |
| Untrusted content   | Obfuscated XSS, forged authority/prototype keys, private/mixed DNS targets and spreadsheet formula prefixes: `adversarial-content.test.ts`                                                                                                        |
| Forms and events    | Current form version, private answers/exports, scoped guest records, idempotency, capacity and transaction races: C05-C11 tests; invisible spam checks (hidden field, fill time, proof of work, one plain refusal, counts-only logging): `form-submission-check.test.ts`, B02 |
| Outbound requests   | Approved origins, public DNS pinning, redirect refusal, no forwarded cookies/credentials, byte/time limits: `automation-boundary.test.ts`, calendar and webhook tests                                                                             |
| Provider input      | Signature, event/source/guest scope, deduplication and replay; notifications never confer entitlement: Luma, inbox and event tests                                                                                                                |
| Hosting and secrets | Restricted runtime database role, forward-only migrations, storage separation, protected environment variables and excluded build artifacts: C12 and the hosting rehearsal                                                                        |

Critical test filenames above are under `tests/critical`; B01/B02 helpers are
under `tests/browser`. Read [REST/MCP boundaries](automation-security.md) for its
specific review map and [hosting](hosting.md) for the isolated container rehearsal.
Publication checks must reject missing grants, absent/false confirmation, stale
saved targets and domain readiness/private-media blockers, while leaving unrelated
drafts and dependencies unchanged. Existing credentials must retain their grants.
Calendar audience and notification effects need domain checks; no real participant
delivery is necessary for these regressions.

For OAuth renewal, distinguish five-minute access expiry from a real need to sign
in again. Cover remembered same/narrower consent, recent authentication for first
or expanded grants, opting out of renewal, current-session revocation and the
ten-second same-client/scope/resource refresh retry grace. Grace must not widen
scope or accept a different resource. A request may omit the resource, which then
means only the fixed MCP resource; any other value must be refused at every step.

For the recent sign-in that sensitive changes need, prove on the server that each
owner choice (every 12 hours by default, once a day, once a week) is enforced at its
limit and one millisecond past it, that never still refuses a different browser and
invalid or future sign-in times, that nothing else (1, 720, strings, missing) can
become never or a longer window, and that only a recent owner can change it, with an
audit entry and no change on refusal. A change of version numbers only must not count
as a different browser; any other user-agent difference must, and the `X-Real-IP`
comparison stays limited to `ROTAPRESS_PROXY=trusted`. Regressions:
`recent-authentication.test.ts` and C02 in `member-experience.test.ts`.

For identity-protected sensitive actions, authenticate and verify the actor before
charging their attempt quota. Key that quota with trusted identity, never a
browser-supplied user ID or a shared installation bucket that unrelated callers
can exhaust. Test anonymous rejection, another actor's exhausted quota, and the
owner's independent allowance. Keep existing claim and domain authorization checks.
Public intake and authentication also need bounded requests and deployment-level
abuse controls; an application quota does not establish resistance to flooding.

## Rate limits without a trustworthy address

`ROTAPRESS_PROXY=trusted` (Docker behind Caddy) keys visitor limits by the
edge's `X-Real-IP`. With `none` (shared hosting, local development and the test
suites) the application cannot learn the visitor's address and ignores every
forwarding header a browser sends, including `X-Forwarded-For`, `X-Real-IP` and
`CF-Connecting-IP`. Every request then reaches Better Auth from one address, so
its per-address bucket would be one bucket for the whole club. Instead each
request is counted against the target it names, then against an
installation-wide cap ([visitor_limits.ts](../../src/core/auth/visitor_limits.ts),
[email_code_limits.ts](../../src/core/auth/email_code_limits.ts)). A full cap
refuses before a target bucket is written, and a refused target never counts
against the cap. Keys anyone can invent share one small bucket instead.

| Request                        | `trusted`: per edge address | `none`: per target, checked first            | `none`: whole installation |
| ------------------------------ | --------------------------- | -------------------------------------------- | -------------------------- |
| Send an email code             | 5 a minute                  | 5 a minute and 10 an hour per inbox          | 30 a minute                |
| Verify an email code           | 10 a minute                 | 10 a minute per inbox                        | 100 a minute               |
| Start Google sign-in           | 10 a minute                 | none (no target)                             | 60 a minute                |
| Google callback                | 20 a minute                 | none (random state)                          | 120 a minute               |
| Session read, sign-out         | 100 a minute                | none                                         | 600 a minute               |
| OAuth authorize, token, revoke | 30, 20, 30 a minute         | none: a client id is public (below)          | none                       |
| OAuth, authenticated client    | 30, 20, 30 a minute a client | 30, 20, 30 a minute a client                | none                       |
| OAuth, unregistered client ids | (per address, above)        | 30 a minute for all of them together         | none                       |
| OAuth protocol, all steps      | 120 a minute                | none                                         | none                       |
| Automation credential check    | 240 a minute                | none before verification (own key limits)    | none                       |

An inbox is the address trimmed and lowercased, without a `+tag`, and without
dots for Gmail, so aliases share one inbox's allowance. That key is only for
counting, never for sending, and buckets store an HMAC of it with a key derived
from the server secret. The limit counts the inbox a visitor entered whether or
not it has an account, and the refusal has one wording, so neither reveals an
account. Automation credentials are not counted before verification: a valid
one keeps its own key and connection limits, and a refused or expired one always
gets its 401 with the OAuth challenge that makes clients refresh.

An OAuth client id travels in every authorization link, so it is not a secret.
Nothing is counted, and no lock is taken, for a client because a request names
it; otherwise anyone could keep a real AI app from signing in or renewing its
access. A request counts against a client, and waits for that client's grant
lock, only once the caller is authenticated: the signed-in holder of the
connection at authorization; at the token and revocation endpoints the client
secret or, for a public client, an authorization code, refresh token or access
token this server issued to it. Each client has its own lock, so one app's
traffic never makes another wait. Requests that fail the check are answered by
the provider with no bucket and no lock. Without a trusted address Better Auth's
own buckets for these three paths are off, because they count callers before
they are authenticated and are shared by every AI app; the volume of anonymous
OAuth requests there is bounded only by the host.
[oauth-abuse-cases.ts](../../tests/critical/oauth-abuse-cases.ts) and
[shared-hosting-limits.test.ts](../../tests/critical/shared-hosting-limits.test.ts)
cover it.

Email codes have eight digits and allow three guesses each. Without a trusted
address the caps for the whole club bound guessing across accounts: at most
min(100, 3 × 30) = 90 guesses a minute, about a 0.13% chance a day of guessing
some account's code, against 1.44% for six-digit codes behind the former
shared bucket of 10 verifications a minute. One account allows at most 30 guesses
an hour. Someone who knows an address can still hold that one inbox at its
limit, and a flood spread over many inboxes fills a cap for as long as it lasts.

After a successful email sign-in the browser keeps a signed known-device cookie
(`rotapress_known_device`, HttpOnly, path `/api/auth`, 180 days) for that inbox.
It skips only the installation-wide email caps, so members can still sign in with
an email code from their usual browser during such a flood; their inbox limits
still apply, and it grants no access. Google sign-in has no such path: starting
it has one cap of 60 a minute for the whole club, with no target to count, so 61
requests a minute block Google sign-in for everyone, including staff who must use
Google, for as long as the flood lasts. New browsers, new members and Google
sign-in are the remaining cases for host- or CDN-level abuse protection.

The application limiter keeps its rows in Better Auth's `rate_limit` table, and
Better Auth deletes rows older than its longest rule window whenever one of its
windows resets. A rule that matches no request declares the longest application
window (one day, [limiter_retention.ts](../../src/core/auth/limiter_retention.ts)),
so hourly and daily application windows hold; the limiter refuses longer ones.

Other visitor limits keep one key in both modes: public form submissions (120 a
minute for the installation), anonymous calendar reads (240) and feeds (120),
Luma webhooks (120), refused cron calls (20), the setup link exchange (10), setup
link requests (60 for the installation, 5 per entered address), anonymous owner
recovery link requests (5 per entered address, then 60 for the installation under
a fixed key, checked first so a refused address never counts) and unsubscribe
links (20 per link). Someone who knows the owner email can use up the anonymous
recovery allowance, so a recent session of the recorded owner asks under its own
(5 requests a minute, 3 emails an hour and 10 a day per session). Starting,
following and finishing a recovery count per session and check a recent sign-in
first, so a session left on a lost device cannot block the owner's new one, and
it never sees the recovery. Opening a recovery link only moves it into a cookie
and looks nothing up. Signed-in requests are keyed by the trusted
user, key or connection and do not depend on the proxy. Regressions:
`visitor-limits.test.ts` (rules, trusted-mode keys, aliases, identical refusals,
the guessing bound, the known-device cookie), `automation-auth-limits.test.ts`
and `shared-hosting-limits.test.ts` (real Better Auth storage, routes, OAuth
clients, the cleanup and the application limiter on both engines).

## Spam checks on public forms

Public form responses and event registrations pass three invisible checks
before the service sees them
([SubmissionCheck.ts](../../src/features/forms/SubmissionCheck.ts)): an
off-screen field that must stay empty, a minimum of three seconds and at most two
hours since the challenge was issued, and a SHA-256 proof of work of 13 leading
zero bits. `GET /api/forms/check` issues a stateless challenge signed with a key
derived from `BETTER_AUTH_SECRET`; it names the form (or event) and one response
key. The unique response key per form makes each challenge single-use: sending
it again is the existing replay, which returns the original receipt or a
conflict. Every failed check answers 400 "Please try again." and only counts per
check are logged, at most once a minute. Test that a filled field, a fast or
expired challenge, a wrong or missing proof, a forged token and a challenge for
another response, form or event are refused identically, that a person's checked
response is accepted, and that replay is unchanged. These checks raise the cost
of bulk spam; they do not stop a targeted attacker and are not flood protection.

Trusting a header that the host's web server sets (LiteSpeed or Apache in front
of Passenger, or Cloudflare's `CF-Connecting-IP`) would restore per-visitor
limits, but only with evidence from that host: that the application cannot be
reached except through that server, that the server overwrites the header rather
than appending a browser's value, which header carries the visitor and not the
CDN, and that the CDN's addresses are the only peers allowed to set it. Until
then shared hosting stays on `none`.

## Run the checks

Scan all locked dependencies, including development tools:

```sh
node scripts/pnpm.mjs audit --audit-level low
node scripts/pnpm.mjs api:check
node scripts/pnpm.mjs test:critical tests/critical/owner-endpoint-boundary.test.ts tests/critical/adversarial-content.test.ts
```

Run the smallest affected test while fixing a finding. Retain a failing
reproduction, then verify the fix without removing or weakening the assertion.
Use real PostgreSQL when persistence, scope, races or transactions matter. Route
fixtures can test ordering, but cannot establish successful real authentication.

For a completed application slice, run once:

```sh
node scripts/pnpm.mjs verify
node scripts/pnpm.mjs doctor
```

`verify` includes strict types, lint, the API/MCP contract, critical tests, a
production build and both principal browser journeys. Preserve failure details
and rerun affected checks after a fix. Distinguish the initial failure from the
subsequent result in the assessment record.

Network attack fixtures inject DNS or transport responses. Browser exfiltration
probes use an intercepted `.invalid` hostname and synthetic markers, so a regression
cannot send private data to an external receiver. B01 signs in through real local
OTP delivery, then issues real session-bound API keys; it does not fabricate a
successful external Google or AI-provider callback.

## Inspect secrets and build artifacts

Check tracked and untracked candidate paths for environment files, private keys,
database dumps and local reports. Use `git ls-files --cached --others --exclude-standard`
to identify release candidates without traversing ignored private files. Include
historical Git objects when assessing information already committed. Scan
credential signatures without printing matched values, then triage
each candidate: synthetic negative fixtures can resemble credentials. Examine
logging/error sinks and provider adapters; pattern matching alone cannot establish
whether a value reaches a public response.

After the production build, check browser assets under `.next/static` for exact
configured server-secret values without logging those values. This complements
source review; it does not find every unknown or transformed secret. Keep scans,
reproductions and sensitive evidence in ignored local storage. Explicitly report
whether the scan covered the current tree, Git history, dependencies or images.

## Record the limits

A clean dependency audit means no known advisory was returned at that time.
Static searches are not complete taint analysis. Passing regressions only cover
their tested paths and do not prove absence of authorization or injection defects.

Separate local evidence from public-host TLS, reverse-proxy/IP trust, edge rate
limits, monitoring, real-provider callbacks and external AI-client acceptance.
Container/OS vulnerability scanning, load tests and an independent penetration test
are separate activities. Do not imply they occurred from an application test pass.

The parent application's CSP currently permits inline scripts. Sanitization and
the custom-code sandbox remain important boundaries; a nonce-based CSP would add
defense in depth but is not proof of an existing XSS exploit. AI source text remains
untrusted, even after sanitization. Grant minimal read/draft scopes and approved
source origins; add publication grants only for intended requests and keep client
approval enabled. The server cannot prove a human request from `confirmed: true`.
Remember that a client can receive
the private data its connection is explicitly allowed to read.

Record commit, changed files, severity/impact, reproduction, fix, exact commands,
outcomes and untested surfaces in a private local report or the relevant security
advisory. Follow the disclosure process in [SECURITY.md](../../SECURITY.md).
Public documentation should retain the method and regression map, not machine
credentials or a transcript of an assessment.
