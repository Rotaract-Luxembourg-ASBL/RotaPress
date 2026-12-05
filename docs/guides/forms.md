# Forms and submissions

Use Forms for contact messages and membership applications. Event enquiries and
free registration use the same editor from their [event workspace](event-registration.md).
Published definitions are immutable, and answers remain tied to the version the
visitor submitted.

## Author a form

Open `/admin/forms`, choose **New form**, search the template gallery and try a
template before creating a private draft. The gallery starts with the everyday
forms: **Contact**, **Membership interest** (no account needed; it collects
interest only) and **Event sign-up** (names, guests and dietary needs; it does not
limit places, which event registration does). **Membership application** is the
form for applicants who sign in and are reviewed as members.

The **Questions** tab is the form itself, as visitors will see it. Type the
title, the introduction, the button's text and the message shown after sending
straight onto it. On a wide screen the kinds of question sit beside the form, each
with a small drawing and a plain name: choose one to add it at the end. **Add
question** under the form, and the round plus under a question, open the same list
where the new question will go. A new question opens with its wording selected,
ready to be typed over.

Select a question to change it where it stands: its wording, its help text, a
**Required** switch and **Show only when…** for a condition. The same card has
move up, move down, duplicate and delete. Deleting needs no confirmation because
**Undo** brings the question back. To reorder, use those arrows, drag the handle
at the top of the card, or focus the handle and press the up and down arrow keys.
Escape closes the question. A question with a condition has to stay after the
question it depends on, and the builder says so when a move is not possible.

| Question type | What the visitor does |
| --- | --- |
| Short text, Long text | Types a few words or a longer message |
| Email, Phone, Website link | Gives a contact detail, checked for its format |
| Choose one, Dropdown | Picks one option, shown as a list or a menu |
| Checkboxes | Ticks every option that applies |
| Tick box, Consent | Ticks one box; consent keeps your exact wording |
| Number, Rating, Date, Time | Gives a number, a score from 1 to 5 or 10, a day or a time |
| Heading, New page | No answer: introduces a section or starts the next step |

**Question options**, beside the form (under **More options** on a phone), holds
only what that kind of question has: the answer type, its choices, a rating scale,
an example answer, the fewest and most characters or the smallest and largest
number, and the width (automatic, full or half). Choices are edited one per row,
with their own add, move and delete buttons, up to 30 per question. A form holds
up to 60 items on up to ten pages. The Design tab controls the theme, one or two
columns, corners and spacing. Use the consent wording and help text for exactly
what visitors should read. Required consent must be ticked. The published wording
is retained with the response.

A condition is one sentence that you fill in: **Show this question when**, then an
earlier question, a comparison and, where needed, an answer. The comparisons are
in plain words and depend on the earlier question: "is filled in", "is empty",
"is", "is not", "contains", "includes" for checkboxes, "is ticked" for a tick box,
"is more than" for numbers. **Add “and” or “or”** adds another line, up to six,
and one choice says whether all of them or any of them must be true. A line counts
only once it is complete: while it still waits for its question or answer it says
what is missing, and it is not part of the form or of what **Save draft** keeps.
Remove a line with its cross; removing the last one removes the condition.
**Required only for some answers…** under Question options works the same way
for a question that must be answered only in certain cases.

The quickest way to start is **Add a follow-up question** on the question that
decides: it adds a question that only appears for one of its answers. A question
with a condition carries a small label on the form, for example "Shown when “How
would you like to help?” is “Something else”", and the deciding question lists
its follow-up questions under Question options. Rewording a choice updates the
conditions that use it. Deleting a choice or changing an answer type that another
question depends on is refused with the name of that question. Hidden answers are
excluded from the response. The rules are declarative and never execute scripts.

**Preview**, beside Save draft and Publish form, lets you try the form as a
visitor: questions, conditions, page navigation and the message after sending.
Preview answers are never submitted, and **Back to editing** returns to the
questions. The line under the form's name says where it stands: "Unsaved changes",
or "Saved" with "Draft", "Changes not published" or "Published". **Save draft** keeps
changes private; **Publish form** saves entered changes and publishes the resulting
revision. The server validates every page when accepting answers. Editing a draft leaves
the existing published version available. A concurrent draft conflict retains
the entered content and offers an explicit reload of the saved version.

