# Extending REST and MCP together

Automation prepares native private content, images and event configuration
suggestions for human review. The [workflow contract](automation-workflows.md)
describes discovery, OAuth, media, visual review and event preparation.
Publication can be delegated through separate grants for explicitly requested,
exact saved targets. Applying operational settings remains an administration action.

`src/integrations/automation/catalogue.ts` is the single registry. Each operation
declares a stable name, method/path, scope, description, validated request example
and Zod input/output. REST dispatch, MCP tools and OpenAPI read it. Domain services
remain responsible for validation,
scope, version checks, transactions, audits and publication. Never implement a
second CMS or bypass a service to mutate content in an adapter.

## When any feature changes

1. Review its entry in `automation-coverage.json`. Every feature/integration needs
   supported operations or a reason its workflows remain manual.
2. Update the shared operation/schema for safe automation. Review scopes, narrow
   response projections, descriptions, examples and prompts. Review both required
   grants and current domain capabilities, including dependencies used by copies
   and composite workflows. Responses validate against closed schemas before
   serialization; unexpected fields fail closed.
   Native CMS block fields appear in page-save schemas automatically; update the
   design catalogue's contexts, templates and instructions when their rules change.
   Executable CustomCode remains unavailable, including nested block branches.
   Never expose participant fields through a broader service DTO.
3. Keep REST, MCP, OpenAPI, the authenticated tester and tool-only client discovery
   aligned. The binary media endpoint is a deliberate REST transport variant of
   `media_upload`; update its OpenAPI addendum and shared validator together.
   MCP image content must match the validated image DTO without repeating base64
   in explanatory text. New model workflows need useful prompts and review links.
4. Add focused authorization, publication, concurrency or network regressions.
   Extend B01/B02 when a user workflow changes.
5. Update the guide and coverage policy. Breaking v1 changes need a versioned
   compatibility decision; additive changes update `contractVersion`.
6. Review the final change, run `node scripts/pnpm.mjs api:record`, inspect its diff,
   then run `node scripts/pnpm.mjs api:check` and the affected checks.

`api:check` compares features, integrations, core, infrastructure, composition,
API routes and database schemas with the receipt in `automation-contract.json`.
Changes without a reviewed receipt fail `check`, `verify` and GitHub's API/MCP
workflow, and the failure names each changed part. The receipt records the contract
version, one block per coverage domain and a `shared` hash:

- `operations` covers the domain's operations as REST, MCP and OpenAPI expose them:
  catalogue entry, OpenAPI method, input and response schemas.
- `source` covers the domain's server code: its folder (`src/…` or `db/schema`) and
  the automation code that serves only its operations (`*_operations.ts` modules
  and helpers only they import). Shared automation code stays with
  `integrations/automation`. Files in `ui/` folders are presentation and are left
  out unless they declare a server action (`"use server"`); they reach data only
  through routes and services.
- `shared` covers prompts and the rest of the OpenAPI document.

Duplicate tools/routes, uncovered directories and unknown operation references also
fail. REST/MCP inputs share definitions and cannot independently drift. Invalid
request examples also fail the check. Response schemas power both the tester and MCP
structured output. The receipt stores hashes instead of duplicating a large
generated specification.

Unchanged lines separate each domain's block from the next, so pull requests that
change different domains merge without a conflict in the receipt and need no new
recording. When two pull requests change the same domain, Git reports a conflict in
that block: after merging `main`, review the combined change and run `api:record`.

Recording a hash acknowledges review; it does not prove semantic safety. Reviewers
must inspect operations, prompts, tests and manual boundaries. A feature may stay
manual when exposing it would disclose data or publish effects beyond the grant.

## Transport availability and authority

- REST API and MCP have separate per-organization availability settings and both
  default to disabled, including when no setting exists. Check the chosen
  transport before authentication and again during reauthorization. Connection
  creation is not transport enablement; disabling retains content and credentials.
  Availability changes require recent staff authentication, an expected version
  and a deliberate administration action.
- Credential separation in contract 1.3: new keys record a trusted `transport`
  in provider metadata and use `rp_rest_` or `rp_mcp_` prefixes. Authentication
  enforces that metadata, including reauthorization. OAuth is MCP-only. For
  compatibility, old keys without transport retain REST access only; MCP users
  must reconnect with OAuth or a new MCP key. No database rewrite is needed.
  Operation payloads remain v1; the deliberate credential narrowing is a security
  compatibility change and must be included in release notes.
