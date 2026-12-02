# Website and menu publication

Save your changes, then select **Publish website**. One short dialog asks
**Publish website?** and shows:

- what goes live, for example `11 pages · menu · header · footer · design`;
- **Also published**: each form and private file the website uses, one line each;
- **Preview**, **Cancel** and **Publish**.

Unsaved editor input is not included. You can open the dialog when only a related
form has saved changes; no page or menu edit is needed.

To publish one page on its own, use **Publish** or **Update** in the page editor,
or **Publish** in the page's menu under **Website → Pages**. See
[editing pages](page-editor.md#publish-or-update). After the website is published,
the page list shows each page's new status straight away.

## Forms and private files

Each club form used on the website appears once, with the page that uses it. Each
private file appears with its name and where it is used, such as the club logo,
browser icon, sharing image or a page block. Bundled template pictures are already
public.

- A new form or a private file that the website needs is **ticked to begin with**.
  Publishing makes the form accept responses and lets anyone open the file,
  including through its direct link.
- If you untick one of them, **Publish** is switched off and one line says what
  needs it. Tick it again, or remove it from the page first.
- A form that is already public and has new saved questions is **not ticked**.
  Leave it to keep the current questions, or tick it to publish the new ones.
- A form or file you are not allowed to publish cannot be ticked; the line says
  who to ask. A missing form or file must be restored, replaced or removed.

Unpublished photo albums, directory profiles and reusable sections that a page
uses are named in a notice with a link. Publish or replace the item in its own
workspace, then select **Check again**.

**Details** lists every page and shared part with its own preview link, a link to
open each private file, and the saved questions of each form, which you can try
without sending a response. Responses and notification settings are never shown.

## Publish the menu only

**Website → Menus** owns the homepage choice, the Events landing page and the
navigation links. Once the website has been published, the dialog offers
**Publish the menu only**; opened from Menus, it starts there as **Publish menu?**
with **Publish the whole website** as the way back.

The menu on its own updates those saved choices against the pages that are already
public. Saved page edits, branding, search settings, theme and shared parts stay
drafts, and no form or file is published. A destination that is not public yet is
named and linked to its page editor; publish that page first, or publish the whole
website. The first publication is always the whole website; owner setup with a
template already makes it.

## What publishing does

Ticking or unticking only changes the open dialog. Nothing becomes public until
you select **Publish**. The server then checks your current permissions and every
saved version it showed you, and publishes the pages, settings and ticked forms
and files together. If anything was saved in the meantime, nothing is published:
the dialog checks again, and a form or file that changed is unticked and marked
**Changed since you opened this** until you tick it again.

**Cancel** or closing the dialog leaves the public website unchanged. Switching
between the whole website and the menu starts again from what the website needs.

For delegated REST or MCP publication, each target still uses its own explicitly
granted operation. See [AI & API publication](ai-and-api.md#publish-only-when-requested).
