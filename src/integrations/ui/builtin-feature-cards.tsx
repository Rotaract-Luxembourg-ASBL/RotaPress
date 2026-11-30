"use client";
import Link from "next/link";
import { useId, useState } from "react";
import {
  featureCatalogue,
  type FeatureKey,
  type FeatureState,
} from "@/core/features/feature_catalogue";
import { request, errorMessage, useResource } from "@/ui/api";
import { StatusBadge } from "@/ui/collection";
import { Dialog } from "@/ui/dialog";
import { Icon, type IconName } from "@/ui/icon";
import { Loading, Notice } from "@/ui/primitives";

const icons: Record<FeatureKey, IconName> = {
  events: "ticket",
  forms: "forms",
  calendar: "calendar",
  projects: "image",
};

function FeatureRow({
  state,
  refresh,
}: {
  state: FeatureState;
  refresh: () => void;
}) {
  const feature = featureCatalogue[state.key];
  const titleId = useId();
  const [review, setReview] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const action = `Turn ${state.enabled ? "off" : "on"} ${feature.name}`;
  return (
    <article className="feature-row" aria-labelledby={titleId}>
      <span className="settings-link-icon" aria-hidden="true">
        <Icon name={icons[state.key]} />
      </span>
      <div className="feature-row-copy">
        <h2 id={titleId}>{feature.name}</h2>
        <p>
          {state.enabled
            ? feature.description
            : `${feature.description} Turned off; your saved content is kept.`}
        </p>
      </div>
      <StatusBadge tone={state.enabled ? "success" : "neutral"}>
        {state.enabled ? "On" : "Off"}
      </StatusBadge>
      <div className="feature-row-actions">
        {state.enabled && (
          <Link
            href={feature.href}
            className="button button-outline"
            aria-label={`Open ${feature.name}`}
          >
            Open
          </Link>
        )}
        <button
          className={`button ${state.enabled ? "button-outline" : "button-accent"}`}
          aria-label={action}
          onClick={() => {
            setReview(true);
            setConfirmed(false);
            setError(undefined);
          }}
        >
          {state.enabled ? "Turn off" : "Turn on"}
        </button>
      </div>
      {review && (
        <Dialog
          title={`${action}?`}
          onClose={() => setReview(false)}
          canClose={() => !busy}
        >
          <div className="form-stack">
            <p>
              {state.enabled ? feature.disableImpact : feature.enableImpact}
            </p>
            <p>
              This applies to the whole club. Your content, permissions and
              settings are kept. Notifications and scheduled event work that
              were waiting are not sent later; review them after turning the
              feature on again.
            </p>
            {error && (
              <Notice>
                {error}{" "}
                <button
                  className="inline-button"
                  disabled={busy}
                  onClick={() => {
                    setReview(false);
                    refresh();
                  }}
                >
                  Reload features
                </button>
              </Notice>
            )}
            <label className="forms-check">
              <input
                type="checkbox"
                checked={confirmed}
                disabled={busy}
                onChange={(event) => setConfirmed(event.target.checked)}
              />
              I understand this changes {feature.name} for the whole club.
            </label>
            <button
              className="button button-accent"
              disabled={busy || !confirmed}
              onClick={async () => {
                setBusy(true);
                setError(undefined);
                try {
                  await request("/api/admin/integrations/features", {
                    method: "POST",
                    body: JSON.stringify({
                      key: state.key,
                      enabled: !state.enabled,
                      expectedVersion: state.version,
                      confirmed: true,
                    }),
                  });
                  setReview(false);
                  refresh();
                  window.dispatchEvent(new Event("club-features-updated"));
                } catch (cause) {
                  setError(errorMessage(cause));
                } finally {
                  setBusy(false);
                }
              }}
            >
              {busy ? "Saving…" : action}
            </button>
          </div>
        </Dialog>
      )}
    </article>
  );
}

export function BuiltinFeatureCards() {
  const { data, error, refresh } = useResource<{ features: FeatureState[] }>(
    "/api/admin/integrations/features",
  );
  if (error)
    return (
      <Notice>
        {error}{" "}
        <button className="inline-button" onClick={refresh}>
          Try again
        </button>
      </Notice>
    );
  if (!data) return <Loading />;
  return (
    <div className="feature-list">
      {data.features.map((state) => (
        <FeatureRow
          key={`${state.key}-${state.version}`}
          state={state}
          refresh={refresh}
        />
      ))}
    </div>
  );
}
