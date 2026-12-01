# Google sign-in integration

Manage Google at **Settings → Google sign-in**, `/admin/integrations/google`.
The integration uses the existing Better Auth identity system. Google authentication
does not approve membership, assign a role or grant access to an event or guest record.

## Configure and verify

1. Use a Google OAuth **Web application** client belonging to the club. Configure
   its consent screen and permitted test users when the Google project is in testing.
2. Copy the exact redirect URI shown by RotaPress into Google's authorized redirect
   URIs. For the default local app it is
   `http://127.0.0.1:3000/api/auth/callback/google`. The origin comes from the
   installation's `APP_URL`, not an untrusted request header or an editable form field.
3. A recently signed-in owner enters the client ID and secret and chooses **Save
   Google keys**. Saving keeps Google sign-in off. The secret is write-only and clears from the form
   after a successful save. A changed client ID requires a new secret.
4. Choose **Turn on Google sign-in**. This shows the sign-in option; it does not
   claim that Google has accepted the keys.
5. **Sign in with Google to check** starts the normal Better Auth redirect flow. Complete the
   real Google consent/sign-in and return to the integration. Only a successful
   callback and session creation can record a verification time.

For Google-only access, the owner first signs in successfully using
the current Google configuration, then changes **Settings → Sign-in options →
Sign-in method**. This is the platform-wide login choice for staff,
members and guests. The server rechecks the current provider revision inside the
settings transaction.
Choose **Google only** to disable email-code requests, email-code sign-in and use
of existing email sessions. Choose **Email code or Google** to allow both
methods (Google also needs an enabled integration). Linked Google accounts do not
turn email sessions into Google sessions. The protected local owner recovery
procedure is documented in
[local development](../development/local-development.md).

Google-only policy removes the email form from every `/sign-in` destination,
including the website's member login, guest access and administration. It uses a
compact card with the published club identity and explains the relevant approval
requirements. A failed or unavailable Google connection does not offer email as a
fallback. Return destinations never choose the authentication policy. Ordinary
sign-in continues to the member account; staff links retain their workspace
destination.
Login uses the published club identity with a focused account panel. Its title and
explanation match the destination: membership, staff workspace, calendar or AI
connection. Identity confirmation has its own explanation. Google cancellation
returns to the same supported destination so the person can retry.

In **Settings → Sign-in options**, customize the staff workspace's welcome
heading, message and label, and the Google button for all installed-club login
screens (light, dark or neutral; rounded, pill or square).
The Google mark and sign-in wording are retained. These settings save immediately;
public logo changes still follow Website publication.

Initial installation still requires the nominated owner's protected email
verification and expiring claim. It precedes the installed club's sign-in policy.
Existing installations keep their saved choice and appearance; a saved Google-only
choice now applies to all login routes. Membership and event permissions remain
separate.

### Managed accounts or personal Gmail

In **Settings → Google sign-in**, leave **Managed Google domain** empty to
accept any Google account, including Gmail. Enter a domain such as `your-club.example`
to require managed accounts for that domain. Do not include `@` or a URL.
This applies to all Google sign-ins. When Google only is selected, members and
guests also need an account from that domain. To allow personal Gmail, leave it blank.

The domain guides Google's account chooser and the pinned Better Auth provider
checks Google's verified `hd` claim. An email suffix alone is insufficient.
Google controls the chooser and may still offer an option to use another account;
that does not bypass the server check. See [Google's hosted-domain documentation](https://developers.google.com/identity/openid-connect/openid-connect#hd-param).

Changing a domain follows the credential review flow and invalidates previous
Google sessions. If access is Google-only, first restore email-or-Google
policy using your current Google session, save the domain, enable Google again,
complete a real sign-in with an allowed account, and then restore Google-only.
This preserves a recovery path when domain or credential settings are wrong.
Membership and staff approval are always separate.

## Permissions, credentials and lifecycle

- Staff with `integrations.manage` can read connection status and setup details.
  Credential/lifecycle changes require `ownership.manage`, a verified identity and
  identity confirmation within the club's re-confirmation window (12 hours unless
  the owner changes it), sooner if the browser or trusted network address changes. The server reloads current membership
  after acquiring the same organization lock used by sensitive changes.
- Secrets are AES-256-GCM encrypted with `INTEGRATION_ENCRYPTION_KEY`, bound to the
  organization/provider. APIs return only the client ID, status and `hasSecret`.
  Secrets, OAuth codes, state, tokens and provider responses are not logged or audited.
