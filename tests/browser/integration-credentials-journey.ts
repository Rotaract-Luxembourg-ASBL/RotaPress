import { expect, type Page } from "@playwright/test";

const endpoint = "/api/admin/integrations/automation";
type Issued = { id: string; key: string };

/** Visible, separate credential flows with a real owner session; no secret is logged. */
export async function integrationCredentialsJourney(owner: Page) {
  await owner.goto("/admin/integrations");
  await owner
    .getByRole("article", { name: "Other apps (API)", exact: true })
    .getByRole("link")
    .click();
  await expect(
    owner.getByRole("heading", { name: "Other apps (API)", exact: true }),
  ).toBeVisible();
  await expect(
    owner.getByRole("heading", { name: "Connect an app" }),
  ).toHaveCount(0);
  const scopes = owner.getByRole("group", {
    name: "Allowed actions",
    exact: true,
  });
  await scopes.getByRole("button", { name: "Select all", exact: true }).click();
  expect(await scopes.getByRole("checkbox", { checked: true }).count()).toBe(
    await scopes.getByRole("checkbox").count(),
  );
  await scopes.getByRole("button", { name: "Clear all", exact: true }).click();
  expect(await scopes.getByRole("checkbox", { checked: true }).count()).toBe(0);
  await expect(
    owner.getByRole("button", { name: "Create access key", exact: true }),
  ).toBeDisabled();
  await scopes
    .getByRole("button", { name: "Website drafts", exact: true })
    .click();
  await expect(
    scopes.getByRole("checkbox", {
      name: "Publish website content and settings on request",
      exact: true,
    }),
  ).not.toBeChecked();
  await scopes
    .getByRole("button", { name: "Select all Website actions", exact: true })
    .click();
  for (const name of [
    "Capture private website previews",
    "Publish website content and settings on request",
  ])
    await scopes.getByRole("checkbox", { name, exact: true }).uncheck();
  await scopes
    .getByRole("checkbox", {
      name: "Read approved reference websites",
      exact: true,
    })
    .check();
  await owner
    .getByLabel("Reference website domains", { exact: true })
    .fill("https://www.rotary.org");
  await expect(
    owner.getByRole("list", {
      name: "Reference website coverage",
      exact: true,
    }),
  ).toContainText("Exact HTTPS host only");
  await owner
    .getByLabel("Name for this key", { exact: true })
    .fill("Synthetic REST script");
  await owner
    .getByRole("tab", { name: "Reference and tester", exact: true })
    .click();
  await expect(
    owner.getByRole("button", { name: "Test MCP connection", exact: true }),
  ).toHaveCount(0);
  await owner.getByRole("tab", { name: "Access keys", exact: true }).click();
  await expect(owner.getByLabel("Name for this key", { exact: true })).toHaveValue(
    "Synthetic REST script",
  );
  const created = owner.waitForResponse(
    (r) => r.url().endsWith(endpoint) && r.request().method() === "POST",
  );
  await owner
    .getByRole("button", { name: "Create access key", exact: true })
    .click();
  const response = await created;
  expect(response.status()).toBe(200);
  const rest = (await response.json()) as Issued;
  expect(rest.key.startsWith("rp_rest_")).toBe(true);
  await expect(
    owner.getByRole("heading", { name: "Save your access key", exact: true }),
  ).toBeVisible();
  expect(
    await owner
      .getByLabel("New access key", { exact: true })
      .getAttribute("type"),
  ).toBe("password");
  await owner
    .getByRole("button", { name: "Use in live tester", exact: true })
    .click();
  await owner
    .getByRole("button", { name: "Send read request", exact: true })
    .click();
  await expect(
    owner.getByRole("region", { name: "Test response" }).getByRole("status"),
  ).toHaveText("Request succeeded · HTTP 200");
  // REST token issuance and live requests work while MCP remains disabled.
  expect((await owner.request.get("/api/mcp")).status()).toBe(409);
  await owner.getByRole("tab", { name: "Access keys", exact: true }).click();
  await owner
    .getByRole("button", { name: "I saved the key", exact: true })
    .click();
  const tokenSearch = owner.getByRole("searchbox", {
    name: "Search access keys",
    exact: true,
  });
  await tokenSearch.fill("No such credential");
  await expect(
    owner.getByText("No access keys match your search.", { exact: true }),
  ).toBeVisible();
  await owner.reload();
  await expect(tokenSearch).toHaveValue("No such credential");
  await owner
    .getByRole("button", { name: "Clear credential search", exact: true })
    .click();
  await owner.reload();
  await expect(
    owner.getByRole("button", {
      name: "Revoke Synthetic REST script",
      exact: true,
    }),
  ).toBeVisible();
  const savedRest = owner
    .getByRole("region", { name: "Access key results", exact: true })
    .locator(".admin-collection-rows > li")
    .filter({
      has: owner.getByText("Synthetic REST script", {
        exact: true,
      }),
    });
  await savedRest.locator("summary").click();
  await expect(
    savedRest.getByRole("list", {
      name: "Reference website coverage",
      exact: true,
    }),
  ).toContainText("https://www.rotary.org");
  await expect(
    savedRest.getByRole("list", {
      name: "Reference website coverage",
      exact: true,
    }),
  ).toContainText("Exact HTTPS host only");
  await capture(owner, "rest-tokens");

  await owner.goto("/admin/integrations");
  await owner
    .getByRole("article", { name: "AI assistants (MCP)", exact: true })
    .getByRole("link")
    .click();
  await expect(
    owner.getByRole("heading", { name: "AI assistants (MCP)", exact: true }),
  ).toBeVisible();
  await owner
    .getByRole("button", { name: "Turn on AI assistants", exact: true })
    .click();
  await owner
    .getByRole("dialog", { name: "Turn on AI assistants?", exact: true })
    .getByRole("button", { name: "Turn on", exact: true })
    .click();
  await expect(
    owner.getByRole("button", { name: "Turn off AI assistants", exact: true }),
  ).toBeVisible();
  await expect(
    owner.getByRole("heading", { name: "Connect an app", exact: true }),
  ).toBeVisible();
  // Keys are made under Developer; the list beside connected apps leads there.
  await expect(
    owner.getByText("No access keys yet.", { exact: true }),
  ).toBeVisible();
  await owner
    .getByRole("button", { name: "New access key", exact: true })
    .click();
  await expect(
    owner.getByRole("tab", { name: "Access key", exact: true }),
  ).toHaveAttribute("aria-selected", "true");
  await owner
    .getByLabel("Name for this key", { exact: true })
    .fill("Synthetic MCP assistant");
  const mcpScopes = owner.getByRole("group", {
    name: "Allowed actions",
    exact: true,
  });
  await mcpScopes
    .getByRole("button", { name: "Select all Website actions", exact: true })
    .click();
  for (const name of [
    "Capture private website previews",
    "Publish website content and settings on request",
  ])
    await mcpScopes.getByRole("checkbox", { name, exact: true }).uncheck();
  await mcpScopes
    .getByRole("checkbox", {
      name: "Read approved reference websites",
      exact: true,
    })
    .check();
  await owner
    .getByLabel("Reference website domains", { exact: true })
    .fill("rotary.org");
  await expect(
    owner.getByRole("list", {
      name: "Reference website coverage",
      exact: true,
    }),
  ).toContainText(
    "HTTPS rotary.org and all subdomains, including www.rotary.org",
  );
  const mcpCreated = owner.waitForResponse(
    (r) => r.url().endsWith(endpoint) && r.request().method() === "POST",
  );
  await owner
    .getByRole("button", { name: "Create access key", exact: true })
    .click();
  const mcpResponse = await mcpCreated;
  expect(mcpResponse.status()).toBe(200);
  const mcp = (await mcpResponse.json()) as Issued;
  expect(mcp.key.startsWith("rp_mcp_") && mcp.key !== rest.key).toBe(true);
  await owner
    .getByRole("button", { name: "Use in connection test", exact: true })
    .click();
  await owner
    .getByRole("button", { name: "Test MCP connection", exact: true })
    .click();
  await expect(
    owner.getByRole("region", { name: "Test response" }).getByRole("status"),
  ).toHaveText("Request succeeded · HTTP 200");
  await owner.getByRole("tab", { name: "Access key", exact: true }).click();
  await owner
    .getByRole("button", { name: "I saved the key", exact: true })
    .click();
  await owner.getByRole("tab", { name: "Connections", exact: true }).click();
  const savedMcp = owner
    .getByRole("region", { name: "Access key results", exact: true })
    .locator(".admin-collection-rows > li")
    .filter({
      has: owner.getByText("Synthetic MCP assistant", {
        exact: true,
      }),
    });
  await savedMcp.locator("summary").click();
  await expect(
    savedMcp.getByRole("list", {
      name: "Reference website coverage",
      exact: true,
    }),
  ).toContainText(
    "HTTPS rotary.org and all subdomains, including www.rotary.org",
  );
  await expect(
    owner.getByRole("button", {
      name: "Revoke Synthetic REST script",
      exact: true,
    }),
  ).toHaveCount(0);
  await capture(owner, "mcp-keys");
  const lists = await Promise.all(
    ["rest", "mcp"].map(
      async (transport) =>
        (
          await (
            await owner.request.get(`${endpoint}?transport=${transport}`)
          ).json()
        ).connections as { id: string }[],
    ),
  );
  expect(lists[0].map((item) => item.id)).toEqual([rest.id]);
  expect(lists[1].map((item) => item.id)).toEqual([mcp.id]);
  expect(
    (
      await owner.request.get("/api/v1/capabilities", {
        headers: { authorization: `Bearer ${mcp.key}` },
      })
    ).status(),
  ).toBe(401);
  expect(
    (
      await owner.request.get("/api/mcp", {
        headers: { authorization: `Bearer ${rest.key}` },
      })
    ).status(),
  ).toBe(401);
  return { rest, mcp };
}

export async function capture(owner: Page, name: string) {
  const viewport = owner.viewportSize();
  await owner.screenshot({
    path: `.local/integrations-${name}-desktop.png`,
    fullPage: true,
  });
  await owner.setViewportSize({ width: 390, height: 844 });
  expect(
    await owner.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await owner.screenshot({
    path: `.local/integrations-${name}-phone.png`,
    fullPage: true,
  });
  if (viewport) await owner.setViewportSize(viewport);
}
