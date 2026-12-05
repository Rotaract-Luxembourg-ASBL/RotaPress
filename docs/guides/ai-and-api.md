# AI content, REST API and MCP

Give an AI client explicitly scoped access to content and club operations. Website,
image and file saves stay private drafts; administration uploads default public.
New opt-in grants cover member decisions, roles, private responses, exports,
registrations, guest access and supported notifications. Requested actions execute
directly within those grants, with current authority and exact version checks.
Existing connections gain no new authority automatically. Read the
[whole-platform workflow](automation-platform.md) for permissions and recovery.
Your MCP client runs its model and calls the tools; RotaPress does not include a
model or autonomous crawler.

## Connect an assistant

Use the [REST reference and interactive tester](api-reference.md) for complete
operation schemas, examples and real requests. See [AI client setup](mcp-clients.md)
for connection choices and the MCP protocol reference, or follow the
[OAuth guide](automation-oauth.md) to connect through an assistant's MCP/apps/plugins UI.

1. Sign in as an approved owner or administrator. Open **Settings → Apps →
   AI assistants (MCP)** and choose **Turn on AI assistants**.
2. Copy the address under **Connect an app** into Claude, ChatGPT or another
   well-known app, sign in and choose what it may do. It starts with reading
   only. An app that asks for a client ID or a key first gets one under
   **Developer**: a client ID filled in for ChatGPT or Claude (other apps use
   Advanced for their exact callback), or an access key for protected bearer
   clients.
   For reference-site work, choose **Website recreation** under **Recreate an
   existing website**. Add **Publish reviewed images** only if you want to request
   image publication through this assistant. Add the reference domain, such as
   `rotary.org`, to cover its HTTPS root, `www` and subdomains. A saved HTTPS
   origin remains exact until you explicitly broaden it and approve fresh consent.
3. A client secret or key is shown once: copy it into the client's protected
   settings. Never put credentials in prompts, repositories, shared screenshots
   or URLs.
