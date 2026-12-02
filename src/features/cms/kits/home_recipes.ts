import {
  block,
  document,
  photo,
  collection,
  events,
  invitation,
  gallery,
  heading,
  directory,
  type RecipeContext,
} from "./recipe_helpers";

export function homeRecipe(context: RecipeContext) {
  const action = context.kit === "rotaract-action";
  const intro = block("FeatureSection", {
    eyebrow: action ? "A place to belong" : "Service begins with connection",
    title: action
      ? "Find your people. Build something good."
      : "Local roots. A shared outlook.",
    body: "We bring different experiences to a common table. There is room for practical ideas, new friendships and small acts that make our community a better place.",
    // The hero above already shows the first photo.
    assetId: photo(context, 1, true),
    alt: "Young plants growing in soil",
    imagePosition: "left",
    items: [
      {
        title: "Make connections",
        text: "Meet people with different stories and a shared willingness to contribute.",
        icon: "people",
      },
      {
        title: "Learn together",
        text: "Bring what you know, ask questions and try something new.",
        icon: "spark",
      },
    ],
    buttonLabel: context.links?.about ? "Meet the club" : "",
    buttonHref: context.links?.about ?? "",
    design: {
      spacing: "spacious",
      responsive: { mobile: { spacing: "compact" } },
    },
  });
  const support = context.links?.support;
  const benefits = block("Cards", {
    items: [
      {
        title: "Discover our projects",
        text: "Explore the causes and community ideas that bring us together.",
        href: context.links?.projects ?? "",
        icon: support ? "globe" : "heart",
        linkLabel: "Explore our projects",
      },
      {
        title: "Come to an activity",
        text: "See what is coming up and find an opportunity to meet the club.",
        href: context.links?.events ?? "",
        icon: "people",
        linkLabel: "Find an activity",
      },
      {
        title: "Explore membership",
        text: "Find out what taking part could look like for you.",
        href: context.links?.join || "/membership",
        icon: "spark",
        linkLabel: "Find your place",
      },
      // The Support us page is installed with the template; a lone homepage has no tile.
      ...(support
        ? [
            {
              title: "Support us",
              text: "Donate, volunteer or partner with us to do more good.",
              href: support,
              icon: "heart" as const,
              linkLabel: "Ways to help",
            },
          ]
        : []),
    ],
    design: {
      tone: "soft",
      spacing: "comfortable",
      columns: support ? "four" : "three",
      responsive: {
        tablet: { columns: support ? "two" : "three" },
        mobile: { columns: "one", spacing: "compact" },
      },
    },
  });
  const hero = action
    ? block("Hero", {
        title: "Meet people. Make a difference.",
        body: "A little time. A shared idea. A community of people ready to take action with you.",
        buttonLabel: "Find your next activity",
        buttonHref: context.links?.events || "/events",
        assetId: photo(context, 0),
        imageAlt: "An inviting garden with raised beds and greenhouses",
        imagePosition: "right",
        design: {
          spacing: "spacious",
          corners: "square",
          responsive: { mobile: { spacing: "compact" } },
        },
      })
    : block("HeroSlider", {
        label: "Our community",
        position: "left",
        height: "tall",
        presentation: "overlay",
        design: {
          width: "viewport",
          corners: "square",
          responsive: { mobile: { alignment: "left" } },
        },
        items: [
          {
            title: "People taking action in our community.",
            body: "Connecting people, sharing ideas and putting service into practice. Discover a place to make a difference.",
            assetId: photo(context),
            alt: "Sunlit community growing spaces",
            buttonLabel: "Explore our projects",
            buttonHref: context.links?.projects ?? "",
            focalX: 50,
            focalY: 55,
          },
        ],
      });
  // Events and partners appear once the club publishes some. The calendar has
  // its own page, so a new homepage carries no empty tools.
  return document(
    context,
    action
      ? [
          hero,
          events("Coming up next", 1),
          benefits,
          intro,
          collection(context, "Ideas in action"),
          heading("A glimpse of club life"),
          gallery(context),
          directory("Stronger together", "partner"),
          invitation(context),
        ]
      : [
          hero,
          benefits,
          intro,
          collection(context, "Service in practice"),
          events("Come together"),
          directory("Stronger together", "partner"),
          invitation(context),
        ],
  );
}

export function projectsRecipe(context: RecipeContext) {
  const action = context.kit === "rotaract-action";
  return document(context, [
    block("PageIntro", {
      eyebrow: action ? "Ideas → action" : "Our service",
      title: action
        ? "Small starts. Shared possibilities."
        : "Projects with people at their heart.",
      introduction:
        "Explore the ideas, causes and collaborations that bring us together.",
      alignment: action ? "left" : "center",
    }),
    collection(context, "", "Projects will appear here."),
    block("FeatureSection", {
      eyebrow: "A shared effort",
      title: action
        ? "What could we do together?"
        : "A good idea can start with you.",
      body: "Have a local idea or a practical skill to share? We would love to hear from you.",
      assetId: photo(context, 2),
      alt: "Herbs growing in bamboo containers",
      imagePosition: action ? "right" : "left",
      items: [],
      buttonLabel: context.links?.contact ? "Start a conversation" : "",
      buttonHref: context.links?.contact ?? "",
    }),
  ]);
}
