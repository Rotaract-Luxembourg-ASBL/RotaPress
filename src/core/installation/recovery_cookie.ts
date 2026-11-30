/*
 * The owner recovery link's secret, moved from the link's URL fragment into an
 * HttpOnly cookie that only the recovery requests receive. It never enters a
 * query string, an access log or script-readable storage, and it survives the
 * sign-in that recovery needs. It expires with the link.
 */
const cookieName = "rotapress_recovery";

export function readRecoveryLink(headers: Headers): string {
  const value =
    headers
      .get("cookie")
      ?.split(";")
      .map((part) => part.trim())
      .find((part) => part.startsWith(`${cookieName}=`))
      ?.slice(cookieName.length + 1) ?? "";
  return /^[A-Za-z0-9_-]{43}$/u.test(value) ? value : "";
}

/** An empty secret clears the cookie. */
export function recoveryCookie(secret: string, secure: boolean): string {
  return `${cookieName}=${secret}; Path=/api/recovery; HttpOnly; SameSite=Strict; Max-Age=${secret ? 3600 : 0}${secure ? "; Secure" : ""}`;
}
