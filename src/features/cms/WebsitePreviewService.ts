import "server-only";
import { z } from "zod";
import type {
  AuthorizationService,
  TrustedActor,
} from "@/core/authorization/AuthorizationService";
import { DomainError } from "@/core/authorization/AuthorizationService";
import type { CmsService } from "./CmsService";
import { appearanceOf } from "./appearance";
import {
  cmsDataSchema,
  cmsLocaleSchema,
  type CmsData,
  type CmsLocale,
  type CmsSummary,
  type PublicPage,
  type PublicSite,
  type SiteSettings,
} from "./cms_schemas";
import { clubDay } from "./news";
import { storyFacts } from "./story_cards";
import type { PageCard } from "./page_collection";
import { pageUses } from "./preview_sources";
import {
  kitIdSchema,
  kitRecipes,
  recipeIdSchema,
  kits,
} from "./kits/catalogue";
import { copyKitRecipe } from "./kits/recipes";
import { copyPageTemplate, pageTemplateIdSchema } from "./page_templates";
import type { OrganizationRepository } from "@/core/organization/OrganizationRepository";

const selectedInput = z.strictObject({
  locale: cmsLocaleSchema,
  pageId: z.uuid().optional(),
  inline: z.boolean().default(false),
});
const templateInput = z.strictObject({
  kitId: kitIdSchema,
  locale: cmsLocaleSchema,
  recipe: recipeIdSchema.default("home"),
});
const websiteInput = z.strictObject({
  locale: cmsLocaleSchema,
  cards: z.boolean().default(false),
});
export type WebsitePreview = {
  page: PublicPage;
  site: PublicSite;
  cards: PageCard[];
  contactFormPreviewId?: string;
};
/** The saved draft website in one language, with links kept inside the preview. */
type DraftScope = {
  locale: CmsLocale;
  draft: SiteSettings;
  items: CmsSummary[];
  href: (pageId?: string | null) => string;
  rewrite: (data: CmsData) => CmsData;
};

/** Authorized render projections only: previewing a template never creates CMS records. */
export class WebsitePreviewService {
  constructor(
    private readonly cms: CmsService,
    private readonly authorization: AuthorizationService,
    private readonly organization: OrganizationRepository,
  ) {}

  async layout(actor: TrustedActor, input: unknown): Promise<WebsitePreview> {
    const parsed = z
      .strictObject({
        templateId: pageTemplateIdSchema,
        locale: cmsLocaleSchema,
      })
      .parse(input);
    await this.authorization.require(actor, "cms.edit");
    const site = await this.cms.previewSite(actor, parsed.locale);
    return {
      page: {
        id: crypto.randomUUID(),
        kind: "page",
        locale: parsed.locale,
        title: "Page layout preview",
        slug: "layout-preview",
        description: "",
        socialImageId: null,
        sections: {},
        data: copyPageTemplate(parsed.templateId),
      },
      site,
      cards: [],
    };
  }

  async selected(actor: TrustedActor, input: unknown): Promise<WebsitePreview> {
    const parsed = selectedInput.parse(input);
    const { organizationId } = await this.authorization.require(
      actor,
      "cms.edit",
    );
    const scope = await this.scope(actor, parsed.locale, parsed.inline);
    const { draft, items } = scope;
    const pageId =
      parsed.pageId ??
      draft.homePageId ??
      items.find((item) => item.kind === "page" && item.slug === "home")?.id;
    if (
      !pageId ||
      !items.some((item) => item.id === pageId && item.kind === "page")
    )
      throw new DomainError(
        "WEBSITE_PREVIEW_EMPTY",
        "Choose a home page or a page to preview first.",
        404,
      );
    const page = await this.cms.preview(actor, pageId, parsed.locale);
    return {
      page: { ...page, data: scope.rewrite(page.data) },
      site: await this.site(actor, scope, draft.homePageId ?? page.id),
      cards: pageUses(page, "PageCollection")
        ? await this.cards(actor, organizationId, scope)
        : [],
    };
  }

