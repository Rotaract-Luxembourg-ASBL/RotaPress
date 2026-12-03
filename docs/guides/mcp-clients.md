# Connect Claude, ChatGPT and other AI apps

RotaPress has one MCP server at `/api/mcp` (stateless Streamable HTTP). Its tools
use the same operations, permissions and validated schemas as the REST API. An
assistant can read permitted content and prepare private drafts; separate
permissions allow publishing specific saved content when you ask for it. There is
no AI model or model-provider key in RotaPress.

## Connect an app

1. Sign in as an owner or administrator, open **Settings → Apps → AI assistants
   (MCP)** and choose **Turn on AI assistants**.
2. Copy the address under **Connect an app** (`https://your-club.example/api/mcp`).
3. Add it in your AI app. The page shows the steps for Claude, ChatGPT, VS Code,
   Cursor and Claude Code; the table below covers the rest.
4. The app sends you to RotaPress. Sign in and choose what the app may do. The
   first selection is read-only; tick more only when you want the app to write
   or publish.
5. Ask the assistant what it can do in RotaPress. It should call
   `automation_capabilities` and list exactly what you allowed.

A well-known app needs no client ID: RotaPress recognises it by the address it
asks the sign-in result to be sent to, and the connection it creates belongs to
the administrator who approved it. That person sees it under **Connected apps**
with **Permissions**, **Activity**, **Revoke access** and **Remove connection**;
an owner also sees, and can revoke, other people's connections and keys.

Every such request shows the approval screen, even for an app you approved
before, and RotaPress never approves one silently. Continue only when you started
the connection yourself: the app's name on that screen is what the app says about
itself.

### Which apps connect by themselves

