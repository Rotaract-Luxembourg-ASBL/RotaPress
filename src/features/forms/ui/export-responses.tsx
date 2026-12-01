"use client";

import { useState } from "react";
import { errorMessage } from "@/ui/api";
import { Icon } from "@/ui/icon";

/**
 * Downloads a form's responses through the protected export route. The server
 * checks the export permission and form scope; `filters` narrows by status and
 * received dates exactly as that route accepts them.
 */
export function ExportResponsesButton({
  formId,
  filters,
  onError,
}: {
  formId: string;
  filters: () => { status?: string; after?: string; before?: string };
  onError: (message: string | undefined) => void;
}) {
  const [busy, setBusy] = useState(false);
  async function download() {
    setBusy(true);
    onError(undefined);
    try {
      const query = new URLSearchParams();
      for (const [key, value] of Object.entries(filters()))
        if (value) query.set(key, value);
      const response = await fetch(
        `/api/admin/forms/${formId}/submissions/export?${query}`,
        { cache: "no-store" },
      );
      if (!response.ok) {
        const body: unknown = await response.json();
        throw new Error(
          body &&
            typeof body === "object" &&
            "error" in body &&
            typeof body.error === "string"
            ? body.error
            : "The spreadsheet could not be prepared.",
        );
      }
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement("a");
      link.href = url;
      link.download = `form-${formId}-responses.csv`;
      link.click();
      URL.revokeObjectURL(url);
    } catch (cause) {
      onError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  }
  return (
    <button
      type="button"
      className="button button-outline"
      disabled={busy}
      onClick={download}
    >
      <Icon name="download" />
      {busy ? "Preparing…" : "Download spreadsheet (CSV)"}
    </button>
  );
}
