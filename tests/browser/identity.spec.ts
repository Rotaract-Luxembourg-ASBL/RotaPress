import { randomBytes, randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { test, expect, type Page } from "@playwright/test";
import { eq, like } from "drizzle-orm";
import type { Database } from "@engine";
import { session, user, verification } from "@schema/auth";
import type { CmsSummary } from "../../src/features/cms/cms_schemas";
import { smokeOrigin } from "../../scripts/smoke_origin.mjs";
import { eventDraftJourney } from "./events-journey";
import { googleAuthJourney } from "./google-auth-journey";
import { automationJourney } from "./automation-journey";
import { apiSecurityJourney } from "./api-security-journey";
import { adminHeaderJourney } from "./admin-header-journey";
import { memberPortalOffJourney } from "./member-portal-off-journey";
import { updateSettingsJourney } from "./updates-journey";
import { backupSettingsJourney } from "./backups-journey";
import { ownerRecoveryJourney } from "./recovery-journey";
import {
  memberWorkspaceJourney,
  domainSettingsJourney,
} from "./member-workspace-journey";
import {
  checkInCodeFor,
  openBrowserDatabase,
  resetInstallation,
  type BrowserDatabase,
} from "./test-database";

const ownerEmail = `owner-${randomUUID()}@example.test`;
const applicantEmail = `applicant-${randomUUID()}@example.test`;
const claim = randomBytes(32).toString("base64url");
let connection: BrowserDatabase | undefined;
let database: Database;
test.use({ actionTimeout: 10_000 });

type MessageSummary = { ID: string; To: Array<{ Address: string }> };

async function mailboxCode(
  email: string,
  priorMessageIds: Set<string>,
): Promise<string> {
  let code: string | undefined;
  await expect
    .poll(
      async () => {
        const response = await fetch("http://127.0.0.1:18025/api/v1/messages");
        const mailbox = (await response.json()) as {
          messages: MessageSummary[];
        };
        const message = mailbox.messages.find(
          (item) =>
            !priorMessageIds.has(item.ID) &&
            item.To.some((recipient) => recipient.Address === email),
        );
        if (!message) return false;
        const detail = await fetch(
          `http://127.0.0.1:18025/api/v1/message/${message.ID}`,
        );
        const payload = (await detail.json()) as { Text: string };
        code = payload.Text.match(/\b\d{8}\b/)?.[0];
        return Boolean(code);
      },
      { message: "A real verification email arrives in project Mailpit" },
    )
    .toBe(true);
  if (!code) throw new Error("Verification email did not contain a code.");
  return code;
}

async function signIn(
  page: Page,
  email: string,
  next: string,
  preserveNavigation = false,
) {
  const mailbox = (await (
    await fetch("http://127.0.0.1:18025/api/v1/messages")
  ).json()) as { messages: MessageSummary[] };
  const priorMessageIds = new Set(
    mailbox.messages.map((message) => message.ID),
  );
  if (!preserveNavigation)
    await page.goto(`/sign-in?${new URLSearchParams({ next })}`);
  await expect(page.getByLabel("Your name", { exact: true })).toHaveCount(0);
  await page.getByLabel("Email address").fill(email);
  async function sendCode() {
    const result = page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname ===
          "/api/auth/email-otp/send-verification-otp" &&
        response.request().method() === "POST",
    );
    await page.getByRole("button", { name: "Send verification code" }).click();
    return result;
  }
  let response = await sendCode();
  if (response.status() === 429) {
    // Without a trusted proxy all clients share the installation-wide cap.
    // Respect its retry interval if this multi-account journey reaches it.
    const retrySeconds = Number(response.headers()["x-retry-after"]);
    expect(retrySeconds).toBeGreaterThan(0);
    expect(retrySeconds).toBeLessThanOrEqual(60);
    await delay(retrySeconds * 1000);
    response = await sendCode();
  }
  expect(response.ok(), "The sender accepted the sign-in email").toBe(true);
  await expect(page.getByLabel("Verification code")).toBeVisible();
  const code = await mailboxCode(email, priorMessageIds);
  const stored = await database
    .select({ value: verification.value })
    .from(verification)
    .where(like(verification.identifier, `%${email}%`));
  expect(stored.length).toBeGreaterThan(0);
  expect(
    stored.every((row) => !row.value.includes(code)),
    "OTP storage is hashed",
  ).toBe(true);
  await page.getByLabel("Verification code").fill(code);
  const verifiedResponse = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === "/api/auth/sign-in/email-otp" &&
      response.request().method() === "POST",
  );
  await page.getByRole("button", { name: "Verify and sign in" }).click();
  expect((await verifiedResponse).headers()["cache-control"]).toContain(
    "no-store",
  );
  await expect(page).toHaveURL(new URL(next, smokeOrigin).href);
  const session = await page.request.get("/api/auth/get-session");
  expect(session.ok()).toBe(true);
  expect((await session.json()).user.name).toBe("");
}

