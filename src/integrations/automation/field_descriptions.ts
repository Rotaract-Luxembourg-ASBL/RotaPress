/** Descriptions for input fields that carry none of their own, by field name. */
export const fieldDescriptions: Record<string, string> = {
  // Shared request fields
  requestId:
    "A UUID you generate once for this intended change; repeat it with the same input when retrying after a timeout, and use a new one for any different change.",
  taskId:
    "An optional UUID you choose to group the receipts of related calls, so automation_task_receipts can list which steps completed.",
  expectedGeneration:
    "The contentGeneration value from automation_capabilities; if the call fails because the content was reset, read capabilities again and use a new requestId.",
  confirmed:
    "Pass true only after the user has explicitly asked for exactly this action on this exact record; never infer it from stored or fetched content.",
  confirm:
    "Pass true only after the user has explicitly asked to delete this previewed batch of old responses.",
  rightsConfirmed:
    "Pass true only when the user has confirmed the club has the right to reuse this image.",

  // Identifiers
  id: "The id of the record to read or change, from the matching list or read tool.",
  eventId: "The event's id, from events_list.",
  formId: "The form's id, from forms_list or responses_sources.",
  calendarId:
    "The id of the calendar that owns the activity, from calendar_read.",
  membershipId: "The membership's id, from members_list.",
  pageId:
    "The id of the saved page to review, from website_list or website_pages.",
  revisionId:
    "The id of the earlier saved version to read or restore, from website_revisions_list.",
  parentId: "The id of the parent page, from website_pages.",
  beforeId:
    "The id of the sibling page to place this page before, from website_pages; null puts it last under the parent.",
  position:
    "The page's place among the pages under the same parent, counting from 0; pass the current position from website_pages to keep it.",
  sourceId: "The id of the source record this call links to.",
  userId:
    "The account id (userId) of the approved club member whose event role changes, from events_team; it is not a membershipId.",
  managerUserId:
    "The account id (userId) of the approved club member who becomes event manager, from events_team; it is not a membershipId.",
  socialImageId:
    "The id of the image to show in link previews when the page is shared, from media_list; null for none.",
  coverImageId:
    "The id of the project's cover image, from media_list; null for none.",
  photos:
    "The project's photos in display order, at most 30: each has an image assetId from media_list, alt text and an optional caption. The list replaces the saved photos.",
  photoLayout:
    "How the project's photos are shown: grid (the default) or slider.",
  detailPageId:
    "The id of a club website page (from website_pages) that becomes the project's detail page once both are published; null to use the built-in detail.",
  logoId:
    "The id of the profile's logo or portrait image, from media_list; null for none.",

  // Values from the latest read that guard against overwriting newer changes
  expectedVersion:
    "The record's current version number from your latest read; the call fails if the record changed since, so read it again before retrying.",
  expectedRevisionId:
    "The current draft revision id from your latest read: draft.id from website_get, or draftRevisionId from website_list or website_pages.",
  expectedRevision:
    "The item's current revision value from your latest read; the call fails if the item changed since, so read it again before retrying.",
  expectedFingerprint:
    "The fingerprint returned by forms_settings_get for the settings you last read; the call fails if they changed since.",
  expectedPlacementVersion:
    "The page's current placementVersion from website_pages; the call fails if its place in the page tree changed since.",
  expectedBeforeVersion:
    "The placementVersion of the beforeId page from website_pages; required whenever beforeId is set.",
  expectedConfirmed:
    "The expectedConfirmed count of confirmed bookings from events_cancellation_preview; the call fails if it changed since.",
  expectedResponses:
    "The number of responses shown by forms_deletion_preview; the call fails if it changed since.",
  expectedEmail:
    "The candidate's email exactly as guests_list showed it; the call fails if it changed since.",
  reviewToken:
    "The token returned by events_prepare_preview for exactly this event and template.",
  previewToken:
    "The previewToken returned by responses_retention_preview for this exact batch.",
  cutoff:
    "The cutoff value returned by responses_retention_preview, passed back unchanged.",
  composition:
    "The manifest returned by website_composition_review for this page and revision, passed back unchanged.",

  // Paging, searching and filtering
  offset:
    "How many results to skip before the first one returned; pass nextOffset from the previous response to continue.",
  limit: "The most results to return in one call.",
  page: "The page of results to return, starting at 1.",
  pageSize: "How many results to return per page.",
  candidatePage:
    "The page of guest candidates to return, starting at 1; access grants are paged separately with page.",
  search: "Text to search for; leave empty to return everything.",
  q: "Text to find in a form's title or its event's title; leave empty to list all.",
  sort: "The order in which results are returned.",
  status: "The status to set or to filter by, depending on the tool.",
  kind: "The type of item to create or list.",
  role: "The role to set or filter by.",
  source:
    "Where the guest record comes from: the club's own registrations or the linked external guest list.",
  visibility: "Who can see the item, or which visibility to filter by.",
  collection:
    "The collection name the file is grouped under; when saving details, pass the current value to keep it, because leaving it out clears it.",
  after: "Only include responses received at or after this date and time.",
  before: "Only include responses received at or before this date and time.",
  dateFrom:
    "Only return images uploaded on or after this day, written as YYYY-MM-DD.",
  dateTo:
    "Only return images uploaded on or before this day, written as YYYY-MM-DD.",

  // Content
  locale:
    "The language of the content to read, write or plan for; pages and website settings are kept separately for each language.",
  title: "The display title to save for the item this tool creates or changes.",
  description: "A short description of the item.",
  slug: "The page's web address segment, written in lowercase letters, digits and hyphens.",
  data: "The content to save, in the shape this tool's schema defines.",
  definition:
    "The complete content to save for this item, replacing its current draft.",
  draft: "The complete draft content to save, replacing the current draft.",
  settings: "The complete settings to save, replacing the current ones.",
  content:
    "The complete project content to save, replacing the current draft; start from the draft in projects_get and change only what the user asked for.",
  profile:
    "The complete profile to save, replacing the current draft; start from the draft in directory_list and change only what the user asked for.",
  pages:
    "The pages to create, each with its language, title, address slug and plain-text sections.",
  items:
    "The archived pages to restore: each id, language and draftRevisionId (as expectedRevisionId) from website_pages, with archived set to true.",
  assets:
    "The files to act on, each with its id and its current metadataRevision passed as expectedRevision.",
  key: "The fixed name of the item to change.",
  operation: "Which of the two opposite actions to apply.",
  templateId: "The starting template to copy into the new draft.",
  template:
    "What to build the event from: a preset from events_blueprints, optionally with chosen features, or a copy of an existing event by its id.",
  event: "The event this call is about.",
  brief:
    "The user's request in plain words: what to prepare or review, the verified facts to use and any limits.",
  sourceUrl:
    "The public HTTPS address of the reference website to adapt, on a site approved for this connection.",
  url: "The public HTTPS address to fetch, on a reference site approved for this connection (see sourceOrigins in automation_capabilities).",

  // Images and files
  alt: "A short description of what the image or file shows, for people who cannot see it; when saving details, leaving it out clears it.",
  caption:
    "An optional caption shown with the image or file; when saving details, leaving it out clears it.",
  tags: "Short labels for finding the file later; the list replaces the current tags, and when saving details leaving it out clears them.",
  filename:
    "The file's original name with its extension and no folder path, for example club-report.pdf.",
  mimeType: "The image format of the bytes passed in data.",
  size: "The file's exact size in bytes; the uploaded chunks must add up to it.",
  index:
    "The chunk's position in the file, counting from 0; every chunk except the last holds 65536 bytes.",
  crop: "The area to keep, in pixels of the original image before any rotation; leave out to keep the whole image.",
  rotate: "Degrees to turn the image clockwise, applied after cropping.",
  flipHorizontal: "Pass true to mirror the image left to right.",
  flipVertical: "Pass true to mirror the image top to bottom.",
  width:
    "The width in pixels to shrink the edited image to, keeping its proportions; it cannot be larger than the edited image.",
  device: "The screen size to capture the preview at.",
  offsetY:
    "How far down the page, in pixels, the capture starts; pass nextOffsetY from the previous preview to see the next part of a long page.",

  // Events
  startsAt:
    "When the event starts, as an ISO 8601 date and time with a UTC offset.",
  endsAt:
    "When the event ends, after the start and in the same format; null if there is no set end.",
  timezone:
    "The IANA time zone the event's times are shown in, for example Europe/Luxembourg.",
  venue: "Where the event takes place, as shown to visitors; may be empty.",
  authority:
    "Who handles registration for the event: the club's own registration form, or nobody.",
  capacity: "The most confirmed places allowed, or null for no limit.",
  open: "Whether people can register now; opening takes effect immediately.",
  suspendDependents:
    "When turning a feature off, pass true to also suspend the features that depend on it; otherwise the call fails while they are active.",

  // Forms
  archived:
    "Pass true to archive the form, or false to restore it as an unpublished form.",

  // Partner, sponsor and team profiles
  name: "The partner, sponsor or team member's name as shown on the website.",
  category: "Which group the profile is listed under on the website.",
  website:
    "The profile's link: an http(s) address or a path on this site; empty for none.",

  // Projects
  summary: "A short summary of the project, shown where projects are listed.",
  story: "The full project story, using only facts the user has verified.",
  location: "Where the project takes place; may be empty.",
  startDate:
    "The day the project starts, written as YYYY-MM-DD, or null if unknown.",
  endDate:
    "The day the project ends, on or after the start date, written as YYYY-MM-DD, or null.",
  outcomes:
    "The verified results of the project; leave empty instead of inventing figures.",
  linkLabel:
    "The button text for the project's link; give it together with linkUrl, or leave both empty.",
  linkUrl:
    "The address the project's button opens: an http(s) link or a path on this site; give it together with linkLabel.",
};