  /**
   * The saved draft website around a single page preview: draft header, footer,
   * menu and appearance, and draft page cards when the page lists pages.
   */
  async website(
    actor: TrustedActor,
    input: unknown,
  ): Promise<Pick<WebsitePreview, "site" | "cards">> {
    const parsed = websiteInput.parse(input);
    const { organizationId } = await this.authorization.require(
      actor,
      "cms.edit",
    );
    const scope = await this.scope(actor, parsed.locale, false);
    return {
      site: await this.site(actor, scope, scope.draft.homePageId),
      cards: parsed.cards ? await this.cards(actor, organizationId, scope) : [],
    };
  }

  private async scope(
    actor: TrustedActor,
    locale: CmsLocale,
    inline: boolean,
  ): Promise<DraftScope> {
    const [settings, contents] = await Promise.all([
      this.cms.getSite(actor, locale),
      this.cms.list(actor),
    ]);
    const items = contents.filter(
      (item) => item.locale === locale && !item.archived,
    );
    const href = (id?: string | null) =>
      `/admin/website/preview?locale=${locale}${id ? `&pageId=${encodeURIComponent(id)}` : ""}${inline ? "&inline=true" : ""}`;
    const links = new Map(
      items
        .filter((item) => item.kind === "page")
        .map((item) => [`/pages/${locale}/${item.slug}`, href(item.id)]),
    );
    const rewrite = (data: CmsData) =>
      cmsDataSchema.parse(
        JSON.parse(
          JSON.stringify(data, (_key, value: unknown) =>
            typeof value === "string" ? (links.get(value) ?? value) : value,
          ),
        ),
      );
    return { locale, draft: settings.draft, items, href, rewrite };
  }

  private async site(
    actor: TrustedActor,
    { locale, draft, items, href, rewrite }: DraftScope,
    homeId?: string | null,
  ): Promise<PublicSite> {
    const parts: Pick<PublicSite, "header" | "footer"> = {
      header: null,
      footer: null,
    };
    for (const kind of ["header", "footer"] as const) {
      const id =
        draft[`${kind}Id`] ??
        items.find(
          (item) =>
            item.kind === kind && !item.kitId && item.publishedRevisionId,
        )?.id;
      if (id) {
        const item = items.find((item) => item.id === id && item.kind === kind);
        if (!item)
          throw new DomainError(
            "SITE_PART_INVALID",
            `Choose an active ${kind} in this language.`,
            422,
          );
        parts[kind] = rewrite((await this.cms.preview(actor, id, locale)).data);
      }
    }
    const navigation = draft.navigation.flatMap((item) =>
      "pageId" in item
        ? items.some((page) => page.id === item.pageId && page.kind === "page")
          ? [{ label: item.label, href: href(item.pageId) }]
          : []
        : [
            {
              label: item.label,
              href:
                item.systemPage === "projects"
                  ? "/projects"
                  : item.systemPage === "calendar"
                    ? "/calendar"
                    : draft.eventsPageId
                      ? href(draft.eventsPageId)
                      : `/events?locale=${locale}`,
            },
          ],
    );
    return {
      ...parts,
      ...appearanceOf(draft),
      branding: draft.branding,
      footerText: draft.footerText,
      socialLinks: draft.socialLinks,
      navigation,
      homeHref: href(homeId),
    };
  }

