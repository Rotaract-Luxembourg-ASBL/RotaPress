# Administration workspaces

The main administration panels share a collection layout. Use it for Forms,
Events, Calendar activities, Community directory, Members and website content.
Projects follows the same pattern with active, published, draft and archived
counts. Progress (planned, in progress, every year or completed) is separate from publication.
Media retains image thumbnails; Response center retains its message/detail view.
Settings and Website use the same section navigation as the Calendar selector.
On phones, Website uses a compact **Website section** selector beside language.

The [administration header and account menu](../guides/member-portal.md#staff-access)
share published club branding with the member portal and link to the member's
details while the portal is on. Club membership and staff permissions remain separate.

## Finding and managing records

1. Read the page title and use its primary creation action when adding a record.
2. Use workspace sections for different tasks, such as Events > Directory design.
3. Read the compact count summaries. Selecting an interactive summary changes the
   list's status or date filter. Search and other selected filters still apply.
4. Narrow the list with counted status/category buttons, search and selectors.
   Clear filters recovers an empty search. The footer states how many records are shown.
5. Open or edit a record with its visible action. Related tasks, such as Responses
   or Design page, remain beside it. Lifecycle actions use the labeled three-dot menu.

Returning from a record keeps its collection filters and position in the current
tab. The shared administration shell waits for the row to load before restoring
its position; scrolling or using the keyboard cancels a pending restoration.
Changing a search or filter never restores an older position. Media details stay
over the library, and Photo albums keeps an explicit return to the filtered library.

Event removal is called **Archive event** throughout. Its review explains that
records are retained and event restoration is not currently supported. Forms and
Calendar activities have their own archive and restoration rules.

Calendar publication is in each activity's action menu. The parent calendar and
activity publish separately. An activity in an unpublished calendar says so;
publishing the activity alone does not expose that calendar. Activity editing
keeps the staged date/repeat review and searchable time zone picker. Cancel,
Escape and the close button all protect unsaved activity edits.

## What the numbers mean

All counts come from existing authorized API results. There are no sample growth,
attendance, revenue or engagement figures. Collection counts describe the loaded
records within the current account's scope; they are not a new analytics service.
Search affects the shown-row total, while status/category counts describe the
underlying collection. Counts must follow the same authorization as the records.

| Workspace           | Meaning                                                                                                                                                                                                 |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Forms               | Active excludes archived. Published means a published form version exists; edits may still be private.                                                                                                  |
| Events              | Upcoming excludes cancelled/archived events and uses saved start dates. Past is every unarchived event that has started. All excludes archived events and keeps retained cancellations. Published on a row means the details are published; it does not promise a live public event page. |
| Calendar            | Calendar counts cover managed calendars. Activities count saved schedules once, including repeating schedules. Connected Events appear in Combined calendar, not as duplicate activity records.         |
| Community directory | Counts follow the selected category. Published profiles can be selected in blocks. Placement counts describe existing published placements. Unpublished changes are saved edits to a published profile. |
| Members             | Approved, pending and inactive memberships are separate from staff roles. Access changes retain the existing authorized review.                                                                         |
| Website             | Counts follow the selected collection and language. Published includes pages with changes not published. Rows name who last edited a page; that name is never sent to connected apps. |
| Media               | Public/private counts reflect visibility; administration uploads default to public.                                                                                                                         |
| Response center     | Counts cover all matching result pages, including form, status, search and date filters. People are grouped only from the current result page.                                                          |
| Settings            | On/off states describe features and connected apps, not successful provider delivery or live-provider verification.                                                                                      |

Overview is the page a club owner opens each day. Under the date, one quiet line says
whether the website is published, whether RotaPress is up to date and when the last
backup was made, each linking to its own page. A row of numbers follows: members
(with the applications made in the last 30 days, as no approval date is kept),
sign-ups and responses in the last 30 days (with the change from the 30 days before)
and events this year, each with a small twelve-period chart. **To do** lists only what is waiting,
with names: membership applications, new responses, upcoming events that are not
published, pages and forms with unpublished changes, and calendar activities not
published. Each row opens the matching filter or editor. **Coming up** shows the next
events with their saved time zone and, where the person may read them, sign-ups and
places left, and a bar of places taken. **Last 12 weeks** stacks sign-ups, responses
and applications per week; hover or focus a week for its values, and a screen-reader
table repeats them. **Highlights** name the most popular upcoming event, the busiest
week and the year so far. **Recent activity** merges the latest responses, sign-ups per event,
applications and page and form edits; pages one person saved in one sitting read as
one line. There are no count tiles, counting notes or shortcut links that repeat the
menu; empty sections say so in a few words with one next step.

Every section uses existing authorized workspace reads and disappears when its
feature or capability is unavailable; the server checks the same permissions again.
The numbers and charts come from one read-only `GET /api/admin/overview`, open to
staff administration and event team members, which counts within the same scopes: responses as in Response center (contact and event forms;
registrations count as sign-ups), sign-ups for events whose responses the person
manages, applications and members only with `members.review`, and published events
the person can open in Events. Weeks start on Monday and months on the first, in UTC.
A series with no activity this year is left out rather than shown as zero.
Sign-up totals for the next upcoming events come from the same read in one grouped
count, so event team members see them only for events whose responses they manage. The status line's update and
backup parts appear only to people who can open Settings on hosting that has them.
Failed reads offer Try again instead of a zero. Names and activity come from the
first page of each read; they are shortcuts, not a complete audit.

Response center has a compact status/search/form toolbar. Purpose and date filters
open under **More filters**; their active values remain visible when collapsed.
Media uses its counted visibility filters without a second row of summary cards.
Shared headings, panels and list rows use compact spacing with readable labels and
usable touch targets. Public branding does not style administration.

## Contributor pattern

Use `src/ui/collection.tsx` for `SummaryStats`, `FilterTabs`, `CollectionToolbar`,
`Collection`, `CollectionRow`, `CollectionEmpty` and `StatusBadge`. Use `PageHeading`
and `ActionsMenu` for headings and secondary actions. `admin-workspaces.css` owns
collection appearance and container-width adaptation; `admin-sections.css` owns
section navigation. Public template styling stays separate.

Keep filtering and permissions in their owning feature. Shared components only
present supplied values and callbacks. Do not add a generic repository or duplicate
a service to populate a count. At smaller widths, rows become labeled cards,
filters wrap, and actions stay visible. Check menu placement and focus return.

Follow [product UX rules](product-ux.md). Changed labels need updated B01/B02
selectors. Existing journeys cover publication, persistence, archive/delete and
authorization. `admin-collections-journey.ts` adds count/filter recovery, category
filtering, editor return and phone menus.