The public form is available at `/forms/{formId}` once published. Forms can also
be referenced from the website's Form block. Website publication checks that
referenced forms belong to the club and are published. The
[Publish website dialog](website-publication.md) lists each club form the website
uses and publishes the ticked ones together with the website. A new form the
website needs is ticked to begin with; new questions for an already published form
are not, so leaving them unticked keeps its current public questions. No form
changes become public until the website publication succeeds. Archiving a form stops
new submissions and clears its public version without deleting prior answers.
Restore and publish it again to resume submissions.

## Receive a response

Contact forms accept anonymous responses. Membership application forms require
a signed-in, verified identity before submission. The applicant's identity
comes from the server session. Form fields cannot grant a role or approve
membership. An accepted application enters the membership review workflow;
approval remains a separate action by an authorized club reviewer.

The membership page uses the club's active published membership form when one
exists. If several are published, it uses the earliest-created active form;
archive that form to use another published application. Eligible applicants see
the same reusable fields there and their status refreshes after an accepted
submission. Pending, approved and suspended members
keep their status view. The simple account-only application remains available
only when the server confirms that no published membership form is configured.
Errors loading that configuration do not fall back to the simple application.

When someone tries to continue with an answer missing or mistyped, nothing is
sent. A box at the top lists the questions that need attention, each a shortcut
to its question, and every such question shows its own message, for example
"Enter an email address like name@example.org." A message disappears as soon as
the answer is fixed. A mistyped email, phone number, web address or number is
also pointed out when the visitor leaves that question. On a form with several
pages each page is checked before the next. After sending, the confirmation
message replaces the form and takes focus, so it is seen and read out by a
screen reader. These checks help the visitor; the server still validates every
answer.

The browser retains entered answers after an error. A definite rejection, such
as invalid input, leaves the fields editable. If a network failure or server
error makes receipt uncertain, the fields stay locked and **Retry response**
sends the original answers and request identifier. The server returns the
original receipt for an identical accepted request. **Edit response** requires
confirmation that the earlier response may already have been received; it then
starts a new response identifier. This deliberate choice can create a duplicate.
After a contact receipt, **Send another message** also deliberately starts a
separate response. Unsaved public answers and retry details remain in page
memory and do not survive closing or reloading the page.

The server validates the exact form version, field types, limits, conditions
and permitted keys. Public input never chooses the club, recipients or
membership status. Unknown fields and hidden answers are rejected. Submission
routes enforce same-origin mutation checks, a 64 KiB request limit and shared
database rate limits. Validated answers are limited to 50,000 bytes; the request
limit leaves room for the version, request identifier and JSON structure.
Anonymous attachments are not supported.

## Spam protection

Every public form, including membership applications and event registration, is
protected against bots without a puzzle for visitors. There is nothing to set up:
a form's **Settings** tab shows **Spam protection** as **On**. Three invisible checks run
on the server for each response:

- **A hidden field.** The form contains one field that people never meet: it is
  off screen, hidden from screen readers and outside the keyboard order. Bots that
  fill in every field fill it in too.
- **A minimum fill time.** When the form opens, the server issues a signed
  challenge for that one response. A response sent within three seconds of it, or
  with a challenge older than two hours, is refused. A person never waits: the
  browser holds a very quick response for the rest of those seconds and fetches a
  new challenge for a form left open for hours.
- **A small amount of work.** The visitor's browser solves the challenge in the
  background with the built-in Web Crypto (SHA-256) while the person answers,
  which takes a fraction of a second on a phone but adds up for anyone sending
  responses in bulk. Each challenge names one response, so it cannot be reused
  for another.

A refused response gets one calm message, "Please try again.", which does not
say which check failed, and the visitor's answers stay in the form. **Retry
response** and the original receipt work as before. The server logs only how
many responses each check refused, at most once a minute, never answers or
addresses. The checks use no cookies, no tracking and no outside service, and
add to the submission rate limits above rather than replacing them. Sending a
form needs JavaScript; without it, the form says so instead of failing silently.

These checks stop common automated spam, not a determined person typing by hand
or a bot built for one club. If spam still gets through, a third-party check
such as Cloudflare Turnstile could later be offered as an optional app in the
catalogue; it is not available today.

