"use client";

import Link from "next/link";
import type { IconName } from "./icon";
import { Icon } from "./icon";
import type { OverviewData } from "./overview-data";
import { ActivityChart, Sparkline, type ChartSeries } from "./overview-charts";
import { change, plural, shortDate, signUps } from "./overview-model";
import type { TrendSeries } from "@/features/overview/overview_trends";
import { Panel, Problems } from "./overview-workspaces";

type Stat = {
  key: string;
  label: string;
  value: number;
  delta: { text: string; tone: "up" | "down" | "same" };
  spark: number[];
  sparkLabel: string;
  current?: number;
  href: string;
};

const number = (value: number) => value.toLocaleString("en-GB");

/** A series with nothing this year or in the last twelve weeks is left out, not shown as zero. */
function active(series: TrendSeries | null): series is TrendSeries {
  return Boolean(
    series && (series.year || series.previous30 || series.weekly.some(Boolean)),
  );
}

/** Headline numbers with how they changed and a twelve-period trend. */
export function OverviewStats({ data }: { data: OverviewData }) {
  const trends = data.trends.data;
  if (data.trends.error)
    return (
      <div className="overview-panel overview-stats-problem">
        <Problems sources={[["Charts", data.trends]]} />
      </div>
    );
  if (!trends) return null;
  const stats: Stat[] = [];
  if (trends.members) {
    // There is no approval date, so the trend is applications, not new members.
    const applied = trends.applications?.last30 ?? 0;
    const monthly = trends.members.applicationsMonthly;
    stats.push({
      key: "members",
      label: "Members",
      value: trends.members.approved,
      delta: {
        text: applied
          ? `${plural(applied, "application")} in 30 days`
          : "No applications in 30 days",
        tone: "same",
      },
      spark: monthly,
      sparkLabel: `Membership applications per month: ${monthly.join(", ")}`,
      href: "/admin/members",
    });
  }
  if (active(trends.signUps))
    stats.push({
      key: "signups",
      label: "Sign-ups · last 30 days",
      value: trends.signUps.last30,
      delta: change(trends.signUps.last30, trends.signUps.previous30),
      spark: trends.signUps.weekly,
      sparkLabel: `Sign-ups per week: ${trends.signUps.weekly.join(", ")}`,
      href: "/admin/events",
    });
  if (active(trends.responses))
    stats.push({
      key: "responses",
      label: "Responses · last 30 days",
      value: trends.responses.last30,
      delta: change(trends.responses.last30, trends.responses.previous30),
      spark: trends.responses.weekly,
      sparkLabel: `Responses per week: ${trends.responses.weekly.join(", ")}`,
      href: "/admin/inbox",
    });
  if (trends.events && trends.events.held + trends.events.upcoming) {
    const { held, upcoming, monthly } = trends.events;
    stats.push({
      key: "events",
      label: `Events in ${trends.year}`,
      value: held + upcoming,
      delta: {
        text: upcoming ? `${held} held · ${upcoming} to come` : `${held} held`,
        tone: "same",
      },
      spark: monthly,
      sparkLabel: `Events per month in ${trends.year}: ${monthly.join(", ")}`,
      current: Number(trends.months.at(-1)?.slice(5, 7) ?? 12) - 1,
      href: "/admin/events",
    });
  }
  if (!stats.length) return null;
  return (
    <ul className="overview-stats" aria-label="Club in numbers">
      {stats.map((stat) => (
        <li key={stat.key}>
          <Link className="overview-stat" href={stat.href}>
            <span>{stat.label}</span>
            <strong>{number(stat.value)}</strong>
            <small className={`is-${stat.delta.tone}`}>{stat.delta.text}</small>
            <Sparkline
              values={stat.spark}
              label={stat.sparkLabel}
              current={stat.current}
            />
          </Link>
        </li>
      ))}
    </ul>
  );
}

