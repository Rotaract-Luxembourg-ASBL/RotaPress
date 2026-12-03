"use client";

import type { ComponentConfig } from "@puckeditor/core";
import type { PuckBlocks } from "./puck-config";
import { ImpactByYearBlock } from "./impact-block";

const version = {
  type: "custom",
  visible: false,
  render: () => <></>,
} as const;

/** Rows are added, dragged into order and removed in the Years list. */
export const impactBlockConfig: ComponentConfig<PuckBlocks["ImpactByYear"]> = {
  label: "Impact by year",
  fields: {
    version,
    title: { type: "text", label: "Heading" },
    introduction: { type: "textarea", label: "Short introduction" },
    layout: {
      type: "radio",
      label: "Look",
      options: [
        { label: "Timeline", value: "timeline" },
        { label: "Table", value: "table" },
      ],
    },
    items: {
      type: "array",
      label: "Years",
      max: 40,
      arrayFields: {
        year: { type: "text", label: "Year", placeholder: "2025" },
        figure: {
          type: "text",
          label: "Headline figure",
          placeholder: "€8,000",
        },
        text: {
          type: "textarea",
          label: "Short line",
          placeholder: "Who it helped",
        },
      },
      defaultItemProps: () => ({
        year: String(new Date().getFullYear()),
        figure: "",
        text: "",
      }),
      getItemSummary: (item) =>
        [item.year, item.figure].filter(Boolean).join(" · ") || "New year",
    },
    figureLabel: {
      type: "text",
      label: "What the figure shows",
      placeholder: "Raised",
    },
    yearLabel: { type: "text", label: "Year column heading" },
    textLabel: {
      type: "text",
      label: "Short line column heading",
      placeholder: "Who it helped",
    },
  },
  defaultProps: {
    version: 1,
    title: "Our impact, year by year",
    introduction: "",
    layout: "timeline",
    yearLabel: "Year",
    figureLabel: "Raised",
    textLabel: "Who it helped",
    items: [],
  },
  // Column headings matter only in the table.
  resolveFields: ({ props }, { fields }) => ({
    ...fields,
    yearLabel: { ...fields.yearLabel, visible: props.layout === "table" },
    textLabel: { ...fields.textLabel, visible: props.layout === "table" },
  }),
  render: (props) => <ImpactByYearBlock {...props} editing />,
};
