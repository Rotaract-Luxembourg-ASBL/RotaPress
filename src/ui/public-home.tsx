import Link from "next/link";
import { en } from "@/locales/en";
import type { PublicOrganization } from "@/core/organization/organization_schemas";
import type { CmsLocale, PublicSite } from "@/features/cms/cms_schemas";
import { Arrow } from "./primitives";
import { PublicSiteShell } from "./public-site-shell";

/** The welcome page greets visitors in the club's own language. */
const welcome: Record<
  CmsLocale,
  { title: (name: string) => string; join: string; events: string }
> = {
  en: {
    title: (name) => `Welcome to ${name}`,
    join: en.public.join,
    events: "See our events",
  },
  fr: {
    title: (name) => `Bienvenue chez ${name}`,
    join: "Devenir membre",
    events: "Voir nos événements",
  },
  lb: {
    title: (name) => `Wëllkomm bei ${name}`,
    join: "Member ginn",
    events: "Eis Evenementer kucken",
  },
};

/**
 * The plain welcome page a club has until it publishes a homepage of its own:
 * its name, tagline and description from Settings, and nothing invented.
 */
export function PublicHome({
  club,
  site,
  events = false,
}: {
  club: PublicOrganization | null;
  site: PublicSite;
  events?: boolean;
}) {
  const locale = club?.locale ?? "en";
  const text = welcome[locale];
  const description = club ? club.description : en.public.emptyDescription;

  return (
    <PublicSiteShell site={site} club={club} locale={locale}>
      <main id="main-content" className="welcome content-width">
        <div className="welcome-copy">
          <h1 lang={locale}>
            {club
              ? club.tagline || text.title(club.name)
              : en.public.emptyTitle}
          </h1>
          {description && (
            <p className="welcome-description" lang={locale}>
              {description}
            </p>
          )}
          <div className="welcome-actions">
            {(!club || site.memberPortal !== false) && (
              <Link
                href={club ? "/membership" : "/setup"}
                className="button button-accent"
              >
                {club ? text.join : en.public.setup}
                <Arrow />
              </Link>
            )}
            {club && events && (
              <Link href="/events" className="button button-outline">
                {text.events}
              </Link>
            )}
          </div>
        </div>
      </main>
    </PublicSiteShell>
  );
}
