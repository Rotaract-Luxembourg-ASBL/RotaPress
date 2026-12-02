"use client";
import Image from "next/image";
import Link from "next/link";
import { useState } from "react";
import { kits, kitRecipes, type KitId } from "@/features/cms/kits/catalogue";
import type { CmsLocale } from "@/features/cms/cms_schemas";
import type { WebsiteWorkspace } from "@/features/cms/website_setup_schemas";
import { ConfirmDialog } from "./dialog";
import { Notice } from "./primitives";
import { errorMessage, request } from "./api";

export function WebsiteTemplateGallery({
  workspace,
  locale,
  disabled,
  onSelected,
}: {
  workspace: WebsiteWorkspace;
  locale: CmsLocale;
  disabled: boolean;
  onSelected: () => void;
}) {
  const [selected, setSelected] = useState<KitId>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function install() {
    if (!selected || busy) return;
    setBusy(true);
    setError("");
    try {
      await request("/api/admin/cms/website/template", {
        method: "POST",
        body: JSON.stringify({
          kitId: selected,
          locale,
          expectedVersion: workspace.site.version,
          confirmed: true,
        }),
      });
      setSelected(undefined);
      onSelected();
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section aria-label="Website templates">
      <div className="website-section-heading">
        <h2>Choose your website template</h2>
        <p>
          Start with a complete website. Pages, menu, header, footer and design
          are set up together.
        </p>
      </div>
      {disabled && (
        <Notice kind="info">
          Save your website settings before choosing a template.
        </Notice>
      )}
      <div className="kit-catalogue">
        {Object.entries(kits).map(([id, kit]) => (
          <article className="panel kit-card" key={id}>
            <Image
              src={`/kit-previews/${id}.png`}
              width={1440}
              height={700}
              alt={`${kit.name} example homepage`}
              unoptimized
            />
            <div>
              {workspace.selection?.kitId === id && (
                <span className="website-state">
                  Selected for your draft website
                </span>
              )}
              <h3>{kit.name}</h3>
              <p>{kit.description}</p>
              <p className="field-help">
                {kit.websiteRecipes.length - 2} editable pages · Calendar &amp;
                events · Contact form · Team &amp; partners
              </p>
              <div className="cms-actions">
                <button
                  className="button button-accent"
                  disabled={disabled}
                  onClick={() => {
                    setError("");
                    setSelected(id as KitId);
                  }}
                >
                  Use {kit.name}
                </button>
                <Link
                  className="button button-outline"
                  href={`/admin/website/preview?template=${id}&locale=${locale}`}
                  target="_blank"
                >
                  Preview template
                </Link>
              </div>
            </div>
          </article>
        ))}
      </div>
      {selected && (
        <ConfirmDialog
          title={`Use ${kits[selected].name}?`}
          line="It becomes your draft website. Your public website stays as it is until you publish."
          confirmLabel="Set up my website"
          busyLabel="Setting up website…"
          busy={busy}
          problem={error || undefined}
          onCancel={() => setSelected(undefined)}
          onConfirm={() => void install()}
        >
          <div className="website-included">
            {kits[selected].websiteRecipes.map((id) => (
              <span key={id}>
                {kitRecipes.find((recipe) => recipe.id === id)?.name}
              </span>
            ))}
          </div>
          <details className="dialog-details">
            <summary>Details</summary>
            <p>
              The homepage, menu, header, footer and appearance are chosen
              together. Pages you already have stay under All saved pages, and
              copies you edited earlier are kept. Publish the contact form in
              Forms; calendar, events and directory blocks show your own content
              once you add it.
            </p>
          </details>
        </ConfirmDialog>
      )}
    </section>
  );
}
