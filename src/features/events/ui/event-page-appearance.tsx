"use client";
import {
  defaultEventDesign,
  eventPalettes,
  type EventDesign,
} from "../event_design";

export function EventPageAppearance({
  design,
  change,
}: {
  design: EventDesign;
  change: (next: EventDesign) => void;
}) {
  return (
    <section className="event-page-panel">
      <header>
        <p className="eyebrow">Design</p>
        <h2>Theme &amp; appearance</h2>
      </header>
      <div className="event-palette-options">
        {Object.entries(eventPalettes).map(([key, palette]) => (
          <button
            type="button"
            className="event-palette-option"
            aria-pressed={design.palette === key}
            key={key}
            onClick={() =>
              change({
                ...design,
                palette: key as EventDesign["palette"],
                primaryColor: null,
                backgroundColor: null,
                textColor: null,
              })
            }
          >
            <span className="event-palette-swatches">
              {[palette.primary, palette.background, palette.text].map(
                (color) => (
                  <span key={color} style={{ backgroundColor: color }} />
                ),
              )}
            </span>
            <strong>{palette.label}</strong>
          </button>
        ))}
      </div>
      <div className="event-section-fields">
        <label>
          Page style
          <select
            value={design.presentation ?? "classic"}
            onChange={(e) =>
              change({
                ...design,
                presentation: e.target.value as "classic" | "reference",
              })
            }
          >
            <option value="reference">
              Rotaract event — full-width sections
            </option>
            <option value="classic">Simple — contained sections</option>
          </select>
        </label>
        <label>
          Section navigation
          <select
            value={design.navigation ? "show" : "hide"}
            onChange={(e) =>
              change({ ...design, navigation: e.target.value === "show" })
            }
          >
            <option value="show">Show links to visible sections</option>
            <option value="hide">Hide</option>
          </select>
        </label>
        <label>
          Section spacing
          <select
            value={design.spacing ?? "comfortable"}
            onChange={(e) =>
              change({
                ...design,
                spacing: e.target.value as "compact" | "comfortable" | "airy",
              })
            }
          >
            <option value="compact">Compact</option>
            <option value="comfortable">Comfortable</option>
            <option value="airy">Airy</option>
          </select>
        </label>
        <label>
          Card corners
          <select
            value={design.corners ?? "rounded"}
            onChange={(e) =>
              change({
                ...design,
                corners: e.target.value as "square" | "rounded" | "soft",
              })
            }
          >
            <option value="square">Square</option>
            <option value="rounded">Rounded</option>
            <option value="soft">Soft</option>
          </select>
        </label>
        <label>
          Colour palette
          <select
            value={design.palette}
            onChange={(e) =>
              change({
                ...design,
                palette: e.target.value as EventDesign["palette"],
                primaryColor: null,
                backgroundColor: null,
                textColor: null,
              })
            }
          >
            {Object.entries(eventPalettes).map(([key, palette]) => (
              <option key={key} value={key}>
                {palette.label}
              </option>
            ))}
          </select>
        </label>
        <label>
          Font style
          <select
            value={design.font}
            onChange={(e) =>
              change({ ...design, font: e.target.value as EventDesign["font"] })
            }
          >
            <option value="modern">Modern sans serif</option>
            <option value="classic">Classic serif</option>
          </select>
        </label>
        <label>
          Content width
          <select
            value={design.width}
            onChange={(e) =>
              change({
                ...design,
                width: e.target.value as EventDesign["width"],
              })
            }
          >
            <option value="focused">Focused</option>
            <option value="wide">Wide</option>
          </select>
        </label>
        {(
          [
            ["primaryColor", "Accent colour", "primary"],
            ["backgroundColor", "Page background", "background"],
            ["textColor", "Text colour", "text"],
          ] as const
        ).map(([key, label, token]) => (
          <label key={key}>
            {label}
            <input
              type="color"
              value={design[key] ?? eventPalettes[design.palette][token]}
              onChange={(e) => change({ ...design, [key]: e.target.value })}
            />
          </label>
        ))}
      </div>
      <button
        className="button button-outline"
        type="button"
        onClick={() => change(defaultEventDesign)}
      >
        Reset event appearance
      </button>
    </section>
  );
}
