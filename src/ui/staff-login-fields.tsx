"use client";

import type { StaffLogin } from "@/core/organization/club_profile";
import { GoogleSignInButton } from "./google-sign-in-button";
import { ChoiceCards } from "./settings-widgets";

export function StaffLoginFields({
  value,
  onChange,
}: {
  value: StaffLogin;
  onChange: (value: StaffLogin) => void;
}) {
  return (
    <div className="form-stack">
      <h2>Sign-in page with Google</h2>
      <p className="field-help">
        The button appears wherever people can sign in with Google. The
        welcome text is shown when Google only is chosen.
      </p>
      <label>
        Sign-in label
        <input
          value={value.subtitle}
          maxLength={120}
          onChange={(event) =>
            onChange({ ...value, subtitle: event.target.value })
          }
        />
      </label>
      <label>
        Welcome heading
        <input
          value={value.title}
          required
          maxLength={120}
          onChange={(event) =>
            onChange({ ...value, title: event.target.value })
          }
        />
      </label>
      <label>
        Welcome message
        <textarea
          value={value.description}
          maxLength={500}
          rows={3}
          placeholder="Leave blank for the club’s default message."
          onChange={(event) =>
            onChange({ ...value, description: event.target.value })
          }
        />
      </label>
      <ChoiceCards
        legend="Google button color"
        name="google-button-color"
        value={value.buttonTheme}
        onChange={(buttonTheme) => onChange({ ...value, buttonTheme })}
        options={[
          { value: "light", label: "Light", description: "White button." },
          { value: "dark", label: "Dark", description: "Dark button." },
          {
            value: "neutral",
            label: "Neutral",
            description: "Grey button.",
          },
        ]}
      />
      <ChoiceCards
        legend="Google button shape"
        name="google-button-shape"
        value={value.buttonShape}
        onChange={(buttonShape) => onChange({ ...value, buttonShape })}
        options={[
          {
            value: "rounded",
            label: "Rounded",
            description: "Slightly rounded corners.",
          },
          { value: "pill", label: "Pill", description: "Fully rounded ends." },
          { value: "square", label: "Square", description: "Square corners." },
        ]}
      />
      <div className="staff-login-preview" aria-label="Google button preview">
        <GoogleSignInButton
          theme={value.buttonTheme}
          shape={value.buttonShape}
          onClick={() => {}}
        />
        <p className="field-help">
          Appearance preview. This button does not start sign-in.
        </p>
      </div>
    </div>
  );
}