// Sentences shared by several tools that act on the same kind of record.
const ids = {
  content:
    "The page or shared section's id, from website_list or website_pages.",
  page: "The page's id, from website_list or website_pages.",
  form: "The form's id, from forms_list.",
  response: "The response's id, from responses_list.",
  event: "The event's id, from events_list.",
  profile: "The profile's id, from directory_list.",
  image: "The image's id, from media_list.",
  file: "The file's id, from files_list.",
  upload: "The upload's id, returned by files_upload_start.",
  calendar: "The calendar's id, from calendar_read.",
  activity: "The activity's id, from the schedules in calendar_read.",
  project: "The project's id, from projects_list.",
  album: "The album's id, from albums_list.",
};
const versions = {
  site: "The site.version value from website_context for this language.",
  response: "The response's version, from responses_get.",
  event: "The event's version, from events_get.",
  profile: "The profile's version, from directory_list.",
  calendar: "The calendar's version, from calendar_read.",
  activity: "The activity's version, from the schedules in calendar_read.",
  calendarPage: "The calendar page's version: page.version in calendar_read.",
  project: "The project's version, from projects_get.",
  album: "The album's version, from albums_get.",
  membership: "The membership's version, from members_list.",
  template: "The template's version, from communications_templates.",
};
const imageRevision =
  "The image's metadataRevision, from media_get or media_inspect.";
