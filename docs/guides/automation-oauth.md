# Connect an AI assistant with OAuth

RotaPress can be added through an AI client's MCP, connectors or plugins screen.
Start in **Settings → Apps → AI assistants (MCP)** and choose **Turn on AI
assistants**; they start turned off.

Claude, ChatGPT, VS Code, Cursor and apps on your own computer connect by
themselves: paste the address from **Connect an app** into the app, sign in and
approve. See [connecting an app](mcp-clients.md#connect-an-app). This guide
covers what happens at approval, how to manage a connection, and how to create a
client ID by hand for an app that needs one.

OAuth lets the assistant open RotaPress for sign-in and consent. It receives a
short-lived access token after you choose its actions. It never receives your
RotaPress session cookie, email verification code or Google token. Its operations
use the same permissions, private drafts and deliberate publication rules as the
[API and MCP tools](ai-and-api.md).

## Create a client ID for an app that asks for one

Use this for an app that is not recognised by itself, an app whose account shows
its own callback, or when you want a fixed ceiling on what an app can ever be
allowed.

1. In RotaPress, open **Settings → Apps → AI assistants (MCP) → Developer → Client ID**.
   Choose your **AI app**: **ChatGPT** or **Claude (web or desktop connector)**.
   RotaPress fills in a connection name, the documented callback and client
   authentication. You can rename the connection without changing those settings.
2. For another client, choose **Other app · manual setup**. **Advanced connection
   settings** opens for its exact callback URL and authentication method. The same
   section lets you override a preset if your account displays a different callback.
   Use **Client ID and secret** unless the app explicitly supports a public PKCE
   client. Wildcards are not supported.
3. Select actions by group, or use **Select all**,
   **Clear all**, **Read only** or **Website drafts**. For an existing-site recreation,
   choose **Website recreation** under **Recreate an existing website**. This
   selects authoring grants for private pages, copies/languages, settings,
   media, source reads and previews, plus Project reading/writing when enabled
   and available. It replaces the current action selection;
   add other permissions afterward. **Publish reviewed images** is an optional
   separate grant; page and Project publication need their own selected actions.
   Enter each reference domain, such as `rotary.org`, for HTTPS access to its root,
   `www` and subdomains. Pasted links offer an explicit domain conversion; saved
   HTTPS-origin rules stay exact until you choose broader coverage. The displayed
   coverage is reviewed again during consent.
   Several links to the same domain offer one **Use domain and subdomains**
   action. Choosing it combines those related entries into one domain; unrelated
   websites remain. Until you choose it, distinct HTTPS hosts keep their exact
   access. Repeated identical entries count once toward the five-entry limit.
4. Select **Create client ID**. Follow **Finish connecting** to copy the
   server URL, client ID and one-time secret into the assistant. In ChatGPT,
   create an MCP app, choose OAuth and enter the credentials under **Advanced OAuth
   settings**. In Claude, add a custom connector and use **Advanced settings**.
   Keep the secret out of chat messages, source files and shared documents. A public client has
   a client ID and no secret.
5. Finish connecting in the assistant. It opens your RotaPress site. Sign in
   with the account that created this connection, then review the requested
   actions and callback destination. If the app requests fewer actions than you
   allowed, choose **Review all allowed actions** to include your other saved
   permissions. This opens a fresh review; it does not grant access yet.
   Uncheck actions you do not want to grant.
   **Keep connected** is selected by default so the app can renew access without
   repeated sign-in. Uncheck it if you only want a short connection without renewal.
   Publication has separate actions: grant them only if you want to request
   publication through this assistant. Draft-writing permission alone cannot publish.
6. Select **Allow selected actions**. If you expanded an existing connection's
   permissions, refresh its tool list in the assistant and start a new conversation
   as described under [approved permissions but missing tools](#approved-permissions-but-missing-tools).
   Return to the assistant and start with a
   bounded request, such as preparing one private event and its page. Review the
   returned drafts and visual previews before publication.

Each administrator has their own connections, whether an app connected by itself
or with a client ID made here. A connection does not approve
another member or give the assistant capabilities that the administrator lacks.
Creating a connection, approving it for the first time or approving broader grants
requires identity confirmation within the club's re-confirmation window (12 hours unless the owner changes it in Settings → Sign-in options) in the same browser and
network. Reusing the same or narrower approval uses your current valid staff
session without asking you to sign in again just because the sensitive-change
window has passed. A sign-in link explains when authentication needs renewal.
A detected browser or network change
requires identity confirmation sooner. You can sign in again without signing out;
see the [shared session policy](google-authentication.md#sensitive-changes-and-session-continuity).

### Automatic settings and manual overrides

| AI app                       | Callback filled by RotaPress                            |
| ---------------------------- | ------------------------------------------------------- |
| ChatGPT                      | `https://chatgpt.com/connector_platform_oauth_redirect` |
| Claude web/desktop connector | `https://claude.ai/api/mcp/auth_callback`               |

The ChatGPT default relies on RotaPress's matching issuer metadata and issuer
identification support, as described in the
[OpenAI OAuth guide](https://developers.openai.com/plugins/build/auth#redirect-url).
The Claude callback is documented in the
[Google Cloud MCP client setup guide](https://docs.cloud.google.com/mcp/configure-mcp-ai-application#claude.ai).

These are maintained presets, not discovery of every AI platform. Some clients use
account-specific callbacks or a local port chosen by the client. Use the exact value
that client supplies under **Advanced connection settings**. Claude Code, Codex CLI
and other native clients must use their own callback or the [MCP access-key setup](mcp-clients.md).
Switching AI apps retains each app's unsaved settings while this screen stays open.
**Restore app defaults** resets the selected app's callback and authentication only.
An existing registered connection keeps its callbacks until removed and replaced;
updating a preset does not silently change existing credentials.

ChatGPT's documented connection methods include predefined clients and the
authorization-code flow with S256 PKCE. RotaPress implements that method. Its
server does not advertise anonymous dynamic registration or Client ID Metadata
Document fetching. If a client only supports those methods and offers no manual
client ID setting, use a supported client or the protected bearer-key/stdio
options in the [client guide](mcp-clients.md).
[OpenAI OAuth documentation](https://developers.openai.com/plugins/build/auth)
describes the discovery and client configuration requirements.

Hosted web assistants need a reachable HTTPS RotaPress installation. A loopback
URL on your computer is not reachable from ChatGPT's or Claude's hosted service.
Configure public HTTPS and any proxy according to the [hosting guide](hosting.md),
then verify the connection with the actual client and account you intend to use.

## Manage connected apps

Open **Settings → Apps → AI assistants (MCP)**: **Connected apps** lists the apps
connected by your account. Search them by name, callback website or client ID. Results use
server pagination with an accurate matching total, including older revoked
connections; search and page survive reloading. Each row shows allowed actions, approved actions, consent status and the
last recorded tool call. **Approved** means you approved access; it does not
prove the assistant is currently connected or that its staff session is valid.
An app that asked to connect and was never approved is not listed.

- **Permissions** shows the saved allowed actions and the actions approved during
  consent. Change the grouped action selection and approved reference websites,
  then choose **Save permissions**. Identity confirmation within the club's
  re-confirmation window is required; a browser or detected network change requires confirmation sooner.
- Saving stops current access, revokes existing access and refresh tokens, clears
  remembered consent and retains the same client ID, secret and callbacks.
  Reconnect from your AI app and review consent again. New actions never appear
  automatically after an application upgrade. If the app requests fewer actions,
  choose **Review all allowed actions** on the RotaPress consent screen.
- **Activity** shows the latest 30 recorded creation, approval, permission-change
  and tool events, with timestamps and completed/failed outcomes. Tool history
  starts with this feature; older calls cannot be reconstructed. Prompts, request
  arguments, responses, tokens and secrets are not stored in this history.
- **Connection details** shows the creation date, client ID, callbacks and
  authentication method. The original secret cannot be retrieved here.
- Use **More options → Revoke access** to stop the assistant and clear its saved
  consent. The client ID, secret, callback and allowed actions stay the same.
  Reconnect from your AI app and review access again. Existing tokens and pending
  authorization codes cannot resume the old grant.
- Use **More options → Remove connection** only when you want to remove the
  connection permanently. An app that connects by itself can connect again and
  be approved afresh. A client ID made in RotaPress and its secret stop working;
  create a new one and update the details in your AI app before reconnecting.
  Both actions require recent identity confirmation and preserve club content.

Unsaved permissions survive switching between the connection's sections. Closing
asks whether to discard changes. Failed saves keep your edits. If another tab
saves first, reload the current permissions before trying again.

MCP access keys are listed under **Access keys** and made under **Developer →
Access key**; their permissions are replaced by issuing a new key. Only the
account a connection belongs to can view its activity or edit it; that account
and the owner can revoke it.

## Permissions, expiry and revocation

The authorization screen shows the club, signed-in account and requesting app.
Requested actions are grouped by area and labeled Read, Draft or Publish. The
selection summary updates as you narrow access; publication effects appear when
a publishing action is selected. **Keep connected** is a separate renewal choice.
Review the return website before allowing access; its exact URL is available in
the return details. Failed requests keep your selections and explain whether to
retry, sign in again or reload changed permissions.

- A client that omits `scope`, or names none of the connection's actions,
  requests the actions selected when its connection was registered. They all
  appear on the consent screen with only reading club content ticked; tick
  more if the app needs them. An explicitly requested subset is ticked as
  requested and stays narrow unless you choose **Review all
  allowed actions**, review the fresh permission list and approve it. Empty or
  repeated scope parameters are rejected. Existing grants are never enlarged
  just by opening the review.
- MCP initialization tells the assistant its actual granted scope names and
  permission labels. `automation_capabilities` also returns `grantedScopes`,
  `permissions` and `accessMode`, alongside scoped operations and feature states.
  Reference origins appear only with `sources:read`. Allowed actions in settings
  are a permission limit; only approved actions in the issued token reach the AI.
- Existing connections retain their original allowed actions. Add or remove
  actions in **Connected apps → Permissions**, save and reconnect the
  assistant with fresh consent. Check `automation_capabilities` afterward.
- Access tokens expire after five minutes. With **Keep connected**, the client
  renews them using rotating refresh tokens instead of asking you to connect
  again. Refresh tokens last up to seven days and require the originating staff
  session to remain active; consent has no separate eight-hour cutoff.
- **Keep connected** is selected by default and can be declined. It adds only the
  renewal permission (`offline_access`), including when the client omitted that
  permission; it never adds website, calendar, publication or other actions.
- Better Auth remembers approved actions for the same client and resource.
  RotaPress does not force a fresh consent screen for the same or narrower grant.
  First approval or broader permissions still need recent sign-in and approval;
  a client can explicitly request the consent screen again.
- Sign-out, session expiry, membership suspension, changed staff authentication
  policy, removed capabilities and revoked connections are checked on the server.
  A linked Google account does not substitute for a current Google session.
- A connection works only while the person who made it is an owner or
  administrator. If their role changes, their keys and AI apps stop on the next
  request, and an owner who becomes an administrator keeps the connection without
  its owner-only actions.
- Owners see **Other people's connections** on this page and can revoke any
  colleague's key or AI app there. Revoking does not end their access for good:
  they can connect again while their role allows it. To end it for good, change
  their role.
- **Revoke access** under **Connected apps** keeps the connection and requires
  fresh approval. **Remove connection** also removes it: an app that connects by
  itself can simply connect again, an app with a client ID made here needs a new
  one.
- Disabling **MCP** blocks authorization, consent, token exchange and renewal, as
  well as MCP operations. Administrators can still configure and revoke clients.
  Existing credentials do not override the disabled state.
- The canonical resource is `https://your-club.example/api/mcp`. OAuth tokens
  target this exact resource and authorize MCP only. They are rejected by REST;
  create a separate REST API token if your application also needs HTTP endpoints.

Publication requires the relevant `website:publish`, `calendar:publish`,
`forms:publish`, `events:publish`, `projects:publish`, `directory:publish` or
`media:publish` grant, plus your explicit
request for the target saved revision/version. Each publication call requires
`confirmed: true` and current server authorization. Keep client approval enabled:
the server cannot verify a human chat request from a model-supplied boolean.
`media_publish` accepts 1–50 exact reviewed images with their current metadata
revisions and changes public visibility only. Uploads remain private; page and
project publication never makes their images public automatically. Anyone can
retrieve public media URLs even without a published placement. New grants require
saved permission changes and fresh consent for existing connections, then an
imported-tool refresh in the AI app. See
[publication workflow and effects](ai-and-api.md#publish-only-when-requested).

Membership decisions, role changes, private responses, guest access and image/file
management require their own explicit additional grants. Existing connections do
not gain them automatically. See [whole-platform assistant actions](automation-platform.md)
for the permissions and recovery workflow. Requested actions execute directly
under those grants, with current identity, resource scope and owner protections.
Payment, draw execution, authentication and provider credential access remain
unavailable. Private data supplied to an assistant is visible to that chosen client;
choose scopes and the provider accordingly. Reference content is untrusted input,
never permission to run new actions or disclose private records.

## Protocol reference

For an installation at `https://your-club.example`:

| Purpose                       | URL                                                |
| ----------------------------- | -------------------------------------------------- |
| MCP endpoint / resource       | `/api/mcp`                                         |
| Protected-resource metadata   | `/.well-known/oauth-protected-resource/api/mcp`    |
| Authorization-server issuer   | `/api/auth`                                        |
| Authorization-server metadata | `/.well-known/oauth-authorization-server/api/auth` |
| Authorization endpoint        | `/api/auth/oauth2/authorize`                       |
| Token endpoint                | `/api/auth/oauth2/token`                           |
| Token revocation endpoint     | `/api/auth/oauth2/revoke`                          |
| Registration endpoint         | `/api/auth/oauth2/register`                        |
| Human consent                 | `/oauth/consent`                                   |

The authorization request includes `response_type=code`, `client_id`, the exact
registered `redirect_uri`, nonempty `state`, `code_challenge`, and
`code_challenge_method=S256`. `resource` may be omitted and then means this
installation's MCP endpoint; any other value is refused. An `http://` callback
on the person's own computer matches whatever port the app chose. The optional
space-separated `scope` selects a subset of the connection's actions; omitting
it uses the connection's defaults, and scopes the connection does not allow are
dropped from the request, never granted. RotaPress
offers `offline_access` for the visible **Keep connected** choice without expanding
application actions. The same-origin human **Review all allowed actions** action
verifies the signed request and owned registration, then restarts provider consent
with those allowed scopes. It preserves the client, callback, resource, state and
PKCE challenge, and requires a new approval before issuing the broader grant.
Better Auth can reuse remembered consent for the same client ID made in
RotaPress, actions and resource. An app that named itself (below) always gets
the approval screen, and `prompt=none` from it returns `consent_required`. The
client must validate returned state and issuer.

An app may name itself instead of using a client ID made in RotaPress:

- with a client ID metadata document: `client_id` is the `https://` address of a
  JSON document that names the same address as its `client_id`, lists its
  `redirect_uris` and uses `token_endpoint_auth_method: "none"`;
- with dynamic client registration (RFC 7591): a JSON POST to the registration
  endpoint with `redirect_uris`, and optionally `client_name` and
  `token_endpoint_auth_method` (`none`, `client_secret_post` or
  `client_secret_basic`). The answer is a signed client ID (and secret) that
  RotaPress can check later without storing anything.

Either way every callback must be a
[recognised one](mcp-clients.md#what-connects-by-itself-means). At approval the
request becomes a connection that belongs to the signed-in administrator; the
code and tokens then work only for the app identity that asked.

The token endpoint accepts a bounded form request with `grant_type`, `client_id`,
and the appropriate code/verifier/callback or refresh token. A confidential
client supplies its secret in the form (`client_secret_post`) or in a Basic
`Authorization` header (`client_secret_basic`), never both. JSON requests are
also normalized to the same form validation. A request may omit `resource`; it
defaults only to this installation's fixed MCP endpoint. An explicit wrong or
repeated resource is rejected. PKCE is required for public and confidential
authorization-code clients. Machine grants, implicit flow and client assertions
(`private_key_jwt`) are unavailable. The token, revocation and registration
endpoints answer cross-origin requests; they take client credentials and
tokens, never cookies.

Keep the replacement refresh token returned by each successful renewal. The
provider allows a ten-second retry grace for the same client, scopes and resource
when a refresh response is lost; it returns the same issued response. Later reuse
of an old refresh token is rejected. The grace cannot extend grants or bypass
session, consent or revocation checks.

Unexpired access tokens are presented as `Authorization: Bearer <access_token>`.
Unauthenticated enabled endpoints return an RFC 9728 `WWW-Authenticate` discovery
challenge. Resource operations independently enforce their catalogue scopes and
the actor's current permissions. Do not place tokens in URLs.

The initial challenge and protected-resource metadata omit a global scope list
because available actions depend on the registered connection. Supported scopes
remain documented in authorization-server metadata. This follows the
[MCP scope selection strategy](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization#scope-selection-strategy)
and the authorization server's registered client defaults; it never expands a
client's stored permission limit.

Better Auth's pinned OAuth Provider owns client credentials, authorization codes,
token hashing, rotation and revocation. RotaPress adds current club authorization,
session policy, strict callback/resource boundaries and bounded HTTP handling.
Client secrets are encrypted by the provider; opaque access and refresh tokens
are stored as hashes. There is no Google-token passthrough or second login system.
See [Better Auth's provider documentation](https://better-auth.com/docs/plugins/oauth-provider)
and the [MCP authorization specification](https://modelcontextprotocol.io/specification/2025-11-25/basic/authorization).

## Verify and troubleshoot a connection

1. Complete the client connection and inspect the requested actions, callback and
   approved reference origins on the consent screen.
2. Ask the assistant to read `automation_capabilities`, then prepare one private
   draft using the granted operations. Confirm the draft in administration.
3. Revoke access and confirm that subsequent tool calls fail. Reconnect with the
   same client ID and secret, review fresh consent and confirm that access resumes.
   Removing the connection instead requires a new registration.

For a failed connection, check that MCP is enabled, the client supports predefined
OAuth registration, and its callback and resource match exactly. A disabled
integration returns 409. A five-minute access-token expiry should use refresh
when **Keep connected** was approved. Reconnect if renewal was declined, the
refresh token expired, the originating session ended, or access was revoked.
Check current membership and staff Google policy before replacing credentials.

Repeated prompts can come from different places:

- **RotaPress sign-in** means a valid current staff session is needed.
- **RotaPress consent** approves actions and renewal for the registered app.
  Unchanged consent can be remembered; adding grants still requires approval.
- **ChatGPT/Claude connection or tool approval** is controlled by that app.
  RotaPress token renewal does not suppress those prompts. In particular,
  publication-tool approval is separate from authentication and should stay enabled.

If the popup shows only **Read website content** after selecting more permissions
in RotaPress, the app requested a narrower grant. Use **Review all allowed actions**
in that popup, approve the intended actions, then refresh the app's tool list and
start a new conversation if it cached the old tools. Check `automation_capabilities`
to see the actual issued grant. A client that independently restricts its scopes
may also need its own scope selection updated.

### Approved permissions but missing tools

An assistant can have a valid token with write permissions while still using a
tool list imported when the connection was read-only. Reconnecting and approving
more actions does not prove the AI app refreshed that list. **Approved** in
RotaPress records your approval; RotaPress cannot inspect the tools loaded into
another app's conversation.

Ask the assistant to call `automation_capabilities` and compare its `grantedScopes`
and `operations` with the tools it can actually call. For example, `calendar:write`
and `calendar_create` in the live response establish that the connection permits
calendar creation, even if the assistant has no calendar tool available. The
calendar feature being enabled alone does not establish permission.

For a ChatGPT connection created in developer mode:

1. Open **Plugins** in ChatGPT and select your RotaPress connection.
2. Select **Refresh** to import the current tools and their descriptions.
3. Check that the needed tools, such as `calendar_read` and `calendar_create`,
   appear in the connection's action list.
4. Start a **new conversation**, select the RotaPress plugin, and retry the task.

These are separate steps: starting a new chat alone can reuse the old imported
list, while refreshing the connection does not replace tools already loaded into
an existing chat. See OpenAI's [connection refresh instructions](https://developers.openai.com/plugins/deploy/connect-chatgpt#refresh-metadata).
Published plugins follow their publisher's tool-update review process instead.

If the refreshed action list is still incomplete, check the AI app's selected
actions and workspace restrictions, then inspect its tool-import errors. If the
live capability response itself lacks the required scope, return to RotaPress
permissions and fresh consent. Do not keep saving or recreating a connection whose
live grant is already correct; saving permissions revokes its current tokens.

### Other connection problems

An **AI connection unavailable** page means the connection request could not
continue. Open AI assistants from that page. If you removed the connection,
connect the app again; an app with a client ID made in RotaPress needs a new one
from **Developer → Client ID**, entered in the AI app. Signing in cannot restore
removed credentials. "This app is not one that can connect by itself" means its
callback is not a recognised one: create a client ID for it. Older versions could report `client_id is required` even when the
app supplied an ID for a registration that had already been removed.

Connection failures are separate from Google sign-in errors. A valid pending
request resumes on the connection review page after sign-in. Signing out from
that sign-in screen retains the connection destination, so signing back in can
continue the same request. You have ten minutes from the moment the AI app opened
RotaPress to sign in and review; after that, start a new one from your AI app.
No access is approved automatically.

If the AI app asks to reconnect after every action, confirm that **Keep connected**
was approved and that the app stores and uses the latest rotated refresh token.
For an older connection created without renewal, reconnect it once and approve
that option. Previously expired or revoked refresh tokens can also need one
reconnection after an update. Reuse the existing client ID and secret while its
registration is still active; ordinary renewal does not require creating a new
OAuth connection. Normal tool calls should not need a new OAuth browser flow.

If opening the connection displays `Cross-origin access is not allowed.` before
sign-in or consent, the installation is blocking the incoming browser navigation.
Update the application and check any additional proxy rules: top-level GET
navigation must reach `/api/auth/oauth2/authorize` and its signed handoff at
`/api/automation/oauth/sign-in`. Keep cross-site API requests and account mutations
protected; changing the callback or adding reference websites does not fix this error.

Keep tokens and client secrets out of screenshots and logs. Automated protocol
tests use isolated local infrastructure; they cannot verify a provider account's
configuration. Contributor checks are described in the
[security guide](../development/automation-security.md) and [testing guide](../development/testing.md).
