import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { expect, type Page } from "@playwright/test";
import { readArchive, syntheticCredentials, writeSyntheticBackup } from "../support/backup-fixture";

/*
 * B01 Settings → Backups, against the synthetic data folder that
 * scripts/smoke_server.mjs prepares (a shared-hosting installation's shape). The
 * test plays the scheduled task itself: it removes the request and writes a
 * synthetic backup and status. The download goes through the real route.
 */

const data = resolve(".local", "smoke-updates", "rotapress-data");

export async function backupSettingsJourney(owner: Page) {
  rmSync(join(data, "backups"), { recursive: true, force: true });
  rmSync(join(data, "backup-request.json"), { force: true });
  rmSync(join(data, "backup-status.json"), { force: true });
  writeFileSync(join(data, "update-status.json"), JSON.stringify({ format: 1, taskSeenAt: new Date().toISOString() }));
  await owner.goto("/admin/settings?tab=backups");
  await expect(owner.getByRole("heading", { name: "Backups", exact: true })).toBeVisible();
  await expect(owner.getByText("There is no backup yet.", { exact: true })).toBeVisible();
  await expect(owner.getByText(/^No backups yet\. Choose Back up now/u)).toBeVisible();

  const backUp = owner.getByRole("button", { name: "Back up now", exact: true });
  await backUp.focus();
  await owner.keyboard.press("Enter");
  await expect(owner.getByText(/^Backup requested\./u)).toBeVisible();
  await expect(owner.getByText(/^Requested less than a minute ago/u)).toBeVisible();
  await expect(backUp).toBeDisabled();
  expect(JSON.parse(readFileSync(join(data, "backup-request.json"), "utf8")).action).toBe("backup");

  // The scheduled task took the request and made the backup.
  rmSync(join(data, "backup-request.json"), { force: true });
  writeSyntheticBackup(join(data, "backups"), "rotapress-20261130T120000Z", { reason: "owner", uploads: 2 });
  writeFileSync(join(data, "backup-status.json"), JSON.stringify({ format: 1, running: null,
    lastResult: { at: new Date().toISOString(), outcome: "created", message: "Backed up the database (2 tables) and 2 uploaded files." } }));
  await owner.goto("/admin/settings?tab=backups");
  await expect(owner.getByText(/^less than a minute ago\. Backed up the database/u)).toBeVisible();
  const facts = owner.getByRole("list", { name: "What this backup holds", exact: true });
  await expect(facts.getByText("7 tables, 8 records", { exact: true })).toBeVisible();
  await expect(facts.getByText("2 uploaded files", { exact: true })).toBeVisible();
  await expect(facts.getByText("RotaPress 0.1.40", { exact: true })).toBeVisible();
  const link = owner.getByRole("link", { name: /^Download the backup from /u });
  await expect(link).toHaveCount(1);
  await expect(owner.getByRole("button", { name: "Back up now", exact: true })).toBeEnabled();
  for (const width of [1440, 390]) {
    await owner.setViewportSize({ width, height: 1000 });
    expect(await owner.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await expect(link).toBeVisible();
    await owner.screenshot({
      path: `.local/backup-settings-${width === 1440 ? "desktop" : "phone"}.png`,
      fullPage: true,
      mask: [owner.locator(".admin-account")],
    });
  }
  await owner.setViewportSize({ width: 1440, height: 1000 });

  // Keyboard download through the owner-only route.
  await link.focus();
  const [download] = await Promise.all([owner.waitForEvent("download"), owner.keyboard.press("Enter")]);
  expect(download.suggestedFilename()).toBe("rotapress-backup-20261130T120000Z.tar.gz");
  const entries = readArchive(readFileSync((await download.path())!));
  expect(entries.has("rotapress-backup-20261130T120000Z/manifest.json")).toBe(true);
  expect(entries.has("rotapress-backup-20261130T120000Z/settings/migrator.env")).toBe(false);
  expect(String(entries.get("rotapress-backup-20261130T120000Z/settings/rotapress.env"))).not.toContain("DATABASE_URL");
  const everything = Buffer.concat([...entries.values()]).toString("utf8");
  for (const credential of Object.values(syntheticCredentials)) expect(everything).not.toContain(credential);
  const href = await link.getAttribute("href");
  const response = await owner.request.get(href!);
  expect(response.headers()["cache-control"]).toBe("private, no-store");
  // A download address made from the backup's date does not exist.
  expect((await owner.request.get("/api/admin/settings/backup/rotapress-20261130T120000Z")).status()).toBe(404);

  // A backup removed after the page loaded is explained instead of saved as an error file.
  rmSync(join(data, "backups", "rotapress-20261130T120000Z"), { recursive: true, force: true });
  await link.click();
  await expect(owner.getByText(/^This backup is no longer available/u)).toBeVisible();
  await expect(owner.getByRole("link", { name: /^Download the backup from /u })).toHaveCount(0);
  await expect(owner.getByText(/^No backups yet\. Choose Back up now/u)).toBeVisible();
}
