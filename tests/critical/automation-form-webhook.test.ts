import { describe, expect, it, vi } from "vitest";
import { operations } from "../../src/integrations/automation/catalogue";
import type { AutomationContext } from "../../src/integrations/automation/operation";

// Adapter-contract fixtures; no sessions or database are initialized.
vi.mock("../../src/core/config", async () =>
  (await import("../support/config")).boundaryConfig(),
);

const formId = "5b0f2a4e-7c1d-4e9a-9f3b-2d6c8a1e4f70";
const token = "T0000/B0000/synthetic-path-token";
const saved = {
  configured: true,
  endpoint: `https://hooks.slack.com/services/${token}`,
  enabled: true,
  statusEvents: true,
  revision: 4,
  secretConfigured: true,
  deliveryEnabled: true,
  paused: false,
  deliveries: [
    {
      id: "0d6b7a52-3f1e-4c8a-b5d9-7e2a9c4f1b63",
      formId,
      submissionId: "9a4c1e7b-2d5f-4b8a-8c3e-6f1d0b7a5e92",
      event: "status_changed" as const,
      responseStatus: "closed",
      status: "sent",
      attempts: 1,
      errorCode: null,
      createdAt: "2026-12-01T10:00:00.000Z",
    },
  ],
};

function fixture(scopes: string[]) {
  const settings = vi.fn(async () => saved);
  const context = {
    principal: {
      scopes,
      organizationId: "fixture",
      actor: { userId: "fixture-user" },
    },
    services: {
      authorization: {
        require: vi.fn(async () => ({ organizationId: "fixture" })),
      },
      formWebhooks: { settings },
    },
  } as unknown as AutomationContext;
  return { context, settings };
}

describe("C05 form webhooks through the API and MCP", () => {
  it("shows where a form's notices go without the address path, the secret or a way to change them", async () => {
    const operation = operations.find(
      (item) => item.name === "forms_webhook_get",
    )!;
    expect(operation.readOnly).toBe(true);
    const { context, settings } = fixture([
      "forms:settings",
      "integrations:read",
    ]);
    const result = await operation.run(context, { id: formId });
    expect(settings).toHaveBeenCalledWith(context.principal.actor, formId);
    expect(result).toMatchObject({
      configured: true,
      destination: "https://hooks.slack.com/…",
      enabled: true,
      statusEvents: true,
    });
    // Chat and automation services put their token in the path.
    const text = JSON.stringify(result);
    expect(text).not.toContain(token);
    expect(text).not.toContain("services/");
    for (const key of ["endpoint", "secret", "secretConfigured", "revision"])
      expect(Object.keys(result as object)).not.toContain(key);
    expect(operation.output.safeParse(result).success).toBe(true);
    expect(
      operation.output.safeParse({ ...(result as object), endpoint: "x" })
        .success,
    ).toBe(false);

    // Nothing in the catalogue changes a webhook.
    expect(
      operations
        .filter((item) => item.name.includes("webhook"))
        .every((item) => item.readOnly && item.method === "GET"),
    ).toBe(true);
  });

  it("refuses a connection without both the form-settings and connected-apps permissions before reading anything", async () => {
    const operation = operations.find(
      (item) => item.name === "forms_webhook_get",
    )!;
    for (const scopes of [
      [],
      ["forms:read"],
      ["responses:read"],
      ["forms:settings"],
      ["integrations:read"],
    ]) {
      const { context, settings } = fixture(scopes);
      await expect(
        operation.run(context, { id: formId }),
      ).rejects.toMatchObject({ code: "AUTOMATION_SCOPE_REQUIRED" });
      expect(settings).not.toHaveBeenCalled();
    }
  });

  it("needs the connected-apps permission as well to read the club's webhook, and masks it the same way", async () => {
    const operation = operations.find(
      (item) => item.name === "forms_club_webhook_get",
    )!;
    expect(operation.readOnly).toBe(true);
    for (const scopes of [[], ["forms:settings"], ["integrations:read"]]) {
      const { context, settings } = fixture(scopes);
      await expect(operation.run(context, {})).rejects.toMatchObject({
        code: "AUTOMATION_SCOPE_REQUIRED",
      });
      expect(settings).not.toHaveBeenCalled();
    }
    const { context, settings } = fixture([
      "forms:settings",
      "integrations:read",
    ]);
    const result = await operation.run(context, {});
    expect(settings).toHaveBeenCalledWith(context.principal.actor, null);
    expect(result).toMatchObject({
      destination: "https://hooks.slack.com/…",
      paused: false,
    });
    expect(JSON.stringify(result)).not.toContain(token);
    expect(operation.output.safeParse(result).success).toBe(true);
  });
});