function chartSeries(data: OverviewData): ChartSeries[] {
  const trends = data.trends.data;
  const series: ChartSeries[] = [];
  if (trends?.signUps?.weekly.some(Boolean))
    series.push({
      key: "signups",
      label: "Sign-ups",
      values: trends.signUps.weekly,
    });
  if (trends?.responses?.weekly.some(Boolean))
    series.push({
      key: "responses",
      label: "Responses",
      values: trends.responses.weekly,
    });
  if (trends?.applications?.weekly.some(Boolean))
    series.push({
      key: "applications",
      label: "Applications",
      values: trends.applications.weekly,
    });
  return series;
}

/** Sign-ups, responses and applications per week, stacked. */
export function OverviewTrend({ data }: { data: OverviewData }) {
  const trends = data.trends.data;
  const series = chartSeries(data);
  if (!trends || !series.length) return null;
  return (
    <Panel title="Last 12 weeks" area="chart">
      <ul className="overview-legend">
        {series.map((item) => (
          <li key={item.key}>
            <i className={`is-${item.key}`} aria-hidden="true" />
            {item.label}
            <strong>
              {number(item.values.reduce((sum, value) => sum + value, 0))}
            </strong>
          </li>
        ))}
      </ul>
      <ActivityChart
        labels={trends.weeks.map(shortDate)}
        series={series}
        title={`${series.map((item) => item.label).join(", ")} per week over the last 12 weeks`}
      />
    </Panel>
  );
}

type Highlight = {
  key: string;
  icon: IconName;
  title: string;
  detail: string;
  href?: string;
};

/** A few plain facts worth knowing, from the same counts. */
export function OverviewHighlights({ data }: { data: OverviewData }) {
  const trends = data.trends.data;
  const items: Highlight[] = [];
  const popular = data.upcoming
    .map((event) => ({ event, settings: data.signUps?.get(event.id) }))
    .filter(
      (item) =>
        item.settings?.authority === "native" && item.settings.confirmedCount,
    )
    .sort(
      (a, b) =>
        (b.settings?.confirmedCount ?? 0) - (a.settings?.confirmedCount ?? 0),
    )[0];
  if (popular && data.upcoming.length > 1)
    items.push({
      key: "popular",
      icon: "heart",
      title: `${popular.event.title} is the most popular upcoming event`,
      detail: signUps(popular.settings) ?? "",
      href: `/admin/events/${popular.event.id}`,
    });
  const series = chartSeries(data);
  if (trends && series.length) {
    const totals = trends.weeks.map((_, index) =>
      series.reduce((sum, item) => sum + (item.values[index] ?? 0), 0),
    );
    const best = totals.indexOf(Math.max(...totals));
    if (totals[best] > 0)
      items.push({
        key: "week",
        icon: "spark",
        title: `Busiest week: ${shortDate(trends.weeks[best])} – ${shortDate(
          new Date(Date.parse(trends.weeks[best]) + 6 * 86_400_000)
            .toISOString()
            .slice(0, 10),
        )}`,
        detail: series
          .filter((item) => item.values[best])
          .map((item) =>
            plural(item.values[best], item.label.toLowerCase().slice(0, -1)),
          )
          .join(" · "),
      });
  }
  if (trends) {
    const year = [
      trends.events?.held && plural(trends.events.held, "event") + " held",
      trends.signUps?.year && plural(trends.signUps.year, "sign-up"),
      trends.responses?.year && plural(trends.responses.year, "response"),
      trends.applications?.year &&
        plural(trends.applications.year, "membership application"),
    ].filter(Boolean);
    if (year.length)
      items.push({
        key: "year",
        icon: "calendar",
        title: `${trends.year} so far`,
        detail: year.join(" · "),
      });
  }
  if (!items.length) return null;
  return (
    <Panel title="Highlights" area="highlights">
      <ul className="overview-highlights">
        {items.map((item) => {
          const body = (
            <>
              <span className="overview-icon">
                <Icon name={item.icon} />
              </span>
              <span className="overview-copy">
                <strong>{item.title}</strong>
                <small>{item.detail}</small>
              </span>
            </>
          );
          return (
            <li key={item.key}>
              {item.href ? (
                <Link href={item.href}>{body}</Link>
              ) : (
                <div className="overview-highlight">{body}</div>
              )}
            </li>
          );
        })}
      </ul>
    </Panel>
  );
}
