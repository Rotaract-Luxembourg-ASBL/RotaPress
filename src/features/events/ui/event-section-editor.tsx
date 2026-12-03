"use client";
import Link from "next/link";
import type { Ref } from "react";
import type { Block, CmsData } from "@/features/cms/cms_schemas";
import { ActionsMenu } from "@/ui/actions-menu";
import { Icon } from "@/ui/icon";
import { Notice } from "@/ui/primitives";
import { eventPageNavigation, eventSectionTitle } from "../event_sections";
import { EventSectionFields, sectionLabel } from "./event-section-fields";

const hints: Partial<Record<Block["type"], string>> = {
  EventHero: "The name, description, date and venue come from Event details.",
  EventPractical: "Date and venue come from Event details.",
  EventImpact: "Figures are entered by you. No payment totals are calculated.",
};

/** One section's fields, with the way back to the list and to its neighbours. */
export function EventSectionEditor({
  eventId,
  data,
  block,
  disabled,
  full,
  backButton,
  back,
  select,
  toggle,
  duplicate,
  remove,
  change,
  refreshPreview,
}: {
  eventId: string;
  data: CmsData;
  block: Block;
  disabled: boolean;
  full: boolean;
  backButton: Ref<HTMLButtonElement>;
  back: () => void;
  select: (id: string) => void;
  toggle: (id: string, visible: boolean) => void;
  duplicate: (id: string) => void;
  remove: (id: string) => void;
  change: (data: CmsData) => void;
  refreshPreview: () => void;
}) {
  const id = block.props.id;
  const label = sectionLabel(block.type);
  const index = data.content.findIndex((item) => item.props.id === id);
  const shown = !(data.root.props.eventHiddenSections ?? []).includes(id);
  const collection =
    block.type === "EventPackages"
      ? "packages"
      : block.type === "EventPrizes" || block.type === "EventWinners"
        ? "prizes"
        : undefined;
  const neighbour = (offset: number) => data.content[index + offset]?.props.id;
  // At the ends the button stays focusable and does nothing.
  const step = (offset: number) => {
    const next = neighbour(offset);
    if (next) select(next);
  };
  return (
    <section className="event-page-panel" aria-label={`${label} editor`}>
      <div className="event-section-steps">
        <button
          ref={backButton}
          type="button"
          className="event-section-back"
          onClick={back}
        >
          <Icon name="back" />
          All sections
        </button>
        <span>
          {index + 1} of {data.content.length}
        </span>
        <button
          type="button"
          aria-label="Previous section"
          title="Previous section"
          aria-disabled={!neighbour(-1)}
          onClick={() => step(-1)}
        >
          <Icon name="up" />
        </button>
        <button
          type="button"
          aria-label="Next section"
          title="Next section"
          aria-disabled={!neighbour(1)}
          onClick={() => step(1)}
        >
          <Icon name="down" />
        </button>
      </div>
      <header>
        <p className="eyebrow">{label}</p>
        <h2>{eventSectionTitle(block)}</h2>
        <div className="event-selected-actions">
          <label className="event-visibility">
            <input
              type="checkbox"
              checked={shown}
              onChange={(event) => toggle(id, event.target.checked)}
            />
            Show {label}
          </label>
          <ActionsMenu key={id} label="Section actions" disabled={disabled}>
            <button type="button" disabled={full} onClick={() => duplicate(id)}>
              <Icon name="duplicate" />
              Duplicate section
            </button>
            <button type="button" onClick={() => remove(id)}>
              <Icon name="trash" />
              Remove section
            </button>
          </ActionsMenu>
        </div>
      </header>
      {!shown && <Notice>This section is hidden from visitors.</Notice>}
      {hints[block.type] && <p className="field-help">{hints[block.type]}</p>}
      {collection && (
        <p className="field-help">
          Edit the collection in{" "}
          <Link href={`/admin/events/${eventId}?tab=${collection}`}>
            {collection === "packages" ? "Packages" : "Prizes"}
          </Link>
          . This section controls where it appears.
        </p>
      )}
      <EventSectionFields
        key={id}
        block={block}
        sectionLinks={eventPageNavigation(data)}
        onRefreshPreview={refreshPreview}
        onChange={(next) =>
          change({
            ...data,
            content: data.content.map((item) =>
              item.props.id === next.props.id ? next : item,
            ),
          })
        }
      />
    </section>
  );
}
