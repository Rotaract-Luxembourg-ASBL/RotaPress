"use client";
import { confirmDiscard, mayDiscard } from "@/ui/confirm";

import Link from "next/link";
import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type RefObject,
} from "react";
import { authClient } from "@/core/auth/client";
import {
  googleAuthSaveSchema,
  type GoogleAuthSettings,
} from "@/core/auth/google_auth_schemas";
import { useCurrentUser } from "@/ui/admin-shell";
import { errorMessage, request, useResource } from "@/ui/api";
import { Loading, Notice, PageHeading } from "@/ui/primitives";
import {
  Disclosure,
  FactTiles,
  ProgressSteps,
  SettingsBack,
  StatusHeader,
} from "@/ui/settings-widgets";
import { GoogleSetupGuide } from "./google-setup-guide";
import {
  GoogleSettingsReview,
  type GoogleReview,
} from "./google-settings-review";

const endpoint = "/api/admin/integrations/google";
const returnPath = "/admin/integrations/google";

function GoogleSettingsEditor({
  initial,
  leaveRef,
}: {
  initial: GoogleAuthSettings;
  leaveRef: RefObject<() => boolean>;
}) {
  const [saved, setSaved] = useState(initial);
  const [clientId, setClientId] = useState(initial.clientId);
  const [hostedDomain, setHostedDomain] = useState(initial.hostedDomain);
  const [clientSecret, setClientSecret] = useState("");
  const [review, setReview] = useState<GoogleReview>();
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  const [problem, setProblem] = useState<string>();
  const [receipt, setReceipt] = useState<string>();
  // Saving keys always turns Google sign-in off; offer to turn it on again.
  const [offerEnable, setOfferEnable] = useState(false);
  const dirty =
    clientId !== saved.clientId ||
    clientSecret !== "" ||
    hostedDomain !== saved.hostedDomain;
  const secretRequired = !saved.hasSecret || clientId.trim() !== saved.clientId;
  const editingBlocked =
    !saved.canManage || !saved.encryptionReady || saved.staffRequiresGoogle;
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  function canLeave() {
    return !busy && mayDiscard(dirty);
  }
  // The Settings link above the heading asks before dropping entered credentials.
  useEffect(() => {
    leaveRef.current = canLeave;
    return () => {
      leaveRef.current = () => true;
    };
  });
  function accept(next: GoogleAuthSettings) {
    setSaved(next);
    setClientId(next.clientId);
    setHostedDomain(next.hostedDomain);
    setClientSecret("");
  }
  function open(action: GoogleReview) {
    setProblem(undefined);
    setReceipt(undefined);
    setReview(action);
  }
  function reviewCredentials(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || editingBlocked) return;
    const result = googleAuthSaveSchema.safeParse({
      expectedVersion: saved.version,
      clientId,
      hostedDomain,
      ...(clientSecret ? { clientSecret } : {}),
    });
    if (!result.success) {
      setProblem(result.error.issues.map((issue) => issue.message).join(" "));
      return;
    }
    open("save");
  }
  async function reload() {
    if (
      inFlight.current ||
      (dirty &&
        !(await confirmDiscard(
          "Reload and lose your changes?",
          "What you entered is replaced by the saved version.",
          "Reload",
        )))
    )
      return;
    inFlight.current = true;
    setBusy(true);
    setProblem(undefined);
    try {
      accept(await request<GoogleAuthSettings>(endpoint));
      setReview(undefined);
      setReceipt("Reloaded.");
    } catch (cause) {
      setProblem(`${errorMessage(cause)} Your entered values are preserved.`);
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }
  async function confirm() {
    if (!review || inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setProblem(undefined);
    try {
      const operation =
        review === "save" || review === "disconnect" ? review : "setEnabled";
      const next = await request<GoogleAuthSettings>(endpoint, {
        method: "POST",
        body: JSON.stringify({
          operation,
          values: {
            expectedVersion: saved.version,
            ...(review === "save"
              ? {
                  clientId: clientId.trim(),
                  hostedDomain,
                  ...(clientSecret ? { clientSecret } : {}),
                }
              : {
                  confirmed: true,
                  ...(operation === "setEnabled"
                    ? { enabled: review === "enable" }
                    : {}),
                }),
          },
        }),
      });
      accept(next);
      const message =
        review === "save"
          ? "Keys saved. Google sign-in is still off: turn it on in step 4, then check it in step 5."
          : review === "enable"
            ? "Google sign-in is on. Check it works in step 5."
            : review === "disable"
              ? "Google sign-in is off. The saved keys are kept."
              : "Google keys removed. Google sign-in is off.";
      setReceipt(`${message} Previous Google sessions must sign in again.`);
      setOfferEnable(review === "save");
      setReview(undefined);
    } catch (cause) {
      setProblem(
        `${errorMessage(cause)} Your entered values are preserved. Reload settings if another owner changed the connection.`,
      );
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }
  async function verify() {
    if (inFlight.current || !saved.enabled || dirty) return;
    inFlight.current = true;
    setBusy(true);
    setProblem(undefined);
    try {
      const result = await authClient.signIn.social({
        provider: "google",
        callbackURL: returnPath,
      });
      if (result.error)
        throw new Error(
          "Google sign-in could not start. Reload this page and try again.",
        );
    } catch (cause) {
      setProblem(errorMessage(cause));
      inFlight.current = false;
      setBusy(false);
    }
  }

  return (
    <div
      className="form-stack integration-settings google-settings"
      aria-busy={busy}
    >
      <div className="button-row">
        <button
          type="button"
          className="button button-outline"
          disabled={busy}
          onClick={() => void reload()}
        >
          Reload this page
        </button>
      </div>
      {receipt && (
        <Notice kind="success">
          {receipt}{" "}
          {offerEnable && saved.configured && !saved.enabled && (
            <button
              type="button"
              className="inline-button"
              disabled={busy || !saved.canManage}
              onClick={() => open("enable")}
            >
              Turn on Google sign-in now
            </button>
          )}
        </Notice>
      )}
      {problem && !review && (
        <Notice>
          {problem}{" "}
          <Link
            href={`/sign-in?next=${returnPath}`}
            onClick={(event) => {
              if (!canLeave()) event.preventDefault();
            }}
          >
            Sign in again
          </Link>
        </Notice>
      )}
      <section
        className="panel form-stack"
        aria-label="Saved Google connection"
      >
        <StatusHeader
          tone={saved.enabled && saved.verifiedAt ? "success" : "neutral"}
          icon={saved.enabled ? undefined : "user"}
          title={
            saved.enabled
              ? "Google sign-in is on"
              : saved.configured
                ? "Google sign-in is saved but turned off"
                : "Google sign-in is not set up"
          }
          detail={
            saved.enabled
              ? saved.verifiedAt
                ? "People can sign in with their Google account."
                : "Sign in with Google once (step 5) to check that it works."
              : saved.configured
                ? "Turn it on in step 4 when you are ready."
                : "Follow the five steps below. You need access to your club's Google Cloud account."
          }
          badge={
            saved.enabled
              ? "On"
              : saved.configured
                ? "Saved, off"
                : "Not set up"
          }
        />
        <ProgressSteps
          label="Google sign-in setup"
          steps={[
            "Create in Google",
            "Add your web address",
            "Copy the keys",
            "Turn on",
            "Check it works",
          ]}
          current={
            !saved.configured
              ? 0
              : !saved.enabled
                ? 3
                : saved.verifiedAt
                  ? 5
                  : 4
          }
        />
        <FactTiles
          label="Google sign-in details"
          items={[
            {
              label: "Secret key from Google",
              value: saved.hasSecret ? "Saved" : "Not saved",
              hint: saved.hasSecret
                ? "Stored encrypted and never shown."
                : undefined,
              icon: "key",
            },
            {
              label: "Who can sign in",
              value: saved.hostedDomain
                ? `Only ${saved.hostedDomain} accounts`
                : "Any Google account",
              hint: saved.hostedDomain
                ? "Change this under step 3."
                : undefined,
              icon: "members",
            },
            {
              label: "Checked with a real sign-in",
              value: saved.verifiedAt
                ? new Date(saved.verifiedAt).toLocaleString()
                : "Not checked yet",
              icon: "clock",
            },
          ]}
        />
        {!saved.canManage && (
          <Notice kind="info">
            Only the club&apos;s owner can change Google sign-in. You can see
            how it is set up here.
          </Notice>
        )}
        {saved.staffRequiresGoogle && (
          <Notice kind="info">
            Everyone must sign in with Google at the moment. Choose another
            sign-in method in{" "}
            <Link
              href="/admin/settings?tab=security"
              onClick={(event) => {
                if (!canLeave()) event.preventDefault();
              }}
            >
              Sign-in options
            </Link>{" "}
            before changing, turning off or removing Google sign-in.
          </Notice>
        )}
      </section>
      <GoogleSetupGuide settings={saved} />
      <section className="panel form-stack" aria-labelledby="google-keys-title">
        <div>
          <h2 id="google-keys-title">3. Copy the two keys from Google</h2>
          <p>
            Google shows a client ID and a client secret for what you created in
            step 1. Paste both here.
          </p>
        </div>
        {!saved.encryptionReady && (
          <Notice kind="info">
            The keys cannot be saved yet. Whoever installed RotaPress needs to
            finish its setup first.
          </Notice>
        )}
        <form className="form-stack" onSubmit={reviewCredentials}>
          <fieldset
            className="form-stack forms-fieldset"
            disabled={busy || editingBlocked}
          >
            <label className="field">
              Google client ID
              <input
                autoComplete="off"
                value={clientId}
                maxLength={300}
                required
                spellCheck={false}
                placeholder="Your client ID ending in .apps.googleusercontent.com"
                onChange={(event) => {
                  setClientId(event.target.value);
                  setReceipt(undefined);
                }}
              />
            </label>
            <label className="field">
              {saved.hasSecret ? "New client secret" : "Google client secret"}
              <input
                type="password"
                autoComplete="new-password"
                value={clientSecret}
                minLength={16}
                maxLength={512}
                required={secretRequired}
                onChange={(event) => {
                  setClientSecret(event.target.value);
                  setReceipt(undefined);
                }}
              />
            </label>
            <p className="field-help">
              {secretRequired
                ? "The secret is needed with this client ID."
                : "Leave the secret empty to keep the saved one. A new client ID needs a new secret."}
            </p>
            <Disclosure summary="Only allow accounts from your organisation (optional)">
              <label>
                Managed Google domain (optional)
                <input
                  value={hostedDomain}
                  maxLength={253}
                  placeholder="rotaract.lu"
                  autoCapitalize="none"
                  spellCheck={false}
                  onChange={(event) => setHostedDomain(event.target.value)}
                />
              </label>
              <p>
                Leave empty to accept any Google account, including Gmail. With
                a domain, only Google Workspace accounts of that organisation
                can sign in. New staff still need the owner&apos;s approval.
              </p>
            </Disclosure>
            <div>
              <button className="button button-accent" disabled={!dirty}>
                Save Google keys
              </button>
            </div>
          </fieldset>
        </form>
        <p className="field-help">
          Saving signs out everyone who signed in with Google; they sign in
          again.
        </p>
      </section>
      <section
        className="panel form-stack"
        aria-labelledby="google-turn-on-title"
      >
        <div>
          <h2 id="google-turn-on-title">4. Turn on Google sign-in</h2>
          <p>
            The Google button appears on your sign-in pages. Membership still
            needs approval as before.
          </p>
        </div>
        {!saved.configured && (
          <p className="field-help">Save the Google keys first (step 3).</p>
        )}
        {dirty && (
          <p className="field-help">
            Save the keys you entered, or reload this page, before turning
            Google sign-in on or off.
          </p>
        )}
        <div>
          <button
            type="button"
            className="button button-outline"
            disabled={
              busy ||
              dirty ||
              !saved.canManage ||
              !saved.configured ||
              !saved.hasSecret ||
              (saved.enabled && saved.staffRequiresGoogle)
            }
            onClick={() => open(saved.enabled ? "disable" : "enable")}
          >
            {saved.enabled
              ? "Turn off Google sign-in"
              : "Turn on Google sign-in"}
          </button>
        </div>
        <Disclosure summary="Remove Google sign-in">
          <p>
            Removes the saved keys from RotaPress and stops Google sign-in.
            Nothing is deleted in your Google account.
          </p>
          <button
            type="button"
            className="button button-outline"
            disabled={
              busy ||
              dirty ||
              !saved.canManage ||
              !saved.configured ||
              saved.staffRequiresGoogle
            }
            onClick={() => open("disconnect")}
          >
            Remove Google keys
          </button>
        </Disclosure>
      </section>
      <section
        className="panel form-stack"
        aria-labelledby="google-check-title"
      >
        <div>
          <h2 id="google-check-title">5. Check it works</h2>
          <p>
            Sign in with your own Google account once. When you come back, this
            page shows the time of the check.
          </p>
        </div>
        <div>
          <button
            type="button"
            className="button button-accent"
            disabled={busy || dirty || !saved.enabled}
            onClick={() => void verify()}
          >
            Sign in with Google to check
          </button>
        </div>
      </section>
      {review && (
        <GoogleSettingsReview
          key={review}
          action={review}
          enabled={saved.enabled}
          busy={busy}
          error={problem}
          onClose={() => setReview(undefined)}
          onConfirm={() => void confirm()}
          onReload={() => void reload()}
        />
      )}
    </div>
  );
}

export function GoogleSettings() {
  const { capabilities } = useCurrentUser();
  const allowed = capabilities.includes("integrations.manage");
  const { data, error, refresh } = useResource<GoogleAuthSettings>(
    allowed ? endpoint : null,
  );
  const leaveRef = useRef<() => boolean>(() => true);
  return (
    <div className="settings-section">
      <SettingsBack confirmLeave={() => leaveRef.current()} />
      <PageHeading
        title="Google sign-in"
        description="Let people sign in with their Google account instead of an email code."
      />
      {!allowed ? (
        <Notice>
          Only an owner or administrator can open this page. Changing Google
          sign-in is for the club&apos;s owner.
        </Notice>
      ) : error ? (
        <Notice>
          {error}{" "}
          <button className="inline-button" onClick={refresh}>
            Reload settings
          </button>
        </Notice>
      ) : !data ? (
        <Loading />
      ) : (
        <GoogleSettingsEditor initial={data} leaveRef={leaveRef} />
      )}
    </div>
  );
}
