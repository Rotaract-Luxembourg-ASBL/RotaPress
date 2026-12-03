# Settings structure and wording guide

Club volunteers, not engineers, look after a RotaPress website. Settings must read
like a club handbook: grouped by what the club wants to do, one place per setting,
and technical detail on a separate developer page for the few who need it. This guide applies the
[product UX rules](product-ux.md) to Settings and connected apps.

## One Settings area

Owners and administrators see one **Settings** entry in the administration menu.
It opens the Settings home: groups of rows, one row per page, each with a
sentence of what it holds and its current state. Every page has a **Settings**
link back to that home. The groups follow what a club wants to do:

| Group                  | Page                       | What it holds                                                       | Address                                |
| ---------------------- | -------------------------- | ------------------------------------------------------------------- | -------------------------------------- |
| Your club              | Club details               | Name, short description, about text, language, time zone            | `/admin/settings?tab=general`          |
|                        | Features                   | Turn Events, Forms, Calendar and Projects on or off                  | `/admin/settings/features`             |
| Your website           | Web address                | Your own domain names and where each one leads                      | `/admin/settings?tab=domains`          |
|                        | Look, menus and search ↗   | Link only: these live in **Website**, with their preview            | `/admin/website?tab=appearance`        |
| Email                  | Email sending              | How emails are sent, the sender, email designs                      | `/admin/integrations/email`            |
| Sign-in                | Sign-in options            | Who signs in how; how often to confirm it's you; the Google button  | `/admin/settings?tab=security`         |
|                        | Google sign-in             | Connecting the club's Google account for sign-in                    | `/admin/integrations/google`           |
| Apps                   | Apps                       | Catalogue of every built-in app, with its state and main action     | `/admin/integrations`                  |
| Updates and backups    | Updates                    | Installed version, checks and automatic updates                     | `/admin/settings?tab=updates`          |
|                        | Backups                    | Back up now and download backups                                    | `/admin/settings?tab=backups`          |

Rules that keep it this way:

- **One owner per setting.** A setting is edited on exactly one page. Other pages
  may show its state in a sentence and link to it (for example, Sign-in options
  says whether Google sign-in is ready and links to Google sign-in).
- **On/off lives with the thing.** Turning a connected app on or off happens on
  that app's own page, not on an overview card.
- **No link-only tabs.** A Settings page must hold settings. Where a task lives
  elsewhere (website look, form notifications, responses), the menu links there.
- Page addresses are kept so bookmarks, guides and API documentation still work.

## Apps catalogue

**Settings → Apps** (`/admin/integrations`) lists every connection RotaPress ships
with as a card: name, one sentence on what it does for the club, a category, its
state and the main action. Categories (Email, Sign-in, Events, AI assistants,
Notifications, For developers) filter the list, and a search box matches names,
sentences and keywords; a status line says how many are shown. The Settings home shows one **Apps** row with how many are
in use (connected or turned on), once every state has loaded; Email sending and Google sign-in also keep their rows in their groups.

| App                 | Category       | Opens                        |
| ------------------- | -------------- | ---------------------------- |
| Email sending       | Email          | `/admin/integrations/email`  |
| Google sign-in      | Sign-in        | `/admin/integrations/google` |
| Luma                | Events         | `/admin/integrations/luma`   |
| Calendar sync       | Events         | `/admin/calendar` (per calendar) |
| AI assistants (MCP) | AI assistants  | `/admin/integrations/mcp`    |
| Form notifications  | Notifications  | `/admin/forms` (per form)    |
| Other apps (API)    | For developers | `/admin/integrations/rest`   |

States and actions: **Connected** (Open, green) only for a working connection such as
a verified sender or Google sign-in that is set up; **Turned on** (Open) when only a
switch is on (Luma, AI assistants, API access); **Turned off** (Turn on); **Not set
up** (Set up); and **Ready to use** (Open) for tools that live inside a feature. An
app's own page may give a more exact word (Test mode, Saved, off).

The catalogue is a list of built-in apps, not a plugin store: nothing installs or
runs third-party code. To add an app, add one entry to
`src/integrations/ui/app-registry.ts` and build its own page; never add an entry
for something that does not exist yet.

## Page pattern

A Settings page is an interface, not a document. Build it from the shared
components in `src/ui/settings-widgets.tsx`, in this order:

1. **Settings** back link, then the page title and one sentence of purpose.
2. A **status header**: an icon, the state in one line, a badge, when it was
   last checked where that matters, and the one main button.
3. **Fact tiles** for the three or four things worth knowing (a version, a
   count, the last result). No rows of label-and-sentence.
4. The settings themselves: a **switch** for on/off, **choice cards** for one
   of two to four options, ordinary fields for text. Lists are rows with an
   icon, a title, short labelled chips and their own button.
5. **Step progress** (a bar and named steps) while something runs.
6. No FAQ-style explainers: no folded "How it works" or "Technical details"
   sections and no tick-lists describing behaviour. Steps the person must carry
   out (for example commands to paste at the hosting) may stay as numbered steps.

The [product UX rules](product-ux.md#3-keep-screens-focused) set the limits on
text: at most two short sentences together in the main flow.

## Wording guide

### Tone

- Write to the volunteer: "you", "your club". Short sentences, everyday verbs.
- Say what happens, then what to do next: "Saved. Visitors see the change now."
- One short help line at most, only where a field would otherwise be
  ambiguous. Background and edge cases belong in the guides, not on the screen.
- Be calm about problems: say what went wrong, that nothing was lost, and the next
  step. Never blame the person.
- Use the same word for the same thing on every screen (see the glossary).

### Glossary

| Say                                   | Instead of                                       |
| ------------------------------------- | ------------------------------------------------ |
| Settings                              | Integrations, configuration                      |
| Features                              | Built-in features, modules                       |
| App, connected app, connect           | Integration, connected service, plugin           |
| AI assistant; page name AI assistants (MCP) | MCP client, MCP server (keep "MCP" once, in brackets) |
| Other apps (API)                      | REST API (keep "API" once, in brackets)          |
| Access key                            | Token, bearer token, API key (for RotaPress keys) |
| Permissions                           | Scopes, grants                                   |
| Sign in and approve                   | OAuth, consent flow                              |
| Connected app, Approved               | OAuth connection, consent saved                  |
| Client ID (Developer tab only)        | OAuth client, registration                       |
| Web address                           | Domain, hostname (in headings)                   |
| How emails are sent                   | Delivery connection, transport, SMTP (headings)  |
| Turn on / Turn off                    | Enable / Disable                                 |
| Updates from Luma                     | Webhooks                                         |
| Check                                 | Verify, validate                                 |
| Owner, administrator                  | Privileged role, actor                           |

Provider and product names (Google, Luma, Resend, SMTP, ChatGPT, Claude) stay as
they are: people search for them. Explain them in a few words the first time.
Technical values that must be copied (a server address, a command, a web
address to paste into Google) are shown in a copy box with a plain label.

### Labels and buttons

- Buttons start with a verb and name the thing: **Save changes**, **Turn on AI
  assistants**, **Send a test email**, **Check for updates**, **Back up now**.
- Confirmation buttons repeat the action: **Turn off Events**, not **Confirm**.
- Status badges are one or two words: **On**, **Off**, **Ready**, **Needs
  setup**, **Not checked**, **Up to date**, **Update available**.
- Times are relative and honest: "Checked 3 hours ago", not "Up to date" alone.
- Name pages after the task: "Email sending", not "Email integration settings".
