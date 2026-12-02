import { describe, expect, it } from "vitest";
import {
  findRowPage,
  groupOf,
} from "../../src/features/cms/ui/page-tree-locate";

/** A sibling group in saved order, served 25 rows a page like the tree does. */
function group(ids: string[], pageSize = 25) {
  const requested: number[] = [];
  const loadPage = async (page: number) => {
    requested.push(page);
    return {
      ids: ids.slice((page - 1) * pageSize, page * pageSize),
      pages: Math.max(1, Math.ceil(ids.length / pageSize)),
    };
  };
  return { loadPage, requested };
}

const rows = (count: number) =>
  Array.from({ length: count }, (_, index) => `page-${index}`);

describe("C03 page tree keeps a moved page's destination in view", () => {
  it("follows the parent back to page 1 when a page above it moved inside it", async () => {
    // B02 shape: 38 top-level pages, the parent first on page 2. Moving an
    // earlier page inside it removes one row above, so it becomes row 25 of page 1.
    const before = rows(38);
    const parent = before[25];
    const after = before.filter((id) => id !== before[3]);
    const { loadPage, requested } = group(after);
    expect(await findRowPage(loadPage, parent, 2)).toBe(1);
    expect(requested).toEqual([2, 1]);
  });

  it("follows a row pushed onto the next page and stays put when nothing shifted", async () => {
    const ids = rows(30);
    const moved = ids[24];
    const pushed = ["new-page", ...ids];
    expect(await findRowPage(group(pushed).loadPage, moved, 1)).toBe(2);
    const steady = group(ids);
    expect(await findRowPage(steady.loadPage, ids[3], 1)).toBe(1);
    expect(steady.requested).toEqual([1]);
    expect(
      await findRowPage(group(ids).loadPage, "missing", 1),
    ).toBeUndefined();
  });

  it("lists a page under its parent only when the parent exists in this language", () => {
    expect(groupOf({ parentId: null, parentTitle: null })).toBe("root");
    expect(groupOf({ parentId: "p", parentTitle: null })).toBe("root");
    expect(groupOf({ parentId: "p", parentTitle: "Parent" })).toBe("p");
  });
});
