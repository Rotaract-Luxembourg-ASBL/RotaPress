import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { cmsBlockSchema, type Block } from "../../src/features/cms/cms_schemas";
import {
  contentAssets,
  validateContent,
} from "../../src/features/cms/cms_validation";
import { formatIban, isValidIban } from "../../src/features/cms/donation";
import { kits, type KitId } from "../../src/features/cms/kits/catalogue";
import { templateRegistry } from "../../src/features/cms/kits/template_registry";

const donate = (props: Record<string, unknown> = {}) => ({
  type: "Donate",
  props: {
    id: randomUUID(),
    version: 1,
    title: "Support our work",
    text: "",
    impact: "",
    showBank: true,
    accountHolder: "Example ASBL",
    iban: "LU28 0019 4006 4475 0000",
    bic: "BCEELULL",
    reference: "Donation",
    showLink: false,
    linkLabel: "Donate online",
    linkHref: "",
    showQr: false,
    qrAssetId: "",
    qrCaption: "",
    ...props,
  },
});

describe("C04 Donate block input", () => {
  it("accepts real IBAN shapes and refuses typing mistakes", () => {
    expect(isValidIban("LU28 0019 4006 4475 0000")).toBe(true);
    expect(isValidIban("be68539007547034")).toBe(true);
    expect(isValidIban("DE89 3704 0044 0532 0130 00")).toBe(true);
    expect(isValidIban("LU28 0019 4006 4475 0001")).toBe(false);
    expect(isValidIban("LU28 0019 4006 4475 000")).toBe(false);
    expect(isValidIban("LU28-0019-4006")).toBe(false);
    expect(formatIban("lu280019400644750000")).toBe("LU28 0019 4006 4475 0000");
  });

  it("refuses an invalid IBAN or BIC when the page is saved", () => {
    expect(cmsBlockSchema.safeParse(donate()).success).toBe(true);
    expect(cmsBlockSchema.safeParse(donate({ iban: "" })).success).toBe(true);
    expect(
      cmsBlockSchema.safeParse(donate({ iban: "LU28 0019 4006 4475 0001" }))
        .success,
    ).toBe(false);
    expect(cmsBlockSchema.safeParse(donate({ bic: "BCEE" })).success).toBe(
      false,
    );
  });

  it("only links to a secure page elsewhere or a page of this website", () => {
    for (const linkHref of [
      "https://fundraising.example.org/club",
      "/pages/en/contact",
      "#donate",
    ])
      expect(cmsBlockSchema.safeParse(donate({ linkHref })).success).toBe(true);
    for (const linkHref of [
      "http://fundraising.example.org",
      "javascript:alert(1)",
      "//evil.example",
      "https://user:secret@example.org",
      "data:text/html,hi",
    ])
      expect(cmsBlockSchema.safeParse(donate({ linkHref })).success).toBe(
        false,
      );
  });

  it("checks the QR picture's visibility only while the QR code is shown", () => {
    const qrAssetId = randomUUID();
    const data = (showQr: boolean) =>
      validateContent(
        { root: { props: {} }, content: [donate({ showQr, qrAssetId })] },
        "page",
      );
    expect(contentAssets(data(true))).toEqual([qrAssetId]);
    expect(contentAssets(data(false))).toEqual([]);
    expect(() =>
      validateContent(
        { root: { props: {} }, content: [donate({ qrAssetId: "../x.png" })] },
        "page",
      ),
    ).toThrow();
  });
});

describe("C03 Support us page in the templates", () => {
  const links = {
    support: "/pages/en/support",
    join: "/pages/en/join",
    partners: "/pages/en/partners",
    contact: "/pages/en/contact",
  };
  const hrefs = (blocks: Block[]) =>
    blocks.flatMap((block) => {
      const props = block.props as Record<string, unknown>;
      const items = Array.isArray(props.items) ? props.items : [];
      return [
        props.href,
        props.buttonHref,
        ...items.map((item) => item.href),
      ].filter((href): href is string => typeof href === "string" && !!href);
    });

  it.each(Object.keys(kits) as KitId[])(
    "%s installs the page and links every way to help somewhere real",
    (kit) => {
      expect(kits[kit].websiteRecipes).toContain("support");
      const page = templateRegistry[kit].support({ kit, links });
      const types = page.content.map((block) => block.type);
      expect(types).toEqual(
        expect.arrayContaining(["Hero", "Cards", "Donate", "FAQ"]),
      );
      for (const href of hrefs(page.content))
        expect([
          ...Object.values(links),
          "/membership",
          "#donate",
          "#site-footer",
        ]).toContain(href);
      const faq = page.content.find((block) => block.type === "FAQ");
      const tax =
        faq?.type === "FAQ" &&
        faq.props.items.find((item) => /tax/i.test(item.question));
      expect(tax && tax.answer).toBe("");
      const home = templateRegistry[kit].home({ kit, links });
      expect(hrefs(home.content)).toContain(links.support);
      const alone = templateRegistry[kit].home({ kit });
      expect(hrefs(alone.content)).not.toContain(links.support);
    },
  );
});
