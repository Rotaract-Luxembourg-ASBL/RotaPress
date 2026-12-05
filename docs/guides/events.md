# Events

Open **Events** in administration to create and manage an event. Each event has
one workspace for details, its page, participation, packages, guests, prizes and
team access. A feature appears when it is available and deliberately enabled.

An event opens on **Overview**: when and where it is, whether visitors can see
it, the booking numbers and what is still to set up. Each number and each item
opens the section it belongs to, and the numbers refresh when you return to the
tab. How many people are registered is shown only to those who may manage the
event's responses.

Events opens on **Upcoming**, soonest first. **Past**, **Drafts**, **Cancelled**,
**Archived** and **All** sit beside it, each with its count. A row shows the date,
time and place, how soon the event starts and whether it is a draft or published.
The view and search are saved in the URL; counts and result pages include every
event your current role can access. The list refreshes when you return to the tab,
and **Back to events** from an event keeps the view you came from. The copy
chooser searches existing events; a source does not need to appear in the current
view. Revision history also has page controls.

## Create and configure

**New event** is one screen: the name, when it starts and where. Choose a starting
point (a simple event, networking, a fundraiser or a copy of an event you can
edit) and switch its tools on or off. **More options** holds the description, who
can see the event once published, the responsible manager and the time zone. Only
selected tools and their required dependencies are enabled. **Create event** makes
a private draft; copying excludes participants, credentials, source links and
operational history. See [starting copies](event-presets.md).

Club staff capabilities and assignments determine access. An assigned event editor
works only within that event; membership alone grants no editing permission.
Sensitive team and lifecycle changes require current authorization and review.

An event manager without member administration sees approved members by name
only; someone without a name shows as "Member without a name". To add someone
else, they type that person's exact email address; any address that is not an
approved member gets the same answer. Each person can try ten addresses every ten
minutes.

Use **Event features** to enable or suspend a tool later. Disabling a dependency
requires review of affected features. Records remain retained; re-enabling the
parent does not silently reactivate dependents or replay old notifications.
Club-wide availability in Settings → Features also applies on the server.

## Design and publish

The [event page designer](event-page-design.md) uses the same CMS renderer and
revision services as the website, with independent event appearance. Choose a
layout, edit sections and preview current input privately. Save a draft before
leaving; saving alone changes nothing public.

**Publish** at the top of the event asks one question, then makes the saved
details and the event's main page visible together. An event needs an event page
before it can be published. Afterwards, saved details stay private until you
choose **Publish changes**, and Overview says when saved details are waiting. A
changed page is still published from the page editor. Event editors can prepare
everything but cannot publish; Overview names the event manager who can.

Publication reviews the exact event/page versions. Restoring history creates a
private draft. Page language and availability, event visibility and feature state
all affect whether visitors can see it:

- **Public:** discoverable when the event and website page are published and enabled.
- **Unlisted:** accessible through its public link, omitted from discovery.
- **Private:** requires the appropriate current scope; knowing the URL is insufficient.

The canonical event page is `/events/<event-slug>/<language>/website`; earlier
UUID-based links remain supported. `/events` lists eligible published events.
The built-in directory designer belongs under **Events > Directory design**.

Event readiness distinguishes saved placement, published placement and
actual visitor availability. A section in a draft is not a live registration page.
Contact, flyer and sharing sections use saved configuration and deliberately public
media. Sharing actions use the published canonical URL.

## Participation and packages

An event has one registration authority: none, native free registration or Luma.
Enquiry forms collect responses without reserving a place. Native registration
reserves capacity transactionally for a verified account and supports cancellation.
Use [registration](event-registration.md) for setup and access boundaries.

An event form must belong to that event. Publish the selected form and configure
registration before placing its section in the page. Removing a section preserves
the form and all responses. Saved registration settings, published form content
and event-page publication have distinct effects.

Packages describe what visitors can choose. Save package drafts, review prices and
publish their snapshots explicitly. Checkout links use declared Luma sources and
current external registration authority. Closing a source stops new checkout without
erasing its history. A displayed price, package link or ticket count proves no payment.
[Luma](luma.md) explains source-scoped imports and purchase observations.

## Guests and prizes

The [guest portal](guest-portal.md) requires explicit grants bound to a verified
identity and booking source. Importing a participant or publishing an event does
not grant access. Guests see only their permitted published details and records.

The [prize gallery](event-prizes.md) publishes prizes and selected donor profiles
separately from the page layout. The [entry register](event-entries.md) and
[draw tools](event-draws.md) are demonstration features. They do not activate real
paid entry or certify a real draw; approved public winner names are a separate
publication from private operational records.

## Cancellation and limits

Cancel an event only after reviewing the impact on confirmed native registrations.
Cancellation closes participation and retains the history; archiving also removes
public access. These operations do not send attendee email or issue refunds.
See [cancellation](event-presets.md#cancel-an-event).

Online check-in, native paid checkout, real paid entry allocation and real prize
draws are unsupported. Use the [hosting guide](hosting.md) to deploy the application
and the [roadmap](../development/roadmap.md) for other product limits. Domain records
in administration do not provision hosting or change authentication origins.
