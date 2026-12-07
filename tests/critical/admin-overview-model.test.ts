import { describe, expect, it } from "vitest";
import type { PageRow } from "../../src/features/cms/cms_workspace_schemas";
import type { FormDto } from "../../src/features/forms/form_types";
import type { InboxMessage } from "../../src/features/forms/inbox_schemas";
import type { RegistrationSettingsDto } from "../../src/features/events/registration_schemas";
import {
  change,
  hasUnpublishedForm,
  names,
  niceMax,
  recentActivity,
  shortDate,
  signUps,
  whenInline,
  type PendingMember,
} from "../../src/ui/overview-model";

const now = Date.parse("2026-12-07T12:00:00Z");
const ago = (minutes: number) => new Date(now - minutes * 60_000).toISOString();

function message(overrides: Partial<InboxMessage>): InboxMessage {
  return {
    id: "m1",
    formId: "f1",
    formTitle: "Contact the club",
    eventId: null,
    eventTitle: null,
    kind: "contact",
    status: "new",
    receivedAt: ago(5),
    name: "Julie Hansen",
    email: null,
    verified: true,
    preview: "",
    ...overrides,
  };
}

function page(id: string, minutes: number, updatedBy = "you") {
  return {
    id,
    locale: "en",
    title: `Page ${id}`,
    updatedAt: ago(minutes),
    updatedBy,
    publishedRevisionId: "r1",
    draftRevisionId: "r1",
  } as unknown as PageRow;
}

function registration(
  overrides: Partial<RegistrationSettingsDto>,
): RegistrationSettingsDto {
  return {
    authority: "native",
    formId: "f1",
    capacity: 40,
    open: true,
    version: 1,
    confirmedCount: 14,
    externalLocked: false,
    ...overrides,
  };
}

describe("admin Overview wording", () => {
  it("names the first people and counts the rest", () => {
    expect(names(["Luc", "Marie", "Tom"], 3)).toBe("Luc, Marie and 1 more");
    expect(names(["Luc"], 1)).toBe("Luc");
    expect(names([], 4)).toBeUndefined();
  });

  it("reads times inside a sentence", () => {
    expect(whenInline(ago(52), now)).toBe("52 minutes ago");
    expect(whenInline(ago(26 * 60), now)).toBe("yesterday");
    expect(whenInline("2026-11-20T09:00:00Z", now)).toBe("on 20 Nov");
  });

  it("states the change against the 30 days before", () => {
    expect(change(36, 9)).toEqual({
      text: "↑ 27 from the 30 days before",
      tone: "up",
    });
    expect(change(11, 15)).toEqual({
      text: "↓ 4 from the 30 days before",
      tone: "down",
    });
    expect(change(5, 5).tone).toBe("same");
    expect(shortDate("2026-11-30")).toBe("30 Nov");
  });

  it("scales the chart axis so the middle gridline is a whole number", () => {
    const cases = [
      [0, 4],
      [3, 4],
      [5, 6],
      [7, 8],
      [9, 10],
      [11, 20],
      [21, 30],
      [25, 30],
      [31, 40],
      [41, 60],
      [61, 80],
      [101, 200],
    ] as const;
    for (const [value, max] of cases) {
      expect(niceMax(value)).toBe(max);
      expect(Number.isInteger(niceMax(value) / 2)).toBe(true);
    }
  });

  it("describes native sign-ups only", () => {
    expect(signUps(registration({}))).toBe("14 signed up · 26 places left");
    expect(signUps(registration({ confirmedCount: 40 }))).toBe(
      "Full · 40 signed up",
    );
    expect(signUps(registration({ capacity: null }))).toBe("14 signed up");
    expect(signUps(registration({ open: false }))).toBe(
      "14 signed up · Registration closed",
    );
    expect(signUps(registration({ authority: "luma" }))).toBeUndefined();
    expect(signUps(undefined)).toBeUndefined();
  });

  it("leaves out archived forms and event forms the person cannot edit", () => {
    const form = (overrides: object) =>
      ({
        archived: false,
        publishedVersionNumber: 1,
        draftRevision: 2,
        event: null,
        ...overrides,
      }) as unknown as FormDto;
    expect(hasUnpublishedForm(form({}))).toBe(true);
    expect(hasUnpublishedForm(form({ draftRevision: 1 }))).toBe(false);
    expect(hasUnpublishedForm(form({ archived: true }))).toBe(false);
    expect(hasUnpublishedForm(form({ event: { canEdit: false } }))).toBe(false);
  });
});

describe("admin Overview recent activity", () => {
  it("groups sign-ups per event and skips repeated applications", () => {
    const items = recentActivity({
      messages: [
        message({
          id: "a",
          kind: "registration",
          eventId: "e1",
          eventTitle: "Charity quiz night",
          name: "Ben Klein",
          receivedAt: ago(10),
        }),
        message({
          id: "b",
          kind: "registration",
          eventId: "e1",
          eventTitle: "Charity quiz night",
          receivedAt: ago(20),
        }),
        message({ id: "c", kind: "membership", receivedAt: ago(1) }),
        message({ id: "d", receivedAt: ago(30) }),
      ],
      applicants: [
        {
          id: "u1",
          name: "Luc Reuter",
          email: "luc@example.test",
          createdAt: ago(40),
        } as unknown as PendingMember,
      ],
      pages: [],
      forms: [],
      skipMembershipResponses: true,
    });
    expect(items.map((item) => [item.title, item.detail])).toEqual([
      ["Charity quiz night", "Ben Klein and 1 other signed up"],
      ["Julie Hansen", "Contact the club"],
      ["Luc Reuter", "Applied for membership"],
    ]);
    expect(items[0].href).toBe("/admin/events/e1");
    expect(items[1].href).toBe("/admin/inbox?response=d");
  });

  it("reads one sitting of page edits as one line", () => {
    const items = recentActivity({
      messages: [],
      applicants: [],
      pages: [
        page("1", 5),
        page("2", 30),
        page("3", 80),
        page("4", 300),
        page("5", 310, "Anna"),
      ],
      forms: [],
      skipMembershipResponses: false,
    });
    expect(items.map((item) => item.title)).toEqual([
      "3 pages edited by you",
      "Page 4",
      "Page 5",
    ]);
    expect(items[0].detail).toBe("Page 1, Page 2, Page 3");
    expect(items[1].detail).toBe("Page edited by you");
    expect(items[2].detail).toBe("Page edited by Anna");
  });

  it("keeps the newest items only", () => {
    const items = recentActivity(
      {
        messages: Array.from({ length: 12 }, (_, index) =>
          message({ id: `m${index}`, receivedAt: ago(index + 1) }),
        ),
        applicants: [],
        pages: [],
        forms: [],
        skipMembershipResponses: false,
      },
      8,
    );
    expect(items).toHaveLength(8);
    expect(items[0].key).toBe("response:m0");
    expect(items[7].key).toBe("response:m7");
  });
});