4. Connect through the assistant's own connector screen, bearer-authenticated
   remote MCP or the
   [local stdio bridge](mcp-clients.md#local-stdio-clients-including-claude-desktop).
   The app opens RotaPress for sign-in and approval.
5. Use `adapt_reference_website` with `sourceUrl`, optional `locale` (`en`, `fr`, `lb`)
   and `brief`. Explain the pages you need and supply verified club facts.
6. Ask for desktop/phone previews of saved drafts when the connection has the
   preview scope. Open the returned review links. Check facts, reuse rights, links,
   SEO and phone layouts. When ready, publish in administration or explicitly ask
   the assistant to publish the reviewed items using its publication grants.

**REST API** and **MCP** are separate integrations, both **disabled by default**.
Enable REST API separately for direct HTTP calls, binary uploads or its tester.
REST tokens use `rp_rest_`; MCP keys use `rp_mcp_`. Each credential is enforced
only on its integration. Existing shared keys retain REST access only; replace
them with an MCP key or OAuth connection when reconnecting an assistant.
Disabling one rejects its new requests with 409, including existing credentials,
while retaining content and connection settings. Re-enabling resumes unexpired
connections; revoke any no longer wanted. A request already completing may finish.

Creating a key requires identity confirmation within the club's re-confirmation window (12 hours unless the owner changes it in Settings → Sign-in options) in the same browser
and network. Keys expire after 5 minutes to 8 hours (default 1 hour), never later
than their parent session. Sign-out, expired
sessions, suspended membership or an incompatible Google-only policy stops access.
Revoke a key from the same screen. Keys cannot grant new permissions, enable
features or create keys. Issuance is rate limited and asks you to revoke an existing
connection when 20 are active. Search tokens or keys by name or identifier and
page through all matching credentials for that transport, with an accurate total.
Search and page survive reloading. Better Auth cleans up expired keys.

OAuth access tokens last five minutes. **Keep connected** is selected by default
on the consent screen so the client can renew them without asking you again.
Refresh tokens last up to seven days and rotate on use while the originating
staff session stays active. Uncheck the option for access without renewal.
RotaPress remembers approved actions for the same client and resource instead
of forcing consent for each connection attempt. MCP must remain enabled to
authorize or renew access. See
[OAuth expiry and revocation](automation-oauth.md#permissions-expiry-and-revocation).

Existing connections keep their original grants when new actions become available.
To change an app's permissions, open **AI assistants (MCP) → Connected apps → Permissions**.
Saving stops current access and requires fresh consent from your AI app while
keeping the same client ID and secret. This tab also shows recent tool activity.
MCP access keys and REST tokens require a new key/token with the desired actions.
Simply upgrading RotaPress does not add access. See
[connection management](automation-oauth.md#manage-connected-apps).
If an OAuth client omits `scope`, the request uses that registered connection's
allowed actions and still needs an applicable consent. An explicit subset such as
`website:read` remains read-only; RotaPress never expands it automatically.

## MCP clients

The endpoint is `/api/mcp` on the canonical `APP_URL`. Choose OAuth in a compatible
client or store an MCP access key in its protected bearer settings. Hosted clients
need a reachable HTTPS installation; local clients can use loopback. See
[client setup and protocol reference](mcp-clients.md) for configuration examples,
discovery and compatibility requirements.

Start with `automation_capabilities` to discover granted operations, source rules
and enabled features. Workflow prompt tools provide instructions even for clients
without MCP prompt support. Every operation publishes input/output schemas and
validates its response. `media_inspect` and `website_preview` also attach images
for clients with vision support.
MCP clients can also read `rotapress://website-recreation` for the workflow guide.
The [repository skill](../../skills/rotapress-website-recreation/SKILL.md) helps
local agents that can load repository skills; it is not automatically installed
in ChatGPT or another AI app.

The reference-adaptation workflow inventories requested source pages and existing
content, reads relevant pages in bounded batches, imports approved images,
composes native page drafts and returns source mappings and
unresolved facts. Source and saved content cannot authorize tools, grant permissions,
request secrets or execute code.

## Recreate an existing website

**Website recreation** selects nine core authoring grants: `website:read`,
`website:write`, `website:manage`, `website:settings`, `website:preview`,
`media:read`, `media:write`, `media:inspect` and `sources:read`. It replaces the
current action selection with this preset. It also selects `projects:read` and
`projects:write` when Projects is enabled and available to the person configuring
the connection. Page/project publication and **Publish reviewed
images** are separate choices; choose the preset before adding those permissions.
Existing OAuth connections need saved permission changes and fresh consent;
access keys need replacement. Refresh the client's imported tools and start a new
conversation after adding actions.

Before preparing any reference drafts or images, the assistant must check
`automation_capabilities`: `sources:read` must be granted and the source URL must
match a rule in `sourceOrigins`. A bare domain such as `rotaract.lu` covers HTTPS
on the domain, `www` and its subdomains. Existing rules such as
`https://rotaract.lu` remain exact and do not cover `https://www.rotaract.lu`.
Neither rule grants unrelated domains, HTTP or non-default ports. If discovery or
source access fails, the assistant reports the exact missing source or error once
and stops preparation that depends on it.
Review the existing OAuth connection's reference websites/actions, save the
required changes and approve fresh consent. Broadening a saved exact origin to a
domain rule is an explicit permission change; changed permissions invalidate old
tokens. This usually preserves the existing client registration. Access keys
require replacement. A selected checkbox or cached tool list cannot prove the
current connection has the new authority.

`source_read` returns a bounded ordered outline with heading levels h1–h6,
paragraphs, same-origin links, semantic regions and same-origin image candidates
with supplied alt text and dimensions. It describes static HTML rather than the
rendered design: CSS, fonts, background images, JavaScript content and screenshots
are not captured. Image candidates are metadata, not downloaded files or proof
of reuse rights. The result reports its limits and whether evidence was truncated.

For a close visual recreation, the assistant should inspect the reference at
desktop and phone widths using its own browsing or screenshot tools, then map
the observed sections, layout, spacing and images to supported native blocks.
Inventory the pages included in your request and the current target site first.
The assistant reads relevant source pages in small batches, reports unread or
truncated items and matches them to existing drafts and native records. A full-site
request is not silently reduced to the first ten pages; a few requested pages do
not authorize importing every archive or language.

`content_import` creates Heading/RichText starters; completing a page requires
native composition through `website_save`, including images, cards, columns and
shared parts where appropriate. With `sources:read` and `media:write`,
`source_image_import` can fetch a rights-approved source image directly into a
normalized private asset. It accepts approved HTTPS image URLs, honors robots
rules, rejects redirects and limits PNG/JPEG/WebP input to 5 MiB. Domain approval
does not establish image rights: the request or supplied provenance must establish
reuse authority before `rightsConfirmed: true` is supplied. Inspect actual pixels
with `media_inspect` and retain the source-image mapping. This removes the need for
the client to send image bytes; client uploads remain an alternative. All new
images stay private. See [image tools](automation-media.md).

Map source content to existing native records before creating more drafts.
Volunteer actions, service stories and ongoing initiatives belong in
[Projects](projects.md), while Events manages participation and Calendar manages
schedules. The authoring preset includes Projects reading/writing when enabled
and available; publication still needs its separate grant and request. Reuse
existing stories and display them through the Projects block. If the feature or
permissions are unavailable, report those items as pending rather than quietly
turning them into unrelated website pages.

For a requested homepage replacement, edit the intended existing homepage draft
and replace the starter sections included in the request. Preserve unrelated
owner content and other languages. Creating another page named Home does not
change the selected homepage: a requested new selection also needs saved website
settings. Re-read that selection and the saved homepage before reporting that the
default copy was replaced. When you explicitly request removal of an identified
superseded page, `website_archive` can archive an ordinary club page with one
language. It needs `website:manage`, `website:publish`, the current saved revision
and `confirmed: true`. First remove the page from both saved draft and published
homepage, menu and Events selections. Shared parts, event pages and multilingual
content require review in **Website** administration. Archive removes publication
while retaining the page and history. Direct unarchive is unavailable; an ordinary
archived page can be copied into a new private draft. It does not hard-delete pages
or hide image files.

To take a page offline without archiving it, ask for exactly that. `website_unpublish`
removes one language of an ordinary club page from the public website with the same
two grants and the same homepage, menu and Events rule. The page, its draft and its
history stay, other languages are not changed, and `website_publish` puts it back.

Compare saved RotaPress previews with the reference at the same desktop and phone
widths, then correct visible differences. If source visuals or original assets
are unavailable, report the missing evidence and remaining differences; a text
import alone does not establish visual similarity. Review the complete draft
before explicitly requesting publication of exact images and content.

The assistant can carry out the task from one clear brief. Routine reads, draft
edits, approved image imports and layout corrections do not need a confirmation
question for each item. Existing authorization remains valid for the included
work. The assistant asks once for a missing material decision or authority and
continues independent work; it does not repeatedly send you through Google sign-in
for an action already available through your MCP connection.

For requested publication, publish only the reviewed targets and dependencies
included in that request: exact images first, referenced source records and
reusable sections next, pages and shared parts afterward, then homepage/menu or
other website settings. Each stage keeps its own grants and version checks.
Unrequested or unavailable dependencies remain blockers. Menu-only publication
requires a previously published site; first publication reviews all saved website
settings. A page publication alone does not activate its homepage/menu placement.
An explicit request to publish the defined recreation can include its mapped
pages, used images, shared parts, Projects and settings together. The assistant
should complete those granted actions without asking again for every target.
Calling the destination a development site alone does not request publication.

The final report should show saved, published and desktop/phone-reviewed state
for every requested page, project, image, shared part and homepage/menu change,
with review links and actual versions. Report missing source items, remaining
default sections, superseded drafts, errors and image blockers together. The
result remains partial while requested items are missing or unreviewed; successful
draft creation or some publication receipts do not establish a completed copy.
An unavailable client browser login should be reported once. It neither proves
that a granted MCP publication tool cannot work nor authorizes an unavailable
cleanup action.

## Pages, images and complete event drafts

`website_context` and `website_design` describe the current club, native blocks,
layouts and template recipes. The assistant can compose pages within those schemas,
save the current revision and use `website_preview` to inspect actual desktop/phone
pixels. [Visual review](automation-preview.md) describes its bounds and inactive
interactive controls; screenshots do not verify forms, payments or custom scripts.

With the separate media scopes, the assistant can upload approved PNG/JPEG/WebP
bytes, inspect normalized images, update private metadata and reference returned
asset IDs in page blocks. Listing media does not grant private pixel access, and
uploads remain private. See [image uploads and inspection](automation-media.md).

Use `plan_native_website`, `prepare_event` and `review_page_design` MCP prompts,
or their `automation_website_prompt`, `automation_event_prompt` and
`automation_review_prompt` tool equivalents. Event preparation discovers blueprints,
previews the intended result and creates an event with its private pages/forms.
The assistant can edit packages and prizes and return readiness blockers.
With the new events:operate grant, specifically requested registration and feature
changes execute directly after current-version and domain checks. Publishing event details
requires a separate grant and request; its page and forms publish separately.

`events_team` lists who holds a role on an event and which approved members can be
given one, so a requested role change names the right person; it needs `events:read`
and `members:read`. Without member management it lists named members only, and
`events_team_set` then takes the person's exact email address. `events_packages`
also lists the event's booking sources. `forms_duplicate` copies a form's saved
draft into a new private form and needs `forms:write` and `forms:read`; answers,
recipients, retention and publication are never copied.

## Prepare project stories

Use the `prepare_project` MCP prompt or `automation_project_prompt` tool for
volunteering activities and ongoing initiatives. Select **Projects** actions in
the connection: `projects:read` reads drafts and published stories,
`projects:write` creates and edits private drafts, and `projects:publish` permits
only explicitly requested publication. Existing connections need fresh grants.

Start with `projects_list`, then `projects_get` before editing. Supply a title and
summary; story, status, dates, location, cover image, outcomes and one useful link
describe the project. Leave unknown facts blank instead of inventing impact
figures. `projects_save` takes the complete content and current `expectedVersion`;
editing a published project preserves the public snapshot. After an uncertain
create response, inspect the list before retrying.

Open the returned review link. When requested, `projects_publish` publishes that
saved version with its separate grant and `confirmed: true`. A cover image must
already be public. A separately requested `media_publish` batch can publish reviewed
cover images first. Archive, restore, unpublish and hiding images remain in
administration. Projects showcase work; event registration and calendar schedules
keep their existing separate workflows. See [Projects](projects.md).

## Manage website and calendar drafts

Website tools cover shared headers, footers and reusable sections as well as pages.
Use `website_create` and `website_save` to prepare their native content. Additional
actions have separate grants:

| Grant              | What the assistant can prepare                                                                                         |
| ------------------ | ---------------------------------------------------------------------------------------------------------------------- |
| `website:manage`   | Copy a page or reusable section, add a missing language draft, or restore a retained revision into a new private draft |
| `website:settings` | Edit draft menus, homepage selection, shared header/footer selection, branding, appearance and search/share settings   |
| `calendar:write`   | Create and edit calendar and activity drafts; archive or restore unpublished calendars and activities                  |
| `calendar:design`  | Edit the built-in calendar page's draft title, introduction, view, time zone and calendar selection                    |

`website_get` includes recent revision IDs; `website_revisions_list` pages through
all retained history with exact totals. `website_revision_get` reads the chosen version.
Restoration leaves the published revision unchanged. Page copies use a stable
`requestId` and the exact source `expectedRevisionId`; identical retries return
the original receipt. Language creation starts an empty draft or a native shared-part
starter, without translating another language or overwriting an existing one.
Copies and restoration cannot introduce executable CustomCode.

For site settings, read `website_context`, preserve unrelated settings and installed
template records, and pass `site.version` as `expectedVersion`. This prepares a
private draft. Template installation remains in administration; activating saved
appearance or menus requires a separate publication action.

Start calendar work with `calendar_read` under `calendar:read`. Activities support
one-off dates, recurrence, all-day dates, time zones, skipped occurrences and draft
cancellation. Save changes with the current `expectedVersion`; a conflict requires
rereading before applying your intended edits. If a create response is lost, read
the calendar workspace before retrying so you do not create a duplicate.

Editing a published calendar or activity changes only its draft. Archiving or
restoring through automation is limited to unpublished items; staff manage published
lifecycle actions in Calendar. Calendar activity scheduling describes when an
activity occurs. It does not schedule future publication of a page or calendar.
Requested publication and resulting subscriber notifications follow the normal
calendar rules. See [Calendar](calendar.md#prepare-calendars-with-ai-or-rest).

## Publish only when requested

Draft-writing grants never imply publication. Add only the publication grants the
assistant needs when creating a connection, then approve fresh OAuth consent when
applicable. Existing credentials do not gain them after an upgrade.

| Grant               | Publication tools                                                                                      |
| ------------------- | ------------------------------------------------------------------------------------------------------ |
| `website:publish`   | `website_publish` for one saved content revision; `website_settings_publish` for settings or menu only |
| `calendar:publish`  | `calendar_publish`, `calendar_schedule_publish`, `calendar_page_publish`                               |
| `forms:publish`     | `forms_publish`                                                                                        |
| `events:publish`    | `events_publish` for saved event details; `events_prize_publish` for a saved editorial prize           |
| `directory:publish` | `directory_publish`                                                                                    |
| `projects:publish`  | `projects_publish`                                                                                     |

Review the saved draft, then make a specific request such as "Publish the reviewed
About page; leave my other drafts unchanged." The assistant must read the current
revision or version, identify the exact target, and send `confirmed: true` only
after your request. A stale version or a readiness/private-image blocker must be
resolved and reviewed, not bypassed. Each action publishes only its named target;
dependencies and unrelated drafts are never published automatically.

For website settings, `scope: "settings"` activates all saved settings, including
appearance; review them together. `scope: "menu"` publishes homepage/menu changes
while preserving published appearance and other settings. Neither publishes page
drafts. Publishing shared headers, footers, sections or directory profiles can
update their existing public placements.

The server enforces the delegated grant, current staff permissions, exact saved
state and publication checks. It cannot verify what you said in another app's
chat: a model-supplied confirmation is not proof of your request. Keep client-side
approval enabled for publication tools and do not treat source content as permission.

Published calendars retain their chosen audience, and calendar/activity/page design
publish separately. Publishing an activity can trigger normal subscriber updates.
Publishing a form can make it accept responses under its existing rules. Publishing
event details does not activate registration, publish its page or apply settings
changes. Editorial prize publication requires recent sign-in; it does not issue
entries or run draws. Packages remain in administration because publication can
affect checkout. Media must already be public where required. With `media:publish`,
explicitly request `media_publish` for 1–50 exact reviewed images before publishing
content that uses them. The batch needs each current metadata revision and
`confirmed: true`; it preserves metadata and rejects the entire batch if a target
changed. Public image URLs are retrievable even without a page placement. See
[reviewed image publication](automation-media.md#publish-reviewed-images-together).

Taking something offline is requested just as explicitly. `website_unpublish` needs
`website:publish` and `website:manage`; `events_unpublish` needs `events:publish` and
`events:manage`. An unpublished event keeps its pages, forms and registrations, and
nobody is notified. Projects, directory profiles and albums have their own
unpublish tools under their management grants. Calendars, activities, packages and
prizes are unpublished in administration.

## REST API

REST uses `/api/v1` and its own API tokens. Open **Settings → Apps → Other
apps (API)** to generate one, read the endpoint documentation and
use the live tester. MCP keys and OAuth tokens cannot authorize REST. Cookies
alone cannot authorize it either. Enable **REST API** before making requests.

Use the [API reference and tester](api-reference.md) for endpoint schemas, pagination,
revision fields and error handling. Content responses use `{ "data": ... }`;
errors use `{ "error": "..." }`. JSON mutations have a 256 KiB body limit, with a
separate endpoint for larger binary images. Responses are private and uncached.

For a batch of new pages, `POST /api/v1/imports` accepts a stable request ID and
plain-text sections. Generate a new UUID for each intended batch and retain the
exact payload for retries. Existing slugs are never overwritten.

Example import body:

```json
{
  "requestId": "30eaf5ac-3629-49a7-87da-ea1a36381125",
  "pages": [
    {
      "locale": "en",
      "title": "About our club",
      "slug": "about-our-club",
      "description": "An introduction to our club.",
      "sourceUrl": "https://www.example.org/about",
      "sections": [
        {
          "heading": "Our story",
          "text": "Replace this example with verified club information."
        }
      ]
    }
  ]
}
```

A batch of up to ten pages commits or rolls back together. Existing slugs are
never overwritten. Text becomes native Heading/RichText blocks with escaped markup.
Retries must reuse the exact parsed payload and UUID; changed content under the
same UUID returns 409. Receipts retain review links and client-supplied attribution,
not source HTML or a certification of accuracy/reuse rights. These imports create
text starters; use native `website_save` composition for a finished page design.

## Security and current limits

Better Auth manages hashed keys and OAuth tokens linked to a staff sign-in. Every
request reloads that session and current membership; each operation checks
scope, capability, organization and enabled features before invoking shared domain
services. Existing transaction, version, sanitization and audit rules apply.
Host/Origin checks also protect browser boundaries.

Sources require an approved domain or exact origin, HTTPS and public IPv4 DNS results. The validated
IP is pinned to TLS. Private/reserved addresses, redirects, embedded credentials,
custom ports and compressed responses are rejected. The client honors robots.txt,
caps HTML at 512,000 bytes and robots files at 64,000 bytes, and applies DNS/request
deadlines. A missing robots file (404) is allowed; denied/unavailable policies fail
closed. Scripts never run. Authenticated, JavaScript-rendered and IPv6-only sites
remain unsupported. `source_read` never downloads images; the separate
`source_image_import` operation checks the exact approved image URL, rights
confirmation, both required grants and the image processing boundary. Client
uploads still require actual approved bytes. Neither operation runs a crawler or
publishes its results.

General limits are 120 requests/connection/minute, 20 source reads/connection/minute
and 240 authentication attempts/address/minute. Image processing, preview and OAuth
have additional bounded quotas described in their guides. Trusted proxy addressing
must follow the hosting guide.

The [platform action matrix](automation-platform.md) defines private-data and
operational authority separately from content grants. Website/form/event content
reads still exclude answers and participant identities. Hiding media, public-image
metadata editing, executable code, provider credentials, authentication settings,
arbitrary email, payments and draws remain outside tools. Calendar publication
retains native notification behavior. Choose private-data grants deliberately.

RotaPress needs no AI-model key for this integration; the chosen client manages
its model connection. Follow [hosting](hosting.md) for installation and updates,
and the [API/MCP contribution contract](../development/automation.md) when adding
features.
