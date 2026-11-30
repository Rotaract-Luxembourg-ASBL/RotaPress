/*
 * The owner recovery link's secret, moved from the link's URL fragment into an
 * HttpOnly cookie that only the recovery requests receive. It never enters a
 * query string, an access log or script-readable storage, and it survives the
 * sign-in that recovery needs. It expires with the link.
 */
const cookieName = "rotapress_recovery";

/**
 * The opened link's secret, or "" when there is none. A browser sends one such
 * cookie; several (one planted for a wider path or domain) count as none rather
 * than letting the first one win.
 */
export function readRecoveryLink(headers: Headers): string {
  const values =
    headers
      .get("cookie")
      ?.split(";")
      .map((part) => part.trim())
      .filter((part) => part.startsWith(`${cookieName}=`))
      .map((part) => part.slice(cookieName.length + 1)) ?? [];
  const [value] = values;
  return values.length === 1 && /^[A-Za-z0-9_-]{43}$/u.test(value ?? "") ? value! : "";
}

/** An empty secret clears the cookie. */
export function recoveryCookie(secret: string, secure: boolean): string {
  return `${cookieName}=${secret}; Path=/api/recovery; HttpOnly; SameSite=Strict; Max-Age=${secret ? 3600 : 0}${secure ? "; Secure" : ""}`;
}