  /**
   * Every saved draft page in the language as a card, so Latest news and chosen
   * pages show unpublished stories. Unpublished pages of a template the club
   * has not chosen stay out, and a page that cannot be shown is skipped, as on
   * the public site.
   */
  private async cards(
    actor: TrustedActor,
    organizationId: string,
    { locale, draft, items, href }: DraftScope,
  ): Promise<PageCard[]> {
    const setup = draft.templateSetup;
    const unchosen = new Set(
      setup?.installations
        .filter((item) => item.kitId !== setup.selectedKitId)
        .flatMap((item) => item.recipes.map((recipe) => recipe.id)) ?? [],
    );
    const pages = items.filter(
      (item) =>
        item.kind === "page" &&
        (item.publishedRevisionId || !unchosen.has(item.id)),
    );
    const projected = await Promise.all(
      pages.map(async (item) => {
        try {
          return await this.cms.preview(actor, item.id, locale);
        } catch (error) {
          if (error instanceof z.ZodError || error instanceof DomainError)
            return null;
          throw error;
        }
      }),
    );
    const timeZone = (await this.organization.settings(organizationId))
      ?.timezone;
    let published: Map<string, PageCard> | undefined;
    const cards: PageCard[] = [];
    for (const [index, page] of projected.entries()) {
      if (!page) continue;
      const facts = storyFacts(page.data, null);
      // A blank story date means the day of first publication: the recorded
      // day once published, otherwise today, as publishing now would set.
      if (facts.story && !facts.date) {
        if (pages[index].publishedRevisionId) {
          published ??= new Map(
            (await this.cms.publicPageCards(locale)).map((card) => [
              card.id,
              card,
            ]),
          );
          facts.date = published.get(page.id)?.date ?? null;
        } else facts.date = clubDay(new Date(), timeZone);
      }
      cards.push({
        id: page.id,
        title: page.title,
        description: page.description,
        assetId: page.socialImageId,
        href: href(page.id),
        ...facts,
      });
    }
    return cards;
  }

  async template(actor: TrustedActor, input: unknown): Promise<WebsitePreview> {
    const parsed = templateInput.parse(input);
    const template = kits[parsed.kitId];
    const { organizationId } = await this.authorization.require(
      actor,
      "cms.edit",
    );
    const { draft } = await this.cms.getSite(actor, parsed.locale);
    if (
      !template.websiteRecipes.some((recipe) => recipe === parsed.recipe) ||
      parsed.recipe === "header" ||
      parsed.recipe === "footer"
    )
      throw new DomainError(
        "TEMPLATE_PREVIEW_PAGE",
        "Choose a website page in this template.",
        404,
      );
    const ids = new Map(
      template.websiteRecipes.map((recipe) => [recipe, crypto.randomUUID()]),
    );
    const href = (recipe: string) =>
      `/admin/website/preview?template=${parsed.kitId}&locale=${parsed.locale}&recipe=${recipe}`;
    const context = {
      kit: parsed.kitId,
      contactFormId: crypto.randomUUID(),
      timezone: (await this.organization.settings(organizationId))?.timezone,
      calendarEnabled: await this.authorization.features.enabled(
        organizationId,
        "calendar",
      ),
      links: Object.fromEntries(
        template.websiteRecipes.map((recipe) => [recipe, href(recipe)]),
      ),
      projectIds: [ids.get("project-detail")!],
    };
    const pages = template.websiteRecipes
      .filter((recipe) => recipe !== "header" && recipe !== "footer")
      .map((recipe): PublicPage => ({
        id: ids.get(recipe)!,
        kind: "page",
        locale: parsed.locale,
        title: kitRecipes.find((item) => item.id === recipe)!.name,
        slug: recipe,
        description: "",
        socialImageId: null,
        data: copyKitRecipe(recipe, context),
        sections: {},
      }));
    return {
      page: pages.find((page) => page.slug === parsed.recipe)!,
      contactFormPreviewId: context.contactFormId,
      site: {
        header: copyKitRecipe("header", context),
        footer: copyKitRecipe("footer", context),
        homeHref: href("home"),
        themeId: parsed.kitId,
        accentColor: draft.accentColor,
        font: draft.font,
        branding: draft.branding,
        footerText: "",
        socialLinks: [],
        navigation: template.menuRecipes.map((recipe) => ({
          label: kitRecipes.find((item) => item.id === recipe)!.name,
          href: href(recipe),
        })),
      },
      cards: pages.map((page) => ({
        id: page.id,
        title: page.title,
        description: page.description,
        assetId: null,
        href: href(page.slug),
        ...storyFacts(page.data, null),
      })),
    };
  }
}
