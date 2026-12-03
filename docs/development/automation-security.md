# REST and MCP security boundaries

REST and MCP share the operation catalogue, server-side authorization and domain
services. This document maps their trust boundaries to required controls and
regressions. Review new operations against these boundaries and
`automation-coverage.json` before updating the contract receipt. The map does not
replace an independent security assessment.

## Trust boundaries

| Boundary            | Enforcement and regression                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Availability        | REST and MCP default to disabled; independent current server gates reject requests using existing credentials too; administrative changes require current permission, recent sign-in and expected version                                                                                                                                                                                                                                                                                                                                              |
| Connection issuance | Current integration-management permission, recent sign-in, fixed scopes, expiry and origin limits; raw Better Auth management routes blocked. An app that names itself becomes a connection only when a signed-in administrator approves it, and only for a recognised callback                                                                                                                                                                                                                                                                        |
| OAuth               | Official Better Auth provider; exact registered callback (any port for a callback on the person's own computer), one resource, mandatory S256 PKCE, signed consent, short-lived hashed tokens, rotating refresh, current consent checks and revocation; no Google-token passthrough. Client documents are fetched only from public HTTPS addresses, bounded and cached                                                                                                                                                                                 |
| Credential audience | Provider metadata binds each key to REST or MCP; OAuth is MCP-only. Wrong-integration credentials fail before domain operations; legacy keys retain REST only. C14 and B01 cover issuance, filtering and cross-use rejection.                                                                                                                                                                                                                                                                                                                          |
| Identity            | Library-managed API key or OAuth token bound to a genuine session; reload identity, membership, Google policy and current capabilities on requests. The holder must still be allowed to manage integrations on every use, and a grant acts only while the holder's role still backs it. Owners can see and revoke other people's keys and AI-app connections                                                                                                                                                                                           |
| Client abuse        | A public client id never counts against or locks its client: per-client limits and the per-client grant lock apply only after the caller is authenticated (signed-in holder, client secret, or a grant issued to a public client)                                                                                                                                                                                                                                                                                                                      |
| Browser/host        | Canonical Host/Origin checks, cross-site API denial and same-origin admin mutations. Only top-level GET navigation to OAuth authorization and its signed sign-in handoff may enter cross-site; route validation and human consent still apply. `/api/mcp` and the OAuth token, revocation and registration endpoints answer other origins because browser-based AI apps call them; they authenticate with bearer tokens or client credentials, ignore cookies and still require the installation's Host. Cookies alone do not authenticate automation. |
| Resource authority  | Shared domain services validate organization, event access, feature state and record ownership; input IDs never grant access                                                                                                                                                                                                                                                                                                                                                                                                                           |
| Draft writes        | Native private drafts and images remain separate from new opt-in operational/private-data grants; exact versions and atomic retry receipts guard direct requested actions                                                                                                                                                                                                                                                                                                                                                                              |
| Publication         | Separate publication grant, current identity/domain capability, strict `confirmed: true`, exact current saved revision/version and existing readiness/private-media checks; named target only, no automatic dependency publication; calendar audiences and notification rules retained                                                                                                                                                                                                                                                                 |
| Source fetching     | Explicit origin grants, HTTPS, all DNS answers checked, public IPv4 pinning, no redirects/proxies/cookies, robots policy, byte/time limits, no script execution                                                                                                                                                                                                                                                                                                                                                                                        |
| Image inputs        | Scoped PNG/JPEG/WebP uploads; bounded bytes/pixels, real decoding, one frame, reencoding and metadata stripping; private storage, actor-bound retries and current authorization after processing                                                                                                                                                                                                                                                                                                                                                       |
| Image outputs       | Separate private-pixel scope; bounded metadata-free inspection; saved-page previews use exact revisions, isolated local rendering, no scripts/network or browser credentials, and reauthorization before releasing pixels                                                                                                                                                                                                                                                                                                                              |
| Event preparation   | Existing event services and current scope; stable preparation IDs, private drafts, projected readiness; direct requested operations need new explicit grants; no copied participants or provider state                                                                                                                                                                                                                                                                                                                                                 |
| Responses           | Closed schemas validated before REST/MCP output; explicit form/event projections; no unexpected service fields or internal exception details                                                                                                                                                                                                                                                                                                                                                                                                           |
| MCP protocol        | Official SDK, stateless POSTs, one JSON-RPC message per bounded request, validated inputs and output schemas; authorization is separate from annotations                                                                                                                                                                                                                                                                                                                                                                                               |
| Tester              | Same-instance endpoints, bearer credentials in page memory, no cookie authority, redirects refused, text-only rendering, no external documentation scripts                                                                                                                                                                                                                                                                                                                                                                                             |
| Evolution           | Shared schemas/examples, input and output parity, resolved OpenAPI references, coverage and source fingerprints in `api:check`                                                                                                                                                                                                                                                                                                                                                                                                                         |

## Response and discovery invariants

- Translate unexpected dependency exceptions into generic protocol errors before
  they reach the MCP SDK. The regression injects a synthetic sensitive exception
  and verifies that neither the response nor logs contain it.
- Validate every operation's closed output schema before serialization. A newly
  added domain-service field must not silently become public API output. Unexpected
  fields fail closed; REST documentation and MCP structured output use that schema.
- Feature discovery returns only feature key, enabled state and version. It omits
  internal database row metadata. Capability summaries stay compact, with full
  schemas available through OpenAPI and tool discovery.
- Mark draft replacements with the MCP destructive hint. Annotations describe
  behavior to clients; service permissions and revision checks enforce authority.
- Publication tools must be treated as consequential writes. The client must act
  on an explicit user request and should require approval before calling them.
  The server enforces the delegated scope and exact saved state; a confirmation
  boolean supplied by a model is not evidence of a human instruction in another app.
- Reviewed media publication has a separate `media:publish` grant and accepts only
  1–50 distinct exact IDs with current metadata fingerprints and strict confirmation.
  The domain service locks current staff authority, checks organization ownership
  and validates all targets before committing visibility changes and audits in one
  transaction. Missing/stale targets fail the entire batch. Uploads, metadata saves
  and content publication cannot widen visibility. Public image URLs are retrievable
  without a published placement. Hiding/deletion and public metadata edits require
  separate media:manage or files:manage grants, exact fingerprints and retained-reference
  checks; deletion also requires recent authentication. An authoring preset or server
  upgrade cannot expand existing credentials.
- Ordered source outlines and same-origin image candidates remain untrusted HTML
  evidence. No CSS, JavaScript, screenshots or image bytes are fetched. Candidate
  URLs do not grant network access or prove reuse rights. Visual similarity requires
  client-obtained source visuals and comparison with native previews.
- Renewal changes must preserve authority: five-minute access tokens, rotating
  refresh tokens lasting up to seven days, and current originating-session,
  membership, consent, resource and revocation checks. No separate eight-hour
  consent age cutoff applies. Credential creation, first consent and expanded
  grants/resource require recent sign-in; repeated same or narrower consent uses
  a current valid owned session. Remembered consent covers unchanged
  actions/resource without forcing another prompt.
  Serialize consent changes and re-read the saved user/client grant before
  applying the recent-sign-in exemption, so another tab's narrowing is respected.
- The visible **Keep connected** choice defaults to selected and may be declined.
  Offering `offline_access` must never add application actions to a narrow request.
  AI-app reconnect prompts and publication-tool approval are not controlled by
  the server's token renewal policy.
- A human can select **Review all allowed actions** when a client requests fewer
  permissions. The same-origin, cookie-authenticated action verifies the provider's
  signed request, ownership and current registration version. It restarts provider
  authorization with the registered scopes and `prompt=consent`, retaining state,
  resource, callback and PKCE. It never mints tokens or silently expands consent.
  Approval still checks current permissions, sensitive-session policy and revision.
- Sensitive actions share a 12-hour maximum from the original sign-in. Current
  browser requests compare the library session's original browser and, only behind
  the configured trusted proxy, IP snapshot. Changed evidence requires identity
  confirmation; session refresh does not move the authentication timestamp.
  Remembered OAuth consent cannot bypass a detected browser/network change.
- A ten-second provider replay grace is restricted to the same refresh client,
  scopes and resource. It replays the issued response, not a broader grant.
  Refresh-only omitted resource defaults to the fixed MCP endpoint; explicit
  wrong/repeated resources and omitted resource at initial authorization/code
  exchange remain rejected. Token rotation, revocation and current authority
  are still enforced during grace.

## Regression coverage

`tests/critical/automation-boundary.test.ts` covers source/origin/robots restrictions.
`automation-contract.test.ts` covers output privacy, generic MCP failures, valid
examples/references and tester transport restrictions. Import/concurrency cases
run in `automation-import-cases.ts` against PostgreSQL.
`adversarial-content.test.ts` rejects forged identity/prototype fields across
every registered input and tests private/mixed DNS answers in all configurable
outbound adapters. B01 also attempts unregistered member, credential
and prototype-named tools and checks their safe denial responses.

`oauth-provider.test.ts` uses real Better Auth OTP/session and token APIs against
PostgreSQL for confidential/public PKCE clients, resource binding, token hashing,
refresh/replay handling, current Google/membership/session policy, revocation and
disabled-MCP refusal. `oauth-policy.test.ts` covers strict callbacks, metadata and
pending authorization bounds. `automation-media-boundary.test.ts`, the PostgreSQL
media cases and `automation-preview.test.ts` cover image limits, private bytes,
retry boundaries and renderer isolation. Event cases cover scoped operational receipts and
event-owned private media. These are focused regressions, not exhaustive proof.

`media.test.ts` also checks separate publication grants and confirmation, bounded
distinct batches, wrong organization/revoked grants, stale or unavailable targets,
atomic visibility changes, preserved metadata, unrelated private assets, concurrent
publication, lost-response reconciliation and suspended staff against PostgreSQL.

The provider suite's `oauth-renewal-cases.ts` covers remembered consent beyond
eight hours, a valid older staff session, new-permission reauthentication and a
concurrent narrowing between consent reads. B01 expires issued access, renews it,
retries renewal and reconnects using saved consent. It also checks sign-in recovery
when a consent page remains open past the recent-authentication window.
`oauth-consent-cases.ts` verifies deliberate scope expansion, preserved flow
bindings, stale/forged/cross-origin denial, real issued-token scope context and
two-hour browser-session continuity. `recent-authentication.test.ts` covers the
12-hour boundary, changed browser/trusted IP, spoofed forwarding and invalid dates.

`oauth-abuse-cases.ts` covers what the access audit found. Requests that only
name a client id are neither counted against the client nor able to hold its
lock, while the client's own requests are, for confidential and public clients.
A key or AI-app connection stops when its holder is no longer an owner or
administrator and loses owner-only actions when an owner becomes an
administrator. Only an owner lists another person's keys and connections;
revoking one also needs a recent sign-in, and neither shows a credential.
Revoking ends that access now, not for good: the holder can connect again while
their role allows it, so ending someone's access for good means changing their
role. Renewing after a demotion keeps to the new role and issues nothing
once the holder may no longer hold a connection, and only the request body
authenticates a client at the token endpoint (`oauth-renewal-guard-cases.ts`).
A sign-in that outlasts the provider's two-minute signed request continues at
the authorization endpoint inside the ten-minute pending-request window and
ends after it; codes keep their two minutes. `oauth-refusal-cases.ts` checks
that the server advertises only the code flow with S256, that the
provider's other endpoints are unreachable, that no code is issued without S256
PKCE or for a callback that is not exactly the registered one, and that using a
replaced refresh token again ends the whole connection.

`automation-website-cases.ts` checks copy retry receipts, exact revision/language
access, nested CustomCode rejection, current membership and private site settings.
`automation-calendar-cases.ts` checks stale versions, owning-calendar IDs, private
archive/restore and unchanged published snapshots. OAuth cases verify omitted
scope uses registered defaults, explicit subsets stay narrow, malformed scope is
rejected and existing registrations never gain new grants. B01 exercises the new
calendar operations through a selected OAuth grant and the actual MCP endpoint.

`automation-project-cases.ts` checks project read/write/publication scope separation,
exact saved versions and confirmation, unchanged public stories while drafts are
edited, named-target isolation, revoked membership and disabled Projects. Domain
project cases cover private cover media and publication readiness with PostgreSQL.

Publication regressions must cover missing grants, absent/false confirmation,
stale versions, revoked identity, private-media/readiness blockers, named-target
isolation and unchanged dependencies. Check calendar audiences/notifications and
form acceptance using domain fixtures, not real participant delivery. Existing
credentials must never acquire publication scopes merely from a resource upgrade.

B01 uses a real Better Auth OTP session, issued keys and a loopback OAuth client.
Its automation helpers exercise REST/MCP/stdio, current-session and capability revocation, scope denial,
Google-only policy, malformed/oversized requests, custom-code rejection, private
draft writes, output projections, separate enable/disable controls, private images,
page previews, event preparation/direct operational receipts, and the desktop/phone tester and
OAuth consent screen. Fixture changes stay in the dedicated browser database;
external Google and AI-provider callbacks require separate integration checks.

`browser-origin.test.ts` confines the OAuth navigation exception to the two exact
GET routes and rejects cross-site fetches, frames, preflight, token calls and other
API routes. B01 enters authorization by clicking a link on an intercepted synthetic
external-origin page and verifies both signed-out sign-in handoff and signed-in
consent before the token flow.

Before release, run `node scripts/pnpm.mjs audit --audit-level low`, the
affected regressions and full `verify` once for the completed slice. A dependency
audit reports known advisories at that time; it is not a source audit or proof of
absence of vulnerabilities. Keep environment-specific results in private local
reports or the relevant pull request, without credentials or participant data.
The [application security testing guide](security-testing.md) covers the wider
authentication, content, media, provider and hosting boundaries.

## Remaining limits

Public-host reverse-proxy configuration, live source fetching, provider-client
acceptance and operational abuse monitoring need real environment verification.
The network adapter deliberately does not support authenticated, IPv6-only or
JavaScript-rendered reference sites. Source attribution is not proof of reuse rights.
Source outlines are not rendered design measurements, and image metadata is not
an image download or proof of permission to reuse it.
Prompt injection is mitigated with limited tools and data boundaries, not by treating
sanitized source text as trustworthy instructions.

The server accepts scoped first-party API keys and Better Auth OAuth tokens.
OAuth discovery, client IDs made by an administrator, apps that name themselves
(below), consent, PKCE, refresh and revocation are implemented; acceptance by each
vendor's live service remains a separate hosted check. Client assertions
(`private_key_jwt`), permanent service accounts and unattended publication are
outside this contract.

## Apps that name themselves

Well-known AI apps do not ask an administrator for a client ID first: they
register themselves (RFC 7591) or present the `https://` address of a client
document (client ID metadata document). Both are open to anyone by design, so
neither is trusted for anything:

- **Nothing is stored for a stranger.** A registration is answered with a client
  ID that carries its own callbacks and name under the installation's signature
  (`app_identity.ts`); a forged or edited ID verifies as nobody. A client
  document is read from a public HTTPS address only (no private, loopback or
  link-local hosts, no redirects), at most 16 KB, and cached for a few minutes.
- **The callback decides, not the name.** A request is accepted only when its
  `redirect_uri` is one the app itself listed and is a recognised callback: a
  vendor address from `known_apps.ts`, matched exactly, or an `http://` address
  on the person's own computer. Anything else ends on the error page before
  sign-in, so a code can only ever reach a vendor's own endpoint or the
  person's own machine. A registration or document whose callbacks belong to
  two vendors is refused, and the review page names the app by the callback
  of the request in front of it, so its warning never names an app from an
  earlier request.
- **A person approves every time.** At authorization the external identity
  becomes the signed-in administrator's own connection (the same per-person
  record a hand-made client ID has). Consent is always shown for it:
  remembered consent is not reused and `prompt=none` returns
  `consent_required`. The first selection is read-only and leaves private
  records unticked, as it is for a hand-made connection whose request names
  no action it allows. The screen says the name is the app's own claim.
  Requests for one app that arrive together make one connection: creation
  holds a per-person lock, tried and retried outside the database.
- **Unapproved requests leave nothing behind.** A connection that is pending
  approval is hidden, does not count against the person's limit, is capped and
  is removed when the person declines.
- **A code works only for the app that asked.** At the token and revocation
  endpoints the external client ID is mapped through the grant (code, refresh
  or access token) back to the connection and must be the identity it was made
  for; a registered confidential app must also present its derived secret.
- **Everything else is unchanged.** The connection follows its holder's
  sign-in, role and staff permissions on every call, appears under Connected
  apps and in the owner's list, and is audited and revocable like any other.

`oauth-app-cases.ts`, `oauth-app-review-cases.ts` and
`oauth-app-identity.test.ts` cover the whole flow and each refusal: look-alike callbacks, edited or forged IDs, documents that name
another address or ask for a secret, a member without the permission, a
declined request, a code presented by another identity, and the pending cap.
`mcp-protocol.test.ts` covers the cross-origin answers, the 401 challenge and
the tool definitions; `browser-origin.test.ts` covers that only the protocol
paths answer other origins.
Current collection pagination adapts club-sized service lists rather than database
cursors. See [client limits](../guides/mcp-clients.md#current-boundaries).
