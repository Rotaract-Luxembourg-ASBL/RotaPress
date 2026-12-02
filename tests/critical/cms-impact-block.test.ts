import { randomUUID } from "node:crypto";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { cmsBlockSchema, type Block } from "../../src/features/cms/cms_schemas";
import {
  contentAssets,
  validateContent,
} from "../../src/features/cms/cms_validation";
import { impactRows } from "../../src/features/cms/impact";
import { ImpactByYearBlock } from "../../src/features/cms/ui/impact-block";
import {
  copyPageTemplate,
  pageTemplateIdSchema,
} from "../../src/features/cms/page_templates";
import {
  kitRecipes,
  kits,
  type KitId,
} from "../../src/features/cms/kits/catalogue";
import { templateRegistry } from "../../src/features/cms/kits/template_registry";

type ImpactProps = Extract<Block, { type: "ImpactByYear" }>["props"];
const impact = (props: Partial<ImpactProps> = {}) => ({
  type: "ImpactByYear" as const,
  props: {
    id: randomUUID(),
    version: 1 as const,
    title: "Our impact, year by year",
    introduction: "",
    layout: "timeline" as const,
    yearLabel: "Year",
    figureLabel: "Raised",
    textLabel: "Who it helped",
    items: [
      { year: "2025", figure: "€6,200", text: "A local food bank" },
      { year: "2024", figure: "€5,400", text: "Two primary schools" },
    ],
    ...props,
  },
});
const parses = (value: unknown) => cmsBlockSchema.safeParse(value).success;
const render = (props: ImpactProps, editing = false) =>
  renderToStaticMarkup(createElement(ImpactByYearBlock, { ...props, editing }));

describe("C04 Impact by year block input", () => {
  it("accepts rows of year, figure and short line in either look", () => {
    expect(parses(impact())).toBe(true);
    expect(parses(impact({ layout: "table" }))).toBe(true);
    expect(parses(impact({ items: [] }))).toBe(true);
    expect(
      parses(
        impact({
          items: [{ year: "2023–24", figure: "1,900 bags", text: "" }],
        }),
      ),
    ).toBe(true);
  });

  it("refuses unknown looks, extra fields, oversized values and too many rows", () => {
    const row = { year: "2025", figure: "€1", text: "" };
    for (const change of [
      { layout: "carousel" },
      { items: [{ ...row, html: "<b>x</b>" }] },
      { items: [{ ...row, year: "y".repeat(41) }] },
      { items: [{ ...row, figure: "9".repeat(81) }] },
      { items: [{ ...row, text: "t".repeat(251) }] },
      { items: Array.from({ length: 41 }, () => row) },
      { figureLabel: "l".repeat(61) },
    ])
      expect(parses(impact(change as Partial<ImpactProps>))).toBe(false);
    const extra = impact();
    expect(
      parses({ ...extra, props: { ...extra.props, backgroundCss: "red" } }),
    ).toBe(false);
  });

  it("keeps markup as plain text and escapes it in both looks", () => {
    const hostile = {
      year: "<script>alert(1)</script>",
      figure: '<img src=x onerror="alert(2)">',
      text: '<a href="javascript:alert(3)">click</a>',
    };
    const saved = validateContent(
      { root: { props: {} }, content: [impact({ items: [hostile] })] },
      "page",
    ).content[0] as Extract<Block, { type: "ImpactByYear" }>;
    expect(saved.props.items[0]).toEqual(hostile);
    expect(
      contentAssets(
        validateContent({ root: { props: {} }, content: [saved] }, "page"),
      ),
    ).toEqual([]);
    for (const layout of ["timeline", "table"] as const) {
      const html = render({ ...saved.props, layout });
      expect(html).not.toMatch(/<script|<img|<a /u);
      expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
      expect(html).toContain("&lt;img src=x onerror=");
    }
  });

  it("shows visitors only rows with a result, and editors the years still to fill", () => {
    const items = [
      { year: " ", figure: "", text: "" },
      { year: "2025", figure: " ", text: "" },
      { year: "", figure: "€10", text: "" },
      { year: "2023", figure: "", text: "Two schools" },
    ];
    expect(impactRows(items)).toEqual([items[2], items[3]]);
    expect(impactRows(items, true)).toEqual(items.slice(1));
    const empty = impact({ items: [{ year: "", figure: "", text: "" }] }).props;
    expect(render(empty)).toBe("");
    expect(render(empty, true)).toContain("Add a year");
    for (const layout of ["timeline", "table"] as const) {
      const years = impact({
        layout,
        items: [{ year: "2025", figure: "", text: "" }],
      }).props;
      expect(render(years)).toBe("");
      const editing = render(years, true);
      expect(editing).toContain(">2025<");
      expect(editing).toContain(
        '<span class="cms-impact-slot">Headline figure</span>',
      );
      expect(editing).toContain(
        '<span class="cms-impact-slot">Short line</span>',
      );
      // A filled row looks the same to editors and visitors.
      const filled = impact({ layout }).props;
      expect(render(filled, true)).toBe(render(filled));
      expect(render(filled)).not.toContain("cms-impact-slot");
    }
  });

  it("keeps headings in order without a block title and cells without a year", () => {
    const props = impact({
      title: "",
      items: [
        { year: "", figure: "€10", text: "A food bank" },
        ...impact().props.items,
      ],
    }).props;
    const timeline = render(props);
    expect(timeline).toContain('<h2 class="cms-impact-year">2025</h2>');
    expect(timeline).not.toContain("<h3");
    expect(render({ ...props, title: "Results" })).toContain(
      '<h3 class="cms-impact-year">2025</h3>',
    );
    const table = render({ ...props, layout: "table" });
    expect(table).toContain('aria-label="Impact by year"');
    expect(table).toContain(
      '<tr role="row"><td role="cell" class="cms-impact-year-cell"></td>',
    );
    expect(table.match(/role="rowheader"/gu)).toHaveLength(2);
    expect(table).not.toMatch(/<th[^>]*><\/th>/u);
    // A year range wraps after its separator rather than inside a number.
    const range = impact({
      items: [{ year: "2023/2024", figure: "€1", text: "" }],
    }).props;
    for (const layout of ["timeline", "table"] as const)
      expect(render({ ...range, layout })).toContain("2023/<wbr/>2024");
  });

  it("renders a labelled table with row headers and a timeline in the saved order", () => {
    const props = impact().props;
    const table = render({ ...props, layout: "table" });
    expect(table).toContain(`aria-labelledby="impact-${props.id}"`);
    expect(table).toContain('<table class="cms-impact-table" role="table"');
    expect(table).toContain('<thead role="rowgroup"><tr role="row">');
    expect(table).toContain('<th scope="col" role="columnheader">Raised</th>');
    expect(table).toContain(
      '<th scope="row" role="rowheader" class="cms-impact-year-cell">2025</th>',
    );
    expect(table.match(/<td role="cell"/gu)).toHaveLength(4);
    expect(table).toContain('data-label="Raised"');
    const blank = render({
      ...props,
      layout: "table",
      figureLabel: "",
      textLabel: "",
    });
    expect(blank).toContain('<th scope="col" role="columnheader">Result</th>');
    expect(blank).toContain('<th scope="col" role="columnheader">Details</th>');
    const timeline = render(props);
    expect(timeline.indexOf("2025")).toBeLessThan(timeline.indexOf("2024"));
    expect(timeline).toContain('<ol class="cms-impact-timeline-list">');
  });
});

