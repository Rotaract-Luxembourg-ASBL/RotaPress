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
 * year, photos, a way to order or give, and the latest stories. The figures
 * are examples the club replaces; the bank details stay empty until it adds
 * its own, and nothing here takes a payment.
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
      introduction:
        "Example figures: replace them with your club's own results before you publish.",
      layout: action ? "timeline" : "table",
      yearLabel: "Year",
      figureLabel: "Raised",
      textLabel: "Who it helped",
      items: [
        {
          year: "2025",
          figure: "€6,200",
          text: "Warm meals for families supported by a local food bank",
        },
        {
          year: "2024",
          figure: "€5,400",
          text: "Reading corners for two primary schools",
        },
        {
          year: "2023",
          figure: "€4,100",
          text: "Holiday activities for children in care",
        },
        {
          year: "2022",
          figure: "€2,800",
          text: "Our first sale: new kit for a youth sports club",
        },
      ],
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