## Review privately

The builder's **View responses** link opens Response center with that form selected.
Use the compact status buttons, search and source-form selector above the responses.
**Find another form** searches form and event titles across every permitted source,
with exact totals and paginated choices. Archived forms remain available for reviewing
their preserved responses. The selected form stays visible when it is outside the
current source-search page.
Open **More filters** for purpose and received dates; selected criteria remain
visible when the controls are collapsed. Changing the source form keeps the other
applied filters. **View all forms** removes just that form's scope, while **Clear
filters** removes all criteria. Counts cover all matching results; the inbox displays
pages of 100 records. On a phone, opening a response shows its detail; **Back to
responses** returns to the list and selected item. The existing per-form submission
list also remains available. Search, filters, result page, People/Responses view and
the selected response are stored in the URL and survive reloads. **Full response &
delivery** returns to the same view and selection.

With one form selected, **Download spreadsheet (CSV)** in Response center downloads
that form's responses. It follows the status and dates chosen there, not the
search. The per-form list at `/admin/forms/{formId}/submissions` offers the same
download with its own status and date filters. The file preserves question
labels and versions, neutralizes spreadsheet formulas and holds at most 5,000
responses. Downloading, and deleting a response or a form for good, asks for a
recent sign-in under the club's **Sign in again before sensitive changes** option.

Submission detail displays the preserved labels, help and consent wording,
answers, published version and received time. A membership response also shows
the verified applicant and the membership status at submission. The current
membership record remains in Members. A response is **New**, **In progress** or
**Closed**; changing that never changes membership approval.

Only authorized reviewers can read submissions. Export and mutations are
separate server capabilities. The editor preset can author forms but cannot
read or export answers or edit recipients and retention settings. CSV output
quotes data and neutralizes spreadsheet formula prefixes. Private records and
exports are returned without public caching.

The **Delete response permanently** action requires deliberate confirmation.
It removes that response and its notification records. It does not delete or
change the member's account or membership.

## Notifications

A form's **Emails** tab holds every email the form sends, with one **Save**:

- **Email to the team → Send to**: up to ten addresses, one per line. Leave it
  empty to save responses without sending notifications. Recipient addresses are
  private settings and never come from public answers.
- **Wording** shows **Club default** (the shared template from
  [Email settings](email.md)) or **Custom**. **Customize** opens the subject,
  heading, message and button text for this form, with **Preview email**; **Save**
  makes the wording live. **Use club default** goes back to the shared template and
  keeps the custom wording for next time.
- **Email to the visitor → Send a thank-you email**.

When the thank-you email is on, each new response sends the form's confirmation message, with
the form's title, to the first email address the visitor entered in an Email
question. The email never contains their answers, because the address is not
verified and could belong to someone else. A response without an email address
sends nothing.

Because that address is not verified, thank-you emails are limited: one mailbox
receives at most three an hour and six a day (`name+anything@…` and, for Gmail,
dots count as the same mailbox), one form sends at most 40 an hour and the whole
club at most 80 an hour, which leaves room for sign-in codes on a host with a
sending quota. A response over a limit is saved as usual; only its email is
skipped. Turning the switch off also stops thank-you emails that are still
waiting. The full response page lists the thank-you beside the alerts to your
team, and **Send failed emails again** covers both.

The submission and its notification records are committed together before
email delivery runs. An SMTP failure therefore leaves the response available
for review. Notification messages contain a private administration link rather
than copying submitted answers into email.

The full response page lists each alert as **Waiting to send**, **Sent** or
**Could not be sent**, with the number of tries and a safe reason code. Sent means
the configured SMTP server accepted the message; it is not a guarantee that an
external inbox received it. **Send failed emails again** queues them again for
recipients still present in the form's settings, and the thank-you while the form
still sends it. Removing a recipient stops its pending delivery.

The small PostgreSQL outbox uses bounded batches, leases and delayed retries.
After five unsuccessful attempts, the notification remains visibly failed.
This provides durable attempts, not a promise of exactly-once SMTP delivery
after an interrupted acknowledgement.

The Docker hosting recipe and development launcher run notification jobs
automatically. To process one bounded batch in a configured development checkout:

```sh
node scripts/pnpm.mjs jobs:run
```

