/**
 * After a move the rows of a sibling group shift by at most one place, so the
 * page the person was looking at may no longer hold the row they need to see
 * (the destination parent, or the moved page). Check the current page first,
 * then its neighbours; `undefined` when the row is on none of them.
 */
export async function findRowPage(
  loadPage: (page: number) => Promise<{ ids: string[]; pages: number }>,
  id: string,
  current: number,
): Promise<number | undefined> {
  const first = await loadPage(current);
  if (first.ids.includes(id)) return current;
  for (const candidate of [current - 1, current + 1]) {
    if (candidate < 1 || candidate > first.pages) continue;
    if ((await loadPage(candidate)).ids.includes(id)) return candidate;
  }
  return undefined;
}

/** The sibling group a row is listed in: its parent, or the top level when the parent has no version in this language. */
export function groupOf(row: {
  parentId: string | null;
  parentTitle: string | null;
}): string {
  return row.parentId && row.parentTitle ? row.parentId : "root";
}