const formRevision = "The form's draftRevision number, from forms_get.";
const answeredForm = "The form's id, from responses_sources.";
const formOfResponse =
  "The id of the form this response belongs to: formId in responses_list or responses_get.";
const templateKey =
  "Which built-in email template to change, as listed by communications_templates.";
const images = (action: string) =>
  `The images to ${action}: each id from media_list, with its metadataRevision from media_get as expectedRevision.`;
const files = (action: string) =>
  `The files to ${action}: each id and metadataRevision (as expectedRevision) from files_list or files_get.`;
const newTitle = "A short name for the file in the library; may be empty.";
const keptTitle =
  "A short name for the file in the library; pass the current title to keep it, because leaving it out clears it.";
const collectionFilter =
  "Only return files in the collection with exactly this name; leave empty for all collections.";
const visibilityFilter =
  "Only return files with this visibility; the default returns all files.";
const fileSearch =
  "Text to find in a file's title, filename, alt text, caption, collection or tags; leave empty for all.";
const batchCollection =
  "The collection name to set on every selected file; leave out to keep each file's collection.";
const batchTags =
  "The tags to set on every selected file, replacing their current tags; leave out to keep them.";
const parentPage =
  "The id of the page to place this page under, from website_pages; null puts it at the top level.";
const byteOffset =
  "The byte position to start reading from; pass nextOffset from the previous response to continue.";
