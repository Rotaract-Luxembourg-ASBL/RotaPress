import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { expect, type Page } from "@playwright/test";

/*
 * B01 Settings → Updates, against the synthetic release and data folders that
 * scripts/smoke_server.mjs prepares (a shared-hosting installation's shape). The
 * test writes the updater's status itself; nothing is downloaded or installed.
 */

const data = resolve(".local", "smoke-updates", "rotapress-data");

export async function updateSettingsJourney(owner: Page) {
  rmSync(join(data, "update-status.json"), { force: true });
  rmSync(join(data, "update-request.json"), { force: true });
  rmSync(join(data, "update-settings.json"), { force: true });
  await owner.goto("/admin/settings");
  await owner.getByRole("link", { name: /^Updates/u }).click();
  await expect(owner.getByRole("heading", { name: "Updates", exact: true })).toBeVisible();
  await expect(owner.getByText("RotaPress 0.1.0", { exact: true })).toBeVisible();
  await expect(owner.getByText("RotaPress has not checked for updates yet.")).toBeVisible();
  await expect(owner.getByRole("heading", { name: "Add the update task", exact: true })).toBeVisible();
  await expect(owner.getByRole("textbox", { name: "Update task command", exact: true })).toHaveValue(/rotapress\.mjs" update --scheduled --data "/u);

  const automatic = owner.getByLabel("Install new versions automatically", { exact: true });
  await expect(automatic).toBeChecked();
  await automatic.uncheck();
  await expect(owner.getByText(/Automatic updates are off/u)).toBeVisible();
  await owner.goto("/admin/settings?tab=updates");
  await expect(owner.getByLabel("Install new versions automatically", { exact: true })).not.toBeChecked();
  await owner.getByLabel("Install new versions automatically", { exact: true }).check();
  await expect(owner.getByText("Automatic updates are on.", { exact: true })).toBeVisible();

  await owner.getByRole("button", { name: "Check for updates", exact: true }).click();
  await expect(owner.getByText(/Check requested\./u)).toBeVisible();
  await expect(owner.getByText(/^Requested less than a minute ago/u)).toBeVisible();
  await expect(owner.getByRole("button", { name: "Check for updates", exact: true })).toBeDisabled();
  expect(JSON.parse(readFileSync(join(data, "update-request.json"), "utf8")).action).toBe("check");

  // The update task took the request and found a new version.
  rmSync(join(data, "update-request.json"), { force: true });
  const now = new Date().toISOString();
  writeFileSync(join(data, "update-status.json"), JSON.stringify({
    format: 1, taskSeenAt: now, layout: "stable", signing: true,
    lastCheck: { at: now, outcome: "available", message: "RotaPress 0.2.0 is available." },
    available: { version: "0.2.0", publishedAt: now, notesUrl: "https://github.com/example/rotapress/releases/tag/v0.2.0" },
    lastResult: { at: now, kind: "rolled-back", from: "0.1.0", to: "0.1.9",
      message: "0.1.9 did not start, so RotaPress went back to 0.1.0.", notified: "sent" },
  }));
  await owner.goto("/admin/settings?tab=updates");
  await expect(owner.getByText("RotaPress 0.2.0 is available.", { exact: true })).toBeVisible();
  await expect(owner.getByText("Went back to the previous version", { exact: true })).toBeVisible();
  // The last check is described by its time and what it found, never by a stale sentence.
  await expect(owner.getByText("Found RotaPress 0.2.0.", { exact: true })).toBeVisible();
  await expect(owner.getByRole("heading", { name: "Add the update task", exact: true })).toHaveCount(0);
  for (const width of [1440, 390]) {
    await owner.setViewportSize({ width, height: 1000 });
    expect(await owner.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await owner.screenshot({
      path: `.local/update-settings-${width === 1440 ? "desktop" : "phone"}.png`,
      fullPage: true,
      mask: [owner.locator(".admin-account")],
    });
  }
  await owner.getByRole("button", { name: "Update to 0.2.0 now", exact: true }).click();
  await expect(owner.getByText(/Update requested\./u)).toBeVisible();
  expect(existsSync(join(data, "update-request.json"))).toBe(true);
  expect(JSON.parse(readFileSync(join(data, "update-request.json"), "utf8")).action).toBe("update");
  await owner.setViewportSize({ width: 1440, height: 1000 });
}
