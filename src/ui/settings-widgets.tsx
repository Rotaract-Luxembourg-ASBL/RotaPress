import Link from "next/link";
import { useId, type ReactNode } from "react";
import { StatusBadge } from "./collection";
import { Icon, type IconName } from "./icon";

/*
 * Shared building blocks for Settings pages: a status header, fact tiles, an
 * on/off switch, step progress and a folded explanation. Pages state what is
 * true and offer the next action; long explanations are folded away.
 */

export type SettingsTone = "success" | "warning" | "danger" | "neutral";

/** Every Settings page leads back to the Settings home. */
export function SettingsBack({
  confirmLeave,
}: {
  confirmLeave?: () => boolean;
}) {
  return (
    <Link
      href="/admin/settings"
      className="settings-back"
      onClick={(event) => {
        if (confirmLeave && !confirmLeave()) event.preventDefault();
      }}
    >
      <Icon name="back" width="16" height="16" />
      Settings
    </Link>
  );
}

const toneIcons: Record<SettingsTone, IconName> = {
  success: "check",
  warning: "alert",
  danger: "alert",
  neutral: "info",
};

/** The one thing to know about this page, and the action that follows from it. */
export function StatusHeader({
  tone,
  icon,
  working = false,
  title,
  detail,
  badge,
  badgeTone,
  live = false,
  children,
}: {
  tone: SettingsTone;
  icon?: IconName;
  working?: boolean;
  title: string;
  detail?: ReactNode;
  badge?: string;
  badgeTone?: SettingsTone;
  /** Announce changes: for a state that refreshes while a task runs. */
  live?: boolean;
  children?: ReactNode;
}) {
  return (
    <div className={`settings-status settings-status-${tone}`}>
      <span className="settings-status-icon" aria-hidden="true">
        {working ? (
          <span className="settings-spinner" />
        ) : (
          <Icon name={icon ?? toneIcons[tone]} width="24" height="24" />
        )}
      </span>
      <div className="settings-status-copy" role={live ? "status" : undefined}>
        <p className="settings-status-title">
          <strong>{title}</strong>
          {badge && <StatusBadge tone={badgeTone ?? tone}>{badge}</StatusBadge>}
        </p>
        {detail && <p className="settings-status-detail">{detail}</p>}
      </div>
      {children && <div className="settings-status-actions">{children}</div>}
    </div>
  );
}

export type Fact = {
  label: string;
  value: ReactNode;
  hint?: ReactNode;
  icon?: IconName;
};

/** Short facts side by side, in place of a list of sentences. */
export function FactTiles({ label, items }: { label: string; items: Fact[] }) {
  return (
    <dl className="settings-tiles" aria-label={label}>
      {items.map((item) => (
        <div key={item.label} className="settings-tile">
          <dt>
            {item.icon && <Icon name={item.icon} width="16" height="16" />}
            {item.label}
          </dt>
          <dd>
            <strong>{item.value}</strong>
            {item.hint && <span>{item.hint}</span>}
          </dd>
        </div>
      ))}
    </dl>
  );
}

/** An on/off setting that saves when it is switched. */
export function SwitchRow({
  label,
  description,
  checked,
  disabled,
  onChange,
}: {
  label: string;
  description?: ReactNode;
  checked: boolean;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
}) {
  const id = useId();
  return (
    <div className="settings-switch-row">
      <div>
        <label htmlFor={`${id}-input`}>{label}</label>
        {description && <p id={`${id}-help`}>{description}</p>}
      </div>
      <span className="settings-switch">
        <input
          type="checkbox"
          id={`${id}-input`}
          role="switch"
          aria-describedby={description ? `${id}-help` : undefined}
          checked={checked}
          disabled={disabled}
          onChange={(event) => onChange(event.target.checked)}
        />
        <span className="settings-switch-track" aria-hidden="true" />
        <span className="settings-switch-state" aria-hidden="true">
          {checked ? "On" : "Off"}
        </span>
      </span>
    </div>
  );
}

/** Where a running task is, as a bar and named steps. */
export function ProgressSteps({
  label,
  steps,
  current,
}: {
  label: string;
  steps: string[];
  current: number;
}) {
  // One past the last step means every step is done.
  const position = Math.min(Math.max(current, 0), steps.length);
  const done = position === steps.length;
  return (
    <div className="settings-progress">
      <div
        className="settings-progress-bar"
        role="progressbar"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={steps.length}
        aria-valuenow={position}
        aria-valuetext={
          done
            ? "All steps done"
            : `Step ${position + 1} of ${steps.length}: ${steps[position]}`
        }
      >
        <span
          style={{
            width: done
              ? "100%"
              : `${((position + 0.5) / steps.length) * 100}%`,
          }}
        />
      </div>
      <ol>
        {steps.map((step, index) => (
          <li
            key={step}
            className={
              index < position
                ? "is-done"
                : index === position
                  ? "is-current"
                  : ""
            }
            aria-current={index === position ? "step" : undefined}
          >
            <span className="settings-progress-marker" aria-hidden="true">
              {index < position ? (
                <Icon name="check" width="14" height="14" />
              ) : (
                index + 1
              )}
            </span>
            {step}
          </li>
        ))}
      </ol>
    </div>
  );
}

/** Background for those who want it, closed until asked for. */
export function Disclosure({
  summary,
  open,
  children,
}: {
  summary: string;
  /** Open from the start, for steps the person needs now. */
  open?: boolean;
  children: ReactNode;
}) {
  return (
    <details className="settings-disclosure" open={open}>
      <summary>
        <Icon name="next" width="16" height="16" />
        {summary}
      </summary>
      <div className="settings-disclosure-body">{children}</div>
    </details>
  );
}

/** A short list of reassurances or steps, each with a tick. */
export function CheckList({ items }: { items: ReactNode[] }) {
  return (
    <ul className="settings-checklist">
      {items.map((item, index) => (
        <li key={index}>
          <Icon name="check" width="16" height="16" />
          <span>{item}</span>
        </li>
      ))}
    </ul>
  );
}

/** One choice among a few, shown as cards with a sentence each. */
export function ChoiceCards<T extends string>({
  legend,
  name,
  value,
  options,
  disabled = false,
  compact = false,
  onChange,
}: {
  legend: string;
  name: string;
  value: T;
  disabled?: boolean;
  /** Short options side by side, for example four time spans. */
  compact?: boolean;
  options: {
    value: T;
    label: string;
    description: ReactNode;
    disabled?: boolean;
  }[];
  onChange: (value: T) => void;
}) {
  return (
    <fieldset
      className={`settings-choices${compact ? " settings-choices-compact" : ""}`}
      disabled={disabled}
    >
      <legend>{legend}</legend>
      {options.map((option) => (
        <label
          key={option.value}
          className={option.disabled ? "is-disabled" : undefined}
        >
          <input
            type="radio"
            name={name}
            value={option.value}
            checked={value === option.value}
            disabled={option.disabled}
            onChange={() => onChange(option.value)}
          />
          <span>
            <strong>{option.label}</strong>
            <span>{option.description}</span>
          </span>
        </label>
      ))}
    </fieldset>
  );
}
