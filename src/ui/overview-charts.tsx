"use client";

import { useEffect, useRef, useState } from "react";

/*
 * Small SVG charts for the administration Overview. Marks follow one recipe: thin
 * columns with a rounded data end, hairline grid, a 2px surface gap between
 * stacked parts, values in text colours and every value also in a table.
 */

export type ChartSeries = {
  key: string;
  label: string;
  /** One value per column, oldest first. */
  values: number[];
};

/** Width of an element, kept current as the layout changes. */
function useWidth<T extends HTMLElement>(fallback: number) {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(fallback);
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) =>
      setWidth(Math.round(entry.contentRect.width)),
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return [ref, width] as const;
}

/** A clean axis maximum (1, 2, 5 × 10ⁿ) at or above the largest value. */
export function niceMax(value: number) {
  if (value <= 4) return 4;
  const power = 10 ** Math.floor(Math.log10(value));
  const step = [1, 2, 2.5, 5, 10].find((factor) => factor * power >= value)!;
  return step * power;
}

/** A column path with a rounded top and a square base. */
function column(x: number, y: number, width: number, height: number) {
  const r = Math.min(3, width / 2, height);
  if (height <= 0) return "";
  return `M${x},${y + height}V${y + r}Q${x},${y} ${x + r},${y}H${x + width - r}Q${x + width},${y} ${x + width},${y + r}V${y + height}Z`;
}

/** Twelve quiet columns; the current period in the accent colour. */
export function Sparkline({
  values,
  label,
  current = values.length - 1,
}: {
  values: number[];
  label: string;
  current?: number;
}) {
  const width = 96;
  const height = 32;
  const max = Math.max(1, ...values);
  const band = width / values.length;
  const bar = Math.min(6, band - 2);
  return (
    <svg
      className="overview-spark"
      viewBox={`0 0 ${width} ${height}`}
      width={width}
      height={height}
      role="img"
      aria-label={label}
    >
      {values.map((value, index) => {
        const h = value ? Math.max(2, (value / max) * height) : 0;
        return (
          <path
            key={index}
            className={index === current ? "is-current" : undefined}
            d={column(index * band + (band - bar) / 2, height - h, bar, h)}
          />
        );
      })}
      <line x1="0" x2={width} y1={height - 0.5} y2={height - 0.5} />
    </svg>
  );
}

/** One ratio against its limit, such as places taken. */
export function Meter({
  value,
  limit,
  label,
}: {
  value: number;
  limit: number;
  label: string;
}) {
  const share = limit > 0 ? Math.min(1, value / limit) : 0;
  return (
    <span
      className="overview-meter"
      role="meter"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={limit}
      aria-valuenow={Math.min(value, limit)}
    >
      <span style={{ width: `${share * 100}%` }} />
    </span>
  );
}

/**
 * Stacked weekly columns. Hover or focus a week for its values; the same
 * values are in the table that follows for screen readers.
 */
export function ActivityChart({
  labels,
  series,
  title,
}: {
  labels: string[];
  series: ChartSeries[];
  title: string;
}) {
  const [frame, width] = useWidth<HTMLDivElement>(560);
  const [active, setActive] = useState<number>();
  const height = 180;
  const left = 28;
  const right = 12;
  const bottom = 22;
  const top = 8;
  const plot = height - bottom - top;
  const totals = labels.map((_, index) =>
    series.reduce((sum, item) => sum + (item.values[index] ?? 0), 0),
  );
  const max = niceMax(Math.max(0, ...totals));
  const ticks = [0, max / 2, max];
  const band = (width - left - right) / Math.max(1, labels.length);
  const bar = Math.min(24, Math.max(6, band * 0.55));
  const labelEvery = band < 34 ? 4 : band < 52 ? 2 : 1;
  const scale = (value: number) => (value / max) * plot;
  return (
    <div className="overview-chart" ref={frame}>
      {/* Drawn at the measured width; scales to the panel until a resize is measured. */}
      <svg
        viewBox={`0 0 ${width} ${height}`}
        role="img"
        aria-label={title}
        onPointerLeave={() => setActive(undefined)}
      >
        {ticks.map((tick) => (
          <g key={tick} className="overview-chart-grid">
            <line
              x1={left}
              x2={width - right}
              y1={top + plot - scale(tick) + 0.5}
              y2={top + plot - scale(tick) + 0.5}
            />
            <text x={left - 6} y={top + plot - scale(tick) + 4}>
              {tick}
            </text>
          </g>
        ))}
        {labels.map((label, index) => {
          const x = left + index * band + (band - bar) / 2;
          let base = top + plot;
          const parts = series.map((item, order) => {
            const value = item.values[index] ?? 0;
            const h = scale(value);
            const gap = order > 0 && h > 0 && base < top + plot ? 2 : 0;
            const y = base - h;
            const visible = Math.max(0, h - gap);
            const isTop = series
              .slice(order + 1)
              .every((next) => !(next.values[index] ?? 0));
            base = y;
            return visible > 0 ? (
              <path
                key={item.key}
                className={`overview-chart-mark is-${item.key}`}
                d={
                  isTop
                    ? column(x, y, bar, visible)
                    : `M${x},${y}h${bar}v${visible}h${-bar}Z`
                }
              />
            ) : null;
          });
          return (
            <g
              key={label}
              className={active === index ? "is-active" : undefined}
              tabIndex={0}
              aria-label={`${label}: ${series
                .map((item) => `${item.values[index] ?? 0} ${item.label}`)
                .join(", ")}`}
              onPointerEnter={() => setActive(index)}
              onFocus={() => setActive(index)}
              onBlur={() => setActive(undefined)}
            >
              <rect
                className="overview-chart-hit"
                x={left + index * band}
                y={top}
                width={band}
                height={plot + bottom}
              />
              {parts}
              {index % labelEvery === (labels.length - 1) % labelEvery && (
                <text
                  className="overview-chart-label"
                  x={x + bar / 2}
                  y={height - 6}
                >
                  {label}
                </text>
              )}
            </g>
          );
        })}
      </svg>
      {active !== undefined && (
        <div
          className="overview-chart-tip"
          style={{
            // Beside the week, never over its column.
            left:
              left + (active + 1) * band + 152 <= width
                ? left + (active + 1) * band + 4
                : Math.max(0, left + active * band - 148),
          }}
          aria-hidden="true"
        >
          <span>Week of {labels[active]}</span>
          {series.map((item) => (
            <span key={item.key} className="overview-chart-tip-row">
              <i className={`is-${item.key}`} />
              <strong>{item.values[active] ?? 0}</strong> {item.label}
            </span>
          ))}
        </div>
      )}
      <div className="overview-sr">
        <table>
          <caption>{title}</caption>
          <thead>
            <tr>
              <th scope="col">Week of</th>
              {series.map((item) => (
                <th key={item.key} scope="col">
                  {item.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {labels.map((label, index) => (
              <tr key={label}>
                <th scope="row">{label}</th>
                {series.map((item) => (
                  <td key={item.key}>{item.values[index] ?? 0}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