- Saves use an expected version. Concurrent changes fail without overwriting the
  other owner's configuration. Audit entries record actions and IDs, never credentials.
- Saving, enabling, disabling or removing advances the configuration revision and
  invalidates previous Google sessions and unfinished flows. Email sessions are
  usable only under the email-or-Google policy. Existing linked accounts and
  membership records are retained.
- Every request and scheduled actor check rejects obsolete Google session revisions.
  The library session endpoint also returns no active session for an obsolete Google
  configuration. Credentials cannot be changed while club policy requires Google;
  the owner must deliberately restore email-or-Google policy first.
- Google credentials are managed only in this integration. Environment credentials
  cannot enable Google or reactivate a disconnected connection. When upgrading an
  older installation that used environment credentials, save them in Settings → Google sign-in
  and keep a verified email owner session until setup is complete. Sessions without
  a recorded provider revision must sign in again.

## Sensitive changes and session continuity

The same policy applies platform-wide to sensitive credential, account and
permission changes, for both email-code and Google sign-in. One sign-in allows
these changes for **12 hours** by default. The owner can choose every hour, every
12 hours, once a day or once a week (the length of a sign-in) under **Settings →
Sign-in options → Sign in again before sensitive changes**; changing it needs a
recent sign-in and is recorded in the audit log. Ordinary session refresh does not
extend the window. Routine editing continues under the normal active-session policy.

Using a different browser or device than at sign-in requires identity confirmation
sooner. RotaPress compares the browser family (Chrome, Edge, Firefox, Safari and so
on) and the platform (Windows, macOS, iOS, Android and so on), so an automatic
browser or system update is not a change; an unrecognised client must match the
recorded browser text exactly. When `ROTAPRESS_PROXY=trusted`, a changed or missing valid
`X-Real-IP` is also a reason to confirm identity. Configure this only behind a
private upstream whose edge overwrites that header; arbitrary browser forwarding
headers are not trusted. Without that proxy, network continuity cannot be verified:
the time and browser checks still apply. Older sessions without a recorded browser
or address use the available evidence and the same window.

In administration, a refused change opens **Confirm it's you**: get an email code
(or continue with Google) without leaving the page, then try the change again. Use
**Sign in again** or the screen's sign-in link to confirm with the same account;
signing out first is unnecessary. The new Better Auth session records the current
browser and network. This does not change Google-only policy, membership approval,
session expiry or revocation. Delegated AI calls use the originating session and
are not compared with the AI provider's separate IP address.

## OAuth boundaries

The pinned Better Auth implementation owns OAuth state, signed state cookies,
PKCE, code exchange, provider identity verification, account linking and sessions.
For Google authentication, only redirect sign-in and the GET callback are exposed.
Browser-supplied ID tokens, scope overrides, provider metadata and alternate linking
endpoints are rejected. Return URLs are restricted to known local routes. Minimum
Google scopes are `openid`, `email` and `profile`, with online access.

Server-only OAuth state binds each flow to its configuration revision. The callback
must match both its request snapshot and the currently enabled configuration before
user/link changes and again before session creation. Better Auth can perform the
code exchange before the application revision check; a stale flow cannot create an
accepted application session. Revision checks after session creation also close a
concurrent-disable race. A configuration verification timestamp uses a matching
enabled revision and is recorded only after session creation.

Google must report a verified email. Automatic linking requires the local email to
be verified and to match the Google address; a linked account does not turn an
email-authenticated session into a Google session. Password endpoints remain disabled.
Existing OTP hashing, expiry, attempt limits, origin checks, bounded request bodies,
database rate limits and private/no-store responses continue to apply.

## Troubleshooting

If verification fails, compare the exact callback URL, confirm that the Google
client is a Web application, and check its consent-screen audience or test-user
list. For managed accounts, check the configured domain and use an account from
that domain. After changing credentials or domain settings, enable the integration
and complete a new Google sign-in before selecting Google-only access.

Verification requires a completed Google callback with your configured client and
account. Saved settings or automated local checks cannot establish that access.
Never paste provider tokens into RotaPress or use them as session credentials.

Official references: [Better Auth Google](https://www.better-auth.com/docs/authentication/google),
[OAuth state](https://www.better-auth.com/docs/concepts/oauth) and
[security options](https://www.better-auth.com/docs/reference/options).
