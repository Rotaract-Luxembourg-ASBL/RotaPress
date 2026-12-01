import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { kitRecipes, kits, type KitId } from "../../src/features/cms/kits/catalogue";
import { templateRegistry } from "../../src/features/cms/kits/template_registry";

/** Every `assetId` a page places outside its gallery, which lists all photos by design. */
function placedPhotos(value: unknown, found: string[] = []): string[] {
  if (Array.isArray(value)) value.forEach((item) => placedPhotos(item, found));
  else if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    if (record.type === "Gallery") return found;
    if (typeof record.assetId === "string" && record.assetId)
      found.push(record.assetId);
    Object.values(record).forEach((item) => placedPhotos(item, found));
  }
  return found;
}

describe("C03 template recipes and the club's photographs", () => {
  it.each(Object.keys(kits) as KitId[])(
    "%s never places the same photograph twice on one page, however few exist",
    (kit) => {
      for (const count of [0, 1, 2, 3]) {
        const assets = Array.from({ length: count }, () => randomUUID());
        for (const { id } of kitRecipes) {
          const photos = placedPhotos(
            templateRegistry[kit][id]({ kit, assets }).content,
          );
          expect(
            new Set(photos).size,
            `${kit} ${id} with ${count} photographs`,
          ).toBe(photos.length);
        }
        // A page's own photo still appears while the club has at least one.
        const home = placedPhotos(
          templateRegistry[kit].home({ kit, assets }).content,
        );
        expect(home).toHaveLength(Math.min(count, 2));
      }
    },
  );
});
