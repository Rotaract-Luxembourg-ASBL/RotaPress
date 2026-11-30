import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseEnv } from "node:util";
import { expect, type Browser, type Page } from "@playwright/test";
import { and, eq, inArray, ne } from "drizzle-orm";
import { databaseEngine, type Database } from "@engine";
import { session } from "@schema/auth";
import { auditEntry, installation, ownerRecovery } from "@schema/club";
import { smokeOrigin } from "../../scripts/smoke_origin.mjs";
import { userIdFor } from "./test-database";

/*
 * B01 owner recovery by email, against the shared-hosting data folder that
 * scripts/smoke_server.mjs prepares. A signed-out browser asks for a link (one
 * answer for any address), opens the emailed link, signs in with the owner email
 * and confirms by keyboard. The test then plays the update task: on MariaDB the
 * real task with the installer account, on PostgreSQL its effect. The page
 * finishes by itself and the owner's earlier session is signed out.
 */

const data = resolve(".local", "smoke-updates", "rotapress-data");
type SignIn = (page: Page, email: string, next: string, preserveNavigation?: boolean) => Promise<void>;
type Message = { ID: string; Subject: string; To: Array<{ Address: string }> };

async function messages(): Promise<Message[]> {
  const response = await fetch("http://127.0.0.1:18025/api/v1/messages");
  return ((await response.json()) as { messages: Message[] }).messages;
}

