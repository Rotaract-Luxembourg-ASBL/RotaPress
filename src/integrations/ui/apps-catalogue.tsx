"use client";
import Link from "next/link";
import { useId, useState } from "react";
import {
  CollectionEmpty,
  CollectionToolbar,
  FilterTabs,
  StatusBadge,
} from "@/ui/collection";
import { Icon } from "@/ui/icon";
import { Notice, PageHeading } from "@/ui/primitives";
import { SettingsBack } from "@/ui/settings-widgets";
import {
  appActions,
  appCategories,
  apps,
  appStatusTones,
  appStatusWords,
  type AppCategory,
  type AppEntry,
  type AppStatus,
} from "./app-registry";
import { useAppSignals } from "./use-app-signals";

function AppCard({ app, status }: { app: AppEntry; status?: AppStatus }) {
  const titleId = useId();
  const action = status ? appActions[status.kind] : "Open";
  const href =
    status?.kind === "off" && app.turnOnHref ? app.turnOnHref : app.href;
  return (
    <li>
      <article className="app-card" aria-labelledby={titleId}>
        <div className="app-card-head">
          <span className="settings-link-icon" aria-hidden="true">
            <Icon name={app.icon} />
          </span>
          <div className="app-card-title">
            <h2 id={titleId}>{app.name}</h2>
            <span>{appCategories[app.category]}</span>
          </div>
          {status && (
            <StatusBadge tone={appStatusTones[status.kind]}>
              {status.text ?? appStatusWords[status.kind]}
            </StatusBadge>
          )}
        </div>
        <p>{app.summary}</p>
        <Link
          href={href}
          className={`button ${status?.kind === "not-set-up" ? "button-accent" : "button-outline"}`}
          aria-label={`${action} ${app.name}`}
        >
          {action}
        </Link>
      </article>
    </li>
  );
}

/** Settings → Apps: every connection RotaPress ships with, in one catalogue. */
export function AppsCatalogue() {
  const { allowed, ...signals } = useAppSignals();
  const [category, setCategory] = useState<AppCategory | "all">("all");
  const [query, setQuery] = useState("");
  const words = query.trim().toLowerCase();
  const inCategory = (app: AppEntry) =>
    category === "all" || app.category === category;
  const matches = (app: AppEntry) =>
    !words ||
    [app.name, app.summary, appCategories[app.category], app.keywords]
      .join(" ")
      .toLowerCase()
      .includes(words);
  const shown = apps.filter((app) => inCategory(app) && matches(app));
  const categories = (Object.keys(appCategories) as AppCategory[]).filter(
    (key) => apps.some((app) => app.category === key),
  );
  return (
    <div className="settings-section">
      <SettingsBack />
      <PageHeading
        title="Apps"
        description="Connect RotaPress with the tools your club already uses. Every app here is built into RotaPress; nothing extra is installed."
      />
      {!allowed && (
        <Notice kind="info">
          Only an owner or administrator can set up apps.
        </Notice>
      )}
      <div className="app-catalogue-tools">
        <FilterTabs
          label="App categories"
          value={category}
          onChange={setCategory}
          options={[
            { value: "all", label: "All", count: apps.filter(matches).length },
            ...categories.map((key) => ({
              value: key,
              label: appCategories[key],
              count: apps.filter((app) => app.category === key && matches(app))
                .length,
            })),
          ]}
        />
        <CollectionToolbar
          searchLabel="Search apps"
          query={query}
          onQuery={setQuery}
        />
      </div>
      <p className="muted" role="status">
        {shown.length === apps.length
          ? `Showing all ${apps.length} apps`
          : `Showing ${shown.length} of ${apps.length} apps`}
      </p>
      {shown.length ? (
        <ul className="app-catalogue" aria-label="Apps">
          {shown.map((app) => (
            <AppCard key={app.id} app={app} status={app.status(signals)} />
          ))}
        </ul>
      ) : (
        <CollectionEmpty
          icon="search"
          title="No apps match"
          description="Try another word or show all categories."
        >
          <button
            type="button"
            className="button button-outline"
            onClick={() => {
              setQuery("");
              setCategory("all");
            }}
          >
            Show all apps
          </button>
        </CollectionEmpty>
      )}
    </div>
  );
}