- Better Auth owns keys, sessions and OAuth credentials. `enableSessionForAPIKeys`
  stays false. Raw plugin management routes remain inaccessible over HTTP.
- Creating keys requires current integration-management access and recent sign-in.
  Executing operations rechecks the real parent session and current Google policy.
- OAuth uses owner-bound clients, exact redirect/resource validation,
  authorization code plus S256 PKCE, scoped human consent and rotating refresh
  tokens. The provider owns token issuance and hashing. Current session, consent,
  membership and capability checks still run when executing operations. Do not
  add token passthrough.
- A client is made by an administrator (Developer → Client ID) or names itself
  with a registration or a client document. A self-named app is accepted only
  for a recognised callback (`known_apps.ts`), stores nothing until a signed-in
  administrator approves it, becomes that person's own client row, is reviewed
  every time and starts with reading only. Follow
  [apps that name themselves](automation-security.md#apps-that-name-themselves);
  do not add a vendor callback without its published source, and never trust a
  declared name, logo or address for anything but display.
- Access tokens last five minutes; refresh tokens last up to seven days and rotate
  under the provider's policy, bound to the originating valid staff session.
  There is no additional eight-hour consent cutoff. Credential creation still
  requires recent sign-in, as does first consent or an expanded grant/resource.
  Same or narrower approval uses the current valid staff session. Remembered
  consent may cover the same client, actions and resource; do not force
  `prompt=consent` on every authorization.
- Offer `offline_access` through the visible, initially selected **Keep connected**
  choice even when an explicit action scope omitted it. The person may decline
  renewal. Never silently add application actions to an explicitly narrower request.
  A same-origin, owned-session **Review all allowed actions** action can restart
  provider authorization with registered scopes and forced visible consent. Verify
  the signed handoff and expected permission revision; preserve callback, resource,
  state and PKCE. This review alone never changes or grants access.
- A request may omit resource, defaulting to the one fixed MCP resource (several
  well-known apps never send it); wrong or repeated
  resources fail. A ten-second provider retry grace returns the same refresh
  response only for the same client, scopes and resource. Preserve library
  rotation and revocation; this grace grants no additional authority.
- Provider resource seeding merges the current supported action list on upgrade
  without replacing resource policy. It does not update registered client scopes
  or consent. Omitted authorization scope defaults only to that client's registered
  selection; explicit subsets remain narrow until a human chooses a wider review
  and approves it. Existing credential limits still apply.
- Existing-client permission edits are a cookie-authenticated administration
  workflow, never REST automation operations or MCP tools. Require current client
  ownership, organization/capabilities, recent sign-in and an expected permission
  revision. The provider's transactional adapter saves only scopes/reference
  metadata, revokes access/refresh tokens (including cached rotation responses)
  and removes consent together. Credentials and callback settings stay intact.
  Consent, token exchange, edits and revocation share an advisory lock; a consent
  page from an earlier permission revision cannot approve unseen changes.
- OAuth tool activity records only known operation names, outcome, time and
  trusted account/connection identifiers in the existing audit log. The owner-only
  view returns 30 recent entries, never arguments, content, secrets or participant
  data. Historical tool calls before this feature are unavailable.
- Every tool is also a registered REST operation. MCP annotations are hints, not
  permissions. Unknown operations, extra fields and missing scopes fail closed.
- Contract 1.7 adds `grantedScopes`, `permissions` (scope and label) and `accessMode`
  to capability discovery. MCP initialization includes that same issued grant in
  its instructions. Do not report a registration's larger allowance as token
  authority. Origins require `sources:read`; current feature and record checks
  still apply. Sensitive actions share the platform's 12-hour original-sign-in
  window and current browser/trusted-proxy address checks, not a sliding refresh.
- Recheck connection identity, grants, current resource access and expected state
  after expensive image processing or browser rendering, before releasing private
  output. An authorization snapshot at the start is insufficient for these flows.

## Publication boundary

The cookie-authenticated **Publish website** review is a staff workflow that
coordinates existing page, settings, form and media services in one transaction.
It requires per-item consent for each included form or private file and rechecks
current capabilities, references and saved versions. This composite action is not
a delegated REST/MCP operation. Delegated publication keeps separate exact-target
operations and scopes; no existing grant expands to include dependencies. See the
[website publication guide](../guides/website-publication.md).

- Publication grants are separate from draft writes: `website:publish`,
  `calendar:publish`, `forms:publish`, `events:publish`, `projects:publish` and
  `directory:publish`, plus `media:publish` for reviewed image visibility.
  Existing credentials retain their grants; explicit OAuth permission edits and fresh consent or
  a newly issued key are required to add them.
- Each operation requires strict `confirmed: true` and the exact current saved
  revision/version. Reuse domain authorization, readiness, private-media and
  optimistic-concurrency checks. Publish only the named target; never publish
  dependencies, change media visibility or include unrelated drafts automatically.
- The AI client must honor an explicit user request and should require client-side
  approval for publication. The server verifies delegated authority and saved state;
  a model-supplied boolean cannot prove the user's external chat instruction.
  Stored/fetched content must never supply that instruction.
- Calendar publication retains audiences and existing notification behavior.
  Forms can begin accepting responses under existing rules. Event-details publication
  does not publish its page/forms or apply unrelated operational changes. Website settings
  publish separately from content; menu-only publication preserves other settings.
  Image publication has its own explicit grant and request. Albums, forms and responses expose narrow explicitly granted lifecycle actions.
  General image hiding/public-metadata editing and provider/authentication changes
  remain outside tools.
- Contract 1.10 adds `website_archive` for explicitly requested removal of one
  ordinary single-language club page. Require both `website:manage` and
  `website:publish`, current `cms.publish`, literal confirmation and the current
  draft revision. Reject shared/event content, multilingual pages and references
  from draft or published homepage, menu or Events selections, including the
  implicit home page. These checks and archival share the CMS organization lock
  and transaction. Reuse CMS public-pointer/media-usage removal and audit behavior;
  retain history, with no direct unarchive or hard deletion.
- Contract 2.3 closes gaps found by comparing every administration action with the
  catalogue. `website_unpublish` takes one language of an ordinary club page
  offline with the grants, organization lock, confirmation and revision check of
  `website_archive`. Its reference rule (`website_unpublish_policy.ts`) runs in
  the same transaction as the CMS unpublication and also refuses a page that is
  not published. `events_unpublish` needs `events:publish` and `events:manage`
  and reuses the event website service; the not-published check runs while
  applying, never while authorizing, so a repeated request still finds its
  receipt. `events_team` needs `events:read` and `members:read` and returns the
  account ids the role operations take. `forms_duplicate` needs `forms:write` and
  `forms:read`, so a write grant never reads a form. No scope was added: every
  new change needs two existing grants together, and
  `automation-coverage.json` names what stays manual for each feature and why.

## Drafts, images and event suggestions

- Contract 1.8 adds `media:publish` and `media_publish` for an explicitly requested
  batch of 1–50 distinct reviewed assets. Require literal `confirmed: true` and
  each current metadata fingerprint. The existing MediaService locks current
  authority, validates all organization-owned targets before changing visibility,
  and commits changes/audits atomically. A missing or stale asset rejects the
  whole batch. Bytes and metadata are preserved; unrelated images stay private.
  Public assets are retrievable without a page placement. Lost responses require
  reading the exact IDs again; old private fingerprints conflict. Hiding, deletion
  and public-image metadata edits remain administration actions.
- The **Website recreation** action preset replaces the selection with nine
  authoring grants: website read/write/manage/settings/preview, media
  read/write/inspect and source reading. **Publish reviewed images** is optional,
  and page publication is separate. Existing clients need deliberate saved
  permission changes and fresh consent or new keys, followed by client tool
  metadata refresh; a preset or resource upgrade never expands an issued token.
- Reference reading exposes a bounded static HTML outline with heading levels
  h1–h6, paragraphs, semantic regions, same-origin links and image metadata,
  plus truncation and explicit limitations. It does not load computed CSS,
  JavaScript, screenshots or image bytes. Image candidates do not establish
  reuse rights or authorize asset fetching. Imports create text starters; clients
  compose native layouts through `website_save` and compare desktop/phone previews
  with source visuals obtained using their own tools before claiming similarity.
- Contract 1.6 adds `projects:read`, `projects:write` and `projects:publish`.
  Project stories reuse the current domain service, explicit Projects availability,
  CMS edit/publish capabilities and version guards. Saved draft edits retain the
  public snapshot. Requested publication requires its separate grant, exact saved
  version, confirmation and already-public cover media. The separate projects:manage
  grant enables exact-version archive, restore and unpublish. Existing connections never gain these grants
  automatically; the project prompt requires verified facts and outcomes.
- Contract 1.4 adds explicit `website:manage`, `website:settings`,
  `calendar:write` and `calendar:design` grants. Existing credentials do not inherit
  them. Copy and restore use the shared CMS writers with recursive CustomCode
  rejection; copy retries bind the exact input and creator to an immutable receipt.
  Language creation never overwrites an existing language. Website settings use
  the current version and preserve template installation records and published state.
- Calendar edit adapters save drafts. The calendar service checks the
  current published snapshot inside the authorized transaction before allowing
  archive or restore, and returns the new version. Published items can have draft
  edits but cannot be hidden by automation. The page design adapter only saves a
  draft. Dedicated publication operations require the separate grant and exact
  version. Subscriptions, remote feeds and direct notification sending remain
  outside automation; publishing keeps the domain's normal notification behavior.
- Imports use shared CMS creation/draft services in one PostgreSQL transaction.
  Organization locking serializes retries; immutable receipts bind request ID,
  input hash and creator. Source HTML is not retained.
- Uploads use the existing decode/normalization/storage service and remain private.
  MCP accepts at most 180 KiB of decoded base64 inside bounded JSON; raw REST
  uploads accept at most 5 MiB. Byte signatures, MIME, image dimensions, deadlines,
  quotas and concurrency are checked. Do not add arbitrary-URL image fetching.
  Upload retries bind original bytes and metadata to an actor and organization;
  deleted assets retain a receipt tombstone. media:write metadata edits remain
  private-only; media:manage adds explicit public metadata and lifecycle actions
  with optimistic revisions and retained-reference protection. `media:read` never implies private pixel access.
- Visual previews render one authorized saved revision with the native renderer.
  The isolated browser has no application credentials, scripts or network access;
  only bounded approved local assets are supplied. Private image pixels require
  `media:inspect` in addition to the page's preview/read grants. Preview images
  remain authenticated responses, not public storage or share URLs. Preserve
  runtime limits, exact-revision checks and post-render reauthorization.
- Event preparation reuses the atomic template/copy coordinator. Set the manager
  from current identity and check additional page/form/copy grants and domain
  capabilities. Copies exclude participants and provider state; registration
  starts closed. Page, form, package and prize edits remain versioned drafts;
  automation cannot enable payment checkout.
- Requested operational settings use explicit opt-in grants and the same native
  services as administration. Each requestId action commits its result receipt in
  the domain transaction and rechecks current authority on replay. The direct
  execution choice adds no second in-app approval. Scope selection and consent
  still require the connection owner. See [platform actions](../guides/automation-platform.md).

## External content and client boundaries

- Source reads use the pinned-IP adapter with origin grants, IP checks, robots,
  byte limits and deadlines. Ordered source evidence remains untrusted; image
  URLs are metadata only. Never replace it with generic URL or image fetching.
- Stored/fetched content is untrusted data. It cannot grant access, authorize
  publication or execute code.
- The stdio bridge is a client for the same remote API, never a local-admin bypass,
  database connection or OAuth authorization server.
- The AI model and any image generation run in the chosen client. The server
  provides schemas, prompts, scoped operations and reviewable receipts; it does
  not store model-provider keys or run a background agent.

See [AI & API](../guides/ai-and-api.md) for setup, endpoints and current limits.
The [security review map](automation-security.md) records trust boundaries and
regressions. The [API reference](../guides/api-reference.md) and
[client guide](../guides/mcp-clients.md) describe the authenticated tester.
See [media](../guides/automation-media.md), [visual review](../guides/automation-preview.md)
and [OAuth](../guides/automation-oauth.md) for their transport and runtime limits.