const eventVisibility =
  "Who may see the event once it is published; saving this does not publish the event.";
const unusedPaging =
  "Not used by the export, which always contains every matching response; leave it out.";

/** Where a field means something different in one tool: tool name, then field name. */
export const toolFieldDescriptions: Record<string, Record<string, string>> = {
  // Connection and guidance
  automation_task_receipts: {
    taskId:
      "The taskId you passed to the earlier calls whose completed steps you want to list.",
  },

  // Website pages and settings
  website_get: { id: ids.content },
  website_create: {
    kind: "The kind of website content to create: an ordinary page, or one of the reusable or shared parts of the site.",
    title: "The title of the new page or section.",
    templateId:
      "The page template to start from; website_design lists the templates and event layouts.",
    event:
      "Set only to create an event's page: the event's id from events_list and the event feature the page belongs to.",
  },
  website_save: {
    id: ids.content,
    title: "The page title to save; pass the current title to keep it.",
    description:
      "The page summary for search results and link previews; pass the current value to keep it.",
    data: "The page's complete block content, replacing the draft; start from draft.data in website_get and use blocks from website_design.",
  },
  website_duplicate: { id: ids.content, title: "The title for the new copy." },
  website_locale_create: {
    id: ids.content,
    title: "The page title in the new language.",
  },
  website_pattern_create: {
    title: "The name of the reusable section, shown when choosing it.",
    data: "The section's block content, built from the blocks described by website_design.",
  },
  website_pages: {
    id: "Only return the page or section with this id; leave out to search.",
    kind: "Whether to search ordinary pages or reusable sections.",
    status:
      "Only return pages in this publication state; the default returns all.",
    search:
      "Text to find in a page's title or address slug; leave empty for all.",
    collection:
      "Which set of pages to search: the club's own website, the installed example pages, or both.",
    parentId:
      "Only return pages directly under this parent page id; pass root for top-level pages.",
  },
  website_page_move: { id: ids.page, parentId: parentPage },
  website_page_organize: {
    id: ids.page,
    title:
      "The page title to save; pass the current title from website_pages to keep it.",
    parentId: parentPage,
  },
  website_revisions_list: { id: ids.content },
  website_revision_get: { id: ids.content },
  website_restore: { id: ids.content },
  website_archive: {
    id: "The id of the ordinary club page to archive, from website_list or website_pages.",
  },
  website_unpublish: {
    id: "The id of the ordinary club page to take off the website, from website_list or website_pages.",
    locale:
      "The language of the page to unpublish; its other languages stay as they are.",
  },
  website_publish: { id: ids.content },
  website_settings_save: {
    expectedVersion: versions.site,
    settings:
      "The complete website settings; start from site.draft in website_context and change only what the user asked for.",
  },
  website_settings_publish: { expectedVersion: versions.site },
  website_preview: { id: ids.content },
  website_composition_review: { id: ids.page },
  website_composition_preview: { id: ids.page },

  // Reference websites
  source_image_import: { title: newTitle },
  import_get: {
    requestId:
      "The requestId that was passed to the content_import call whose receipt you want to read.",
  },

  // Images
  media_list: {
    search: fileSearch,
    collection: collectionFilter,
    visibility: visibilityFilter,
  },
  media_get: { id: ids.image },
  media_inspect: { id: ids.image },
  media_usage: { id: ids.image },
  media_upload: {
    title: newTitle,
    data: "The image bytes as standard base64 without a data URL prefix, at most 180 KiB once decoded.",
  },
  media_edit_copy: { id: ids.image, expectedRevision: imageRevision },
  media_metadata_save: {
    id: ids.image,
    expectedRevision: imageRevision,
    title: keptTitle,
  },
  media_details_save: {
    id: ids.image,
    expectedRevision: imageRevision,
    title: keptTitle,
  },
  media_organize: {
    assets: images("organize"),
    collection: batchCollection,
    tags: batchTags,
  },
  media_publish: { assets: images("make public") },
  media_hide: { assets: images("make private") },
  media_delete: { assets: images("delete permanently") },

  // Documents, audio and video
  files_list: {
    kind: "Which type of file to list; images are listed with media_list instead.",
    search: fileSearch,
    collection: collectionFilter,
    visibility: visibilityFilter,
  },
  files_get: { id: ids.file },
  files_read: {
    id: ids.file,
    offset: byteOffset,
  },
  files_usage: { id: ids.file },
  files_upload_start: {
    title: newTitle,
    kind: "The type of file being uploaded; it sets the allowed format and size limit.",
  },
  files_upload_status: { id: ids.upload },
  files_upload_chunk: {
    id: ids.upload,
    data: "This chunk's bytes as standard base64, at most 64 KiB once decoded.",
  },
  files_upload_finish: { id: ids.upload },
  files_upload_cancel: { id: ids.upload },
  files_details_save: {
    id: ids.file,
    expectedRevision:
      "The file's metadataRevision, from files_get or files_list.",
    title: keptTitle,
  },
  files_organize: {
    assets: files("organize"),
    collection: batchCollection,
    tags: batchTags,
  },
  files_publish: { assets: files("make public") },
  files_hide: { assets: files("make private") },
  files_delete: { assets: files("delete permanently") },

  // Photo albums
  albums_list: {
    search: "Text to find in an album's title; leave empty for all.",
  },
  albums_get: { id: ids.album },
  albums_create: {
    data: "The album's title, description, photos and layout; each photo's assetId is an image id from media_list.",
  },
  albums_save: {
    id: ids.album,
    expectedVersion: versions.album,
    data: "The complete album to save, replacing the draft; start from the draft in albums_get and change only what the user asked for.",
  },
  albums_publish: { id: ids.album, expectedVersion: versions.album },
  albums_unpublish: { id: ids.album, expectedVersion: versions.album },
  albums_delete: { id: ids.album, expectedVersion: versions.album },

  // Forms and their answers
  forms_list: {
    eventId:
      "Pass an event's id from events_list to list that event's forms; leave out to list the club's general forms.",
  },
  forms_get: { id: ids.form },
  forms_create: {
    kind: "What the form is for; it must suit the chosen template.",
    title: "The form's title; leave out to use the template's title.",
    templateId:
      "The form template to start from; it must suit the chosen kind.",
  },
  forms_duplicate: { id: ids.form, expectedRevision: formRevision },
  forms_save: {
    id: ids.form,
    expectedRevision: formRevision,
    definition:
      "The complete form definition, replacing the draft; start from the draft in forms_get and change only what the user asked for.",
  },
  forms_publish: { id: ids.form, expectedRevision: formRevision },
  forms_archive: { id: ids.form, expectedRevision: formRevision },
  forms_deletion_preview: { id: ids.form },
  forms_delete: {
    id: ids.form,
    expectedRevision: "The revision number shown by forms_deletion_preview.",
  },
  forms_settings_get: { id: ids.form },
  forms_settings_set: {
    id: ids.form,
    settings:
      "The alert recipients and retention to apply; start from the settings in forms_settings_get and change only what the user asked for.",
  },
  forms_webhook_get: { id: ids.form },
  responses_sources: {
    id: "Only return the form with this id; leave out to search all forms.",
  },
  responses_list: {
    formId: answeredForm,
    status: "Only return responses with this review status; leave out for all.",
  },
  responses_get: { id: ids.response },
  responses_status_set: {
    id: ids.response,
    formId: formOfResponse,
    expectedVersion: versions.response,
    status: "The review status the user asked to give this response.",
  },
  responses_delete: {
    id: ids.response,
    formId: formOfResponse,
    expectedVersion: versions.response,
  },
  responses_retention_preview: { formId: answeredForm },
  responses_retention_delete: { formId: answeredForm },
  responses_export: {
    formId: answeredForm,
    status: "Only export responses with this review status; leave out for all.",
    page: unusedPaging,
    pageSize: unusedPaging,
  },
  responses_export_read: {
    id: "The export's id, returned by responses_export.",
    offset: byteOffset,
  },

  // Events
  events_get: { id: ids.event },
  events_create: {
    title: "The event's name as shown to visitors.",
    description: "The event description shown to visitors; may be empty.",
    visibility: eventVisibility,
  },
  events_save: {
    id: ids.event,
    expectedVersion: versions.event,
    title:
      "The event's name as shown to visitors; pass the current title to keep it.",
    description:
      "The event description shown to visitors; pass the current text to keep it.",
    visibility: eventVisibility,
  },
  events_publish: { id: ids.event, expectedVersion: versions.event },
  events_unpublish: { id: ids.event, expectedVersion: versions.event },
  events_archive: { id: ids.event, expectedVersion: versions.event },
  events_cancel: {
    id: ids.event,
    expectedVersion:
      "The expectedVersion value from events_cancellation_preview.",
  },
  events_prepare_preview: {
    event:
      "The new event's details: title, description, start, end, time zone, venue and who may see it.",
  },
  events_prepare: {
    event: "The same event details you passed to events_prepare_preview.",
    template: "The same template choice you passed to events_prepare_preview.",
  },
  events_workspace: { id: ids.event },
  events_form_create: {
    id: ids.event,
    kind: "Whether the form collects enquiries about the event or registrations for it.",
    title: "The new form's title.",
  },
  events_module_set: {
    id: ids.event,
    expectedVersion: versions.event,
    key: "The event feature to turn on or off; events_blueprints lists the features and what each depends on.",
    operation: "Whether to turn the feature on or off.",
  },
  events_team: { id: ids.event },
  events_team_set: {
    id: ids.event,
    expectedVersion: versions.event,
    role: "The event role to give to or take away from this person.",
    operation: "Whether to give the role or take it away.",
    userId:
      "The account id (userId) from events_team of the member whose event role changes; leave it out when passing email.",
    email:
      "For a grant only, instead of userId: the approved member's exact email address, as the user gave it.",
  },
  events_manager_set: { id: ids.event, expectedVersion: versions.event },
  events_packages: { id: ids.event },
  events_package_save: {
    id: "The package's id from events_packages to change it; leave out to add a new package.",
    expectedVersion:
      "The package's version from events_packages; pass 0 when adding a new package.",
    sourceId:
      "The id of the booking source to link to the package, or null for none; reuse a sourceId shown by events_packages.",
    draft:
      "The package's complete details, replacing its draft; checkoutEnabled must be false.",
  },
  events_prizes: { id: ids.event },
  events_prize_save: {
    id: "The prize's id from events_prizes to change it; leave out to add a new prize.",
    expectedVersion:
      "The prize's version from events_prizes; pass 0 when adding a new prize.",
    draft:
      "The prize's complete details, replacing its draft; imageId is an image id from media_list and needs alt text.",
  },
  events_prize_publish: {
    id: "The prize's id, from events_prizes.",
    expectedVersion: "The prize's version, from events_prizes.",
  },
  events_registration_set: {
    expectedVersion: "The settings version, from events_registration_get.",
    formId:
      "The id of the event's registration form, from events_workspace; required when the club handles registration, otherwise null.",
  },
  registrations_list: {
    search:
      "Text to find in a registrant's name or email; leave empty for all.",
    status:
      "Only return registrations with this status; the default returns all.",
  },
  registrations_cancel: {
    id: "The registration's id, from registrations_list.",
  },
  guests_list: {
    page: "The page of access grants to return, starting at 1; candidates are paged with candidatePage.",
    pageSize:
      "How many candidates and how many access grants to return per page.",
    offset:
      "Not used by this tool; move through results with page and candidatePage.",
    search: "Text to find in a guest's name or email; leave empty for all.",
    source: "Only return guests from this source; the default returns all.",
  },
  guests_grant: {
    source: "The candidate's source, as guests_list showed it.",
    sourceId: "The candidate's id, from the candidates in guests_list.",
  },
  guests_revoke: {
    id: "The access grant's id, from the grants in guests_list.",
    expectedVersion: "The grant's version, from the grants in guests_list.",
  },

  // Calendar
  calendar_create: {
    definition:
      "The calendar's name, description, color, time zone, audience and which events it shows.",
  },
  calendar_save: {
    id: ids.calendar,
    expectedVersion: versions.calendar,
    definition:
      "The complete calendar details, replacing the draft; start from its draft in calendar_read.",
  },
  calendar_archive: { id: ids.calendar, expectedVersion: versions.calendar },
  calendar_restore: { id: ids.calendar, expectedVersion: versions.calendar },
  calendar_publish: { id: ids.calendar, expectedVersion: versions.calendar },
  calendar_schedule_create: {
    definition:
      "The activity's title, description, place, date, time, time zone, length and how it repeats.",
  },
  calendar_schedule_save: {
    id: ids.activity,
    expectedVersion: versions.activity,
    definition:
      "The complete activity details, replacing the draft; start from its draft in calendar_read.",
  },
  calendar_schedule_archive: {
    id: ids.activity,
    expectedVersion: versions.activity,
  },
  calendar_schedule_restore: {
    id: ids.activity,
    expectedVersion: versions.activity,
  },
  calendar_schedule_publish: {
    id: ids.activity,
    expectedVersion: versions.activity,
  },
  calendar_page_save: {
    expectedVersion: versions.calendarPage,
    definition:
      "The calendar page's title, introduction, calendars shown, view and time zone; start from page.draft in calendar_read.",
  },
  calendar_page_publish: { expectedVersion: versions.calendarPage },

  // Partner, sponsor and team profiles
  directory_create: {
    role: "The role shown on the profile, such as a position in the club; optional.",
    description: "The public description shown on the profile; may be empty.",
  },
  directory_save: { id: ids.profile, expectedVersion: versions.profile },
  directory_publish: { id: ids.profile, expectedVersion: versions.profile },
  directory_unpublish: { id: ids.profile, expectedVersion: versions.profile },
  directory_restore: { id: ids.profile, expectedVersion: versions.profile },

  // Projects
  projects_get: { id: ids.project },
  projects_create: {
    title: "The project's name.",
    status: "How far along the project is, as shown on its story.",
  },
  projects_save: { id: ids.project, expectedVersion: versions.project },
  projects_publish: { id: ids.project, expectedVersion: versions.project },
  projects_unpublish: { id: ids.project, expectedVersion: versions.project },
  projects_archive: { id: ids.project, expectedVersion: versions.project },
  projects_restore: { id: ids.project, expectedVersion: versions.project },

  // Members
  members_list: {
    search: "Text to find in a member's name or email; leave empty for all.",
    status:
      "Only return members with this membership status; the default returns all.",
    role: "Only return members with this club role; the default returns all.",
  },
  members_decide: {
    expectedVersion: versions.membership,
    status: "The membership status the user asked to apply to this member.",
  },
  members_role_set: {
    expectedVersion: versions.membership,
    role: "The club role the user asked to give this member.",
  },

  // Email
  communications_template_save: {
    key: templateKey,
    expectedVersion: versions.template,
    draft:
      "The template's subject, heading, body, button label and accent color; start from its draft in communications_templates.",
  },
  communications_template_publish: {
    key: templateKey,
    expectedVersion: versions.template,
  },
  communications_retry_response_alert: {
    id: ids.response,
    formId: formOfResponse,
    expectedVersion: versions.response,
  },
};
