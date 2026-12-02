"use client";

import { useContext } from "react";
import { FieldLabel, type Config } from "@puckeditor/core";
import type { PuckBlocks } from "./puck-config";
import type { PageCard } from "../page_collection";
import { useResource } from "@/ui/api";
import { EditorLocale } from "./event-collection-editor";
import { PageIntroBlock, PageCollectionBlock } from "./page-collection";
import { PagePicker } from "./page-picker";
import { useRefreshOnFocus } from "./event-editor-scope";
import { ConnectionError } from "./connected-source";
import { latestStories } from "../news";
import { StoryDateBlock } from "./story-date";

function CollectionPreview(props: PuckBlocks["PageCollection"]) {
  const locale = useContext(EditorLocale);
  const { data, error, refresh } = useResource<{ items: PageCard[] }>(
    `/api/admin/cms/page-cards?locale=${locale}`,
  );
  useRefreshOnFocus(refresh);
  if (error) return <ConnectionError error={error} onRetry={refresh} />;
  if (!data)
    return (
      <p className="cms-block field-help" role="status">
        Loading published pages...
      </p>
    );
  if (props.source === "latest") {
    const latest = latestStories(data.items, 1, props.perPage ?? 9);
    return (
      <PageCollectionBlock
        {...props}
        id="preview"
        locale={locale}
        items={latest.items}
        pager={{ page: 1, pages: latest.pages }}
      />
    );
  }
  return (
    <PageCollectionBlock
      {...props}
      id="preview"
      locale={locale}
      items={props.pageIds.flatMap(
        (id) => data?.items.find((item) => item.id === id) ?? [],
      )}
    />
  );
}

function StoryDatePreview({ date }: { date: string }) {
  const locale = useContext(EditorLocale);
  return <StoryDateBlock date={date} locale={locale} editing />;
}
const version = {
  type: "custom",
  visible: false,
  render: () => <></>,
} as const;
export const collectionConfig: Pick<
  Config<PuckBlocks>["components"],
  "PageIntro" | "PageCollection" | "Columns" | "StoryDate"
> = {
  StoryDate: {
    label: "Story date",
    fields: {
      version,
      date: {
        type: "custom",
        label: "Date",
        render: ({ value, onChange, readOnly, id }) => (
          <FieldLabel
            label="Date (blank: first publication)"
            readOnly={readOnly}
          >
            <input
              id={id}
              type="date"
              value={value}
              readOnly={readOnly}
              onChange={(event) => onChange(event.target.value)}
            />
          </FieldLabel>
        ),
      },
    },
    defaultProps: { version: 1, date: "" },
    render: (props) => <StoryDatePreview date={props.date} />,
  },
  Columns: {
    label: "Content columns",
    fields: {
      version,
      ratio: {
        type: "select",
        options: [
          { label: "Equal", value: "balanced" },
          { label: "Wide left", value: "wide-left" },
          { label: "Wide right", value: "wide-right" },
          { label: "Stacked group", value: "stacked" },
        ],
      },
      left: {
        type: "slot",
        disallow: [
          "Columns",
          "SiteRow",
          "SiteBrand",
          "SiteMenu",
          "SiteContact",
          "SiteSocial",
          "SiteFooterText",
        ],
      },
      right: {
        type: "slot",
        disallow: [
          "Columns",
          "SiteRow",
          "SiteBrand",
          "SiteMenu",
          "SiteContact",
          "SiteSocial",
          "SiteFooterText",
        ],
      },
    },
    defaultProps: { version: 1, ratio: "balanced", left: [], right: [] },
    render: ({ left: Left, right: Right, ratio }) => (
      <section className={`cms-block cms-columns cms-columns-${ratio}`}>
        <div>
          <Left minEmptyHeight={ratio === "stacked" ? 0 : 120} />
        </div>
        <div>
          <Right minEmptyHeight={ratio === "stacked" ? 0 : 120} />
        </div>
      </section>
    ),
  },
  PageIntro: {
    label: "Compact page introduction",
    fields: {
      version,
      eyebrow: { type: "text" },
      title: { type: "text" },
      introduction: { type: "textarea" },
      alignment: {
        type: "radio",
        options: [
          { label: "Left", value: "left" },
          { label: "Center", value: "center" },
        ],
      },
    },
    defaultProps: {
      version: 1,
      eyebrow: "",
      title: "Our projects",
      introduction: "Ideas brought to life through shared effort.",
      alignment: "left",
    },
    render: (props) => <PageIntroBlock {...props} />,
  },
  PageCollection: {
    label: "Page cards and latest news",
    fields: {
      version,
      title: { type: "text", label: "Heading" },
      introduction: { type: "textarea", label: "Introduction" },
      source: {
        type: "radio",
        label: "Show",
        options: [
          { label: "Pages I choose", value: "selected" },
          { label: "Latest news", value: "latest" },
        ],
      },
      perPage: {
        type: "select",
        label: "Stories per page",
        options: [6, 9, 12, 24].map((value) => ({
          label: String(value),
          value,
        })),
      },
      pageIds: {
        type: "custom",
        label: "Page sources",
        render: ({ value, onChange, readOnly }) => (
          <PagePicker value={value} onChange={onChange} disabled={readOnly} />
        ),
      },
      layout: {
        type: "radio",
        options: [
          { label: "Card grid", value: "cards" },
          { label: "Featured carousel", value: "carousel" },
        ],
      },
      emptyText: {
        type: "text",
        label: "Message when no pages are published (blank hides)",
      },
    },
    defaultProps: {
      version: 1,
      title: "Our projects",
      introduction: "",
      pageIds: [],
      source: "selected",
      perPage: 9,
      layout: "cards",
      emptyText: "Projects will appear here.",
    },
    // Latest news lists every published story itself, newest first, in pages.
    resolveFields: ({ props }, { fields }) => {
      const latest = props.source === "latest";
      return {
        ...fields,
        pageIds: { ...fields.pageIds, visible: !latest },
        layout: { ...fields.layout, visible: !latest },
        perPage: fields.perPage && { ...fields.perPage, visible: latest },
      };
    },
    render: (props) => <CollectionPreview {...props} />,
  },
};
