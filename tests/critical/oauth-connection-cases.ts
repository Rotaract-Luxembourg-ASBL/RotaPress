import { randomUUID } from "node:crypto";
import { eq, like } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { apikey, user } from "@schema/auth";
import { auditEntry, membership } from "@schema/club";
import { oauthClient } from "@schema/oauth";
import { jsonStringValue } from "../support/database";
import { removeOAuthConnection } from "./oauth-test-cleanup";
import type { RenewalContext } from "./oauth-renewal-cases";

export function oauthConnectionChecks(context: () => RenewalContext) {
  describe("C14 existing OAuth connection management", () => {
    it("pages transport-scoped access keys beyond 100 without exposing hashes or changing revocation", async () => {
      const { migrator, actor, headers, origin } = context();
      const { automationAccess } =
        await import("../../src/composition/automation");
      const prefix = `tokens-${randomUUID()}`;
      const [membershipRow] = await migrator
        .select({ organizationId: membership.organizationId })
        .from(membership)
        .where(eq(membership.userId, actor.userId));
      const organizationId = membershipRow!.organizationId;
      const metadata = {
        purpose: "rotapress-automation-v1",
        sessionId: actor.sessionId,
        organizationId,
        sourceOrigins: [],
      };
      try {
        const now = new Date();
        const permissions = '{"automation":["website:read"]}';
        await migrator.insert(apikey).values(
          Array.from({ length: 105 }, (_, index) => ({
            id: `${prefix}-${index + 1}`,
            referenceId: actor.userId,
            name: `${prefix} token ${index + 1}`,
            key: `${prefix}-hash-${index + 1}`,
            enabled: false,
            createdAt: new Date(
              Date.parse("2025-01-01T00:00:00Z") + (index + 1) * 60_000,
            ),
            updatedAt: now,
            expiresAt: new Date(now.getTime() + 60 * 60_000),
            permissions,
            metadata: JSON.stringify(
              (index + 1) % 2 === 0
                ? { ...metadata, transport: "rest" }
                : metadata,
            ),
          })),
        );
        const key = (id: string, referenceId: string, stored: string) => ({
          id,
          referenceId,
          name: id,
          key: id,
          enabled: false,
          createdAt: now,
          updatedAt: now,
          permissions,
          metadata: stored,
        });
        await migrator
          .insert(apikey)
          .values([
            key(
              `${prefix}-mcp`,
              actor.userId,
              JSON.stringify({ ...metadata, transport: "mcp" }),
            ),
            key(
              `${prefix}-organization`,
              actor.userId,
              JSON.stringify({ ...metadata, organizationId: randomUUID() }),
            ),
            key(`${prefix}-outsider`, randomUUID(), JSON.stringify(metadata)),
            key(`${prefix}-malformed`, actor.userId, "invalid JSON"),
          ]);
        const ids: string[] = [];
        for (let page = 1; page <= 5; page++) {
          const result = await automationAccess.list(actor, {
            search: prefix,
            transport: "rest",
            page,
          });
          expect(result).toMatchObject({ total: 105, page, pageSize: 25 });
          ids.push(...result.connections.map((row) => row.id));
          expect(JSON.stringify(result)).not.toContain(`${prefix}-hash-`);
          expect(
            result.connections.every(
              (row) => row.currentSession && row.transport === "rest",
            ),
          ).toBe(true);
        }
        expect(new Set(ids).size).toBe(105);
        expect(ids.at(-1)).toBe(`${prefix}-1`);
        expect(
          await automationAccess.list(actor, {
            search: prefix,
            transport: "mcp",
          }),
        ).toMatchObject({ total: 1, connections: [{ id: `${prefix}-mcp` }] });
        const { GET } =
          await import("../../src/app/api/admin/integrations/automation/route");
        const response = await GET(
          new Request(
            `${origin}/api/admin/integrations/automation?transport=rest&search=${prefix}&page=5`,
            { headers },
          ),
        );
        expect(response.status).toBe(200);
        expect(await response.json()).toMatchObject({
          total: 105,
          page: 5,
          pageSize: 25,
        });
        await automationAccess.revoke(actor, headers, `${prefix}-1`);
        expect(
          await automationAccess.list(actor, {
            search: prefix,
            transport: "rest",
            page: 99,
          }),
        ).toMatchObject({ total: 104, page: 5 });
        await expect(
          automationAccess.list(actor, { pageSize: 101 }),
        ).rejects.toBeDefined();
        await expect(
          automationAccess.list({ ...actor, userId: randomUUID() }, {}),
        ).rejects.toMatchObject({ status: 403 });
      } finally {
        await migrator.delete(apikey).where(like(apikey.id, `${prefix}%`));
      }
    });

    it("pages beyond 100 owned registrations with exact scoped counts and legacy metadata", async () => {
      const { migrator, connections, actor, headers, origin } = context();
      const prefix = `paged-${randomUUID()}`;
      const otherUser = randomUUID();
      const [membershipRow] = await migrator
        .select({ organizationId: membership.organizationId })
        .from(membership)
        .where(eq(membership.userId, actor.userId));
      const organizationId = membershipRow!.organizationId;
      const metadata = {
        purpose: "rotapress-oauth-v1",
        organizationId,
        sourceOrigins: [],
      };
      await migrator.insert(user).values({
        id: otherUser,
        name: "Synthetic paging outsider",
        email: `${otherUser}@example.test`,
        emailVerified: true,
      });
      try {
        // Even rows keep legacy metadata stored as one JSON-encoded string.
        await migrator.insert(oauthClient).values(
          Array.from({ length: 105 }, (_, index) => {
            const n = index + 1;
            return {
              id: `${prefix}-${n}`,
              clientId: `${prefix}-${n}`,
              userId: actor.userId,
              name: `${prefix} connection ${n}`,
              disabled: true,
              redirectUris: [`https://callbacks.example.org/${prefix}/${n}`],
              scopes: ["website:read"],
              createdAt: new Date(
                Date.parse("2025-01-01T00:00:00Z") + n * 60_000,
              ),
              metadata:
                n % 2 === 0
                  ? jsonStringValue(JSON.stringify(metadata))
                  : metadata,
            };
          }),
        );
        const client = (id: string, owner: string, stored: unknown) => ({
          id,
          clientId: id,
          userId: owner,
          name: prefix,
          disabled: true,
          redirectUris: ["https://example.org/callback"],
          createdAt: new Date(),
          metadata: stored,
        });
        await migrator.insert(oauthClient).values([
          client(`${prefix}-outsider`, otherUser, metadata),
          client(`${prefix}-organization`, actor.userId, {
            ...metadata,
            organizationId: randomUUID(),
          }),
          client(
            `${prefix}-malformed`,
            actor.userId,
            jsonStringValue("not JSON"),
          ),
        ]);
        const ids: string[] = [];
        for (let page = 1; page <= 5; page++) {
          const result = await connections.list(actor, {
            search: prefix,
            page,
          });
          expect(result).toMatchObject({ total: 105, page, pageSize: 25 });
          expect(result.clients).toHaveLength(page === 5 ? 5 : 25);
          ids.push(...result.clients.map((client) => client.clientId));
          expect(result.clients.every((client) => client.disabled)).toBe(true);
          expect(JSON.stringify(result)).not.toContain("clientSecret");
        }
        expect(new Set(ids).size).toBe(105);
        expect(ids.at(-1)).toBe(`${prefix}-1`);
        expect(
          await connections.list(actor, {
            search: `${prefix}-1`,
            page: 99,
            pageSize: 100,
          }),
        ).toMatchObject({ total: 17, page: 1 });
        const callback = await connections.list(actor, {
          search: `/${prefix}/1`,
        });
        expect(callback.total).toBe(17);
        const { GET } =
          await import("../../src/app/api/admin/integrations/automation/oauth/route");
        const response = await GET(
          new Request(
            `${origin}/api/admin/integrations/automation/oauth?search=${prefix}&page=5`,
            { headers },
          ),
        );
        expect(response.status).toBe(200);
        expect(await response.json()).toMatchObject({
          total: 105,
          page: 5,
          pageSize: 25,
        });
        await expect(
          connections.list(actor, { search: prefix, pageSize: 101 }),
        ).rejects.toBeDefined();
        await expect(
          connections.list({ ...actor, userId: otherUser }, { search: prefix }),
        ).rejects.toMatchObject({ status: 403 });
      } finally {
        await migrator
          .delete(oauthClient)
          .where(like(oauthClient.clientId, `${prefix}%`));
        await migrator.delete(user).where(eq(user.id, otherUser));
      }
    });

    it("saves permissions on the same client, invalidates grants, requires new consent and keeps private activity scoped", async () => {
      const {
        migrator,
        connections,
        access,
        actor,
        headers,
        origin,
        resource,
        authorize,
        exchange,
      } = context();
      const callback = `${origin}/synthetic-managed-callback`;
      const client = await connections.create(actor, headers, {
        name: "Synthetic managed assistant",
        redirectUris: [callback],
        scopes: ["website:read", "website:write", "sources:read"],
        sourceOrigins: ["https://www.example.org"],
      });
      const tokenRequest = async (scopes: string) => {
        const flow = await authorize(client.clientId, callback, scopes);
        const response = await exchange({
          grant_type: "authorization_code",
          client_id: client.clientId,
          client_secret: client.clientSecret!,
          redirect_uri: callback,
          resource,
          code: flow.code,
          code_verifier: flow.verifier,
        });
        expect(response.status).toBe(200);
        return (await response.json()) as {
          access_token: string;
          refresh_token: string;
        };
      };
      const tokens = await tokenRequest(
        "website:read website:write sources:read offline_access",
      );
      const refreshInput = {
        grant_type: "refresh_token",
        client_id: client.clientId,
        client_secret: client.clientSecret!,
        resource,
        refresh_token: tokens.refresh_token,
      };
      const refreshResponse = await exchange(refreshInput);
      expect(refreshResponse.status).toBe(200);
      const renewed = (await refreshResponse.json()) as typeof tokens;
      const { automationContext } =
        await import("../../src/composition/automation");
      const { executeOperation } =
        await import("../../src/integrations/automation/catalogue");
      const current = await automationContext(
        new Request(resource, {
          headers: { authorization: `Bearer ${renewed.access_token}` },
        }),
        "mcp",
      );
      await executeOperation(current, "automation_capabilities", {});
      await expect(
        executeOperation(current, "calendar_create", {
          privatePayload: "NEVER RECORD INPUT",
        }),
      ).rejects.toMatchObject({ status: 403 });
      const before = (await connections.list(actor)).clients.find(
        (item) => item.clientId === client.clientId,
      )!;
      expect(before.approvedScopes).toEqual(
        expect.arrayContaining(["website:read", "website:write"]),
      );
      expect(before.lastUsedAt).not.toBeNull();
      const input = {
        clientId: client.clientId,
        expectedRevision: before.permissionsRevision,
        scopes: ["website:read", "sources:read"],
        sourceOrigins: ["https://new.example.org"],
      };
      await expect(
        connections.updatePermissions(
          { ...actor, authenticatedAt: new Date(Date.now() - 13 * 60 * 60000) },
          input,
        ),
      ).rejects.toMatchObject({ code: "RECENT_AUTH_REQUIRED" });
      await expect(
        connections.updatePermissions(actor, {
          ...input,
          scopes: ["sources:read"],
          sourceOrigins: [],
        }),
      ).rejects.toMatchObject({ code: "SOURCE_ORIGIN_REQUIRED" });
      await expect(
        connections.updatePermissions(actor, {
          ...input,
          scopes: ["website:delete"],
        }),
      ).rejects.toBeDefined();
      const { PATCH, GET } =
        await import("../../src/app/api/admin/integrations/automation/oauth/route");
      const crossOrigin = await PATCH(
        new Request(`${origin}/api/admin/integrations/automation/oauth`, {
          method: "PATCH",
          headers: {
            ...Object.fromEntries(headers),
            origin: "https://evil.example",
            "content-type": "application/json",
          },
          body: JSON.stringify(input),
        }),
      );
      expect(crossOrigin.status).toBe(403);
      expect(
        (
          await GET(
            new Request(
              `${origin}/api/admin/integrations/automation/oauth?clientId=${client.clientId}`,
            ),
          )
        ).status,
      ).toBe(401);
      // A separately approved staff identity still cannot manage another person's client.
      const otherId = randomUUID();
      await migrator.insert(user).values({
        id: otherId,
        name: "Synthetic other admin",
        email: `${otherId}@example.test`,
        emailVerified: true,
      });
      const [actorMembership] = await migrator
        .select({ organizationId: membership.organizationId })
        .from(membership)
        .where(eq(membership.userId, actor.userId));
      await migrator.insert(membership).values({
        organizationId: actorMembership!.organizationId,
        userId: otherId,
        role: "administrator",
        status: "approved",
      });
      const other = {
        ...actor,
        userId: otherId,
        email: `${otherId}@example.test`,
      };
      expect(await connections.list(other)).toMatchObject({
        clients: [],
        total: 0,
      });
      await expect(
        connections.activity(other, client.clientId),
      ).rejects.toMatchObject({ status: 403 });
      await expect(
        connections.updatePermissions(other, input),
      ).rejects.toMatchObject({ status: 403 });
      const priorConsent = await authorize(
        client.clientId,
        callback,
        "website:read sources:read offline_access",
      );
      const saved = await connections.updatePermissions(actor, input);
      expect(saved.reconnectRequired).toBe(true);
      await expect(
        connections.consent(actor, headers, {
          oauth_query: priorConsent.signed,
          accept: true,
          scopes: ["website:read", "sources:read", "offline_access"],
          expectedRevision: "initial",
        }),
      ).rejects.toMatchObject({ code: "OAUTH_PERMISSIONS_CHANGED" });
      await expect(
        connections.updatePermissions(actor, input),
      ).rejects.toMatchObject({ code: "OAUTH_PERMISSIONS_CHANGED" });
      const after = (await connections.list(actor)).clients.find(
        (item) => item.clientId === client.clientId,
      )!;
      expect(after).toMatchObject({
        scopes: ["website:read", "sources:read"],
        sourceOrigins: ["https://new.example.org"],
        redirectUris: [callback],
        approvedScopes: [],
        consentedAt: null,
      });
      for (const token of [tokens.access_token, renewed.access_token])
        await expect(access.authenticate(token)).rejects.toMatchObject({
          status: 401,
        });
      // Invalidate both the latest refresh token and a just-rotated retry response.
      expect((await exchange(refreshInput)).ok).toBe(false);
      expect(
        (
          await exchange({
            ...refreshInput,
            refresh_token: renewed.refresh_token,
          })
        ).ok,
      ).toBe(false);
      const next = await tokenRequest(
        "website:read sources:read offline_access",
      );
      expect(
        (await access.authenticate(next.access_token)).sourceOrigins,
      ).toEqual(["https://new.example.org"]);
      // Fresh consent must never revive the old access/refresh tokens.
      await expect(
        access.authenticate(renewed.access_token),
      ).rejects.toMatchObject({ status: 401 });
      expect(
        (
          await exchange({
            ...refreshInput,
            refresh_token: renewed.refresh_token,
          })
        ).ok,
      ).toBe(false);
      const events = await connections.activity(actor, client.clientId);
      expect(events.map((item) => item.action)).toEqual(
        expect.arrayContaining([
          "automation.oauth.created",
          "automation.oauth.authorized",
          "automation.oauth.permissions_updated",
          "automation.tool.succeeded.automation_capabilities",
          "automation.tool.failed.calendar_create",
        ]),
      );
      const serialized = JSON.stringify(events);
      for (const secret of [
        client.clientSecret!,
        tokens.access_token,
        renewed.refresh_token,
        "NEVER RECORD INPUT",
        other.email,
      ])
        expect(serialized.includes(secret)).toBe(false);
      for (const entry of events)
        expect(Object.keys(entry).sort()).toEqual(["action", "at", "id"]);
      await migrator.insert(auditEntry).values(
        Array.from({ length: 35 }, () => ({
          organizationId: actorMembership!.organizationId,
          actorUserId: actor.userId,
          action: "automation.tool.succeeded.automation_capabilities",
          targetId: `oauth:${client.clientId}`,
        })),
      );
      expect(await connections.activity(actor, client.clientId)).toHaveLength(
        30,
      );
      // Concurrent editors cannot overwrite one another or reuse the original revision.
      const concurrent = {
        ...input,
        expectedRevision: saved.permissionsRevision,
        scopes: ["website:read", "website:write"],
        sourceOrigins: [],
      };
      const results = await Promise.allSettled([
        connections.updatePermissions(actor, concurrent),
        connections.updatePermissions(actor, concurrent),
      ]);
      expect(
        results.filter((result) => result.status === "fulfilled"),
      ).toHaveLength(1);
      expect(
        results.filter((result) => result.status === "rejected"),
      ).toHaveLength(1);
      await removeOAuthConnection(connections, actor, headers, client.clientId);
      await expect(
        connections.activity(actor, client.clientId),
      ).rejects.toMatchObject({ status: 403 });
    });
  });
}
