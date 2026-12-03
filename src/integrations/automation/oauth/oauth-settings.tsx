"use client";
import { useState, type FormEvent } from "react";
import Link from "next/link";
import { errorMessage, request } from "@/ui/api";
import { Notice } from "@/ui/primitives";
import { type AutomationScope } from "../scopes";
import { ScopePicker } from "../ui/scope-picker";
import { ReferenceOrigins, referenceEntries } from "../ui/reference-origins";
import {
  defaultOAuthSetup,
  type OAuthPlatform,
  type OAuthSetup,
} from "./client-presets";
import { OAuthSetupFields } from "./oauth-setup-fields";
import {
  OAuthIssuedDetails,
  type IssuedOAuthClient,
} from "./oauth-issued-details";

const endpoint = "/api/admin/integrations/automation/oauth";
export function OAuthSettings({ onManage }: { onManage: () => void }) {
  const [platform, setPlatform] = useState<OAuthPlatform>("chatgpt");
  const [setups, setSetups] = useState<Record<OAuthPlatform, OAuthSetup>>(
    () => ({
      chatgpt: defaultOAuthSetup("chatgpt"),
      claude: defaultOAuthSetup("claude"),
      custom: defaultOAuthSetup("custom"),
    }),
  );
  const setup = setups[platform];
  const [origins, setOrigins] = useState("");
  const [scopes, setScopes] = useState<AutomationScope[]>(["website:read"]);
  const [issued, setIssued] = useState<IssuedOAuthClient>();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();
  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || issued) return;
    setBusy(true);
    setProblem(undefined);
    try {
      setIssued(
        await request<IssuedOAuthClient>(endpoint, {
          method: "POST",
          body: JSON.stringify({
            name: setup.name,
            redirectUris: setup.redirects.split(/\s+/).filter(Boolean),
            authentication: setup.authentication,
            scopes,
            sourceOrigins: scopes.includes("sources:read")
              ? referenceEntries(origins)
              : [],
          }),
        }),
      );
    } catch (cause) {
      setProblem(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section
      className="panel oauth-settings"
      aria-labelledby="oauth-settings-title"
    >
      <h2 id="oauth-settings-title">Create a client ID</h2>
      <p>
        For an app that asks for a client ID before it can connect. The app can
        never be given more than you allow here.
      </p>
      <p className="small muted">
        Creating one needs a recent sign-in.{" "}
        <Link href="/sign-in?reauth=1&next=/admin/integrations/mcp">
          Sign in again
        </Link>
      </p>
      {problem && <Notice>{problem}</Notice>}
      <form className="automation-form" onSubmit={create} hidden={!!issued}>
        <OAuthSetupFields
          platform={platform}
          onPlatformChange={setPlatform}
          value={setup}
          onChange={(value) =>
            setSetups((previous) => ({ ...previous, [platform]: value }))
          }
          disabled={busy}
        />
        <ScopePicker
          legend="OAuth allowed actions"
          value={scopes}
          onChange={setScopes}
          disabled={busy}
        />
        {scopes.includes("sources:read") && (
          <ReferenceOrigins
            value={origins}
            onChange={setOrigins}
            disabled={busy}
          />
        )}
        <button
          className="button button-accent"
          disabled={busy || !!issued || !scopes.length}
        >
          {busy ? "Working…" : "Create client ID"}
        </button>
      </form>
      {issued && (
        <OAuthIssuedDetails
          issued={issued}
          platform={platform}
          onDone={() => setIssued(undefined)}
        />
      )}
      <p>
        <button className="inline-button" onClick={onManage}>
          See connected apps →
        </button>
      </p>
    </section>
  );
}
