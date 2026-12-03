/**
 * The AI apps that may ask to connect without an administrator first creating
 * a client ID for them. An app is recognised by where it asks the sign-in
 * result to be sent, never by the name it gives itself: these are the callback
 * addresses the vendors document, plus apps running on the person's own
 * computer. Any other app is added by hand under AI assistants.
 *
 * Sources are listed in docs/guides/mcp-clients.md. Add an address here only
 * from the vendor's own documentation.
 */
export type KnownApp = {
  key: string;
  label: string;
  /** Exact callback addresses. */
  callbacks: readonly string[];
  /** Callback addresses that end in one identifier chosen by the vendor. */
  callbackPrefixes: readonly string[];
};

export const knownApps: readonly KnownApp[] = [
  {
    key: "claude",
    label: "Claude",
    callbacks: ["https://claude.ai/api/mcp/auth_callback"],
    callbackPrefixes: [],
  },
  {
    key: "chatgpt",
    label: "ChatGPT",
    callbacks: ["https://chatgpt.com/connector_platform_oauth_redirect"],
    callbackPrefixes: ["https://chatgpt.com/connector/oauth/"],
  },
  {
    key: "vscode",
    label: "Visual Studio Code",
    callbacks: ["https://vscode.dev/redirect"],
    callbackPrefixes: [],
  },
  {
    key: "cursor",
    label: "Cursor",
    callbacks: ["https://www.cursor.com/agents/mcp/oauth/callback"],
    callbackPrefixes: [],
  },
  {
    key: "perplexity",
    label: "Perplexity",
    callbacks: [
      "https://www.perplexity.ai/rest/connections/oauth_callback",
      "https://enterprise.perplexity.ai/rest/connections/oauth_callback",
    ],
    callbackPrefixes: [],
  },
  {
    key: "copilot-studio",
    label: "Microsoft Copilot Studio",
    callbacks: [],
    callbackPrefixes: ["https://global.consent.azure-apim.net/redirect/"],
  },
];

const loopbackHosts = new Set(["127.0.0.1", "localhost", "[::1]"]);

/** An http callback on this computer: `http://127.0.0.1:PORT/path`. */
export function loopbackCallback(value: string): boolean {
  if (!URL.canParse(value) || /[\\#?]/.test(value)) return false;
  const url = new URL(value);
  return (
    url.protocol === "http:" &&
    loopbackHosts.has(url.hostname) &&
    !url.username &&
    !url.password &&
    // The raw text names the loopback host itself, not a look-alike.
    /^http:\/\/(?:127\.0\.0\.1|localhost|\[::1\])(?::\d{1,5})?(?:\/|$)/.test(
      value,
    )
  );
}

export type RecognisedApp = {
  key: string;
  label: string;
  /** Runs on the person's own computer and receives the result there. */
  local: boolean;
};

/** Which known app a callback address belongs to, or null. */
export function appForCallback(value: string): RecognisedApp | null {
  if (typeof value !== "string" || value.length > 500) return null;
  if (loopbackCallback(value))
    return { key: "local", label: "An app on this computer", local: true };
  if (!URL.canParse(value) || /[\\#?]/.test(value)) return null;
  const url = new URL(value);
  // Already in the form a browser would send it to: no dot segments, no
  // escapes a parser would rewrite into a different address.
  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    url.port ||
    url.href !== value
  )
    return null;
  for (const app of knownApps) {
    if (app.callbacks.includes(value))
      return { key: app.key, label: app.label, local: false };
    for (const prefix of app.callbackPrefixes)
      if (
        value.startsWith(prefix) &&
        /^[A-Za-z0-9._~-]{1,200}$/.test(value.slice(prefix.length))
      )
        return { key: app.key, label: app.label, local: false };
  }
  return null;
}

/**
 * The vendors' apps a list of callbacks belongs to, each once. Callbacks on
 * this computer and unrecognised ones are left out. An app that names itself
 * may use one vendor's callbacks only (app_identity.ts), so what it is called
 * never depends on which of them a request uses.
 */
export function vendorApps(callbacks: readonly string[]): RecognisedApp[] {
  const apps = new Map<string, RecognisedApp>();
  for (const callback of callbacks) {
    const app = appForCallback(callback);
    if (app && !app.local) apps.set(app.key, app);
  }
  return [...apps.values()];
}

/**
 * Whether a callback the app registered or published covers the one it now
 * asks for. Addresses match exactly; on this computer only the port may differ,
 * because local apps listen on whichever port is free (RFC 8252 section 7.3).
 */
export function callbackCovered(
  registered: readonly string[],
  requested: string,
): boolean {
  if (registered.includes(requested)) return true;
  if (!loopbackCallback(requested)) return false;
  const withoutPort = (value: string) => {
    const url = new URL(value);
    return `${url.hostname}${url.pathname}`;
  };
  return registered.some(
    (candidate) =>
      loopbackCallback(candidate) &&
      withoutPort(candidate) === withoutPort(requested),
  );
}
