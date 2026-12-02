import { issueTransportPair } from "./automation-credentials";
import { randomUUID } from "node:crypto";
import { expect, type APIRequestContext, type Page } from "@playwright/test";
import { and, eq } from "drizzle-orm";
import type { Database } from "@engine";
import { apikey } from "@schema/auth";
import { membership as membershipTable } from "@schema/club";
import { smokeOrigin } from "../../scripts/smoke_origin.mjs";

/** Uses library-issued keys and the owner's actual OTP session in the isolated smoke database. */
export async function automationSecurityJourney(
  owner: Page,
  api: APIRequestContext,
  database: Database,
  key: string,
  mcpKey: string,
) {
  const bearer = { authorization: `Bearer ${key}` };
  const rpc = (name: string, args = {}) => ({
    jsonrpc: "2.0",
    id: 7,
    method: "tools/call",
    params: { name, arguments: args },
  });
  const mcpHeaders = {
    authorization: `Bearer ${mcpKey}`,
    accept: "application/json, text/event-stream",
  };
  for (const name of [
    "website_publish",
    "members_list",
    "credentials_read",
    "__proto__",
  ]) {
    const rejected = await api.post("/api/mcp", {
      headers: mcpHeaders,
      data: rpc(name),
    });
    expect(rejected.status()).toBe(200);
    const answer = await rejected.json();
    // A name that is no tool is a protocol error and reveals nothing else.
    if (name === "credentials_read" || name === "__proto__") {
      expect(answer.result).toBeUndefined();
      expect(answer.error.code).toBe(-32602);
      expect(answer.error.message).toContain("Unknown tool");
      continue;
    }
    // A real tool this key was not granted names the missing grant, in words.
    const result = answer.result;
    expect(result.isError).toBe(true);
    expect(result.structuredContent).toBeUndefined();
    expect(result.content).toEqual([
      {
        type: "text",
        text:
          name === "website_publish"
            ? "This connection needs website:publish."
            : "This connection needs members:read.",
      },
    ]);
  }
  expect(
    (
      await owner.request.post("/api/mcp", {
        data: rpc("automation_capabilities"),
      })
    ).status(),
  ).toBe(401);
  for (const path of ["/api/v1/capabilities", "/api/mcp"]) {
    const mcp = path.endsWith("mcp");
    const method = mcp ? "POST" : "GET";
    const data = mcp ? rpc("automation_capabilities") : undefined;
    // AI apps call the MCP endpoint from their own origin with a key or token
    // (a cookie is refused above); the REST API stays same-origin. The Host is
    // checked on both.
    const cases: [Record<string, string>, number][] = [
      [{ origin: "null" }, mcp ? 200 : 403],
      [{ host: "untrusted.invalid" }, 403],
      [{ "sec-fetch-site": "cross-site" }, mcp ? 200 : 403],
    ];
    for (const [extra, status] of cases)
      expect(
        (
          await api.fetch(path, {
            method,
            headers: { ...mcpHeaders, ...extra },
            data,
          })
        ).status(),
        `${path} ${JSON.stringify(extra)}`,
      ).toBe(status);
  }
  expect(
    (
      await api.post("/api/mcp", {
        headers: { ...mcpHeaders, "content-type": "text/plain" },
        data: "{}",
      })
    ).status(),
  ).toBe(415);
  expect(
    (
      await api.post("/api/mcp", {
        headers: mcpHeaders,
        data: { padding: "x".repeat(262144) },
      })
    ).status(),
  ).toBe(413);
  expect(
    (
      await api.post("/api/v1/imports", {
        headers: bearer,
        data: { padding: "x".repeat(262144) },
      })
    ).status(),
  ).toBe(413);
  expect(
    (
      await api.get("/api/v1/website/content?limit=1&limit=2", {
        headers: bearer,
      })
    ).status(),
  ).toBe(400);
  expect(
    (
      await owner.request.post("/api/admin/integrations/automation", {
        headers: { origin: smokeOrigin },
        data: {
          name: "Invalid escalation",
          scopes: ["website:read"],
          userId: "someone-else",
          organizationId: "someone-else",
        },
      })
    ).status(),
  ).toBe(400);

  const { rest: connection, mcp } = await issueTransportPair(owner, {
    name: "Synthetic contract coverage",
    scopes: [
      "forms:read",
      "forms:write",
      "events:read",
      "events:write",
      "directory:read",
      "directory:write",
      "calendar:read",
      "media:read",
    ],
  });
  const headers = { authorization: `Bearer ${connection.key}` };
  try {
    for (const path of ["forms", "events", "directory", "media", "calendar"])
      expect(
        (await api.get(`/api/v1/${path}`, { headers })).status(),
        path,
      ).toBe(200);
    const formResponse = await api.post("/api/v1/forms", {
      headers,
      data: {
        requestId: randomUUID(),
        kind: "contact",
        title: "API contract contact",
      },
    });
    expect(formResponse.status()).toBe(200);
    const form = (await formResponse.json()).data;
    expect(form.publishedVersionId).toBeNull();
    expect(form).not.toHaveProperty("responses");
    expect(form).not.toHaveProperty("recipients");
    expect(
      (
        await api.patch(`/api/v1/forms/${form.id}`, {
          headers,
          data: {
            expectedRevision: form.draftRevision,
            requestId: randomUUID(),
            definition: { ...form.draft, title: "Updated API contact" },
          },
        })
      ).status(),
    ).toBe(200);
    const eventInput = {
      title: "API draft event",
      description: "Synthetic content",
      startsAt: "2030-06-15T10:00:00Z",
      endsAt: null,
      timezone: "Europe/Luxembourg",
      venue: "To be confirmed",
      visibility: "private",
    };
    const eventResponse = await api.post("/api/v1/events", {
      headers,
      data: { ...eventInput, requestId: randomUUID() },
    });
    expect(eventResponse.status()).toBe(200);
    const event = (await eventResponse.json()).data;
    expect(event.published).toBe(false);
    expect(event).not.toHaveProperty("manager");
    expect(
      (
        await api.patch(`/api/v1/events/${event.id}`, {
          headers,
          data: {
            ...eventInput,
            requestId: randomUUID(),
            title: "Updated API draft event",
            expectedVersion: event.version,
          },
        })
      ).status(),
    ).toBe(200);
    const profile = {
      name: "API draft partner",
      category: "partner",
      description: "Synthetic profile",
      website: "",
      logoId: null,
    };
    const directoryResponse = await api.post("/api/v1/directory", {
      headers,
      data: { ...profile, requestId: randomUUID() },
    });
    expect(directoryResponse.status()).toBe(200);
    const partner = (await directoryResponse.json()).data;
    expect(partner.published).toBeNull();
    expect(
      (
        await api.patch(`/api/v1/directory/${partner.id}`, {
          headers,
          data: {
            expectedVersion: partner.version,
            requestId: randomUUID(),
            profile: { ...profile, name: "Updated API partner" },
          },
        })
      ).status(),
    ).toBe(200);
    const [linked] = await database
      .select({ referenceId: apikey.referenceId })
      .from(apikey)
      .where(eq(apikey.id, connection.id));
    const userId = linked!.referenceId;
    const membership = await database
      .select({ id: membershipTable.id, role: membershipTable.role })
      .from(membershipTable)
      .where(
        and(
          eq(membershipTable.userId, userId),
          eq(membershipTable.role, "owner"),
        ),
      );
    expect(membership.length).toBe(1);
    const current = membership[0]!;
    try {
      await database
        .update(membershipTable)
        .set({ role: "editor" })
        .where(eq(membershipTable.id, current.id));
      expect((await api.get("/api/v1/events", { headers })).status()).toBe(403);
      const denied = await api.post("/api/mcp", {
        headers: {
          authorization: `Bearer ${mcp.key}`,
          accept: "application/json, text/event-stream",
        },
        data: rpc("events_list"),
      });
      // A holder who can no longer manage integrations has no working key at
      // all: the call is refused before any tool runs.
      expect(denied.status()).toBe(403);
      expect(
        (
          await owner.request.post("/api/admin/integrations/automation", {
            headers: { origin: smokeOrigin },
            data: { name: "Forbidden renewal", scopes: ["website:read"] },
          })
        ).status(),
      ).toBe(403);
    } finally {
      await database
        .update(membershipTable)
        .set({ role: current.role })
        .where(eq(membershipTable.id, current.id));
    }
  } finally {
    await owner.request.delete("/api/admin/integrations/automation", {
      headers: { origin: smokeOrigin },
      data: { id: mcp.id },
    });
    expect(
      (
        await owner.request.delete("/api/admin/integrations/automation", {
          headers: { origin: smokeOrigin },
          data: { id: connection.id },
        })
      ).status(),
    ).toBe(200);
  }
}
