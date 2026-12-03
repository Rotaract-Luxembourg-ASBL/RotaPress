import { issueTransportPair } from "./automation-credentials";
import { randomUUID } from "node:crypto";
import { expect, type APIRequestContext, type Page } from "@playwright/test";
import { smokeOrigin } from "../../scripts/smoke_origin.mjs";
import { eventExample } from "../../src/integrations/automation/examples";

/** Real HTTP/MCP: explicit operational grant, direct execution and exact replay. */
export async function automationEventJourney(
  owner: Page,
  api: APIRequestContext,
) {
  const { rest: connection, mcp } = await issueTransportPair(owner, {
    name: "Synthetic event assistant",
    scopes: [
      "events:read",
      "events:write",
      "events:prepare",
      "events:operate",
      "website:read",
      "website:write",
      "forms:read",
      "forms:write",
      "members:read",
    ],
  });
  const headers = { authorization: `Bearer ${connection.key}` };
  const rpc = async (name: string, args: Record<string, unknown>) => {
    const response = await api.post("/api/mcp", {
      headers: {
        authorization: `Bearer ${mcp.key}`,
        accept: "application/json, text/event-stream",
      },
      data: {
        jsonrpc: "2.0",
        id: 47,
        method: "tools/call",
        params: { name, arguments: args },
      },
    });
    expect(response.status()).toBe(200);
    return (await response.json()).result;
  };
  try {
    const design = await api.get("/api/v1/website/design", { headers });
    expect(design.status()).toBe(200);
    expect(JSON.stringify((await design.json()).data)).not.toContain(
      '"CustomCode"',
    );
    const blueprint = await api.get("/api/v1/events/blueprints", { headers });
    expect(blueprint.status()).toBe(200);
    const input = {
      event: {
        ...eventExample,
        title: `Synthetic AI event ${randomUUID().slice(0, 8)}`,
      },
      template: {
        kind: "preset",
        id: "networking",
        selectedModules: ["website", "forms", "registration", "prizes"],
      },
    };
    const review = await api.post("/api/v1/events/preparation/preview", {
      headers,
      data: input,
    });
    expect(review.status(), await review.text()).toBe(200);
    const create = {
      ...input,
      requestId: randomUUID(),
      reviewToken: (await review.json()).data.token,
    };
    const prepared = await api.post("/api/v1/events/preparation", {
      headers,
      data: create,
    });
    expect(prepared.status(), await prepared.text()).toBe(200);
    const event = (await prepared.json()).data;
    expect(event.event.published).toBe(false);
    expect(event.pages.length).toBeGreaterThan(0);
    expect(event.forms).toHaveLength(1);
    const sameConnection = await api.post("/api/v1/events/preparation", {
      headers,
      data: create,
    });
    expect(sameConnection.status()).toBe(200);
    expect((await sameConnection.json()).data).toEqual(event);
    const retry = await rpc("events_prepare", create);
    expect(retry.isError).toBe(true);
    expect(JSON.stringify(retry.content)).toContain("another connection");
    const workspacePath = `/api/v1/events/${event.event.id}/preparation`;
    const workspace = (await (await api.get(workspacePath, { headers })).json())
      .data;
    expect(workspace.registration).toMatchObject({
      authority: "native",
      open: false,
    });
    expect(workspace.registration).not.toHaveProperty("confirmedCount");
    expect(workspace.publication).toBe("manual-only");
    expect((await api.get(`/events/${event.event.slug}`)).status()).toBe(404);
    const packages = await rpc("events_package_save", {
      requestId: randomUUID(),
      eventId: event.event.id,
      expectedVersion: 0,
      sourceId: null,
      draft: {
        title: "Synthetic dinner",
        description: "Draft only",
        priceMinor: 0,
        currency: "EUR",
        showPrice: false,
        checkoutEnabled: false,
        position: 0,
      },
    });
    expect(packages.isError).toBe(false);
    expect(packages.structuredContent.data.items[0].published).toBe(false);
    const prize = await rpc("events_prize_save", {
      requestId: randomUUID(),
      eventId: event.event.id,
      expectedVersion: 0,
      draft: {
        title: "Synthetic prize",
        description: "Draft only",
        imageId: null,
        alt: "",
        quantity: 1,
        position: 0,
        partnerId: null,
      },
    });
    expect(prize.isError).toBe(false);
    expect(prize.structuredContent.data.published).toBe(false);
    // A name that is no tool is a protocol error: there is no result at all.
    expect(
      await rpc("events_apply_settings", { confirmed: true }),
    ).toBeUndefined();
    const operationalInput = {
      eventId: event.event.id,
      requestId: randomUUID(),
      expectedVersion: workspace.registration.version,
      authority: "native",
      formId: event.forms[0].id,
      capacity: 80,
      open: false,
      confirmed: true,
    };
    const changed = await rpc("events_registration_set", operationalInput);
    expect(changed.isError).toBe(false);
    expect(changed.structuredContent.data).toMatchObject({
      capacity: 80,
      open: false,
    });
    const repeated = await rpc("events_registration_set", operationalInput);
    expect(repeated.structuredContent).toEqual(changed.structuredContent);
    const stale = await rpc("events_registration_set", {
      ...operationalInput,
      requestId: randomUUID(),
      capacity: 81,
    });
    expect(stale.isError).toBe(true);
    const removed = await api.post("/api/v1/events/proposals", {
      headers,
      data: {},
    });
    expect(removed.status()).toBe(404);
    const applied = (await (await api.get(workspacePath, { headers })).json())
      .data;
    expect(applied.registration).toMatchObject({ capacity: 80, open: false });
    expect(applied.event.event.published).toBe(false);
    // The team read names the people and the account ids the role tools take.
    const team = await api.get(`/api/v1/events/${event.event.id}/team`, {
      headers,
    });
    expect(team.status(), await team.text()).toBe(200);
    const people = (await team.json()).data;
    expect(people.members).toHaveLength(1);
    expect(people.members[0]).toMatchObject({
      role: "manager",
      status: "approved",
    });
    expect(Object.keys(people.members[0]).sort()).toEqual([
      "name",
      "role",
      "status",
      "userId",
    ]);
    expect(
      people.candidates.map((person: { userId: string }) => person.userId),
    ).toContain(people.members[0].userId);
    const listed = await rpc("events_packages", { id: event.event.id });
    expect(listed.isError).toBe(false);
    expect(listed.structuredContent.data.items).toHaveLength(1);
    expect(listed.structuredContent.data.sources).toEqual([]);
    // Taking the event offline needs two grants this key was never given.
    const offline = await rpc("events_unpublish", {
      id: event.event.id,
      expectedVersion: 1,
      confirmed: true,
      requestId: randomUUID(),
    });
    expect(offline.isError).toBe(true);
    expect(offline.content).toEqual([
      { type: "text", text: "This connection needs events:publish." },
    ]);
    const page = await api.post(
      `/api/v1/website/content/${randomUUID()}/unpublish`,
      {
        headers,
        data: {
          locale: "en",
          expectedRevisionId: randomUUID(),
          confirmed: true,
          requestId: randomUUID(),
        },
      },
    );
    expect(page.status()).toBe(403);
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
