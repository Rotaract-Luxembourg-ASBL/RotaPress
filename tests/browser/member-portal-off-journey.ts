import { randomUUID } from "node:crypto";
import { expect, type Browser, type Page } from "@playwright/test";

type SignIn = (
  page: Page,
  email: string,
  next: string,
  preserveNavigation?: boolean,
) => Promise<void>;

/**
 * B01's owner turns the Member portal off and on again while the approved,
 * non-staff member from the member workspace journey is signed in.
 */
export async function memberPortalOffJourney(
  owner: Page,
  member: Page,
  browser: Browser,
  signIn: SignIn,
) {
  // The owner's page returns where it was, so the calling journey can carry on.
  const ownerUrl = owner.url();
  await owner.setViewportSize({ width: 1440, height: 1000 });
  await member.setViewportSize({ width: 1440, height: 1000 });
  const visitorContext = await browser.newContext();
  const visitor = await visitorContext.newPage();
  async function toggle(enabled: boolean) {
    const verb = enabled ? "on" : "off";
    await owner.goto("/admin/settings/features");
    const card = owner.getByRole("article", {
      name: "Member portal",
      exact: true,
    });
    await card
      .getByRole("button", { name: `Turn ${verb} Member portal`, exact: true })
      .click();
    const dialog = owner.getByRole("dialog", {
      name: `Turn ${verb} Member portal?`,
    });
    await dialog
      .getByRole("button", { name: `Turn ${verb}`, exact: true })
      .click();
    await expect(dialog).toHaveCount(0);
    await expect(
      card.getByText(enabled ? "On" : "Off", { exact: true }),
    ).toBeVisible();
  }
  const sidebarPortal = owner
    .locator(".sidebar-footer")
    .getByRole("link", { name: "Member portal", exact: true });

  await toggle(false);
  await expect(sidebarPortal).toHaveCount(0);
  await owner.getByLabel("Open account menu", { exact: true }).click();
  await expect(
    owner.getByRole("link", { name: "My details", exact: true }),
  ).toHaveCount(0);
  // Staff keep their own details in the account menu.
  const details = owner.getByRole("dialog", { name: "My details" });
  const phone = details.getByLabel("Phone", { exact: true });
  await owner.getByRole("button", { name: "My details", exact: true }).click();
  await phone.fill("+352 000 000 001");
  await details
    .getByRole("button", { name: "Save changes", exact: true })
    .click();
  await expect(details).toHaveCount(0);
  await owner.getByRole("button", { name: "My details", exact: true }).click();
  await expect(phone).toHaveValue("+352 000 000 001");
  await details.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(details).toHaveCount(0);
  await owner.keyboard.press("Escape");
  // Staff administration keeps working.
  await owner.goto("/admin");
  await expect(owner.locator(".admin-layout")).toBeVisible();

  // The server refuses the portal and its member APIs.
  expect((await member.goto("/membership"))?.status()).toBe(404);
  for (const path of [
    "/api/account",
    "/api/account/responses",
    "/api/membership/form",
  ])
    expect((await member.request.get(path)).status()).toBe(409);
  // Event bookings and guest invitations stay reachable.
  for (const path of ["/registrations", "/guest"])
    expect((await member.request.get(path)).status()).toBe(200);
  expect((await member.request.get("/api/registrations")).status()).toBe(200);

  // Portal links leave the website for members and visitors alike.
  for (const page of [member, visitor]) {
    await page.goto("/");
    const header = page.locator(".cms-public > header");
    await expect(header).toBeVisible();
    for (const name of ["My account", "Member login"])
      await expect(header.getByRole("link", { name, exact: true })).toHaveCount(
        0,
      );
    await expect(page.locator("a[href*='/membership']")).toHaveCount(0);
  }

  // A visitor who signs in lands on the website, never in administration.
  await visitor.goto("/sign-in?next=%2Fmembership");
  await signIn(visitor, `visitor-${randomUUID()}@example.test`, "/", true);
  await expect(visitor.locator(".cms-public > header")).toBeVisible();
  // A booking list keeps its filter through sign-in.
  const bookings = "/registrations?bookingsStatus=confirmed";
  await visitor.goto(`/sign-in?next=${encodeURIComponent(bookings)}`);
  await expect(
    visitor.getByRole("heading", { name: "You're signed in", exact: true }),
  ).toBeVisible();
  await expect(
    visitor.getByRole("link", { name: /Continue to your account/ }),
  ).toHaveAttribute("href", bookings);

  // A member without staff access no longer lands in the portal after sign-in.
  await member.goto("/admin");
  await expect(member).toHaveURL(
    /\/sign-in\?next=%2Fadmin$|\/sign-in\?next=\/admin$/,
  );
  await expect(
    member.getByRole("heading", { name: "You're signed in", exact: true }),
  ).toBeVisible();
  await expect(
    member.getByRole("link", { name: "Open member account", exact: true }),
  ).toHaveCount(0);
  await expect(
    member.getByRole("link", { name: /Back to website/ }).last(),
  ).toHaveAttribute("href", "/");
  for (const width of [1440, 390]) {
    await member.setViewportSize({ width, height: 1000 });
    expect(
      await member.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    await member.screenshot({
      path: `.local/member-portal-off-${width}.png`,
      fullPage: true,
      mask: [member.locator("[data-private], strong")],
    });
  }
  await member.setViewportSize({ width: 1440, height: 1000 });

  // Turning it back on restores everything; nothing was deleted.
  await toggle(true);
  await expect(sidebarPortal).toBeVisible();
  expect((await member.goto("/membership?tab=details"))?.status()).toBe(200);
  await expect(member.getByLabel("Name", { exact: true })).toHaveValue(
    "Synthetic community member",
  );
  await member.goto("/");
  await expect(
    member
      .locator(".cms-public > header")
      .getByRole("link", { name: "My account", exact: true }),
  ).toBeVisible();
  await visitorContext.close();
  await owner.goto(ownerUrl);
}
