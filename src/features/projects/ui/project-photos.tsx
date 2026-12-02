"use client";

import { z } from "zod";
import { GalleryField } from "@/features/cms/ui/gallery-field";
import type { GalleryItem } from "@/features/cms/gallery_items";
import {
  MAX_PROJECT_PHOTOS,
  type ProjectContent,
  type ProjectPhoto,
} from "../project_schemas";

const mediaId = z.uuid();

/** Projects only use the club's own media library images. */
function photos(items: GalleryItem[]): ProjectPhoto[] {
  return items
    .filter((item) => mediaId.safeParse(item.assetId).success)
    .slice(0, MAX_PROJECT_PHOTOS)
    .map((item) => ({
      assetId: item.assetId,
      alt: item.alt.trim(),
      ...(item.caption?.trim() ? { caption: item.caption.trim() } : {}),
      ...(item.focalX === undefined ? {} : { focalX: item.focalX }),
      ...(item.focalY === undefined ? {} : { focalY: item.focalY }),
    }));
}

export function ProjectPhotos({
  draft,
  change,
  disabled,
  canManageMedia,
}: {
  draft: ProjectContent;
  change: (value: Partial<ProjectContent>) => void;
  disabled: boolean;
  canManageMedia: boolean;
}) {
  return (
    <section className="panel form-stack" aria-label="Project photos">
      <h2>Photos</h2>
      {canManageMedia ? (
        <GalleryField
          value={draft.photos}
          readOnly={disabled}
          onChange={(items) => change({ photos: photos(items) })}
        />
      ) : (
        <p className="field-help">
          A staff member with Media permission can add photos.
        </p>
      )}
      {draft.photos.length > 1 && (
        <div
          className="project-photo-layout"
          role="group"
          aria-label="Show photos as"
        >
          {(
            [
              ["grid", "Gallery"],
              ["slider", "Slider"],
            ] as const
          ).map(([value, label]) => (
            <button
              key={value}
              type="button"
              className="button button-outline button-small"
              aria-pressed={draft.photoLayout === value}
              disabled={disabled}
              onClick={() => change({ photoLayout: value })}
            >
              {label}
            </button>
          ))}
        </div>
      )}
      <p className="field-help">
        Shown on the project page. Photos must be public before publishing.
      </p>
    </section>
  );
}
