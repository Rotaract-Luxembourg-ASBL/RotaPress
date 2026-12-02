import type { CmsData } from "../cms_schemas";
import {
  block,
  document,
  heading,
  photo,
  type RecipeContext,
} from "./recipe_helpers";

/**
 * Ways to help, each leading somewhere real: the Donate block on this page,
 * the Join page, the Partners page and the social links in the footer.
 * The club adds its own bank details; nothing here takes a payment.
 */
export function supportRecipe(context: RecipeContext): CmsData {
  const action = context.kit === "rotaract-action";
  const contact = context.links?.contact ?? "";
  return document(context, [
    block("Hero", {
      title: action
        ? "Help us do more good."
        : "Support service in our community.",
      body: "Our projects run on time, ideas and gifts from people who care. Choose the way of helping that suits you.",
      buttonLabel: "Make a donation",
      buttonHref: "#donate",
      assetId: photo(context, 2),
      imageAlt: "Herbs growing in bamboo containers",
      imagePosition: action ? "right" : "left",
      design: {
        spacing: "spacious",
        responsive: { mobile: { spacing: "compact" } },
      },
    }),
    heading("Ways to help"),
    block("Cards", {
      items: [
        {
          title: "Donate",
          text: "A gift of any size helps fund our projects.",
          href: "#donate",
          icon: "heart",
          linkLabel: "See how to give",
        },
        {
          title: "Volunteer",
          text: "Lend a hand at an activity or bring your skills to a project.",
          href: context.links?.join || "/membership",
          icon: "people",
          linkLabel: "Get involved",
        },
        {
          title: "Partner with us",
          text: "Companies and organisations can support a project or an event.",
          href: context.links?.partners ?? contact,
          icon: "globe",
          linkLabel: "Become a partner",
        },
        {
          title: "Spread the word",
          text: "Follow the club, share our news and bring a friend along.",
          href: "#site-footer",
          icon: "spark",
          linkLabel: "Find us on social media",
        },
      ],
      design: {
        columns: "four",
        responsive: {
          tablet: { columns: "two" },
          mobile: { columns: "one", spacing: "compact" },
        },
      },
    }),
    block("Donate", {
      title: "Make a donation",
      text: "Gifts of any size help fund our projects. Thank you for your support.",
      impact: "",
      showBank: true,
      accountHolder: "",
      iban: "",
      bic: "",
      reference: "Donation",
      showLink: false,
      linkLabel: "Donate online",
      linkHref: "",
      showQr: false,
      qrAssetId: "",
      qrCaption: "Scan with your banking app",
    }),
    heading("Questions about giving"),
    block("FAQ", {
      items: [
        {
          question: "Where does my gift go?",
          answer:
            "Gifts fund the club's service projects. Tell us if you would like to support a particular project.",
        },
        {
          question: "Can I help without giving money?",
          answer:
            "Yes. Your time, your skills and sharing our news matter just as much.",
        },
        // Left blank on purpose: the club adds its own reviewed answer.
        // Unanswered questions stay hidden on the website.
        { question: "Is my donation tax-deductible?", answer: "" },
      ],
    }),
    block("CallToAction", {
      title: "Another idea for helping?",
      text: "We are happy to talk about sponsorship, gifts in kind or a project you care about.",
      label: contact ? "Talk with us" : "",
      href: contact,
    }),
  ]);
}
