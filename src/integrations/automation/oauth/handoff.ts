/**
 * How long a person has to sign in and review an AI app's request before the
 * app has to be asked again: the lifetime of the pending-request cookie.
 *
 * The provider's signed request lasts only as long as an authorization code
 * (`codeExpiresIn`, two minutes), which a sign-in by emailed code often exceeds.
 * The cookie used to outlive it, so the last eight minutes always ended in
 * "this request expired". Within this window an expired request is now started
 * again at the authorization endpoint with the app's own parameters; codes keep
 * their two minutes.
 */
export const oauthHandoffSeconds = 600;

/** What the app itself sent. The provider's signed continuation is never reused. */
export const requestParameters = [
  "response_type",
  "client_id",
  "redirect_uri",
  "resource",
  "scope",
  "state",
  "code_challenge",
  "code_challenge_method",
  "nonce",
  "login_hint",
  "max_age",
  "response_mode",
] as const;

/**
 * The authorization address that restarts a request whose signed hand-off has
 * expired inside the hand-off window, or null when it is still valid, too old or
 * incomplete. Restarting is an ordinary authorization request to this server:
 * it grants nothing by itself, and the provider validates every parameter again.
 */
export function restartExpiredOAuthRequest(
  signedQuery: string | null | undefined,
  now = Date.now(),
): string | null {
  if (!signedQuery || signedQuery.length > 6000) return null;
  const signed = new URLSearchParams(signedQuery);
  const expires = Number(signed.get("exp")) * 1000;
  const issued = Number(signed.get("ba_iat"));
  if (
    !Number.isFinite(expires) ||
    !Number.isFinite(issued) ||
    expires <= 0 ||
    issued <= 0 ||
    expires > now ||
    issued > now ||
    issued + oauthHandoffSeconds * 1000 <= now
  )
    return null;
  const query = new URLSearchParams();
  for (const key of requestParameters) {
    const values = signed.getAll(key);
    if (values.length > 1) return null;
    if (values.length === 1) query.set(key, values[0]!);
  }
  for (const required of ["client_id", "redirect_uri", "state", "resource"])
    if (!query.get(required)) return null;
  // The person has just signed in; only an explicit consent prompt is kept.
  if ((signed.get("prompt") ?? "").split(/\s+/).includes("consent"))
    query.set("prompt", "consent");
  return `/api/auth/oauth2/authorize?${query}`;
}

/**
 * The authorization address for a request that waited for the person to sign
 * in (app_requests.ts keeps the app's own parameters, marked `rp_app`), or null
 * for anything else. Like a restart, it is an ordinary request to this server.
 */
export function resumeAppRequest(
  pending: string | null | undefined,
): string | null {
  if (!pending || pending.length > 6000) return null;
  const kept = new URLSearchParams(pending);
  if (kept.get("rp_app") !== "1") return null;
  const query = new URLSearchParams();
  for (const key of requestParameters) {
    const values = kept.getAll(key);
    if (values.length > 1) return null;
    if (values.length === 1) query.set(key, values[0]!);
  }
  for (const required of ["client_id", "redirect_uri", "state"])
    if (!query.get(required)) return null;
  return `/api/auth/oauth2/authorize?${query}`;
}