Checked against each vendor's documentation on 2 December 2026 and with local
protocol tests. No live vendor account was used; see
[checking a new installation](#check-a-new-installation-with-claude-and-chatgpt).

| App                           | Connects by itself              | Add it with                                                                                    | Limits to know                                                                                                                        |
| ----------------------------- | ------------------------------- | ---------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| Claude (web, desktop, mobile) | Yes                             | **Customize → Connectors → Add custom connector**, paste the address, **Add**, **Connect**     | Free plan: one custom connector. Team and Enterprise: an owner adds it, members then connect                                          |
| Claude Code                   | Yes                             | `claude mcp add --transport http rotapress <address>`, then `/mcp`                             | Signs in through a browser on the same computer                                                                                       |
| ChatGPT (web)                 | Yes, see the note below         | **Plugins → + → Add custom MCP server**, paste the address, keep OAuth, **Create as a plugin** | Web only. Full use needs Business, Enterprise or Edu; Pro is limited to reading                                                       |
| VS Code (GitHub Copilot)      | Yes                             | **MCP: Add Server → HTTP**, paste the address                                                  | 128 tools per request in VS Code's local mode: allow fewer areas, or let VS Code group tools                                          |
| Cursor                        | Yes                             | `{"mcpServers": {"rotapress": {"url": "<address>"}}}` in `~/.cursor/mcp.json`                  |                                                                                                                                       |
| Gemini CLI                    | Yes                             | `gemini mcp add --transport http rotapress <address>`                                          | Browser sign-in does not work over SSH or in a container: use an access key header there                                              |
| Perplexity                    | Yes                             | Add a custom connector with the address                                                        |                                                                                                                                       |
| Microsoft Copilot Studio      | Yes, with **Dynamic discovery** | Add an MCP server to the agent with the address                                                | Does not show `website_save` and `website_pattern_create` (their inputs use `$ref`). Manual mode needs a client ID from **Developer** |
| Gemini Enterprise             | No                              | Create a client ID under **Developer → Client ID** with the callback Gemini shows              | At most 100 enabled tools: allow fewer areas                                                                                          |
| Mistral Vibe                  | Only with a client ID           | Create a client ID under **Developer → Client ID** with the callback Mistral shows             | Its callback address is not documented, so it is not recognised                                                                       |
| OpenAI and Anthropic APIs     | No sign-in                      | An access key from **Developer → Access key** as the bearer token                              | Keys last at most eight hours                                                                                                         |
| Any other app                 | If it runs on your own computer | Add a remote MCP server with the address; choose OAuth                                         | An app elsewhere that is not listed needs a client ID from **Developer**                                                              |

ChatGPT note: ChatGPT prefers to identify itself with a published client document
and may sign that request with its own key (`private_key_jwt`). RotaPress accepts
the document only when it asks for no client secret. If ChatGPT cannot finish the
sign-in by itself, choose dynamic registration in the plugin's authentication
settings, or create a client ID under **Developer → Client ID** (ChatGPT is
pre-filled) and paste it into the plugin's OAuth settings.

Tool counts: a connection sees only the tools its permissions allow. The
read-only first selection stays under 100 tools; every permission together gives 155.

### What "connects by itself" means

- The app registers itself (OAuth dynamic client registration) or names itself
  with a published `https://` client document (client ID metadata document).
  RotaPress stores nothing for a registration, and reads a client document only
  from a public HTTPS address, once every few minutes.
- The request is accepted only when the sign-in result goes to a recognised
  callback: one of the vendor addresses below, or an `http://` address on your
  own computer (`127.0.0.1`, `localhost` or `[::1]`, any port). One app's
  callbacks belong to one vendor, with addresses on your own computer beside
  them at most; the approval screen names the app by the callback it uses.
- Anyone can start a sign-in from their own ChatGPT, Claude or Copilot Studio
  account and send the link to an administrator. Approval is asked every time
  and the screen shows the app and its host, so approve only what you started
  yourself.
- Only a signed-in owner or administrator can approve. The connection is theirs:
  it follows their sign-in and staff permissions and ends when they revoke it.
- Sign-in uses the authorization-code flow with S256 PKCE. A missing `resource`
  means this installation's MCP server; any other resource is refused. Scopes an
  app asks for beyond what the connection allows are dropped, never granted.

Recognised callbacks, each taken from the vendor's own documentation:

| App                      | Callback                                                                                                                        | Source                                                                                                            |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| Claude                   | `https://claude.ai/api/mcp/auth_callback`                                                                                       | [Claude connector authentication](https://claude.com/docs/connectors/building/authentication.md)                  |
| ChatGPT                  | `https://chatgpt.com/connector_platform_oauth_redirect`, `https://chatgpt.com/connector/oauth/{id}`                             | [OpenAI plugin authentication](https://developers.openai.com/plugins/build/auth#redirect-url)                     |
| VS Code                  | `https://vscode.dev/redirect` (and loopback)                                                                                    | [VS Code MCP developer guide](https://code.visualstudio.com/api/extension-guides/ai/mcp)                          |
| Cursor                   | `https://www.cursor.com/agents/mcp/oauth/callback` (and loopback)                                                               | [Cursor MCP](https://cursor.com/docs/context/mcp)                                                                 |
| Perplexity               | `https://www.perplexity.ai/rest/connections/oauth_callback`, `https://enterprise.perplexity.ai/rest/connections/oauth_callback` | Perplexity connector settings                                                                                     |
| Microsoft Copilot Studio | `https://global.consent.azure-apim.net/redirect/{id}`                                                                           | [Copilot Studio MCP](https://learn.microsoft.com/en-us/microsoft-copilot-studio/mcp-add-existing-server-to-agent) |

To add an app to this list, change `src/integrations/automation/oauth/known_apps.ts`
from the vendor's documentation only.

### Check a new installation with Claude and ChatGPT

Hosted apps reach your site from the vendor's servers, so this needs the public
HTTPS address, not a local one.

1. **Settings → Apps → AI assistants (MCP)**: turn on AI assistants and copy the address.
2. In a private browser window, open `https://your-club.example/.well-known/oauth-protected-resource/api/mcp`.
   It should show JSON naming `/api/mcp` and `/api/auth`. A sign-in page, a
   challenge page or an error here means a proxy or firewall rule is in the way.
3. Claude: **Customize → Connectors → Add custom connector**, paste the address,
   **Add**, **Connect**. Approve the read-only selection in RotaPress.
4. In a new Claude chat, switch the connector on and ask: "Call
   automation_capabilities and tell me what you may do in RotaPress." The answer
   should name read-only access and your club.
5. ChatGPT (web): **Plugins → + → Add custom MCP server**, paste the address,
   keep OAuth, **Create as a plugin**, install it and approve in RotaPress. Ask
   the same question with `@` and the plugin's name.
6. Back in RotaPress, **Connected apps** lists both as **Approved**, and
   **Activity** shows the calls. Use **Revoke access** on one and repeat the
   question: the app must ask you to connect again.
7. If an app says it cannot reach the server, check that the host lets the
   vendor's servers through (bot protection, country rules, IP allowlists) for
   `/api/mcp`, `/api/auth/*` and `/.well-known/*`.

## Developer tab

**Developer** on the same page holds everything set up by hand:

- **Access key**: a bearer key for scripts and apps that cannot sign in. It lasts
  at most eight hours and stops when you sign out.
- **Client ID**: a client ID (and secret) for an app that needs one before it
  connects, with the exact callback and a fixed ceiling of allowed actions.
  See the [OAuth connection guide](automation-oauth.md).
- **Tools and test**: every tool with its schema, and a tester that sends real
  requests with a key or token you paste.
- **Technical details**: discovery and endpoint addresses, and the bearer-key
  examples for Claude Code, Codex, Claude Desktop, OpenAI Responses and
  Anthropic Messages.

For reference content, choose **Website recreation** under **Recreate an
existing website** when you set permissions and add each reference domain. Domain
rules cover HTTPS on the root, `www` and subdomains; saved HTTPS origins remain
exact unless you broaden them. Add **Publish reviewed images** only if you want
requested image publication through the app; page publication needs its own
permission.

**REST API** and **MCP** are separate, both off by default. Turning one off
blocks its new requests even with valid credentials and leaves the other
unchanged. Connections that have not expired can resume when it is turned on
again; revoke the ones you do not want. MCP access keys and OAuth tokens work
only with MCP.

New actions need new permissions. Existing connections do not gain
`website:manage`, `website:settings`, `calendar:write`, `calendar:design`,
project actions, `media:publish` or other publication permissions after an
upgrade. Change them under **Connected apps → Permissions** and approve again,
or issue a new access key. When an OAuth request omits `scope`, it uses the
actions allowed for that connection, subject to your approval and current staff
permissions. A requested subset stays narrow: an app asking only for
`website:read` does not receive write access even when the connection allows it.

After allowing more actions, refresh the app's tool list and start a new
conversation. A live `automation_capabilities` response can include write
operations while the app still shows its old read-only tools. For ChatGPT, open
the RotaPress plugin in **Plugins**, select **Refresh**, check that the tools
appear, then open the new conversation. See
[approved permissions but missing tools](automation-oauth.md#approved-permissions-but-missing-tools).

## Claude Code and Codex

Claude Code's `.mcp.json` can reference a protected environment variable:

```json
{
  "mcpServers": {
    "rotapress": {
      "type": "http",
      "url": "https://your-club.example/api/mcp",
      "headers": { "Authorization": "Bearer ${ROTAPRESS_MCP_KEY}" }
    }
  }
}
```

Launch the client with that variable available. See the
[official Claude Code MCP guide](https://code.claude.com/docs/en/mcp).

For Codex, copy the current `config.toml` snippet from **Settings → Apps → AI assistants
(MCP) → Developer → Technical details**. It includes your server URL, `bearer_token_env_var` and the current
`enabled_tools` list. If you previously copied a shorter list, update it to include
the website or calendar tools you intend to use. A client-side tool filter can hide
an operation even when your connection grants it; it cannot grant server access.
Enable client approval for publication tools; a tool allowlist alone does not
verify that you requested a publication.

The protected `ROTAPRESS_MCP_KEY` environment variable contains the MCP key. See the
[official Codex MCP guide](https://developers.openai.com/codex/mcp/).

## Local stdio clients, including Claude Desktop

Install this repository's pinned dependencies:

```sh
node scripts/pnpm.mjs install --frozen-lockfile
```

Use Node 24 and absolute paths in the client's configuration:

```json
{
  "mcpServers": {
    "rotapress": {
      "command": "node",
      "args": [
        "--env-file=/absolute/private/rotapress-mcp.env",
        "/absolute/path/to/RotaPress/scripts/mcp_bridge.mjs"
      ]
    }
  }
}
```

The explicitly chosen private environment file contains `ROTAPRESS_MCP_URL` and
`ROTAPRESS_MCP_KEY`. Keep it outside repositories/backups shared with others and
restrict its permissions to your operating-system account. On Windows, use an
appropriate private user directory and account ACLs. When the client can pass
protected process variables directly, omit `--env-file`. The bridge never reads a
repository `.env` automatically, refuses redirects and keeps stdout for MCP.

## OpenAI Responses and Anthropic Messages APIs

**Developer → Technical details** supplies Python examples using each provider's SDK. Set your
provider key/model separately from `ROTAPRESS_MCP_KEY`. The examples allow only
the selected content tools; they never put credentials in the model's prompt.
Refresh copied `allowed_tools` or toolset filters from the current examples when
adding calendar or website workflows, alongside the connection's required grants.

OpenAI uses an MCP tool entry with `server_url`, `authorization` and `allowed_tools`.
The example's `require_approval` filter allows preparation tools without approval
and always requests approval for publication tools. Its response can contain
`mcp_approval_request`: your application must show the real user the proposed action
and obtain approval before sending the approval response. Never auto-approve it.
Provide the authorization again on each request. See
[OpenAI's MCP guide](https://developers.openai.com/api/docs/guides/tools-connectors-mcp).

Anthropic uses `mcp_servers` with `authorization_token` and a matching `mcp_toolset`
allowlist. The example uses the documented `mcp-client-2025-11-20` beta. The connector
supports tools, so use `automation_prompt` instead of requiring MCP prompts or
resources. Handle paused turns in your client and retain complete provider message
blocks. See [Anthropic's MCP connector guide](https://platform.claude.com/docs/en/agents-and-tools/mcp-connector).

Use models available to your provider account that support MCP. The examples let
you choose them through `OPENAI_MODEL` or `ANTHROPIC_MODEL`; they do not pin a model
or claim current account availability. Do not log entire credential-bearing requests.

## Protocol reference

POST `/api/mcp` with the bearer header, `Content-Type: application/json` and
`Accept: application/json, text/event-stream`. Initialize using the MCP SDK/client,
then send `notifications/initialized`. The stateless server returns JSON and has no
persistent session ID or GET stream. An unauthenticated request to enabled MCP
returns 401 with a `WWW-Authenticate` header naming the protected resource
metadata; an authenticated GET returns 405. DELETE returns 405. Disabled MCP
requests return 409 before authentication. JSON-RPC batches fail.

The server speaks protocol revisions 2024-11-05 to 2025-11-25. A client that
first tries a newer revision is told so and falls back to `initialize`.
Browser-based clients are supported: `/api/mcp` and the OAuth token, revocation
and registration endpoints answer cross-origin requests and preflight. They
accept only bearer tokens and client credentials, never cookies, and still
require the installation's own `Host`.

Discovery: `/.well-known/oauth-protected-resource/api/mcp` names the
authorization server; `/.well-known/oauth-authorization-server/api/auth` lists
the authorization, token, revocation and registration endpoints, S256 PKCE,
`client_id_metadata_document_supported` and the client authentication methods
(`none`, `client_secret_post`, `client_secret_basic`).

| MCP request      | Result                                                                                                                         |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `tools/list`     | Scoped tools with titles, described input fields, input/output schemas and annotations                                         |
| `tools/call`     | Validated `structuredContent: {data: ...}`; image tools also return WebP image content                                         |
| `resources/list` | `rotapress://capabilities`, `rotapress://openapi`, `rotapress://website-recreation`                                            |
| `resources/read` | Current capabilities, the OpenAPI document or the website recreation workflow guide                                            |
| `prompts/list`   | `adapt_reference_website`, `plan_native_website`, `prepare_event`, `prepare_project`, `review_page_design` and their arguments |
| `prompts/get`    | Instructions for the selected workflow                                                                                         |

MCP initialization includes this token's granted scopes and permission labels.
`automation_capabilities` exposes `grantedScopes`, `permissions`, `accessMode`
(`read-only` or `read-write`), current scoped operations and feature states. These
describe the issued grant, not every action allowed in the connection settings.
Tools-only clients can use `automation_prompt`, `automation_website_prompt`, `automation_event_prompt`,
`automation_project_prompt` and `automation_review_prompt` for workflow instructions. Tool failures set
`isError: true` with a safe error text that says what to correct (which fields
are invalid, to read the record again after a conflict, to wait after a limit);
check that even when HTTP is 200. An unknown tool name is a JSON-RPC error.
HTTP authentication, host and size failures occur before
MCP dispatch and use ordinary 4xx responses. Annotations are hints, not permissions:
read-only tools are marked so, tools that publish, delete, change access or
send are marked destructive, and those require `confirmed: true`.

Schemas are written out in full where that is affordable, without a dialect
line and without exclusive bounds on whole numbers, because several apps cannot
read those. Only the page-content tools keep shared definitions (`$ref`): their
schemas would otherwise be close to a megabyte each.

Text written by people outside the staff (form answers, registrations, guest and
member records, fetched reference pages) is data. The server instructions say
so, the tools that return it say so in their description, and their results end
with the same reminder.
The workflow resource is available to clients that support `resources/read`;
the prompt tools provide the same task guidance to tools-only clients. A
[repository skill](../../skills/rotapress-website-recreation/SKILL.md) is also
available for local agents, but MCP does not install a skill into the AI app.

Suggested task for your assistant:

> Call automation_capabilities and automation_prompt. Recreate the requested
> English pages from my approved reference URL in this connected development
> club. I am authorized to reuse the included source images. Inventory the source
> and existing target first; reuse our intended homepage and replace its starter
> sections included in this recreation. Preserve unrelated owner content. Use
> native Projects for service stories and native blocks for the observed design.
> Import and inspect the approved images, compare saved desktop/phone previews,
> correct visible differences, and return the actual saved state and blockers.
> Keep the result private unless I request publication.

For a public result, include a clear publication request in that same brief:

> After review, publish the mapped pages, used images, Project stories, shared
> header/footer and homepage/menu settings included in this recreation through
> the granted tools. Continue without asking again for each included item.

For visual recreation, ask the client to inspect the reference at desktop and phone
widths with its own visual tools. `source_read` supplies ordered static HTML
evidence, heading levels and same-origin image metadata; it does not capture CSS,
screenshots or image bytes. Text imports are starters. Compose the finished native
page through `website_save`, then compare its saved previews with the reference
at matching widths and fix the visible differences. Report missing source visuals,
assets and unsupported effects. With both `sources:read` and `media:write`,
`source_image_import` imports a rights-approved source image URL directly as a
private asset; this does not establish rights or publish the image. Inspect it
with `media_inspect`, and use its returned asset ID in the layout. MCP page previews
use published site appearance and shared content; complete draft settings and
shared-part combinations still need signed-in Website preview. See
[website recreation](ai-and-api.md#recreate-an-existing-website).

For event work, ask the assistant to start with `automation_event_prompt`, inspect
the available event blueprints, preview the preparation and create a private event
with a stable request ID. It can prepare pages, forms, packages and prizes, return
readiness blockers and execute specifically requested registration or feature
changes with the separate events:operate grant.

For website maintenance, ask for `website_revision_get`, `website_duplicate`,
`website_locale_create`, `website_restore` or `website_settings_save` as appropriate.
Copies use a stable request ID; edits and restores need the current revision or
settings version. A new language starts an empty/native starter draft, not an
automatic translation. Draft menus and appearance stay private until reviewed.

For calendars, start with `calendar_read`, then create/edit calendars and activities,
including recurrence, skipped dates or draft cancellation. `calendar_page_save`
prepares the calendar page design. Use current versions, reread after conflicts,
and check for a completed create before retrying it. Automation can archive or
restore unpublished items; unpublishing and published archive/restore remain in
Calendar. Activity dates and recurrence do not schedule future content publication.
See [the action grants and workflows](ai-and-api.md#manage-website-and-calendar-drafts).

For volunteering and initiative stories, start with `automation_project_prompt`,
then `projects_list` and `projects_get`. Create or edit private project drafts
using verified facts and current versions. The returned review link opens the
staff editor. Use Events and Calendar separately for participation and schedules.

For publication, first review the saved result, then explicitly name what should
be published. Use `website_publish` for an exact content revision and
`website_settings_publish` for settings or menu only; use `calendar_publish`,
`calendar_schedule_publish`, `calendar_page_publish`, `forms_publish`,
`events_publish`, `events_prize_publish`, `projects_publish` or `directory_publish` for their respective saved targets.
Each needs its separate publication grant, current revision/version and
`confirmed: true`. To publish reviewed images, separately request `media_publish`
with `media:publish`, 1–50 exact distinct asset IDs and their current metadata
revisions. Any changed or unavailable image rejects the whole batch. Public media
URLs become retrievable even without a page placement. Content calls never publish
their dependencies or private images automatically. Published calendars retain their audience; published
activities can trigger subscriber updates, and forms can accept responses.
Editorial prize publication requires recent sign-in and cannot issue entries or
run a draw. Package publication remains in administration because it can affect checkout.

The client must honor the user's explicit request and should ask for approval
before invoking a publication tool. RotaPress validates delegated authority and
saved state, but a model's confirmation does not prove the human requested it.
See [publishing only when requested](ai-and-api.md#publish-only-when-requested).

See [media uploads and inspection](automation-media.md), [visual review](automation-preview.md)
and the [workflow contract](../development/automation-workflows.md).

## Current boundaries

Keys last at most eight hours and depend on a current staff session. OAuth access
tokens last five minutes. **Keep connected** is selected by default during consent;
refresh tokens last up to seven days and rotate while the originating staff session
remains active. The client should refresh access automatically, not start a new
browser authorization for every tool call. RotaPress can remember the same app's
approved actions/resource; AI-app linking prompts and tool approvals remain under
that app's control. Publication approval is separate and should stay enabled.
A permanent unattended service account is
not provided. OAuth clients use the authorization-code flow with S256 PKCE. An app
that is not recognised by its callback needs a client ID an administrator creates
under **Developer**. See the [OAuth guide](automation-oauth.md)
for client IDs, approval, expiry and revocation.

The assistant can perform specifically requested membership, access, response,
registration and supported notification work only with the new explicit grants.
It cannot change credentials, authentication policy, send arbitrary notifications
or run payments/draws. See [platform actions](automation-platform.md).
Calendar publication retains its normal notification behavior. Verify the selected
client on your installation by reading its capabilities, creating a private draft
and confirming that revoking the connection blocks subsequent calls.

See [REST reference](api-reference.md), [source restrictions](ai-and-api.md#security-and-current-limits)
and the [extension contract](../development/automation.md).
