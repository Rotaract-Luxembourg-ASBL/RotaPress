/** Portal addresses that disappear from the website while the member portal is off. */
export function isMemberPortalHref(href: string) {
  if (!href.startsWith("/")) return false;
  // A malformed address is never a portal link; the caller decides whether it is safe.
  try {
    const url = new URL(href, "http://club.invalid");
    if (url.pathname === "/membership") return true;
    if (url.pathname !== "/sign-in") return false;
    // A sign-in link without a destination leads to the portal too.
    const next = url.searchParams.get("next");
    return !next || new URL(next, url).pathname === "/membership";
  } catch {
    return false;
  }
}
