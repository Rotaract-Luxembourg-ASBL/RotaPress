"use client";
import { confirmDialog } from "@/ui/confirm";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
} from "react";
import { useRouter } from "next/navigation";
import type { Data } from "@puckeditor/core";
import { isSitePart, type CmsDetail } from "../cms_schemas";
import type { PuckBlocks } from "./puck-config";
import { ApiError, request, errorMessage } from "@/ui/api";
import { useEditorHistory } from "./use-editor-history";
import { useEditorCheckpoint } from "./use-editor-checkpoint";
import { observeEditorDocuments } from "./editor-documents";

export type DocumentOperation = "unpublish" | "archive" | "restore";

export function useEditorDocument(initial: CmsDetail) {
  const router = useRouter();
  const [detail, setDetail] = useState(initial);
  // Job status may change while editing; never overwrite unsaved metadata or blocks.
  const reflectPublication = useCallback(
    (publishedRevisionId: string | null) => {
      setDetail((current) =>
        current.publishedRevisionId === publishedRevisionId
          ? current
          : { ...current, publishedRevisionId },
      );
    },
    [],
  );
  const readOnly = detail.archived;
  const [metadata, setMetadata] = useState(initial.draft);
  const [data, setData] = useState<Data<PuckBlocks>>({
    root: { props: {} },
    content: initial.draft.data.content,
  });
  const [editorKey, setEditorKey] = useState(0);
  const [busy, setBusy] = useState(false);
  // What a busy editor is doing, so the status never says "Saving" for other work.
  const [activity, setActivity] = useState<"saving" | "publishing" | null>(
    null,
  );
  const inFlight = useRef(false);
  const history = useEditorHistory();
  const resetHistory = history.reset;
  const [error, setError] = useState<string>();
  const [message, setMessage] = useState<string>();
  const [conflicted, setConflicted] = useState(false);
  const dirty =
    metadata.title !== detail.draft.title ||
    metadata.slug !== detail.draft.slug ||
    metadata.description !== detail.draft.description ||
    metadata.socialImageId !== detail.draft.socialImageId ||
    JSON.stringify(metadata.data.root) !==
      JSON.stringify(detail.draft.data.root) ||
    JSON.stringify(data.content) !== JSON.stringify(detail.draft.data.content);
  const base = `/api/admin/cms/content/${detail.id}`;
  const checkpoint = useEditorCheckpoint({
    base,
    locale: detail.locale,
    enabled: !busy && !readOnly,
    dirty,
    payload: {
      locale: detail.locale,
      expectedRevisionId: detail.draft.id,
      title: metadata.title,
      slug: metadata.slug,
      description: metadata.description,
      socialImageId: metadata.socialImageId,
      data: { root: metadata.data.root, content: data.content },
    },
  });

  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  const apply = useCallback(
    (next: CmsDetail, resetCanvas: boolean) => {
      setDetail(next);
      setMetadata(next.draft);
      setData({ root: { props: {} }, content: next.draft.data.content });
      if (resetCanvas) {
        resetHistory();
        setEditorKey((key) => key + 1);
      }
    },
    [resetHistory],
  );

  /** Saves the open content as the draft. Throws; the caller reports the error. */
  const saveDraft = useCallback(async () => {
    await checkpoint.settle();
    const next = await request<CmsDetail>(`${base}/save`, {
      method: "POST",
      body: JSON.stringify({
        locale: detail.locale,
        expectedRevisionId: detail.draft.id,
        title: metadata.title,
        slug: metadata.slug,
        description: metadata.description,
        socialImageId: metadata.socialImageId,
        data: { root: metadata.data.root, content: data.content },
      }),
    });
    // Preserve selection and undo history unless server normalization changed the blocks.
    apply(
      next,
      JSON.stringify(next.draft.data.content) !== JSON.stringify(data.content),
    );
    setConflicted(false);
    let recoveryCleared = true;
    try {
      await checkpoint.discard();
    } catch {
      recoveryCleared = false;
    }
    return { next, recoveryCleared };
  }, [
    apply,
    base,
    data.content,
    detail.draft.id,
    detail.locale,
    metadata,
    checkpoint,
  ]);

  const save = useCallback(async () => {
    if (inFlight.current || readOnly) return;
    inFlight.current = true;
    setActivity("saving");
    setBusy(true);
    setError(undefined);
    setMessage(undefined);
    try {
      const { recoveryCleared } = await saveDraft();
      setMessage(
        recoveryCleared
          ? "Draft saved. Your public page has not changed."
          : "Draft saved. Your earlier recovery copy could not be cleared; review it when reopening this page.",
      );
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 409)
        setConflicted(true);
      setError(`${errorMessage(cause)} Your entered content is still here.`);
    } finally {
      inFlight.current = false;
      setActivity(null);
      setBusy(false);
    }
  }, [readOnly, saveDraft]);

  /**
   * Publish or Update in one step: open changes are saved as the draft first,
   * then that exact saved draft is published. The server applies every
   * publication rule to the saved version, as before.
   */
  const publish = useCallback(async () => {
    if (inFlight.current || readOnly) return;
    inFlight.current = true;
    setActivity("publishing");
    setBusy(true);
    setError(undefined);
    setMessage(undefined);
    let revisionId = detail.draft.id;
    let saved = false;
    try {
      if (dirty) {
        revisionId = (await saveDraft()).next.draft.id;
        saved = true;
      }
      const next = await request<CmsDetail>(`${base}/publish`, {
        method: "POST",
        body: JSON.stringify({
          locale: detail.locale,
          expectedRevisionId: revisionId,
        }),
      });
      apply(next, false);
      setMessage("Published. Visitors now see this version.");
    } catch (cause) {
      const rejected = cause instanceof ApiError && cause.status === 409;
      if (dirty && !saved) {
        if (rejected) setConflicted(true);
        setError(`${errorMessage(cause)} Your entered content is still here.`);
      } else {
        // A rejected publish is either a newer saved draft or a publication
        // rule. Only the first is settled by comparing with the latest draft,
        // so ask the server which draft is current before offering that.
        let newerDraft = false;
        if (rejected)
          try {
            const latest = await request<CmsDetail>(
              `${base}?locale=${detail.locale}`,
            );
            newerDraft = latest.draft.id !== revisionId;
          } catch {
            // The original rejection below is still the useful message.
          }
        if (newerDraft) setConflicted(true);
        setError(
          newerDraft
            ? "Someone saved a newer draft of this page, so nothing was published. Compare it with yours, then publish again."
            : saved
              ? `${errorMessage(cause)} Your changes are saved as a draft; the public page has not changed.`
              : errorMessage(cause),
        );
      }
    } finally {
      inFlight.current = false;
      setActivity(null);
      setBusy(false);
    }
  }, [apply, base, detail.draft.id, detail.locale, dirty, readOnly, saveDraft]);

  useEffect(() => {
    const shortcut = (event: KeyboardEvent) => {
      const key = event.key.toLowerCase();
      if (
        (event.ctrlKey || event.metaKey) &&
        (key === "z" || key === "y") &&
        (inFlight.current || readOnly)
      ) {
        event.preventDefault();
        event.stopImmediatePropagation();
        return;
      }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") {
        event.preventDefault();
        if (!document.querySelector("dialog[open]")) void save();
      }
    };
    return observeEditorDocuments((surface) => {
      surface.addEventListener("keydown", shortcut, true);
      return () => surface.removeEventListener("keydown", shortcut, true);
    });
  }, [readOnly, save]);

  async function operation(name: DocumentOperation, revisionId?: string) {
    if (inFlight.current || readOnly) return;
    if (dirty) {
      setError("Save your changes first, then try again.");
      return;
    }
    const part = isSitePart(detail.kind) && name !== "restore";
    const confirmed = await confirmDialog(
      name === "restore"
        ? {
            title: "Restore this version?",
            item: detail.draft.title,
            line: "It becomes a new draft. The live version stays as it is.",
            confirmLabel: "Restore",
          }
        : {
            title: part
              ? `Remove this shared ${detail.kind}?`
              : name === "archive"
                ? "Archive this page?"
                : "Unpublish this page?",
            item: detail.draft.title,
            line: part
              ? `Pages go back to the default ${detail.kind}${name === "archive" ? " in every language" : ` in ${detail.locale.toUpperCase()}`}. Saved versions are kept.`
              : name === "archive"
                ? "It leaves the website in every language. You can restore it from Archived."
                : "Visitors no longer see this language. Your draft is kept.",
            confirmLabel: part
              ? "Remove"
              : name === "archive"
                ? "Archive"
                : "Unpublish",
          },
    );
    if (!confirmed) return;
    inFlight.current = true;
    setBusy(true);
    setError(undefined);
    setMessage(undefined);
    try {
      const next = await request<CmsDetail>(`${base}/${name}`, {
        method: "POST",
        body: JSON.stringify({
          locale: detail.locale,
          expectedRevisionId: detail.draft.id,
          ...(revisionId ? { revisionId } : {}),
        }),
      });
      apply(next, name === "restore");
      setMessage(
        name === "restore"
          ? "Revision restored to a new draft. Publish deliberately when ready."
          : name === "archive"
            ? "Content archived."
            : "Unpublished. The content is no longer public.",
      );
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  async function copy(
    event: FormEvent<HTMLFormElement>,
    action: "duplicate" | "locale",
  ) {
    event.preventDefault();
    if (inFlight.current || (readOnly && action === "locale")) return false;
    if (dirty) {
      setError("Save your entered changes before creating another draft.");
      return false;
    }
    const values = new FormData(event.currentTarget);
    inFlight.current = true;
    setBusy(true);
    setError(undefined);
    try {
      await checkpoint.settle();
      const next = await request<CmsDetail>(`${base}/${action}`, {
        method: "POST",
        body: JSON.stringify({
          locale: values.get("locale") || detail.locale,
          title: values.get("title"),
          slug: values.get("slug"),
        }),
      });
      router.push(`/admin/website/${next.id}?locale=${next.locale}`);
      apply(next, true);
      setMessage(
        action === "locale"
          ? "Language draft created. Write the translation before publishing."
          : "Page duplicated as a draft.",
      );
      return true;
    } catch (cause) {
      setError(errorMessage(cause));
      return false;
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  return {
    detail,
    reflectPublication,
    metadata,
    setMetadata,
    data,
    setData,
    editorKey,
    history,
    readOnly,
    isLocked: () => inFlight.current || readOnly,
    busy,
    activity,
    error,
    message,
    clearMessage: () => setMessage(undefined),
    dirty,
    save,
    publish,
    operation,
    copy,
    checkpoint,
    conflicted,
    recoverCheckpoint: () => {
      const recovered = checkpoint.recover();
      if (!recovered) return;
      setMetadata({
        ...recovered.document,
        id: recovered.baseRevisionId,
        createdAt: recovered.updatedAt,
      });
      setData({
        root: { props: {} },
        content: recovered.document.data.content,
      });
      setDetail((current) => ({
        ...current,
        draft: { ...current.draft, id: recovered.baseRevisionId },
      }));
      setEditorKey((key) => key + 1);
      resetHistory();
      setConflicted(recovered.stale);
      setMessage(
        "Your recovery copy is open. Review and save it as a draft before publishing.",
      );
    },
    reviewLatest: async (keepEdits: boolean, expectedRevisionId: string) => {
      if (inFlight.current) return false;
      inFlight.current = true;
      setBusy(true);
      try {
        await checkpoint.settle();
        const latest = await request<CmsDetail>(
          `${base}?locale=${detail.locale}`,
        );
        if (latest.draft.id !== expectedRevisionId)
          throw new Error(
            "The saved draft changed again. Refresh the comparison before choosing a version.",
          );
        if (keepEdits) setDetail(latest);
        else apply(latest, true);
        if (!keepEdits) await checkpoint.discard();
        setConflicted(false);
        setError(undefined);
        setMessage(
          keepEdits
            ? "Your edits are ready to save over the latest draft. The public page is unchanged."
            : "The latest saved draft is open.",
        );
        return true;
      } catch (cause) {
        setError(errorMessage(cause));
        return false;
      } finally {
        inFlight.current = false;
        setBusy(false);
      }
    },
  };
}

export type EditorDocument = ReturnType<typeof useEditorDocument>;
