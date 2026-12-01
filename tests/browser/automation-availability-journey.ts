import { expect, type APIRequestContext, type Page } from "@playwright/test";
import { smokeOrigin } from "../../scripts/smoke_origin.mjs";

const endpoint = "/api/admin/integrations/automation/availability";
export async function automationAvailabilityJourney(
  owner: Page,
  anonymous: APIRequestContext,
) {
  expect(
    (
      await anonymous.post(endpoint, {
        headers: { origin: smokeOrigin },
        data: {
          kind: "rest",
          enabled: true,
          expectedVersion: 0,
          confirmed: true,
        },
      })
    ).status(),
  ).toBe(401);
  expect((await anonymous.get("/api/v1/capabilities")).status()).toBe(409);
  expect((await anonymous.get("/api/mcp")).status()).toBe(409);
  // Each kind of access is switched on its own page; the Apps catalogue shows both states.
  await owner.goto("/admin/integrations/rest");
  await owner
    .getByRole("button", { name: "Turn on API access", exact: true })
    .click();
  await owner
    .getByRole("dialog", { name: "Turn on API access?", exact: true })
    .getByRole("button", { name: "Turn on API access", exact: true })
    .click();
  await expect(
    owner.getByRole("button", { name: "Turn off API access", exact: true }),
  ).toBeVisible();
  await owner.reload();
  await expect(
    owner.getByRole("button", { name: "Turn off API access", exact: true }),
  ).toBeVisible();
  await owner.goto("/admin/integrations/mcp");
  await expect(
    owner.getByRole("button", { name: "Turn on AI assistants", exact: true }),
  ).toBeVisible();
  await owner.goto("/admin/settings");
  await expect(
    owner.getByRole("link", { name: /^Apps/ }).getByText(/^\d+ in use$/),
  ).toBeVisible();
  await owner.getByRole("link", { name: /^Apps/ }).click();
  await expect(
    owner.getByRole("heading", { name: "Apps", exact: true }),
  ).toBeVisible();
  const card = (name: string) =>
    owner.getByRole("article", { name, exact: true });
  await expect(card("Other apps (API)")).toContainText("Turned on");
  await expect(card("AI assistants (MCP)")).toContainText("Turned off");
  await expect(
    card("AI assistants (MCP)").getByRole("link", {
      name: "Turn on AI assistants (MCP)",
      exact: true,
    }),
  ).toHaveAttribute("href", "/admin/integrations/mcp");
  // Category filters and search narrow the catalogue; nothing is installed.
  await owner
    .getByRole("group", { name: "App categories" })
    .getByRole("button", { name: /^For developers/ })
    .click();
  await expect(
    owner.getByRole("list", { name: "Apps" }).getByRole("article"),
  ).toHaveCount(1);
  await expect(owner.getByText(/^Showing 1 of \d+ apps$/)).toHaveAttribute(
    "role",
    "status",
  );
  await owner
    .getByRole("group", { name: "App categories" })
    .getByRole("button", { name: /^All/ })
    .click();
  await owner.getByRole("searchbox", { name: "Search apps" }).fill("luma");
  await expect(card("Luma")).toBeVisible();
  await expect(card("Email sending")).toHaveCount(0);
  await owner.getByRole("searchbox", { name: "Search apps" }).fill("");
  await owner.setViewportSize({ width: 390, height: 844 });
  expect(
    await owner.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await owner.screenshot({
    path: ".local/automation-integrations-phone.png",
    fullPage: true,
  });
  await owner.setViewportSize({ width: 1440, height: 1000 });
}

export async function automationAvailabilityIsolation(
  owner: Page,
  api: APIRequestContext,
  key: string,
  mcpKey: string,
) {
  const headers = { authorization: `Bearer ${key}` };
  const states = (await (await owner.request.get(endpoint)).json()).items as {
    kind: "rest" | "mcp";
    version: number;
  }[];
  for (const state of states) {
    const input = {
      kind: state.kind,
      enabled: false,
      expectedVersion: state.version,
      confirmed: true,
    };
    expect(
      (
        await api.post(endpoint, {
          headers: { ...headers, origin: smokeOrigin },
          data: input,
        })
      ).status(),
    ).toBe(401);
    expect(
      (
        await owner.request.post(endpoint, {
          headers: { origin: "https://attacker.invalid" },
          data: input,
        })
      ).status(),
    ).toBe(403);
    const off = await owner.request.post(endpoint, {
      headers: { origin: smokeOrigin },
      data: input,
    });
    expect(off.status()).toBe(200);
    expect(
      (
        await owner.request.post(endpoint, {
          headers: { origin: smokeOrigin },
          data: input,
        })
      ).status(),
    ).toBe(409);
    expect((await api.get("/api/v1/capabilities", { headers })).status()).toBe(
      state.kind === "rest" ? 409 : 200,
    );
    expect(
      (
        await api.get("/api/mcp", {
          headers: { authorization: `Bearer ${mcpKey}` },
        })
      ).status(),
    ).toBe(state.kind === "mcp" ? 409 : 405);
    if (state.kind === "rest")
      expect(
        (
          await api.post("/api/v1/media/upload", {
            headers,
            data: "not-an-image",
          })
        ).status(),
      ).toBe(409);
    const on = await owner.request.post(endpoint, {
      headers: { origin: smokeOrigin },
      data: {
        ...input,
        enabled: true,
        expectedVersion: (await off.json()).version,
      },
    });
    expect(on.status()).toBe(200);
  }
}
