import type { CmsData } from "../cms_schemas";
import {
  block,
  document,
  gallery,
  heading,
  photo,
  type RecipeContext,
} from "./recipe_helpers";

/**
 * A yearly fundraiser or campaign: what it is, how it works, results year by
 * year, photos, a way to order or give, and the latest stories. The yearly
 * results, bank details and order link stay empty until the club adds its
 * own, and nothing here takes a payment.
 */
export function fundraiserRecipe(context: RecipeContext): CmsData {
  const action = context.kit === "rotaract-action";
  return document(context, [
    block("Hero", {
      title: action
        ? "Small gifts, warm winters."
        : "A yearly tradition of giving.",
      body: "Every winter our members prepare and sell gift bags. Every euro raised goes to a local cause the club chooses together.",
      buttonLabel: "Order or give",
      buttonHref: "#donate",
      assetId: photo(context, 1),
      imageAlt: "Young plants growing in soil",
      imagePosition: action ? "right" : "left",
      design: {
        spacing: "spacious",
        responsive: { mobile: { spacing: "compact" } },
      },
    }),
    block("Programme", {
      title: "How it works",
      introduction: "Three simple steps, every year.",
      items: [
        {
          time: "01",
          title: "Order",
          description:
            "Order bags for your family, friends or colleagues before the sale closes.",
        },
        {
          time: "02",
          title: "We prepare",
          description: "Members fill, pack and label every bag by hand.",
        },
        {
          time: "03",
          title: "Everyone gives",
          description:
            "We deliver the bags and pass on every euro raised to the cause.",
        },
      ],
    }),
    block("ImpactByYear", {
      title: "Our impact, year by year",
      introduction: "",
      layout: action ? "timeline" : "table",
      yearLabel: "Year",
      figureLabel: "Raised",
      textLabel: "Who it helped",
      // This year and the three before, with no results: visitors see a row
      // once the club adds its own figure or line.
      items: [0, 1, 2, 3].map((back) => ({
        year: String(new Date().getFullYear() - back),
        figure: "",
        text: "",
      })),
    }),
    heading("Moments from past years"),
    gallery(context),
    block("Donate", {
      title: "Order or give",
      text: "Order gift bags through the club, or give directly by bank transfer. Thank you for your support.",
      impact: "",
      showBank: true,
      accountHolder: "",
      iban: "",
      bic: "",
      reference: "Winter fundraiser",
      showLink: true,
      linkLabel: "Order online",
      linkHref: "",
      showQr: false,
      qrAssetId: "",
      qrCaption: "Scan with your banking app",
    }),
    block("PageCollection", {
      title: "Latest news",
      introduction: "",
      pageIds: [],
      source: "latest",
      perPage: 3,
      layout: "cards",
      emptyText: "Stories will appear here.",
    }),
  ]);
}
