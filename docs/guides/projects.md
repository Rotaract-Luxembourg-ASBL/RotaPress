# Projects

Use **Projects** to showcase volunteer actions, ongoing initiatives and completed
community work. A one-day cleanup and a year-long partnership can use the same
simple story format. Use **Events** for bookings and registration, and **Calendar**
for schedules and recurring activities.

The collection searches all saved projects and shows accurate status totals.
Search, status and page stay in the URL, including when returning from an editor.

## Add your first project

1. Open **Projects → New project**, enter a title and short summary, then choose
   **Create draft**.
2. The project opens in tabs: **Story**, **Details**, **Photos**, **Website page**
   and **Preview**. Switching tabs keeps unsaved edits.
3. Under **Story**, say what you are doing, why it matters and who it helps.
4. Under **Details**, choose **Planned**, **In progress**, **Every year** or **Completed**. Use
   **Every year** for a project the club runs again each year, such as a Saint
   Nicholas visit. Dates, location, a cover image, photos, outcomes and a link
   for visitors are optional.
5. **Save draft**, then open **Preview** to review the story.
6. **Publish saved draft** when the saved content is ready for everyone to see.
   A short confirmation names the project; choose **Confirm publication**.

New projects are private. A summary is required before publication. Use the
optional outcomes field for results you can substantiate; RotaPress does not
calculate or invent volunteer hours, beneficiary counts or donations.

Administration image uploads default to public; you can choose Private.
Automation uploads and existing private images need to be made public in
**Media** before publishing a project with that cover. Publication explains missing
requirements and keeps your saved draft intact.

## Photos

In the **Photos** tab, choose a cover image and **Create gallery** to pick several images from the media
library, put them in order and add captions. With two or more photos, choose
**Gallery** or **Slider**. The photos appear on the built-in project page between
the story and the results. Like the cover, they must be public before you publish.

## A full page for a flagship project

A large project can have its own website page, with galleries, figures and history
built from the usual page blocks. In the **Website page** tab, choose one of your
website pages. While the project uses **Built-in project page**, nothing changes.

- **Create a page for this project** starts a private draft website page with the
  saved title, cover, story, photos and results, and chooses it as the detail
  page. Save your changes first: the page is a copy, and later project edits do
  not change it. Open **Edit page** to continue in the website editor.
- Visitors only reach the chosen page once both the project and the page are
  published. Until then, project cards and the project's own address show the
  built-in story; a draft page is never linked.
- Once both are published, project cards, the **Projects** block and the
  project's old address (`/projects/…`) lead to the page.
- Only your club's ordinary website pages can be chosen, not event pages, headers
  or footers. If the page is archived, visitors see the built-in story again and
  publishing the project asks you to choose another page.

## Keep stories up to date

Progress describes the work, while publication describes what visitors can see.
A project can be planned and published, or completed and still a private draft.
Saving edits to an existing publication leaves the public version in place until
you publish the saved changes. The editor identifies unsaved changes and saved
unpublished changes separately. Concurrent edits reject stale saves. Returning
through browser history can recover unsaved edits in the same tab. Save before
refreshing, closing the tab or signing out; preview and navigation do not save a
draft.

**Unpublish project** hides the story and keeps its draft. **Archive project** hides it
and moves it to the Archived list. **Restore project** returns it as a private
draft for review; it does not republish. Permanent deletion is not part of this
workflow.

Content editors can create and edit projects. Publishing, unpublishing and
archiving a published story require website publication permission. Ordinary
members and event-only editors cannot edit club projects.

## Show projects on the website

Published projects appear in **/projects**, with search and progress filters.
Each story gets a stable link that continues to work when its title changes.
The directory and stories use published club branding and website menus.

In the website page editor, add the **Projects** block. Choose a heading such as
**Our impact**, a progress filter and the maximum number of cards. Save and
publish that page separately. The block automatically shows matching published
projects, so you do not need to copy stories or rebuild cards after every update.
An empty collection is hidden on public pages. Under **Website → Menus**, add
a menu link and choose **Projects (/projects)** as its destination, then publish
the menu deliberately.

Projects has one story per project, with English interface labels. A detail
page in several languages opens in the visitor's page language where it has one. Separate
language variants, volunteer sign-ups, attendance tracking, donations and
automatic impact calculations are outside this first version. The optional
visitor link can lead to an existing form, event or external page; it does not
create or publish the linked content.

## Availability and connected assistants

Administrators can turn Projects off in **Settings → Features**. This pauses its private
operations, public directory, stories and website blocks while preserving saved
records. Re-enabling restores the previously published stories.

REST and MCP use shared scoped actions for reading projects and preparing private
drafts. Publication needs a separate **projects:publish** grant, explicit user
instruction and the exact saved version. Assistants cannot archive or unpublish
projects through these actions. Cover media must already be public; a separately
requested `media_publish` batch with `media:publish` can publish exact reviewed
covers and photos first. Project content carries `status` (including `recurring`
for **Every year**), `photos` and an optional `detailPageId`. The **Create a page
for this project** shortcut is only in the editor; an assistant with website
grants can create the page and save `detailPageId` itself. Project publication never publishes images automatically. Existing connections do not gain new permissions
automatically. See [AI & API](ai-and-api.md).
