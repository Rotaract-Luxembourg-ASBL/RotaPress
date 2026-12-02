"use client";

import type { ReactNode } from "react";
import { MediaPicker } from "@/ui/media-picker";
import type { ProjectContent } from "../project_schemas";
import { ProjectPhotos } from "./project-photos";
import { projectStatusLabels } from "./project-public";

export type ProjectTab = "story" | "details" | "photos" | "page" | "preview";
export const projectTabs: { key: ProjectTab; label: string }[] = [
  { key: "story", label: "Story" },
  { key: "details", label: "Details" },
  { key: "photos", label: "Photos" },
  { key: "page", label: "Website page" },
  { key: "preview", label: "Preview" },
];
/** The tab that holds each validated field, so an error opens the right one. */
export const projectFieldTabs: Partial<
  Record<keyof ProjectContent, ProjectTab>
> = {
  title: "story",
  summary: "story",
  story: "story",
  outcomes: "story",
  location: "details",
  startDate: "details",
  endDate: "details",
  linkLabel: "details",
  linkUrl: "details",
  photos: "photos",
};

export function ProjectFields({
  tab,
  draft,
  change,
  disabled,
  canManageMedia,
  detailPage,
}: {
  tab: Exclude<ProjectTab, "preview">;
  draft: ProjectContent;
  change: (value: Partial<ProjectContent>) => void;
  disabled: boolean;
  canManageMedia: boolean;
  /** The Website page tab, which also talks to the website pages. */
  detailPage: ReactNode;
}) {
  return (
    <fieldset
      className="editor-fieldset project-fields"
      data-tab={tab}
      disabled={disabled}
      id={`project-${tab}-content`}
    >
      {tab === "story" && (
        <section className="panel form-stack" aria-label="Project story">
          <label>
            Project title
            <input
              required
              maxLength={160}
              value={draft.title}
              onChange={(event) => change({ title: event.target.value })}
            />
          </label>
          <label>
            Short summary
            <textarea
              aria-label="Short summary"
              maxLength={320}
              rows={3}
              value={draft.summary}
              onChange={(event) => change({ summary: event.target.value })}
            />
            <span className="field-help">Required before publication.</span>
          </label>
          <label>
            Project story
            <textarea
              aria-label="Project story"
              maxLength={12000}
              rows={12}
              value={draft.story}
              onChange={(event) => change({ story: event.target.value })}
              placeholder="What inspired the project? What are your volunteers doing?"
            />
          </label>
          <label>
            Results and impact
            <textarea
              aria-label="Results and impact"
              maxLength={4000}
              rows={5}
              value={draft.outcomes}
              onChange={(event) => change({ outcomes: event.target.value })}
              placeholder="Share what changed, what you learned or what comes next."
            />
          </label>
        </section>
      )}
      {tab === "details" && (
        <>
          <section className="panel form-stack" aria-label="Project details">
            <h2>When and where</h2>
            <label>
              Progress
              <select
                aria-label="Progress"
                value={draft.status}
                onChange={(event) =>
                  change({
                    status: event.target.value as ProjectContent["status"],
                  })
                }
              >
                {Object.entries(projectStatusLabels).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Location
              <input
                maxLength={160}
                value={draft.location}
                onChange={(event) => change({ location: event.target.value })}
                placeholder="Optional place or area"
              />
            </label>
            <div className="project-date-fields">
              <label>
                Start date
                <input
                  type="date"
                  value={draft.startDate ?? ""}
                  onChange={(event) =>
                    change({ startDate: event.target.value || null })
                  }
                />
              </label>
              <label>
                End date
                <input
                  type="date"
                  min={draft.startDate ?? undefined}
                  value={draft.endDate ?? ""}
                  onChange={(event) =>
                    change({ endDate: event.target.value || null })
                  }
                />
              </label>
            </div>
          </section>
          <section className="panel form-stack" aria-label="Project link">
            <h2>Invite people to learn more</h2>
            <label>
              Link label
              <input
                maxLength={80}
                value={draft.linkLabel ?? ""}
                onChange={(event) => change({ linkLabel: event.target.value })}
                placeholder="For example, Volunteer with us"
              />
            </label>
            <label>
              Link address
              <input
                maxLength={2000}
                value={draft.linkUrl ?? ""}
                onChange={(event) => change({ linkUrl: event.target.value })}
                placeholder="https:// or /pages/en/volunteer"
              />
            </label>
          </section>
        </>
      )}
      {tab === "photos" && (
        <>
          <section className="panel form-stack" aria-label="Project cover">
            <h2>Cover image</h2>
            {canManageMedia ? (
              <MediaPicker
                label="Choose cover image"
                value={draft.coverImageId ?? ""}
                onChange={(id) => change({ coverImageId: id || null })}
              />
            ) : (
              <p className="field-help">
                A staff member with Media permission can choose a cover image.
              </p>
            )}
          </section>
          <ProjectPhotos
            draft={draft}
            change={change}
            disabled={disabled}
            canManageMedia={canManageMedia}
          />
        </>
      )}
      {tab === "page" && detailPage}
    </fieldset>
  );
}
