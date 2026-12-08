/**
 * Permit only implemented local entry points; never accept an arbitrary return URL.
 * With the member portal off, the portal and unknown destinations lead to the
 * website: sign-in itself then sends staff on to administration.
 */
export function signInDestination(
  next: string | null,
  memberPortal = true,
): string {
  const fallback = memberPortal ? "/membership" : "/";
  if (next === "/membership") return fallback;
  const fixed = [
    "/setup",
    "/admin",
    "/admin/settings",
    "/admin/settings?tab=backups",
    "/admin/calendar",
    "/admin/integrations/google",
    "/admin/integrations/automation",
    "/admin/integrations/rest",
    "/admin/integrations/mcp",
    "/admin/integrations/automation/docs",
    "/admin/integrations/automation/authorize",
    "/oauth/continue",
    "/membership",
    "/recovery",
    "/guest",
    "/registrations",
    "/calendar",
    "/calendar?tab=subscriptions",
  ];
  if (next && fixed.includes(next)) return next;
  // These are the destinations already emitted by the reusable public form UI.
  if (
    next &&
    (new RegExp(`^/forms/${uuid}$`).test(next) ||
      new RegExp(`^/events/${uuid}/(en|fr|lb)/(registration|website)$`).test(
        next,
      ) ||
      // A booking's QR code, scanned by event staff who still have to sign in.
      /^\/check-in\/[A-Za-z0-9_-]{22}$/.test(next))
  )
    return next;
  return (next ? listDestination(next) : null) ?? fallback;
}

const uuid = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const origin = "http://club.invalid";
const page = (value: string) => /^[1-9][0-9]{0,5}$/.test(value);
const search = (value: string) => value.length <= 200;
const bookings: Record<string, (value: string) => boolean> = {
  bookingsPage: page,
  bookingsStatus: (value) => ["all", "confirmed", "cancelled"].includes(value),
  bookingsSearch: search,
};
const invitations: Record<string, (value: string) => boolean> = {
  invitationsPage: page,
  invitationsSearch: search,
};
const invitation: Record<string, (value: string) => boolean> = {
  returnTo: (value) => {
    const list = listDestination(value);
    return list === "/guest" || Boolean(list?.startsWith("/guest?"));
  },
};

/**
 * The booking and invitation lists keep their page, filter and search in
 * sign-in links, and an invitation keeps the list it was opened from. Only
 * those keys are accepted, once each, on an unchanged local path.
 */
function listDestination(next: string): string | null {
  if (!next.startsWith("/") || next.startsWith("//") || next.includes("\\"))
    return null;
  let url: URL;
  try {
    url = new URL(next, origin);
  } catch {
    return null;
  }
  const canonical = url.pathname + url.search;
  if (url.origin !== origin || (next !== canonical && next !== `${canonical}?`))
    return null;
  const rules =
    url.pathname === "/registrations"
      ? bookings
      : url.pathname === "/guest"
        ? invitations
        : new RegExp(`^/guest/${uuid}/${uuid}$`).test(url.pathname)
          ? invitation
          : null;
  if (!rules) return null;
  const seen = new Set<string>();
  for (const [key, value] of url.searchParams) {
    const valid = Object.hasOwn(rules, key) && rules[key](value);
    if (!valid || seen.has(key)) return null;
    seen.add(key);
  }
  return canonical;
}

/** Return failed Google flows to sign-in without losing the supported destination. */
export function signInErrorCallbackURL(
  returnTo: string,
  reauth = false,
): string {
  // The website default (member portal off) needs no destination of its own.
  if (returnTo === "/" && !reauth) return "/sign-in";
  const query = new URLSearchParams({ next: signInDestination(returnTo) });
  if (reauth) query.set("reauth", "1");
  return `/sign-in?${query.toString()}`;
}
