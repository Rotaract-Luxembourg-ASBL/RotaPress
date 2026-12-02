import { copyFileSync, existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { expect, type Page } from "@playwright/test";

/*
 * B01 Settings → Updates, against the synthetic release and data folders that
 * scripts/smoke_server.mjs prepares (a shared-hosting installation's shape). Check
 * for updates asks the server's signed loopback feed (tests/release/smoke-update-feed.mjs);
 * for the update task's results the test writes the status itself. Nothing is
 * downloaded or installed. The scheduled tasks are added to the server's stand-in
 * crontab, never a real one.
 */

const updates = resolve(".local", "smoke-updates");
const data = join(updates, "rotapress-data");
// The stand-in crontab that scripts/smoke_server.mjs prepares (tests/release/fake-crontab.mjs).
const crontab = join(updates, "crontab", "crontab.txt");
const unrelated = 'MAILTO=""\n15 3 * * * /usr/local/bin/other-task\n';
/** Chooses the signed answer the stand-in feed serves. */
const serve = (variant: "current" | "available" | "tampered") =>
  copyFileSync(join(updates, "feed-variants", `${variant}.json`), join(updates, "feed", "rotapress-mariadb-update.json"));
const status = () => JSON.parse(readFileSync(join(data, "update-status.json"), "utf8"));

/** Settings → Updates adds both scheduled tasks after the owner reads the exact lines. */
async function scheduledTasksJourney(owner: Page) {
  const panel = owner.getByRole("region", { name: "Set up the scheduled tasks", exact: true });
  await expect(panel).toBeVisible();
  await expect(panel.locator('[data-task="jobs"]')).toContainText("Not set up yet.");
  await expect(panel.locator('[data-task="update"]')).toContainText("Not set up yet.");
  const lines = panel.getByLabel("Lines RotaPress will add", { exact: true });
  await expect(lines).toContainText("# BEGIN RotaPress scheduled tasks for ");
  await expect(lines).toContainText('*/5 * * * * curl --silent --show-error --fail --max-time 240 --config "');
  // The update task runs every minute, so Update now and backups start promptly.
  await expect(lines).toContainText('* * * * * "');
  await expect(lines).toContainText('rotapress.mjs" update --scheduled --data "');
  // The manual steps stay one click away, with both commands and their schedules.
  await panel.getByText("Add them yourself in cPanel", { exact: true }).click();
  const updateCommand = panel.getByRole("textbox", { name: "Update task command", exact: true });
  await expect(updateCommand).toHaveValue(/rotapress\.mjs" update --scheduled --data "/u);
  await expect(updateCommand).toHaveAccessibleDescription("Common setting: Once Per Minute (* * * * *)");
  await expect(panel.getByRole("textbox", { name: "Website jobs command", exact: true })).toHaveValue(/cron\.curl"$/u);
  for (const width of [1440, 390]) {
    await owner.setViewportSize({ width, height: 1000 });
    expect(await owner.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await panel.screenshot({ path: `.local/scheduled-tasks-${width === 1440 ? "desktop" : "phone"}.png` });
  }
  await owner.setViewportSize({ width: 1440, height: 1000 });
  const add = panel.getByRole("button", { name: "Add these lines to Cron Jobs", exact: true });
  await add.focus();
  await owner.keyboard.press("Enter");
  await expect(panel.getByText(/^RotaPress added the scheduled tasks to your hosting account's Cron Jobs and changed nothing else there\. This page shows when they have run\.$/u)).toBeVisible();
  // Every line already there stays byte for byte; the block follows once.
  const saved = readFileSync(crontab, "utf8");
  expect(saved.startsWith(unrelated)).toBe(true);
  expect(saved.match(/cron\.curl/gu)).toHaveLength(1);
  expect(saved.match(/update --scheduled/gu)).toHaveLength(1);
  // Added, never claimed as working: both wait for their first run.
  await expect(panel.locator('[data-task="jobs"]')).toContainText("Added to Cron Jobs less than a minute ago; it has not run yet.");
  await expect(add).toHaveCount(0);
  // Saved: a fresh visit still says both tasks have not run (the tab is not kept in the address).
  await owner.goto("/admin/settings?tab=updates");
  await expect(owner.locator('[data-task="jobs"]')).toContainText("it has not run yet.");
  await expect(owner.locator('[data-task="update"]')).toContainText("it has not run yet.");
  await expect(owner.getByRole("button", { name: "Add these lines to Cron Jobs", exact: true })).toHaveCount(0);
}

/** Check for updates: on opening when the last check is old, and from the button, in seconds. */
async function checkJourney(owner: Page) {
  // A check over an hour old is repeated on opening. An answer changed after
  // signing shows "could not check" and never its version.
  serve("tampered");
  writeFileSync(join(data, "update-status.json"), JSON.stringify({ ...status(),
    lastCheck: { ...status().lastCheck, at: new Date(Date.now() - 2 * 60 * 60_000).toISOString() } }));
  await owner.goto("/admin/settings?tab=updates");
  await expect(owner.getByText("RotaPress could not check for updates.", { exact: true })).toBeVisible();
  await expect(owner.getByText(/signature is not valid/u).first()).toBeVisible();
  await expect(owner.getByText(/0\.2\.[01]/u)).toHaveCount(0);

  // A click seconds later repeats that answer: nothing is asked or recorded again.
  serve("available");
  const button = owner.getByRole("button", { name: "Check for updates", exact: true });
  const failedAt = status().lastCheck.at;
  const answered = owner.waitForResponse((response) =>
    response.url().endsWith("/api/admin/settings/updates") && response.request().method() === "POST");
  await button.click();
  expect((await answered).ok()).toBe(true);
  await expect(owner.getByText("RotaPress could not check for updates.", { exact: true })).toBeVisible();
  await expect(owner.getByText(/0\.2\.[01]/u)).toHaveCount(0);
  expect(status().lastCheck.at).toBe(failedAt);

  // Once that answer is over 15 seconds old, the button asks the feed again and
  // answers on the page, without waiting for the update task.
  writeFileSync(join(data, "update-status.json"), JSON.stringify({ ...status(),
    lastCheck: { ...status().lastCheck, at: new Date(Date.now() - 20_000).toISOString() } }));
  await button.click();
  await expect(owner.getByText("RotaPress 0.2.0 is available.", { exact: true })).toBeVisible();
  await expect(owner.getByText("Found RotaPress 0.2.0.", { exact: true })).toBeVisible();
  expect(existsSync(join(data, "update-request.json"))).toBe(false);
  expect(status()).toMatchObject({ lastCheck: { outcome: "available", source: "website" }, available: { version: "0.2.0" } });
}

export async function updateSettingsJourney(owner: Page) {
  for (const file of ["update-status.json", "update-request.json", "update-settings.json", "scheduled-jobs.json", "scheduled-tasks.json"])
    rmSync(join(data, file), { force: true });
  writeFileSync(crontab, unrelated);
  serve("current");
  await owner.goto("/admin/settings");
  await owner.getByRole("link", { name: /^Updates/u }).click();
  await expect(owner.getByRole("heading", { name: "Updates", exact: true })).toBeVisible();
  await expect(owner.getByText("RotaPress 0.1.0", { exact: true })).toBeVisible();
  // Never checked: opening the page asks the feed by itself and shows the answer.
  await expect(owner.getByText("RotaPress is up to date.", { exact: true })).toBeVisible();
  await expect(owner.getByText(/^Checked less than a minute ago\./u)).toBeVisible();
  expect(status().lastCheck).toMatchObject({ outcome: "current", source: "website" });
  expect(existsSync(join(data, "update-request.json"))).toBe(false);
  await owner.screenshot({ path: ".local/update-settings-checked.png", fullPage: true, mask: [owner.locator(".admin-account")] });
  await scheduledTasksJourney(owner);

  const automatic = owner.getByLabel("Install new versions automatically", { exact: true });
  await expect(automatic).toBeChecked();
  await automatic.uncheck();
  await expect(owner.getByText(/Automatic updates are off/u)).toBeVisible();
  await owner.goto("/admin/settings?tab=updates");
  await expect(owner.getByLabel("Install new versions automatically", { exact: true })).not.toBeChecked();
  await owner.getByLabel("Install new versions automatically", { exact: true }).check();
  await expect(owner.getByText("Automatic updates are on.", { exact: true })).toBeVisible();

  await checkJourney(owner);

  // Both tasks ran: the update task reports an earlier result beside the found version.
  const now = new Date().toISOString();
  writeFileSync(join(data, "scheduled-jobs.json"), JSON.stringify({ lastSucceededAt: now, lastOutcome: "succeeded" }));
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
  await expect(owner.getByRole("heading", { name: "Set up the scheduled tasks", exact: true })).toHaveCount(0);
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
  await expect(owner.getByText(/Update requested\. The update task starts it within a minute/u)).toBeVisible();
  expect(existsSync(join(data, "update-request.json"))).toBe(true);
  expect(JSON.parse(readFileSync(join(data, "update-request.json"), "utf8")).action).toBe("update");
  await owner.setViewportSize({ width: 1440, height: 1000 });
}