async function recoveryLink(email: string): Promise<string> {
  let link: string | undefined;
  await expect
    .poll(
      async () => {
        const message = (await messages()).find(
          (item) => item.Subject.startsWith("Recover owner access") && item.To.some((to) => to.Address === email),
        );
        if (!message) return false;
        const detail = await fetch(`http://127.0.0.1:18025/api/v1/message/${message.ID}`);
        link = ((await detail.json()) as { Text: string }).Text.match(/https?:\/\/\S+\/recovery#recovery=[A-Za-z0-9_-]{43}/u)?.[0];
        return Boolean(link);
      },
      { message: "The recovery email arrives in project Mailpit" },
    )
    .toBe(true);
  return link!;
}

async function noOverflow(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
}

/** What the update task does (scripts/release/owner_recovery_task.mjs), for this engine. */
async function playUpdateTask(database: Database) {
  if (databaseEngine === "mariadb") {
    // The release modules are ES modules; the journey runs them as the task would, in Node.
    const targets = parseEnv(readFileSync(".local/mariadb-targets.env", "utf8"));
    writeFileSync(join(data, "migrator.env"), `MIGRATION_DATABASE_URL="${targets.MARIADB_TEST_MIGRATION_DATABASE_URL}"\n`);
    try {
      const task = `import { runOwnerRecoveryRequest } from "./scripts/release/owner_recovery_task.mjs";
        import { dataFiles } from "./scripts/release/settings.mjs";
        console.log(JSON.stringify(await runOwnerRecoveryRequest({ files: dataFiles(process.argv[1]) })));`;
      const output = execFileSync(process.execPath, ["--input-type=module", "-e", task, data], { encoding: "utf8" });
      expect(JSON.parse(output)).toMatchObject({ outcome: "issued" });
    } finally {
      rmSync(join(data, "migrator.env"), { force: true });
    }
    return;
  }
  const request = JSON.parse(readFileSync(join(data, "owner-recovery-request.json"), "utf8")) as {
    id: string; userId: string; claimHash: string; keepSessionId: string;
  };
  const [state] = await database
    .select({ organizationId: installation.organizationId, nominatedEmail: installation.nominatedEmail })
    .from(installation).where(eq(installation.id, 1));
  const recoveryId = randomUUID();
  await database.insert(ownerRecovery).values({
    id: recoveryId, organizationId: state!.organizationId!, userId: request.userId, nominatedEmail: state!.nominatedEmail,
    claimHash: request.claimHash, expiresAt: new Date(Date.now() + 15 * 60_000),
  });
  await database.delete(session).where(and(eq(session.userId, request.userId), ne(session.id, request.keepSessionId)));
  await database.insert(auditEntry).values({
    organizationId: state!.organizationId!, actorUserId: request.userId, action: "owner.recovery.requested", targetId: recoveryId,
  });
  rmSync(join(data, "owner-recovery-request.json"));
  writeFileSync(join(data, "owner-recovery-status.json"), JSON.stringify({
    format: 1,
    lastResult: { requestId: request.id, userId: request.userId, sessionId: request.keepSessionId,
      at: new Date().toISOString(), outcome: "issued", recoveryId,
      message: "Your other sessions were signed out. Finish within 15 minutes." },
  }));
}

export async function ownerRecoveryJourney(
  owner: Page,
  browser: Browser,
  database: Database,
  login: { ownerEmail: string; signIn: SignIn },
) {
  writeFileSync(join(data, "update-status.json"), JSON.stringify({ format: 1, taskSeenAt: new Date().toISOString() }));
  for (const name of ["owner-recovery-links.json", "owner-recovery-request.json", "owner-recovery-status.json"])
    rmSync(join(data, name), { force: true });
  // The owner is still signed in on this browser: the "lost device".
  expect((await owner.request.get("/api/admin/members")).status()).toBe(200);
  const context = await browser.newContext();
  const visitor = await context.newPage();
  try {
    await visitor.goto("/recovery");
    await expect(visitor.getByRole("heading", { name: "Return to your club.", exact: true })).toBeVisible();
    const email = visitor.getByLabel("Owner email", { exact: true });
    const stranger = `stranger-${randomUUID()}@example.test`;
    const confirmations: string[] = [];
    for (const address of [stranger, login.ownerEmail]) {
      await visitor.goto("/recovery");
      await email.fill(address);
      await email.press("Enter");
      const received = visitor.getByRole("status").filter({ hasText: "Request received." });
      await expect(received).toBeVisible();
      confirmations.push(await received.innerText());
    }
    // The same answer for any address; only the owner's mailbox gets a link.
    expect(confirmations[1]).toBe(confirmations[0]);
    const link = await recoveryLink(login.ownerEmail);
    expect((await messages()).some((item) => item.To.some((to) => to.Address === stranger))).toBe(false);
    for (const width of [1440, 390]) {
      await visitor.setViewportSize({ width, height: 1000 });
      await noOverflow(visitor);
      await visitor.screenshot({ path: `.local/recovery-request-${width === 1440 ? "desktop" : "phone"}.png`, fullPage: true });
    }
    // Asking signed nobody out.
    expect((await owner.request.get("/api/admin/members")).status()).toBe(200);

    // The link's secret moves into an HttpOnly cookie only the recovery requests receive.
    await visitor.goto(link.replace(/^https?:\/\/[^/]+/u, smokeOrigin));
    await expect(visitor.getByRole("heading", { name: "Sign in to continue", exact: true })).toBeVisible();
    expect(new URL(visitor.url()).hash).toBe("");
    const secret = link.split("#recovery=")[1]!;
    const cookie = (await context.cookies()).find((item) => item.name === "rotapress_recovery");
    expect(cookie).toMatchObject({ httpOnly: true, path: "/api/recovery", sameSite: "Strict" });
    expect(await visitor.evaluate(() => document.cookie)).not.toContain(secret);
    await visitor.getByRole("link", { name: "Sign in with the owner email", exact: true }).click();
    await login.signIn(visitor, login.ownerEmail, "/recovery", true);

    const confirm = visitor.getByRole("button", { name: "Recover owner access", exact: true });
    await expect(confirm).toBeVisible();
    await expect(visitor.getByText(`You are signed in as ${login.ownerEmail}.`, { exact: true }).first()).toBeVisible();
    await noOverflow(visitor);
    await visitor.screenshot({ path: ".local/recovery-confirm-phone.png", fullPage: true });
    await confirm.focus();
    await visitor.keyboard.press("Enter");
    await expect(visitor.getByRole("heading", { name: "Recovery requested", exact: true })).toBeVisible();
    // The website revoked nothing itself.
    expect((await owner.request.get("/api/admin/members")).status()).toBe(200);
    const ownerId = await userIdFor(database, login.ownerEmail);
    expect(JSON.parse(readFileSync(join(data, "owner-recovery-request.json"), "utf8"))).toMatchObject({ userId: ownerId });

    await playUpdateTask(database);
    const check = visitor.getByRole("button", { name: "Check now", exact: true });
    await check.focus();
    await visitor.keyboard.press("Enter");
    await expect(visitor).toHaveURL(`${smokeOrigin}/admin`);
    // The earlier session is signed out; the one that recovered stays.
    expect((await owner.request.get("/api/admin/members")).status()).toBe(401);
    expect((await visitor.request.get("/api/admin/members")).status()).toBe(200);
    const actions = (await database.select({ action: auditEntry.action, actor: auditEntry.actorUserId }).from(auditEntry)
      .where(inArray(auditEntry.action, ["owner.recovery.link_sent", "owner.recovery.link_confirmed",
        "owner.recovery.requested", "owner.recovery.completed"]))).map((row) => `${row.action}:${row.actor ?? "none"}`).sort();
    expect(actions).toEqual([
      `owner.recovery.completed:${ownerId}`, `owner.recovery.link_confirmed:${ownerId}`,
      "owner.recovery.link_sent:none", `owner.recovery.requested:${ownerId}`,
    ]);
    expect(await database.select({ id: ownerRecovery.id }).from(ownerRecovery)
      .where(eq(ownerRecovery.userId, ownerId))).toHaveLength(1);

    // The used link cannot start another recovery.
    const headers = { origin: smokeOrigin };
    expect((await visitor.request.post("/api/recovery/link/open", { headers, data: { link: secret } })).ok()).toBe(true);
    expect((await visitor.request.post("/api/recovery/request", { headers, data: { step: "start" } })).status()).toBe(409);
  } finally {
    await context.close();
    rmSync(join(data, "migrator.env"), { force: true });
  }
  // The owner signs in again on the first browser for the rest of the journey.
  await login.signIn(owner, login.ownerEmail, "/admin");
}
