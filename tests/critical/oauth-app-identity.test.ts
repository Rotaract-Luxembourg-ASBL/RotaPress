import { describe, expect, it, vi } from "vitest";

vi.mock("@/core/config", () => ({
  config: { BETTER_AUTH_SECRET: "synthetic-secret-".repeat(4) },
}));

const claudeCallback = "https://claude.ai/api/mcp/auth_callback";

describe("C14 which AI apps may connect by themselves", () => {
  it("recognises an app by its documented callback, never by a look-alike", async () => {
    const { appForCallback, callbackCovered } =
      await import("../../src/integrations/automation/oauth/known_apps");
    expect(appForCallback(claudeCallback)).toMatchObject({
      label: "Claude",
      local: false,
    });
    expect(
      appForCallback("https://chatgpt.com/connector_platform_oauth_redirect"),
    ).toMatchObject({ label: "ChatGPT" });
    // ChatGPT's per-connector callback ends in one identifier.
    expect(
      appForCallback("https://chatgpt.com/connector/oauth/abc_123-DEF"),
    ).toMatchObject({ label: "ChatGPT" });
    for (const local of [
      "http://127.0.0.1:33418/",
      "http://localhost:8976/callback",
      "http://[::1]:5000/oauth/callback",
      "http://127.0.0.1/callback",
    ])
      expect(appForCallback(local), local).toMatchObject({ local: true });
    for (const other of [
      "https://claude.ai.example.org/api/mcp/auth_callback",
      "https://example.org/claude.ai/api/mcp/auth_callback",
      `${claudeCallback}/more`,
      `${claudeCallback}?next=https://example.org`,
      `${claudeCallback}#fragment`,
      "https://claude.ai:8443/api/mcp/auth_callback",
      "https://user@claude.ai/api/mcp/auth_callback",
      "http://claude.ai/api/mcp/auth_callback",
      "https://claude.ai/api/mcp/../mcp/auth_callback",
      "https://chatgpt.com/connector/oauth/",
      "https://chatgpt.com/connector/oauth/a/b",
      "https://chatgpt.com/connector/oauth/..",
      "https://chatgpt.com/connector/oauth/a%2Fb",
      "http://127.1/callback",
      "http://2130706433/callback",
      "http://0.0.0.0:8000/callback",
      "http://192.168.1.10:8000/callback",
      "http://localhost.example.org/callback",
      "http://127.0.0.1:8000/callback?x=1",
      "https://127.0.0.1/callback",
      "com.example.app:/callback",
      "javascript:alert(1)",
      "",
    ])
      expect(appForCallback(other), other).toBeNull();
    // Addresses match exactly; on this computer only the port may differ.
    expect(callbackCovered([claudeCallback], claudeCallback)).toBe(true);
    expect(
      callbackCovered(
        ["http://127.0.0.1:33418/callback"],
        "http://127.0.0.1:50123/callback",
      ),
    ).toBe(true);
    expect(
      callbackCovered(
        ["http://localhost/callback"],
        "http://localhost:9/callback",
      ),
    ).toBe(true);
    for (const [registered, requested] of [
      ["http://127.0.0.1:33418/callback", "http://127.0.0.1:33418/other"],
      ["http://127.0.0.1:33418/callback", "http://localhost:33418/callback"],
      [claudeCallback, "https://chatgpt.com/connector_platform_oauth_redirect"],
      [claudeCallback, "http://127.0.0.1:1/api/mcp/auth_callback"],
    ])
      expect(callbackCovered([registered!], requested!), requested).toBe(false);
  });

  it("issues a self-registration that only this installation can have signed", async () => {
    const identity =
      await import("../../src/integrations/automation/oauth/app_identity");
    const issued = identity.issueRegisteredApp(
      {
        client_name: "  Synthetic\u0000 ‮app  ",
        redirect_uris: ["http://127.0.0.1:1/callback", claudeCallback],
        token_endpoint_auth_method: "client_secret_post",
        software_id: "ignored",
      },
      1_700_000_000_000,
    );
    expect(issued.identity).toMatchObject({
      kind: "registered",
      name: "Synthetic app",
      redirectUris: ["http://127.0.0.1:1/callback", claudeCallback],
      authentication: "client_secret_post",
    });
    expect(issued.issuedAt).toBe(1_700_000_000);
    const id = issued.identity.id;
    expect(identity.appIdentityKind(id)).toBe("registered");
    expect(identity.readRegisteredApp(id)).toEqual(issued.identity);
    expect(identity.registeredAppSecretMatches(id, issued.secret!)).toBe(true);
    expect(identity.registeredAppSecretMatches(id, `${issued.secret}x`)).toBe(
      false,
    );
    // The same registration twice is the same app; another one has another secret.
    const other = identity.issueRegisteredApp(
      {
        redirect_uris: [claudeCallback],
        token_endpoint_auth_method: "client_secret_post",
      },
      1_700_000_000_000,
    );
    expect(other.identity.name).toBe("AI app");
    // One registration is one app: two vendors' callbacks are refused, a
    // vendor's beside ones on this computer are not.
    expect(() =>
      identity.issueRegisteredApp({
        redirect_uris: [
          claudeCallback,
          "https://chatgpt.com/connector_platform_oauth_redirect",
        ],
      }),
    ).toThrow(expect.objectContaining({ code: "invalid_redirect_uri" }));
    expect(
      identity.issueRegisteredApp({
        redirect_uris: ["https://vscode.dev/redirect", "http://127.0.0.1:1/"],
      }).identity.redirectUris,
    ).toHaveLength(2);
    expect(identity.registeredAppSecretMatches(id, other.secret!)).toBe(false);
    // Changing what the ID says, or its signature, makes it nobody's.
    const [body, mac] = id.slice(4).split(".");
    const edited = Buffer.from(
      JSON.stringify({
        ...JSON.parse(Buffer.from(body!, "base64url").toString("utf8")),
        r: ["https://apps.example.org/callback"],
      }),
    ).toString("base64url");
    for (const forged of [
      `rpa_${edited}.${mac}`,
      `rpa_${body}.${mac!.slice(0, -2)}AA`,
      `rpa_${body}`,
      `rpa_${body}.${mac}.extra`,
      "rpa_",
      `rpa_${"a".repeat(1300)}`,
    ])
      expect(identity.readRegisteredApp(forged), forged).toBeNull();
    expect(identity.appIdentityKind("synthetic-client")).toBeNull();
    expect(identity.appIdentityKind("http://claude.ai/client.json")).toBeNull();
  });

  it("reads a published client document only from a public https address that names itself", async () => {
    const { AppDocuments, documentAddress, documentIdentity } =
      await import("../../src/integrations/automation/oauth/app_identity");
    const address = "https://claude.ai/oauth/client.json";
    expect(documentAddress(address)?.hostname).toBe("claude.ai");
    for (const refused of [
      "https://claude.ai",
      "https://claude.ai/",
      "http://claude.ai/oauth/client.json",
      "https://claude.ai/oauth/client.json?x=1",
      "https://claude.ai/oauth/client.json#x",
      "https://claude.ai/oauth/../client.json",
      "https://claude.ai//client.json",
      "https://user:pass@claude.ai/client.json",
      "https://127.0.0.1/client.json",
      "https://localhost/client.json",
      "https://192.168.1.1/client.json",
      "https://[::1]/client.json",
    ])
      expect(documentAddress(refused), refused).toBeNull();
    const document = {
      client_id: address,
      client_name: "Claude",
      redirect_uris: [claudeCallback, claudeCallback],
      token_endpoint_auth_method: "none",
    };
    expect(documentIdentity(address, JSON.stringify(document))).toEqual({
      kind: "document",
      id: address,
      name: "Claude",
      redirectUris: [claudeCallback],
      authentication: "none",
    });
    for (const changes of [
      { client_id: "https://claude.ai/oauth/other.json" },
      { client_secret: "invented" },
      { token_endpoint_auth_method: "client_secret_basic" },
      { token_endpoint_auth_method: "private_key_jwt" },
      { redirect_uris: [] },
      { redirect_uris: "https://claude.ai/api/mcp/auth_callback" },
      {
        redirect_uris: [
          claudeCallback,
          "https://chatgpt.com/connector/oauth/synthetic",
        ],
      },
    ])
      expect(
        () =>
          documentIdentity(
            address,
            JSON.stringify({ ...document, ...changes }),
          ),
        JSON.stringify(changes),
      ).toThrow();
    expect(() => documentIdentity(address, "<html>")).toThrow();
    // Fetched once, remembered briefly, failures for a shorter time.
    let now = 0;
    const answers = [
      { status: 200, type: "application/json", text: JSON.stringify(document) },
      { status: 404, type: "text/html", text: "" },
      { status: 200, type: "text/html", text: JSON.stringify(document) },
      { status: 200, type: "application/json", text: JSON.stringify(document) },
    ];
    const read = vi.fn(async () => answers.shift()!);
    const documents = new AppDocuments({ read }, () => now);
    expect((await documents.read(address)).name).toBe("Claude");
    expect((await documents.read(address)).name).toBe("Claude");
    expect(read).toHaveBeenCalledTimes(1);
    expect(read).toHaveBeenCalledWith(address, 16384);
    now = 301_000;
    await expect(documents.read(address)).rejects.toMatchObject({
      code: "OAUTH_APP_DOCUMENT_UNAVAILABLE",
    });
    await expect(documents.read(address)).rejects.toBeDefined();
    expect(read).toHaveBeenCalledTimes(2);
    now += 61_000;
    await expect(documents.read(address)).rejects.toBeDefined();
    now += 61_000;
    expect((await documents.read(address)).id).toBe(address);
    expect(read).toHaveBeenCalledTimes(4);
    // An address that is not a public https one is never fetched.
    await expect(
      documents.read("https://127.0.0.1/client.json"),
    ).rejects.toMatchObject({ code: "OAUTH_APP_DOCUMENT_INVALID" });
    expect(read).toHaveBeenCalledTimes(4);
  });
});
