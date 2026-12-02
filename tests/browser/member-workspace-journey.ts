import { expect, type Page } from "@playwright/test";
import { answerConfirm, appConfirm } from "./app-confirm";

/** Uses B01's actual email-OTP member session, without staff privileges. */
export async function memberWorkspaceJourney(member: Page) {
  await member.setViewportSize({ width: 1440, height: 1000 });
  const me = await member.request.get("/api/me");
  expect(await me.json()).toMatchObject({
    membership: { status: "approved", role: "member" },
    capabilities: [],
  });
  for (const path of [
    "/admin",
    "/admin/settings",
    "/admin/events",
    "/admin/website",
  ]) {
    await member.goto(path);
    await expect(member).toHaveURL(/\/membership$/);
    await expect(member.locator(".admin-layout")).toHaveCount(0);
  }
  await member.goto("/membership");
  await expect(member.locator(".cms-public .member-portal")).toBeVisible();
  await expect(member.locator(".cms-public > header")).toHaveCount(1);
  await expect(
    member.getByRole("heading", { level: 1, name: /^Hello/ }),
  ).toBeVisible();
  await expect(
    member.getByRole("link", { name: "Administration", exact: true }),
  ).toHaveCount(0);
  const navigation = member.getByRole("navigation", {
    name: "Member account",
    exact: true,
  });
  await expect(navigation.getByRole("link")).toHaveText([
    "Overview",
    "Bookings",
    "Forms",
    "My details",
  ]);
  await expect(
    navigation.getByRole("link", { name: "Overview", exact: true }),
  ).toHaveAttribute("aria-current", "page");
  // An approved member sees no membership card or status check on the overview.
  await expect(
    member.getByRole("region", { name: "Your membership", exact: true }),
  ).toHaveCount(0);
  await expect(
    member.getByRole("button", { name: "Check again", exact: true }),
  ).toHaveCount(0);
  const detailsLink = navigation.getByRole("link", {
    name: "My details",
    exact: true,
  });
  await detailsLink.focus();
  await detailsLink.press("Enter");
  await expect(detailsLink).toHaveAttribute("aria-current", "page");
  await expect(
    member.getByRole("heading", { level: 1, name: "My details", exact: true }),
  ).toBeFocused();
  await expect(
    member.getByRole("region", { name: "Your membership", exact: true }),
  ).toContainText("Active member");
  await member
    .getByLabel("Name", { exact: true })
    .fill("Synthetic community member");
  await member
    .getByRole("textbox", { name: "Interests and skills", exact: true })
    .fill("Community gardening");
  await expect(
    member.getByText("Unsaved changes", { exact: true }),
  ).toBeVisible();
  await navigation.getByRole("link", { name: "Overview", exact: true }).click();
  expect(await answerConfirm(member, "dismiss")).toBe("Leave without saving?");
  await expect(
    member.getByRole("textbox", { name: "Interests and skills", exact: true }),
  ).toHaveValue("Community gardening");
  await member.locator(".cms-public > header a[href='/']").first().click();
  await answerConfirm(member, "dismiss");
  await expect(member).toHaveURL(/\/membership\?tab=details$/);
  await expect(
    member.getByRole("textbox", { name: "Interests and skills", exact: true }),
  ).toHaveValue("Community gardening");
  const reloadWarning = member.waitForEvent("dialog");
  const reload = member.evaluate(() => window.location.reload());
  const reloadDialog = await reloadWarning;
  expect(reloadDialog.type()).toBe("beforeunload");
  await reloadDialog.dismiss();
  await reload;
  await expect(
    member.getByRole("textbox", { name: "Interests and skills", exact: true }),
  ).toHaveValue("Community gardening");
  const skipDialogs: string[] = [];
  const rejectSkip = async (dialog: import("@playwright/test").Dialog) => {
    skipDialogs.push(dialog.type());
    await dialog.dismiss();
  };
  member.on("dialog", rejectSkip);
  const skipLink = member.getByRole("link", {
    name: "Skip to content",
    exact: true,
  });
  await skipLink.focus();
  await skipLink.press("Enter");
  await expect(member).toHaveURL(/#main-content$/);
  member.off("dialog", rejectSkip);
  expect(skipDialogs).toEqual([]);
  await expect(appConfirm(member)).toHaveCount(0);
  await expect(
    member.getByRole("textbox", { name: "Interests and skills", exact: true }),
  ).toHaveValue("Community gardening");
  await member
    .getByRole("button", { name: "Save changes", exact: true })
    .click();
  await expect(
    member.getByText("Your details are saved.", { exact: true }),
  ).toBeVisible();
  await expect(
    member.getByText("All changes saved", { exact: true }),
  ).toBeVisible();
  await member.reload();
  await expect(member.getByLabel("Name", { exact: true })).toHaveValue(
    "Synthetic community member",
  );
  await navigation.getByRole("link", { name: "Overview", exact: true }).click();
  await expect(
    member.getByRole("heading", {
      level: 1,
      name: "Hello, Synthetic",
      exact: true,
    }),
  ).toBeVisible();
  for (const width of [1440, 800, 320, 390]) {
    await member.setViewportSize({ width, height: 1000 });
    expect(
      await member.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    // The four areas stay one tap away on a phone; there is no hidden menu.
    for (const name of ["Overview", "Bookings", "Forms", "My details"])
      await expect(
        navigation.getByRole("link", { name, exact: true }),
      ).toBeInViewport();
    await member.screenshot({
      path: `.local/member-space-${width}.png`,
      fullPage: true,
      mask: [member.locator("[data-private]")],
    });
  }
  const bookingsLink = navigation.getByRole("link", {
    name: "Bookings",
    exact: true,
  });
  await bookingsLink.focus();
  await bookingsLink.press("Enter");
  await expect(bookingsLink).toHaveAttribute("aria-current", "page");
  await expect(
    member.getByRole("region", { name: "Your bookings", exact: true }),
  ).toBeVisible();
  await expect(
    member.getByRole("group", { name: "Show bookings", exact: true }),
  ).toBeVisible();
  // Without invitations there is no empty invitations card to read past.
  await expect(
    member.getByRole("region", { name: "Invitations", exact: true }),
  ).toHaveCount(0);
  await member.setViewportSize({ width: 1440, height: 1000 });
  await member.goto("/membership?tab=calendar");
  await expect(
    member.getByRole("region", { name: "Community calendar", exact: true }),
  ).toBeVisible();
  await member
    .getByRole("link", { name: "Email & reminders", exact: true })
    .click();
  await expect(
    member.getByRole("region", { name: "Calendar subscriptions", exact: true }),
  ).toBeVisible();
  await member.route("**/api/account", (route) =>
    route.fulfill({
      status: 503,
      json: { error: "Account temporarily unavailable." },
    }),
  );
  // Older links keep working: tab=profile opens My details.
  await member.goto("/membership?tab=profile");
  await expect(
    member
      .getByText("Account temporarily unavailable.", { exact: false })
      .first(),
  ).toBeVisible();
  await member.unroute("**/api/account");
  await member.getByRole("button", { name: "Try again", exact: true }).click();
  await expect(member.getByLabel("Name", { exact: true })).toHaveValue(
    "Synthetic community member",
  );
  await member.route("**/api/account/responses**", (route) =>
    route.fulfill({
      status: 503,
      json: { error: "Forms temporarily unavailable." },
    }),
  );
  await member.goto("/membership?tab=responses");
  await expect(
    member.getByText("Your forms could not be loaded.", { exact: false }),
  ).toBeVisible();
  await member.unroute("**/api/account/responses**");
  await member.getByRole("button", { name: "Try again", exact: true }).click();
  await expect(
    member.getByRole("heading", { name: "No forms sent yet", exact: true }),
  ).toBeVisible();
  await member.goto("/");
  await expect(
    member
      .locator("header")
      .getByRole("link", { name: "My account", exact: true }),
  ).toBeVisible();
  await expect(
    member
      .locator("header")
      .getByRole("link", { name: "Member login", exact: true }),
  ).toHaveCount(0);
  await member.goto("/sign-in?next=/membership");
  await expect(
    member.getByRole("textbox", { name: "Email address", exact: true }),
  ).toHaveCount(0);
  await expect(member.getByRole("link", { name: /Continue/ })).toBeVisible();
  expect((await member.request.get("/api/admin/settings")).status()).toBe(403);
  await member.setViewportSize({ width: 1440, height: 1000 });
}

export async function domainSettingsJourney(owner: Page, origin: string) {
  await owner.goto("/admin/settings?tab=domains");
  await expect(
    owner.getByRole("heading", { name: "Web address", exact: true }),
  ).toBeVisible();
  await owner
    .getByLabel("Domain name", { exact: true })
    .fill("synthetic-club.example.org");
  await owner.getByRole("button", { name: "Add domain", exact: true }).click();
  await expect(
    owner.getByLabel("TXT record name", { exact: true }),
  ).toHaveValue("_rotapress.synthetic-club.example.org");
  await expect(
    owner.getByText("Waiting for check", { exact: true }),
  ).toBeVisible();
  for (const width of [1440, 390]) {
    await owner.setViewportSize({ width, height: 1000 });
    expect(
      await owner.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    await owner.screenshot({
      path: `.local/domain-settings-${width === 1440 ? "desktop" : "phone"}.png`,
      fullPage: true,
      mask: [
        owner.locator(".admin-account"),
        owner.getByLabel("TXT record value", { exact: true }),
      ],
    });
  }
  expect(
    (
      await owner.request.get("/api/me", {
        headers: { origin: "https://untrusted.example" },
      })
    ).status(),
  ).toBe(403);
  expect(
    (
      await owner.request.fetch("/api/me", {
        method: "OPTIONS",
        headers: { origin },
      })
    ).status(),
  ).toBe(204);
  expect(
    (
      await owner.request.fetch("/api/me", {
        method: "OPTIONS",
        headers: { origin: "https://untrusted.example" },
      })
    ).status(),
  ).toBe(403);
  await owner.setViewportSize({ width: 1440, height: 1000 });
}
