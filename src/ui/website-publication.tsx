"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { CmsLocale } from "@/features/cms/cms_schemas";
import type { WebsiteWorkspace } from "@/features/cms/website_setup_schemas";
import type {
  WebsitePublicationReview,
  WebsitePublicationScope,
} from "@/features/cms/website_publication";
import { Dialog, DialogActions } from "./dialog";
import { Loading, Notice } from "./primitives";
import { errorMessage, request } from "./api";
import {
  WebsitePublicationDetails,
  WebsitePublicationItems,
  fileKey,
  formKey,
  publicationChoices,
  publicationDefaults,
  publicationHeld,
} from "./website-publication-dependencies";

export { websitePublicationItems } from "@/features/cms/website_publication";

function summary(review: WebsitePublicationReview) {
  if (review.scope === "menu") return "Menu links only";
  const pages = review.pages.filter((item) => item.kind === "page").length;
  return [
    `${pages} page${pages === 1 ? "" : "s"}`,
    "menu",
    ...(["header", "footer"] as const).filter((kind) =>
      review.pages.some((item) => item.kind === kind),
    ),
    "design",
  ].join(" · ");
}

/**
 * "Publish website?": what goes live, the forms and private files that go with
 * it (ticked unless the owner unticks them), and the buttons. The server still
 * checks every saved version and publishes nothing that is not ticked here.
 */
export function WebsitePublication({
  workspace,
  locale,
  initialScope = "website",
  onClose,
  onPublished,
}: {
  workspace: WebsiteWorkspace;
  locale: CmsLocale;
  initialScope?: WebsitePublicationScope;
  onClose: () => void;
  onPublished: (scope: WebsitePublicationScope) => void;
}) {
  const [scope, setScope] = useState(initialScope);
  const [review, setReview] = useState<WebsitePublicationReview>();
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set());
  const [changed, setChanged] = useState<ReadonlySet<string>>(new Set());
  const [checking, setChecking] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  // While checking again: the saved versions on screen and what was ticked.
  const shown = useRef<{
    choices: Map<string, string>;
    chosen: ReadonlySet<string>;
  }>(undefined);
  const recheck = useCallback(() => {
    setReview(undefined);
    setChecking(true);
    setRetry((value) => value + 1);
  }, []);
  useEffect(() => {
    let active = true;
    request<WebsitePublicationReview>(
      `/api/admin/cms/website/review?locale=${locale}&scope=${scope}`,
    )
      .then((result) => {
        if (!active) return;
        const before = shown.current;
        shown.current = undefined;
        const choices = publicationChoices(result);
        // A tick never carries over to a saved version that was not shown.
        const same = (key: string) =>
          before?.choices.get(key) === choices.get(key);
        setChanged(
          new Set(
            before
              ? [...choices.keys()].filter(
                  (key) => before.choices.has(key) && !same(key),
                )
              : [],
          ),
        );
        setChosen(
          new Set(
            before
              ? [...before.chosen].filter(same)
              : publicationDefaults(result),
          ),
        );
        setReview(result);
      })
      .catch((cause: unknown) => {
        if (active) setError(errorMessage(cause));
      })
      .finally(() => {
        if (active) setChecking(false);
      });
    return () => {
      active = false;
    };
  }, [locale, scope, retry]);
  const choices = useMemo(
    () => (review ? publicationChoices(review) : new Map<string, string>()),
    [review],
  );
  const included = (key: string) => choices.has(key) && chosen.has(key);
  const again = () => {
    shown.current = { choices, chosen };
    setError("");
    recheck();
  };
  const blocked =
    !review || review.problems.length > 0 || publicationHeld(review, included);
  function choose(next: WebsitePublicationScope) {
    shown.current = undefined;
    setScope(next);
    setError("");
    recheck();
  }
  async function publish() {
    if (busy || checking || blocked || !review) return;
    setBusy(true);
    setError("");
    try {
      await request("/api/admin/cms/website/publish", {
        method: "POST",
        body: JSON.stringify({
          locale,
          scope,
          expectedVersion: review.version,
          confirmed: true,
          pages: review.pages.map(({ id, expectedRevisionId }) => ({
            id,
            expectedRevisionId,
          })),
          forms: review.forms
            .filter((form) => included(formKey(form.id)))
            .map((form) => ({
              id: form.id,
              expectedRevision: form.expectedRevision,
              confirmed: true,
            })),
          assets: review.images
            .filter((image) => image.id && included(fileKey(image.id)))
            .map((image) => ({
              id: image.id,
              expectedRevision: image.expectedRevision,
              confirmed: true,
            })),
        }),
      });
      onPublished(scope);
      onClose();
    } catch (cause) {
      // Check again; anything saved since then has to be ticked again.
      const message = errorMessage(cause);
      again();
      setError(message);
    } finally {
      setBusy(false);
    }
  }
  const menu = scope === "menu";
  return (
    <Dialog
      title={menu ? "Publish menu?" : "Publish website?"}
      onClose={onClose}
      canClose={() => !busy}
      actions={
        <DialogActions
          aside={
            (menu || workspace.site.published) && (
              <button
                type="button"
                className="dialog-quiet"
                disabled={busy || checking}
                onClick={() => choose(menu ? "website" : "menu")}
              >
                {menu ? "Publish the whole website" : "Publish the menu only"}
              </button>
            )
          }
        >
          <a
            className="button button-outline"
            href={`/admin/website/preview?locale=${locale}`}
            target="_blank"
            rel="noreferrer"
          >
            Preview
          </a>
          <button
            type="button"
            className="button button-outline"
            disabled={busy}
            onClick={onClose}
          >
            Cancel
          </button>
          <button
            type="button"
            className="button button-accent"
            disabled={busy || checking || blocked}
            onClick={() => void publish()}
          >
            {busy ? "Publishing…" : "Publish"}
          </button>
        </DialogActions>
      }
    >
      <div className="website-publication">
        {error && (
          <Notice>
            {error}{" "}
            <button
              type="button"
              className="inline-button"
              onClick={again}
              disabled={busy || checking}
            >
              Check again
            </button>
          </Notice>
        )}
        {checking ? (
          <Loading />
        ) : (
          review && (
            <>
              <p className="publication-summary">{summary(review)}</p>
              {review.problems.map((problem, index) => (
                <Notice key={index}>
                  {problem.message}
                  {problem.href && (
                    <>
                      {" "}
                      <a
                        href={problem.href}
                        target="_blank"
                        rel="noreferrer"
                        className="text-link"
                      >
                        Open it
                      </a>
                    </>
                  )}
                </Notice>
              ))}
              <WebsitePublicationItems
                review={review}
                included={included}
                changed={(key) => changed.has(key)}
                busy={busy}
                onToggle={(key, checked) =>
                  setChosen((current) => {
                    const next = new Set(current);
                    if (checked) next.add(key);
                    else next.delete(key);
                    return next;
                  })
                }
              />
              <p className="dialog-line">
                {menu
                  ? "Only the menu changes. Your other drafts stay private."
                  : "Visitors see it straight away."}
              </p>
              <WebsitePublicationDetails review={review} locale={locale} />
            </>
          )
        )}
      </div>
    </Dialog>
  );
}
