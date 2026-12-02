"use client";

import type { PageCard } from "../page_collection";
import { formatStoryDate } from "../news";
import { CmsImage, SafeLink, type BlockProps } from "./block-renderers";
import { CarouselControls, useCarousel } from "./carousel";

export function PageIntroBlock(props: BlockProps<"PageIntro">) {
  return (
    <header className={`cms-block cms-page-intro cms-intro-${props.alignment}`}>
      {props.eyebrow && <p className="cms-eyebrow">{props.eyebrow}</p>}
      <h1>{props.title}</h1>
      {props.introduction && <p>{props.introduction}</p>}
    </header>
  );
}

/** Newer/older links for Latest news; without links (editor) it only shows the count. */
export type StoryPager = {
  page: number;
  pages: number;
  newerHref?: string;
  olderHref?: string;
};

function Pager({ pager }: { pager: StoryPager }) {
  if (pager.pages < 2) return null;
  return (
    <nav className="cms-story-pager" aria-label="More stories">
      {pager.page > 1 && pager.newerHref ? (
        <a href={pager.newerHref} rel="prev">
          <span aria-hidden="true">←</span> Newer stories
        </a>
      ) : (
        <span />
      )}
      <span className="cms-story-pager-count">
        Page {pager.page} of {pager.pages}
      </span>
      {pager.page < pager.pages && pager.olderHref ? (
        <a href={pager.olderHref} rel="next">
          Older stories <span aria-hidden="true">→</span>
        </a>
      ) : (
        <span />
      )}
    </nav>
  );
}

export function PageCollectionBlock({
  items,
  locale = "en",
  pager,
  ...props
}: BlockProps<"PageCollection"> & {
  items: PageCard[];
  locale?: string;
  pager?: StoryPager;
}) {
  const carousel = useCarousel(items.length);
  if (!items.length && !props.emptyText) return null;
  const latest = props.source === "latest";
  const layout = latest ? "cards" : props.layout;
  const visible =
    layout === "carousel"
      ? items.slice(carousel.index, carousel.index + 1)
      : items;
  return (
    <section
      id={latest ? "stories" : undefined}
      className={`cms-block cms-page-collection cms-collection-${layout}`}
      aria-label={props.title || (latest ? "Latest news" : "Selected pages")}
    >
      {(props.title || props.introduction) && (
        <header className="cms-section-heading">
          {props.title && <h2>{props.title}</h2>}
          {props.introduction && <p>{props.introduction}</p>}
        </header>
      )}
      {items.length ? (
        <div className="cms-card-grid" id={carousel.id}>
          {visible.map((item) => (
            <article className="cms-card" key={item.id}>
              {item.assetId && <CmsImage id={item.assetId} alt="" />}
              <div className="cms-card-copy">
                {item.date && (
                  <p className="cms-card-date">
                    <time dateTime={item.date}>
                      {formatStoryDate(item.date, locale)}
                    </time>
                  </p>
                )}
                <h3>{item.title}</h3>
                <p>{item.description}</p>
                <SafeLink href={item.href} className="text-link">
                  Read the story <span aria-hidden="true">→</span>
                </SafeLink>
              </div>
            </article>
          ))}
        </div>
      ) : (
        props.emptyText && (
          <p className="cms-collection-empty">{props.emptyText}</p>
        )
      )}
      {layout === "carousel" && (
        <CarouselControls
          count={items.length}
          label="story"
          carousel={carousel}
        />
      )}
      {pager && <Pager pager={pager} />}
    </section>
  );
}
