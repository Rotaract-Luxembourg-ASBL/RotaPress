import type { Block, CmsData } from "../cms/cms_schemas";
import type { ProjectContent } from "./project_schemas";

const RICH_TEXT_LIMIT = 30_000;

function escape(value: string) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

/**
 * Plain project text becomes paragraphs; nothing typed in a project becomes markup.
 * Long paragraphs are split on the plain text, so an entity or tag is never cut.
 */
function paragraphMarkup(value: string) {
  const limit = RICH_TEXT_LIMIT - 200 - "<p></p>".length;
  const paragraphs: string[] = [];
  for (const paragraph of value.split(/\n\s*\n/u)) {
    let piece = "";
    for (const character of paragraph.trim()) {
      const markup = character === "\n" ? "<br>" : escape(character);
      if (piece.length + markup.length > limit) {
        paragraphs.push(`<p>${piece}</p>`);
        piece = "";
      }
      piece += markup;
    }
    if (piece) paragraphs.push(`<p>${piece}</p>`);
  }
  return paragraphs;
}

function richText(heading: string, value: string): Block[] {
  const paragraphs = paragraphMarkup(value);
  if (!paragraphs.length) return [];
  const chunks: string[] = [`<h2>${escape(heading)}</h2>`];
  for (const paragraph of paragraphs) {
    const last = chunks.length - 1;
    if (chunks[last].length + paragraph.length > RICH_TEXT_LIMIT)
      chunks.push(paragraph);
    else chunks[last] += paragraph;
  }
  return chunks.map((text) => ({
    type: "RichText",
    props: { id: crypto.randomUUID(), version: 1, text },
  }));
}

/**
 * A starting point for a flagship project's own website page, built only from
 * existing blocks. It is a copy: later project edits do not change the page.
 */
export function projectStarterPage(project: ProjectContent): CmsData {
  const content: Block[] = [
    {
      type: "Hero",
      props: {
        id: crypto.randomUUID(),
        version: 1,
        title: project.title.slice(0, 250),
        body: project.summary,
        buttonLabel: project.linkUrl ? project.linkLabel : "",
        buttonHref: project.linkUrl,
        ...(project.coverImageId
          ? { assetId: project.coverImageId, imageAlt: "" }
          : {}),
      },
    },
    ...richText("About this project", project.story),
  ];
  if (project.photos.length)
    content.push({
      type: "Gallery",
      props: {
        id: crypto.randomUUID(),
        version: 1,
        items: project.photos.map((photo) => ({
          assetId: photo.assetId,
          alt: photo.alt,
          ...(photo.caption ? { caption: photo.caption } : {}),
          ...(photo.focalX === undefined ? {} : { focalX: photo.focalX }),
          ...(photo.focalY === undefined ? {} : { focalY: photo.focalY }),
        })),
        layout: project.photoLayout,
        columns: "three",
        lightbox: true,
      },
    });
  content.push(...richText("What we achieved", project.outcomes));
  return { root: { props: {} }, content };
}