describe("C03 Fundraiser page layout in the templates", () => {
  const order = [
    "Hero",
    "Programme",
    "ImpactByYear",
    "Heading",
    "Gallery",
    "Donate",
    "PageCollection",
  ];

  it("is offered in New page, not installed with the website", () => {
    const recipe = kitRecipes.find((item) => item.id === "fundraiser");
    expect(recipe).toMatchObject({ name: "Fundraiser", optional: true });
    for (const kit of Object.keys(kits) as KitId[]) {
      expect(kits[kit].websiteRecipes).not.toContain("fundraiser");
      expect(pageTemplateIdSchema.safeParse(`${kit}:fundraiser`).success).toBe(
        true,
      );
    }
  });

  it.each(Object.keys(kits) as KitId[])(
    "%s builds a valid fundraiser page from shared blocks",
    (kit) => {
      const page = validateContent(
        copyPageTemplate(`${kit}:fundraiser`),
        "page",
      );
      expect(page.root.props).toMatchObject({ kit });
      expect(page.content.map((block) => block.type)).toEqual(order);
      const [hero, , yearly, , photos, donate, news] = page.content;
      expect(hero.type === "Hero" && hero.props.buttonHref).toBe("#donate");
      expect(yearly.type === "ImpactByYear" && yearly.props.layout).toBe(
        kit === "rotaract-action" ? "timeline" : "table",
      );
      // Years only, never invented results: the block stays hidden from
      // visitors until the club adds its own.
      const year = new Date().getFullYear();
      expect(yearly.type === "ImpactByYear" && yearly.props).toMatchObject({
        introduction: "",
        items: [0, 1, 2, 3].map((back) => ({
          year: String(year - back),
          figure: "",
          text: "",
        })),
      });
      if (yearly.type === "ImpactByYear") {
        expect(
          renderToStaticMarkup(createElement(ImpactByYearBlock, yearly.props)),
        ).toBe("");
      }
      expect(
        photos.type === "Gallery" && photos.props.items.length,
      ).toBeGreaterThan(0);
      // Bank details and the order link stay empty until the club adds its own.
      expect(donate.type === "Donate" && donate.props).toMatchObject({
        iban: "",
        bic: "",
        accountHolder: "",
        linkHref: "",
      });
      expect(news.type === "PageCollection" && news.props).toMatchObject({
        source: "latest",
        perPage: 3,
        pageIds: [],
      });
      // Bundled template photographs are application assets, not media rows.
      expect(contentAssets(page)).toEqual([]);
      const own = templateRegistry[kit].fundraiser({ kit, assets: [] });
      expect(
        own.content.find((block) => block.type === "Gallery"),
      ).toMatchObject({
        props: { items: [] },
      });
    },
  );
});