This command uses the project's restricted runtime database configuration and
does not run migrations. Running the web server alone does not process queued
notifications; use the [hosting recipe](hosting.md) for the managed web and jobs
processes, or follow the [container contract](../development/hosting.md).

Notifications use the same configured sender as sign-in. Configure the initial
sender through [first-run email setup](email-setup.md), then manage connections
and templates in [Email settings](email.md). Authoring forms and saving submissions
do not need an email provider; queued email needs a working sender. A development
capture inbox never sends messages to real recipients.

## Tell another app

Owners and administrators, who manage connected apps, see a **Developer** tab,
the form editor's last. Event managers do not, and cannot read or change a
webhook on their event's forms. Its **Webhook** sends a
short notice to an address another app gives you (its webhook URL), for example
a spreadsheet or chat tool. The notice holds the response's reference and a
private link to it. It never holds answers, names or email addresses, so the
other app reads the details through a signed-in link or the API.

- **Send new responses** turns it on.
- **Send status changes** adds a notice for each
  status change, with the new status. It is off unless you choose it, and a
  status saved again without changing sends nothing.
- A notice is tried up to five times. Changing the address, the secret or either
  choice cancels notices that were still waiting.
- If three notices in a row fail all their tries, the panel says **Paused** and
  RotaPress stops trying that address, so one app that has gone away does not
  slow down the others. Check the address and save to start again.

**One address for every form.** Owners and administrators can open **Forms →
Connect another app** (**Webhook for every form**) and set one address that hears about new responses to every
form, event forms included, with the same two choices. Saving it, or a form's own
address, asks for a recent sign-in, like other connections to outside apps. A
form's own address keeps working beside it, so a response can notify both. Each has its own secret and its
own list of recent notices.

The addresses and their signing secrets can only be set in administration. The
API and AI assistants can read whether a form, or the club, notifies another app
and how recent notices went (`forms_webhook_get`, `forms_club_webhook_get`), but
cannot change where they go. Both need the connected-apps permission
(`integrations:read`) as well as form settings.

| Notice `type` | Sent when |
| --- | --- |
| `form.response.created`, `event.registration.created` | A response or registration arrives |
| `form.response.status_changed`, `event.registration.status_changed` | Its status changes; `data.status` is `new`, `reviewing` or `closed`, and `data.sequence` is the response's version |

**For whoever builds the receiving side.** Every notice is a JSON `POST` with
three headers. Check all three before acting on it:

1. `X-RotaPress-Signature` is `v1=` followed by the HMAC-SHA256, in hex, of
   `{X-RotaPress-Timestamp}.{raw body}` using the signing secret. Compute it over
   the bytes received, compare in constant time, and reject a mismatch.
2. `X-RotaPress-Timestamp` is seconds since 1970. Reject a notice more than a
   few minutes old, so a captured one cannot be replayed later.
3. `X-RotaPress-Id` identifies the notice. A retry repeats it, so ignore an id
   you have already handled. For status notices, also ignore one whose
   `data.sequence` is lower than the last you handled for that response.

Answer with any 2xx status within five seconds. Services that accept any `POST`
to a secret address (many chat and automation tools) do not check the signature;
treat that address like a password.

## Retention

The form's **Settings** tab shows **Spam protection** as **On** and holds
**Keep responses for (days)**. These settings are saved separately from published
form content. A blank period keeps responses until deliberate deletion; setting a
number of days does not automatically delete anything.

Once a period is saved, **Delete old responses** selects up to 1,000 responses
older than it and asks **Delete N old responses?**, naming the form and the cutoff
date. **Delete permanently** removes them. The server checks the selection against
the current period and the exact selected records; if it changed, start again.
Each further batch needs its own confirmation.

Deleting retained responses also removes their notification records. Club
owners must choose collection wording and retention settings suitable for
their actual use before collecting responses.

## Related workflows and limits

Use [event registration](event-registration.md) for event forms, booking capacity
and event staff roles. Website Form blocks can reference published club forms;
event-owned forms stay within their event. Question types do not change the
audience, event permissions or membership approval rules.

Attachments, signatures, payments, multilingual form definitions and booking-aware
response erasure are unsupported. Configuring an outbound integration does not
grant it access to other forms or change publication and review permissions.
