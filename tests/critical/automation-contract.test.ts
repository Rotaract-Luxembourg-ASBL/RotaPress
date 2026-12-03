import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { operations } from "../../src/integrations/automation/catalogue";
import { openApiDocument } from "../../src/integrations/automation/openapi";
import {
  operation,
  operationScopes,
  type AutomationContext,
} from "../../src/integrations/automation/operation";
import { createMcpServer } from "../../src/integrations/automation/mcp_server";
import {
  restRequest,
  testerFetch,
} from "../../src/integrations/automation/ui/tester_request";
import {
  contentTools,
  openAiApprovalPolicy,
  publicationTools,
} from "../../src/integrations/automation/client_examples";

// Protocol-only fixtures do not connect to a database or initialize Better Auth.
vi.mock("../../src/core/config", async () =>
  (await import("../support/config")).boundaryConfig(),
);

describe("C14 documented contracts and failure privacy", () => {
  it("requires stable request IDs for mutations, with explicit durable upload-session exceptions", () => {
    const sessionActions = new Set([
      "files_upload_chunk",
      "files_upload_finish",
      "files_upload_cancel",
    ]);
    for (const op of operations.filter((item) => !item.readOnly)) {
      if (sessionActions.has(op.name)) {
        expect(
          op.input.safeParse({ ...op.example, id: undefined }).success,
          op.name,
        ).toBe(false);
        continue;
      }
      expect(
        op.input.safeParse({ ...op.example, requestId: undefined }).success,
        op.name,
      ).toBe(false);
      expect(
        op.input.safeParse({ ...op.example, requestId: "not-a-uuid" }).success,
        op.name,
      ).toBe(false);
    }
    expect(
      [...sessionActions].every((name) =>
        operations.some((op) => op.name === name),
      ),
    ).toBe(true);
  });
  it("provides valid examples, closed response shapes and resolvable OpenAPI references", () => {
    const spec = openApiDocument();
    for (const op of operations) {
      expect(op.input.safeParse(op.example).success, op.name).toBe(true);
      expect(spec.components.schemas[`${op.name}_response`]).toMatchObject({
        type: "object",
        required: ["data"],
        additionalProperties: false,
      });
    }
    function walk(value: unknown) {
      if (!value || typeof value !== "object") return;
      if ("$ref" in value && typeof value.$ref === "string") {
        expect(value.$ref.startsWith("#/components/schemas/")).toBe(true);
        let target: unknown = spec;
        for (const part of value.$ref.slice(2).split("/")) {
          const key = part.replaceAll("~1", "/").replaceAll("~0", "~");
          target =
            target && typeof target === "object"
              ? Reflect.get(target, key)
              : undefined;
        }
        expect(target, value.$ref).toBeDefined();
      }
      for (const item of Object.values(value)) walk(item);
    }
    walk(spec);
    // Copied client snippets must not hide tools that the connection grants.
    expect([...contentTools].sort()).toEqual(
      operations.map((op) => op.name).sort(),
    );
  });
  it("fails closed when a service unexpectedly includes sensitive fields", async () => {
    // This contract unit test never authenticates or constructs a staff session.
    const boundary = operation(
      {
        name: "fixture",
        description: "Injected response privacy fixture",
        method: "GET",
        effect: "read",
        path: "/fixture",
        scope: null,
        input: z.strictObject({}),
        output: z.strictObject({ title: z.string() }),
        example: {},
      },
      async () => ({ title: "Safe", privateCredential: "synthetic-secret" }),
    );
    const error = await boundary
      .run(
        {
          principal: { scopes: [], organizationId: "fixture" },
          services: {
            authorization: {
              require: async () => ({ organizationId: "fixture" }),
            },
          },
        } as unknown as AutomationContext,
        {},
      )
      .catch((cause: unknown) => cause);
    expect(error).toMatchObject({
      code: "AUTOMATION_RESPONSE_INVALID",
      status: 500,
    });
    expect(String(error)).not.toContain("synthetic-secret");
  });
  it("discovers the recreation guide and filters the two-grant image tool over MCP", async () => {
    for (const scopes of [
      ["sources:read"],
      ["media:write"],
      ["sources:read", "media:write"],
    ]) {
      const context = { principal: { scopes } } as unknown as AutomationContext;
      const server = createMcpServer(context);
      const client = new Client({
        name: "recreation-guide-fixture",
        version: "1",
      });
      const [clientTransport, serverTransport] =
        InMemoryTransport.createLinkedPair();
      try {
        await server.connect(serverTransport);
        await client.connect(clientTransport);
        expect(
          (await client.listTools()).tools.some(
            (tool) => tool.name === "source_image_import",
          ),
        ).toBe(scopes.length === 2);
        expect((await client.listResources()).resources).toContainEqual(
          expect.objectContaining({
            uri: "rotapress://website-recreation",
            mimeType: "text/markdown",
          }),
        );
        const guide = await client.readResource({
          uri: "rotapress://website-recreation",
        });
        expect(guide.contents[0]).toMatchObject({ mimeType: "text/markdown" });
        const content = guide.contents[0];
        if (!("text" in content))
          throw new Error("Expected a text workflow guide.");
        expect(content.text).toContain("source_image_import");
        expect(content.text).toContain("publication");
      } finally {
        await client.close();
        await server.close();
      }
    }
  });
  it("requires confirmation and client approval for every publication action", () => {
    const publishing = operations.filter((op) =>
      op.scope?.endsWith(":publish"),
    );
    expect(publishing.map((op) => op.name).sort()).toEqual(
      [...publicationTools].sort(),
    );
    for (const op of publishing) {
      expect(
        op.input.safeParse({ ...op.example, confirmed: undefined }).success,
        op.name,
      ).toBe(false);
      expect(
        op.input.safeParse({ ...op.example, confirmed: false }).success,
        op.name,
      ).toBe(false);
      expect(openAiApprovalPolicy.always.tool_names).toContain(op.name);
      expect(openAiApprovalPolicy.never.tool_names).not.toContain(op.name);
    }
  });
  it("exposes the same bounded page archive through REST and MCP only with both grants", async () => {
    const archive = operations.find((op) => op.name === "website_archive");
    expect(archive).toBeDefined();
    if (!archive) throw new Error("Missing website archive contract.");
    expect([...operationScopes(archive)].sort()).toEqual([
      "website:manage",
      "website:publish",
    ]);
    expect(archive.readOnly).toBe(false);
    const spec = openApiDocument();
    expect(
      spec.paths["/api/v1/website/content/{id}/archive"].patch,
    ).toMatchObject({ operationId: "website_archive" });
    expect(
      archive.input.safeParse({ ...archive.example, unrelated: true }).success,
    ).toBe(false);
    for (const scopes of [
      ["website:manage"],
      ["website:publish"],
      ["website:manage", "website:publish"],
    ]) {
      const server = createMcpServer({
        principal: { scopes },
      } as unknown as AutomationContext);
      const client = new Client({
        name: "archive-contract-fixture",
        version: "1",
      });
      const [clientTransport, serverTransport] =
        InMemoryTransport.createLinkedPair();
      try {
        await server.connect(serverTransport);
        await client.connect(clientTransport);
        const tool = (await client.listTools()).tools.find(
          (item) => item.name === "website_archive",
        );
        expect(Boolean(tool)).toBe(scopes.length === 2);
        if (tool) {
          expect(tool.annotations).toMatchObject({
            readOnlyHint: false,
            destructiveHint: true,
          });
          expect(tool.inputSchema.required).toEqual(
            expect.arrayContaining([
              "id",
              "locale",
              "expectedRevisionId",
              "confirmed",
            ]),
          );
        }
      } finally {
        await client.close();
        await server.close();
      }
    }
  });
  it("offers each gap-closing operation over REST and MCP only with every grant it needs", async () => {
    const offline = { readOnlyHint: false, destructiveHint: true };
    const cases = [
      {
        name: "website_unpublish",
        route: ["/api/v1/website/content/{id}/unpublish", "post"],
        scopes: ["website:manage", "website:publish"],
        annotations: offline,
        required: ["id", "locale", "expectedRevisionId", "confirmed"],
      },
      {
        name: "events_unpublish",
        route: ["/api/v1/events/{id}/unpublish", "post"],
        scopes: ["events:manage", "events:publish"],
        annotations: offline,
        required: ["id", "expectedVersion", "confirmed", "requestId"],
      },
      {
        name: "events_team",
        route: ["/api/v1/events/{id}/team", "get"],
        scopes: ["events:read", "members:read"],
        annotations: { readOnlyHint: true, destructiveHint: false },
        required: ["id"],
      },
      {
        name: "forms_duplicate",
        route: ["/api/v1/forms/{id}/copies", "post"],
        scopes: ["forms:read", "forms:write"],
        annotations: { readOnlyHint: false, destructiveHint: false },
        required: ["id", "expectedRevision", "requestId"],
      },
    ] as const;
    const spec = openApiDocument();
    for (const item of cases) {
      const entry = operations.find((op) => op.name === item.name);
      if (!entry) throw new Error(`Missing ${item.name} contract.`);
      expect([...operationScopes(entry)].sort()).toEqual([...item.scopes]);
      expect(spec.paths[item.route[0]][item.route[1]]).toMatchObject({
        operationId: item.name,
      });
      expect(
        entry.input.safeParse({ ...entry.example, unrelated: true }).success,
      ).toBe(false);
      for (const scopes of [[item.scopes[0]], [item.scopes[1]], item.scopes]) {
        const server = createMcpServer({
          principal: { scopes },
        } as unknown as AutomationContext);
        const client = new Client({
          name: "gap-contract-fixture",
          version: "1",
        });
        const [clientTransport, serverTransport] =
          InMemoryTransport.createLinkedPair();
        try {
          await server.connect(serverTransport);
          await client.connect(clientTransport);
          const tool = (await client.listTools()).tools.find(
            (candidate) => candidate.name === item.name,
          );
          expect(Boolean(tool), `${item.name}: ${scopes.join(" ")}`).toBe(
            scopes.length === 2,
          );
          if (!tool) continue;
          expect(tool.annotations).toMatchObject(item.annotations);
          expect(tool.inputSchema.required).toEqual(
            expect.arrayContaining([...item.required]),
          );
        } finally {
          await client.close();
          await server.close();
        }
      }
    }
    // Reading a team returns other people's names: the tool says so.
    const server = createMcpServer({
      principal: { scopes: ["events:read", "members:read"] },
    } as unknown as AutomationContext);
    const client = new Client({ name: "gap-notice-fixture", version: "1" });
    const [clientTransport, serverTransport] =
      InMemoryTransport.createLinkedPair();
    try {
      await server.connect(serverTransport);
      await client.connect(clientTransport);
      const team = (await client.listTools()).tools.find(
        (candidate) => candidate.name === "events_team",
      );
      expect(team?.description).toContain("written by other people");
    } finally {
      await client.close();
      await server.close();
    }
  });
  it("returns a generic MCP resource error rather than internal provider/database text", async () => {
    // Inject only the dependency used by this handler. No identity or database is forged.
    const context = {
      services: {
        authorization: {
          features: {
            states: async () => {
              throw new Error("synthetic-private-database-detail");
            },
          },
        },
      },
      principal: { organizationId: "unused", scopes: [], sourceOrigins: [] },
    } as unknown as AutomationContext;
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const server = createMcpServer(context);
    const client = new Client({ name: "error-contract-fixture", version: "1" });
    const [clientTransport, serverTransport] =
      InMemoryTransport.createLinkedPair();
    try {
      await server.connect(serverTransport);
      await client.connect(clientTransport);
      const error = await client
        .readResource({ uri: "rotapress://capabilities" })
        .catch((cause: unknown) => cause);
      expect(String(error)).toContain("This resource could not be read");
      expect(String(error)).not.toContain("synthetic-private-database-detail");
      expect(JSON.stringify(log.mock.calls)).not.toContain(
        "synthetic-private-database-detail",
      );
    } finally {
      await client.close();
      await server.close();
      log.mockRestore();
    }
  });
  it("puts the issued permissions in initialization context and offers only matching tools", async () => {
    for (const scopes of [
      ["website:read"],
      ["website:read", "website:write", "website:publish"],
    ]) {
      const context = { principal: { scopes } } as unknown as AutomationContext;
      const server = createMcpServer(context);
      const client = new Client({
        name: "permission-context-fixture",
        version: "1",
      });
      const [clientTransport, serverTransport] =
        InMemoryTransport.createLinkedPair();
      try {
        await server.connect(serverTransport);
        await client.connect(clientTransport);
        const instructions = client.getInstructions();
        expect(instructions).toContain("website:read (Read website content)");
        const tools = (await client.listTools()).tools.map((tool) => tool.name);
        if (scopes.includes("website:write")) {
          expect(instructions).toContain("read-write access");
          expect(instructions).toContain(
            "website:write (Create and edit website drafts)",
          );
          expect(tools).toContain("website_save");
          expect(tools).toContain("website_publish");
        } else {
          expect(instructions).toContain("read-only access");
          expect(instructions).not.toContain("website:write");
          expect(tools).not.toContain("website_save");
          expect(tools).not.toContain("website_publish");
        }
      } finally {
        await client.close();
        await server.close();
      }
    }
  });
  it("keeps tester credentials on same-instance endpoints and omits browser cookies", async () => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValue(Response.json({ data: {} }));
    vi.stubGlobal("fetch", fetcher);
    const key = "rp_synthetic_fixture_1234567890123456";
    try {
      await expect(
        testerFetch(key, "https://elsewhere.org/api/v1/content", "GET"),
      ).rejects.toThrow();
      expect(fetcher).not.toHaveBeenCalled();
      await testerFetch(key, "/api/v1/capabilities", "GET");
      expect(fetcher).toHaveBeenCalledWith(
        "/api/v1/capabilities",
        expect.objectContaining({
          credentials: "omit",
          redirect: "error",
          cache: "no-store",
          referrerPolicy: "no-referrer",
        }),
      );
      expect(() =>
        restRequest(
          { name: "bad", method: "GET", path: "//elsewhere.org" },
          "{}",
        ),
      ).toThrow();
      expect(() =>
        restRequest(
          { name: "get", method: "GET", path: "/api/v1/website/content/{id}" },
          '{"id":"../secrets"}',
        ),
      ).toThrow();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
