# Member portal

Members find their club account at `/membership`: what is coming up, their
bookings and invitations, the forms they sent, and their details and membership.
The portal shows only records and calendars the signed-in account can access.
Clubs that do not want it can turn it off (see below).

## Areas

| Area       | What members can do                                                                                                   |
| ---------- | --------------------------------------------------------------------------------------------------------------------- |
| Overview   | See their membership next step, invitations waiting for them, the next activities within 60 days and their next bookings. |
| Bookings   | Accept invitations, review bookings, filter confirmed or cancelled ones, show a booking's QR code and cancel a place. |
| Forms      | See the forms they sent while signed in, with the date and status. Event booking forms appear under Bookings instead. |
| My details | Read their membership status, apply when eligible and save their name, phone, language and a short profile.           |

The four areas sit side by side below the greeting on every screen size; on a
phone they form a tab bar with icons, so nothing hides in a menu. The full
calendar opens from Overview (**Full calendar**, `?tab=calendar`) with its
activities and **Email & reminders** views.

Each area has its own URL, such as `/membership?tab=bookings`, so reloading keeps
the selected area. Older links (`tab=responses`, `tab=profile`) still open Forms
and My details. Searches, filters and page positions stay in the URL. Search
fields appear only when a list is longer than one page. Calendar and booking
areas follow current feature availability; a paused area says so and links back
to Overview. The **Administration** link appears only for accounts with current
staff capabilities.

## Membership

The greeting shows a short membership label. Overview shows a membership card
only when there is a next step: apply, application sent, membership paused,
application not approved or membership ended. An active membership needs no card
there; My details always shows the status.

When the club has published a membership application form, **Fill in the
application** opens it in My details. Without a form, **Apply for membership**
sends the application directly. A pending application has a **Check again**
action, and the status also refreshes when the member returns to the window.

## Saving and confirmation

My details shows whether changes are unsaved, saving or saved. Saving keeps the
existing version check, and entered details stay in the form if the request
fails. Unsaved edits warn before following a portal, header or footer link,
signing out or reloading.

Cancelling a booking asks one short question (**Cancel your place?**) naming the
event, with **Cancel my place** and **Keep my place**. **QR code** on a confirmed
booking shows the code staff scan at the door
([check-in](event-registration.md#check-in-at-the-door)). Accepting an invitation
opens its private booking details inside the portal. Guest-only accounts can use
their own invitations without becoming club members.

## Turning the portal off

Owners and administrators can turn the portal off in **Settings → Features →
Member portal**. The change needs a recent sign-in and a confirmation, and it is
recorded in the audit log. New and existing installations start with it on.

While it is off:

- `/membership` returns not found, and the member account APIs (`/api/account`,
  form history, the portal's membership application) refuse with
  `FEATURE_DISABLED`. Staff (club staff and event teams) keep their own details:
  **My details** in the administration account menu opens them in a dialog, and
  `/api/account` still answers for them.
- Portal links leave the website header, footer and account menus, including
  **My account**, **Member login** and sign-in links that lead to the portal. The
  administration sidebar and account menu drop their portal links.
- Sign-in without a supported destination returns to the website, never to
  administration; staff are sent on to administration once signed in. Someone
  without staff access who opens `/admin` sees a short signed-in notice with a
  link back to the website. Booking and invitation links keep their page, filter
  and search through sign-in.
- Public event registration, `/registrations`, guest invitations at `/guest`,
  website forms and the public calendar keep working.
- Applications: the portal's own **Apply for membership** pauses. A membership
  application form published on the website keeps accepting applications, which
  staff review in Members as usual.

Turning it off deletes nothing. Profiles, memberships, bookings and sent forms are
kept, and turning the portal back on restores the same account pages.

## Data and boundaries

The server checks verified identity, record ownership, membership audience and
feature availability on every protected call.

- Upcoming activities come from Calendar, in the club's time zone. Cancelled and
  ended occurrences are left out of Overview. Opening an item selects its date in
  the calendar.
- Form history contains titles, dates and statuses, never private answers.
  Anonymous submissions are not matched to an account by email.
- Bookings, invitations and form history are paginated and cover all of the
  account's records. Overview is a short selection, not an attendance total or a
  report.
- Profile, membership approval, event registration and guest entitlement remain
  distinct. A visible link or client query never grants access.

## Look and feel

The portal is part of the published website: it uses the club's header, footer,
logo, colours, typography and theme. Changing the website's appearance also
updates the portal; administration keeps its own styling.

## Staff access

The administration header shows the club identity and an account menu with
**My details** and **Member portal** while the portal is on. Ordinary members
cannot enter administration. Current staff capabilities and explicit event
assignments determine permitted workspaces; revocation takes effect on the
server.

Use the [guest portal](guest-portal.md) for private event invitation boundaries and
[Google sign-in](google-authentication.md) for the platform-wide login policy.
Google-only sign-in applies to member and guest accounts as well as staff. Email
codes are available when the club allows both sign-in methods.
