import { isIP } from "node:net";

/** Enable only behind a private upstream whose edge overwrites X-Real-IP.
 * The supplied Caddy recipe does this. Browser forwarding chains are ignored. */
export function authenticationAddress(
  headers: Headers,
  proxy: "none" | "trusted",
) {
  if (proxy === "trusted") {
    const address = headers.get("x-real-ip")?.trim() ?? "";
    if (isIP(address)) return address;
  }
  return "127.0.0.1";
}

function canonicalAddress(value: string | null | undefined) {
  const address = value?.trim() ?? "";
  const family = isIP(address);
  if (!family) return null;
  return family === 6 ? new URL(`http://[${address}]`).hostname : address;
}

// Order matters: Chromium-based browsers also name Chrome and Safari.
const browserFamilies: [RegExp, string][] = [
  [/\b(?:Edg|EdgA|EdgiOS)\//, "edge"],
  [/\b(?:OPR|OPiOS)\//, "opera"],
  [/\bSamsungBrowser\//, "samsung"],
  [/\b(?:Firefox|FxiOS)\//, "firefox"],
  [/\b(?:Chrome|CriOS|Chromium)\//, "chrome"],
  [/\bVersion\/[\d.]+.*\bSafari\//, "safari"],
];
const platforms: [RegExp, string][] = [
  [/\b(?:iPhone|iPad|iPod)\b/, "ios"],
  [/\bAndroid\b/, "android"],
  [/\bCrOS\b/, "chromeos"],
  [/\bWindows\b/, "windows"],
  [/\bMacintosh\b/, "macos"],
  [/\bLinux\b/, "linux"],
];

/** Browser family and platform without version numbers, so an automatic
 * browser or system update is the same browser. Anything unrecognised keeps
 * the exact string: an unknown client must match exactly. */
export function browserSignature(userAgent: string): string {
  const family = browserFamilies.find(([pattern]) => pattern.test(userAgent));
  const platform = platforms.find(([pattern]) => pattern.test(userAgent));
  return family && platform
    ? `${family[1]}/${platform[1]}`
    : `exact:${userAgent}`;
}

/** Compare with the library's sign-in snapshot, not sliding session updatedAt.
 * Forwarded IPs are useful only behind the configured, overwriting proxy.
 * A missing legacy snapshot cannot establish a network/browser change.
 */
export function sessionContextChanged(
  session: { ipAddress?: string | null; userAgent?: string | null },
  headers: Headers,
  proxy: "none" | "trusted",
): boolean {
  if (session.userAgent) {
    const current = headers.get("user-agent");
    if (
      !current ||
      browserSignature(session.userAgent) !== browserSignature(current)
    )
      return true;
  }
  const original = canonicalAddress(session.ipAddress);
  return proxy === "trusted" && original !== null
    ? original !== canonicalAddress(headers.get("x-real-ip"))
    : false;
}
