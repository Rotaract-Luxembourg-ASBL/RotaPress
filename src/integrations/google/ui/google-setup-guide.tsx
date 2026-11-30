"use client";

import { useState } from "react";
import type { GoogleAuthSettings } from "@/core/auth/google_auth_schemas";
import { Notice } from "@/ui/primitives";

export function GoogleSetupGuide({
  settings,
}: {
  settings: GoogleAuthSettings;
}) {
  const [copyMessage, setCopyMessage] = useState("");
  async function copyCallback() {
    try {
      await navigator.clipboard.writeText(settings.callbackUrl);
      setCopyMessage("Copied.");
    } catch {
      setCopyMessage("Select the address in the field above and copy it.");
    }
  }
  return (
    <section
      className="panel form-stack google-setup-guide"
      aria-label="Set up in Google"
    >
      <div>
        <h2>1. Create the sign-in in Google</h2>
        <p>
          In your club&apos;s Google Cloud account, create an OAuth client of
          the type Web application.
        </p>
        <a
          href="https://console.cloud.google.com/apis/credentials"
          target="_blank"
          rel="noreferrer"
          className="button button-outline"
        >
          Open Google Cloud
        </a>
      </div>
      <div>
        <h2>2. Add your web address in Google</h2>
        <p>
          Paste the second address below into Google, in the field Authorized
          redirect URIs, exactly as shown.
        </p>
      </div>
      <label className="field">
        Your website
        <input
          readOnly
          value={settings.origin}
          onFocus={(event) => event.target.select()}
        />
      </label>
      <label className="field">
        Authorized redirect URI
        <input
          readOnly
          value={settings.callbackUrl}
          onFocus={(event) => event.target.select()}
        />
      </label>
      <div>
        <button
          type="button"
          className="button button-outline"
          onClick={() => void copyCallback()}
        >
          Copy the address for Google
        </button>
      </div>
      {copyMessage && <Notice kind="info">{copyMessage}</Notice>}
    </section>
  );
}