test.beforeAll(async () => {
  // Only the disposable local rotapress_test database is accepted.
  connection = await openBrowserDatabase();
  database = connection.database;
  await resetInstallation(database, ownerEmail, claim);
});

test.afterAll(async () => {
  await connection?.close();
});

test("B01: verified owner setup, approval, live revocation and saved identity", async ({
  page,
  browser,
}) => {
  test.setTimeout(300_000);
  await page.goto("/admin");
  await expect(page).toHaveURL(/\/sign-in\?next=/);
  await expect(
    page.getByRole("heading", { name: "A secure beginning." }),
  ).toBeVisible();
  await page.goto(`/setup#setup=${claim}`);
  await expect(
    page.getByText("Your setup link is ready", { exact: true }),
  ).toBeVisible();
  expect(new URL(page.url()).hash).toBe("");
  const setupCookie = (await page.context().cookies()).find(
    (item) => item.name === "rotapress_setup",
  );
  expect(setupCookie?.httpOnly).toBe(true);
  expect(await page.evaluate(() => document.cookie)).not.toContain(claim);
  expect(
    (
      await page.request.post("/api/setup", {
        headers: { origin: smokeOrigin },
        data: {},
      })
    ).status(),
  ).toBe(401);
  await expect(
    page.getByRole("link", { name: "Verify owner email" }),
  ).toBeVisible();
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.screenshot({
    path: ".local/setup-brand-desktop.png",
    fullPage: true,
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByText("About owner access", { exact: true }).click();
  await expect(
    page.getByText("Email verification alone cannot claim this installation.", {
      exact: false,
    }),
  ).toBeVisible();
  await expect(page.getByText(/Mailpit/)).toHaveCount(0);
  // Before setup every address gets the owner's answer; only the owner gets email.
  const delivered = new Set(
    (
      (await (
        await fetch("http://127.0.0.1:18025/api/v1/messages")
      ).json()) as { messages: MessageSummary[] }
    ).messages.map((message) => message.ID),
  );
  const answer = async (email: string) => {
    const response = await page.request.post(
      "/api/auth/email-otp/send-verification-otp",
      {
        headers: { origin: smokeOrigin },
        data: { email, type: "sign-in" },
      },
    );
    return { status: response.status(), body: await response.json() };
  };
  const applicantAnswer = await answer(applicantEmail);
  expect(applicantAnswer.status).toBe(200);
  expect(applicantAnswer).toEqual(await answer(ownerEmail));
  // The owner's code, sent after the applicant asked, arrives; none for the applicant.
  await mailboxCode(ownerEmail, delivered);
  const mailbox = (await (
    await fetch("http://127.0.0.1:18025/api/v1/messages")
  ).json()) as { messages: MessageSummary[] };
  expect(
    mailbox.messages.filter((message) =>
      message.To.some((recipient) => recipient.Address === applicantEmail),
    ),
  ).toEqual([]);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({
    path: ".local/setup-brand-phone.png",
    fullPage: true,
  });
  await signIn(page, ownerEmail, "/setup");
  await page
    .getByLabel("Club name", { exact: true })
    .fill("Fictional Community Club");
  await page
    .getByLabel("Tagline", { exact: true })
    .fill("Good people. Shared purpose.");
  await page
    .getByLabel("About your club")
    .fill("A synthetic local club used to verify RotaPress.");
  await page.getByLabel("Club type").selectOption("rotaract");
  await page.getByLabel("District number", { exact: true }).fill("2160");
  await page.getByLabel("City", { exact: true }).fill("Example city");
  await page.getByLabel("Country", { exact: true }).fill("Example country");
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await expect(
    page.getByText("Your choice goes live when you create the club.", {
      exact: false,
    }),
  ).toBeVisible();
  await page.getByRole("radio", { name: /Rotaract Template/ }).check();
  await expect(page.getByLabel("Website accent color")).toHaveValue("#d41367");
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({
    path: ".local/setup-details-phone.png",
    fullPage: true,
  });
  await expect(page.getByLabel("Installation claim")).toHaveCount(0);
  const invalidClaim = await page.request.post("/api/setup/claim", {
    headers: { origin: smokeOrigin },
    data: { claim: "x".repeat(43) },
  });
  expect(invalidClaim.status()).toBe(409);
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await expect(page.getByLabel("Club name", { exact: true })).toHaveValue(
    "Fictional Community Club",
  );
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await expect(page.getByLabel("Website accent color")).toHaveValue("#d41367");
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await page
    .getByRole("button", { name: "Create club and claim ownership" })
    .click();
  await expect(page).toHaveURL(/\/admin\/website\?tab=templates$/);
  const setupWebsite = await page.request.get(
    "/api/admin/cms/website?locale=en",
  );
  const installedWebsite = await setupWebsite.json();
  expect(installedWebsite.site.draft.themeId).toBe("rotaract-action");
  // The chosen template is live straight away: no draft-only first website.
  expect(installedWebsite.site.published.themeId).toBe("rotaract-action");
  expect(installedWebsite.contents.length).toBeGreaterThan(8);
  expect(
    installedWebsite.contents.every(
      (item: CmsSummary) => item.publishedRevisionId === item.draftRevisionId,
    ),
  ).toBe(true);
  const visitor = await browser.newContext();
  const liveHome = await visitor.newPage();
  await liveHome.goto("/");
  await expect(
    liveHome.getByRole("heading", { name: "Meet people. Make a difference." }),
  ).toBeVisible();
  await expect(
    liveHome.getByRole("link", { name: "Contact", exact: true }).first(),
  ).toBeVisible();
  await visitor.close();
  expect(
    (await page.context().cookies()).some(
      (item) => item.name === "rotapress_setup",
    ),
  ).toBe(false);
  expect(
    (
      await page.request.post("/api/setup/claim", {
        headers: { origin: smokeOrigin },
        data: { claim },
      })
    ).status(),
  ).toBe(409);
  const savedClub = await page.request.get("/api/club");
  expect((await savedClub.json()).accentColor).toBe("#d41367");
  const method = await database
    .select({ authMethod: session.authMethod })
    .from(session)
    .innerJoin(user, eq(session.userId, user.id))
    .where(eq(user.email, ownerEmail));
  expect(method[0]?.authMethod).toBe("email-otp");
  await googleAuthJourney(page, browser, database);
  await automationJourney(page, browser, database, { ownerEmail, signIn });
  await adminHeaderJourney(page);

  const applicantContext = await browser.newContext();
  const applicant = await applicantContext.newPage();
  await signIn(applicant, applicantEmail, "/membership");
  await applicant
    .getByRole("button", { name: /apply|request membership/i })
    .click();
  await expect(
    applicant.getByText(/application.*review|pending/i).first(),
  ).toBeVisible();
  expect((await applicant.request.get("/api/admin/members")).status()).toBe(
    403,
  );
  await applicant.goto("/admin");
  await expect(applicant).toHaveURL(/\/membership$/);
  await applicant.goto("/sign-in?next=/admin");
  await expect(
    applicant.getByRole("heading", {
      name: "Workspace access needs approval",
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    applicant.getByRole("link", { name: "Open workspace", exact: true }),
  ).toHaveCount(0);
  await expect(
    applicant.getByRole("link", { name: "Open member account", exact: true }),
  ).toHaveAttribute("href", "/membership");
  await expect(
    applicant.getByRole("button", { name: "Sign out", exact: true }),
  ).toBeVisible();

  await page.goto("/admin/members");
  await page
    .getByRole("group", { name: "Membership views" })
    .getByRole("button", { name: /Pending applications/ })
    .click();
  const row = page.getByRole("listitem").filter({ hasText: applicantEmail });
  await row.getByRole("button", { name: "Manage access" }).click();
  const access = page.getByRole("dialog", { name: "Manage access" });
  await access
    .getByRole("combobox", { name: "Membership status", exact: true })
    .selectOption("approved");
  await access
    .getByRole("combobox", { name: "Club role", exact: true })
    .selectOption("member");
  await access.getByRole("button", { name: "Review changes" }).click();
  expect((await applicant.request.get("/api/admin/members")).status()).toBe(
    403,
  );
  await access.getByRole("button", { name: "Confirm access change" }).click();
  await expect(
    page.getByText("Membership updated.", { exact: false }),
  ).toBeVisible();
  await memberWorkspaceJourney(applicant);
  await memberPortalOffJourney(page, applicant, browser, signIn);
  await apiSecurityJourney(page, applicant, browser);
  await page
    .getByRole("group", { name: "Membership views" })
    .getByRole("button", { name: /^Approved members/ })
    .click();
  await row.getByRole("button", { name: "Manage access" }).click();
  await access
    .getByRole("combobox", { name: "Club role", exact: true })
    .selectOption("administrator");
  await access.getByRole("button", { name: "Review changes" }).click();
  await access.getByRole("button", { name: "Confirm access change" }).click();
  await expect(
    page.getByText("Membership updated.", { exact: false }),
  ).toBeVisible();
  await applicant.goto("/admin");
  await expect(applicant).toHaveURL(/\/admin$/);
  expect((await applicant.request.get("/api/admin/members")).status()).toBe(
    200,
  );
  const managedEvent = await eventDraftJourney(
    page,
    applicant,
    browser,
    signIn,
    { ownerEmail, managerEmail: applicantEmail },
    (eventId, email) => checkInCodeFor(database, eventId, email),
  );

  // Same authenticated session is denied as soon as current membership is suspended.
  await page
    .getByRole("group", { name: "Membership views" })
    .getByRole("button", { name: /^Approved members/ })
    .click();
  await row.getByRole("button", { name: "Manage access" }).click();
  await access
    .getByRole("combobox", { name: "Membership status", exact: true })
    .selectOption("suspended");
  await access.getByRole("button", { name: "Review changes" }).click();
  await access.getByRole("button", { name: "Confirm access change" }).click();
  await expect
    .poll(async () =>
      (await applicant.request.get("/api/admin/members")).status(),
    )
    .toBe(403);
  await expect
    .poll(async () =>
      (
        await applicant.request.get(`/api/admin/events/${managedEvent}`)
      ).status(),
    )
    .toBe(403);
  const forged = await applicant.request.patch("/api/admin/members", {
    headers: { origin: smokeOrigin },
    data: {
      membershipId: randomUUID(),
      status: "approved",
      role: "owner",
      expectedVersion: 1,
    },
  });
  expect(forged.status()).toBe(403);
  const csrf = await page.request.patch("/api/admin/settings", {
    headers: { origin: "https://untrusted.example" },
    data: {},
  });
  expect(csrf.status()).toBe(403);
  expect(
    (
      await page.request.post("/api/auth/sign-up/email", {
        headers: { origin: smokeOrigin },
        data: {},
      })
    ).status(),
  ).toBe(404);

  await page.goto("/admin/settings?tab=general");
  await page
    .getByRole("combobox", { name: "Time zone", exact: true })
    .fill("Mars/Invalid");
  await page.getByRole("button", { name: "Save changes", exact: true }).click();
  await expect(page.locator(".notice-error")).toBeVisible();
  await expect(
    page.getByRole("combobox", { name: "Time zone", exact: true }),
  ).toHaveValue("Mars/Invalid");
  await page
    .getByRole("combobox", { name: "Time zone", exact: true })
    .fill("Europe/Luxembourg");
  await page
    .getByLabel("Club name", { exact: true })
    .fill("Fictional Community Together");
  await page.getByRole("button", { name: "Save changes", exact: true }).click();
  await expect(page.getByText(/saved/i).first()).toBeVisible();
  const publicPage = await applicantContext.newPage();
  await publicPage.goto("/");
  await expect(
    publicPage
      .getByText("Fictional Community Together", { exact: true })
      .first(),
  ).toBeVisible();
  const publicIdentity = await publicPage.request.get("/api/club");
  expect((await publicIdentity.json()).name).toBe(
    "Fictional Community Together",
  );
  await publicPage.setViewportSize({ width: 390, height: 844 });
  expect(
    await publicPage.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  await publicPage.screenshot({
    path: ".local/public-mobile.png",
    fullPage: true,
  });
  await publicPage.setViewportSize({ width: 1440, height: 1000 });
  await publicPage.screenshot({
    path: ".local/public-desktop.png",
    fullPage: true,
  });
  await domainSettingsJourney(page, smokeOrigin);
  await updateSettingsJourney(page);
  await backupSettingsJourney(page);
  await ownerRecoveryJourney(page, browser, database, { ownerEmail, signIn });
  await page.goto("/setup");
  await expect(page.getByText("Your club is already set up.")).toBeVisible();
  await page.goto("/admin");
  await page.getByLabel("Open account menu", { exact: true }).click();
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect
    .poll(async () => (await page.request.get("/api/admin/members")).status())
    .toBe(401);
  await applicantContext.close();
});
