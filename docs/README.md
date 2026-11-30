# RotaPress documentation

RotaPress is a pre-release website and administration application for clubs.
Start with the [project overview](../README.md) and review the
[current limitations](development/roadmap.md).

## Install and operate

- [Host your club](guides/hosting.md): server requirements, installation, updates and recovery.
- [Shared hosting](guides/shared-hosting.md): cPanel and other Node hosting with MariaDB, without Docker.
- [Automatic updates](guides/automatic-updates.md): signed releases that shared-hosting installations install themselves.
- [Run locally](development/local-development.md): development setup, services and owner recovery.
- [Set up the first email sender](guides/email-setup.md): deliver owner verification before administration is available.
- [Report a vulnerability](../SECURITY.md): private reporting and supported versions.

## Website and content

- [Pages and media](guides/cms-and-media.md): visual editing, shared content, club identity and uploads.
- [Projects](guides/projects.md): showcase volunteer actions, community initiatives and outcomes.
- [Website templates](guides/website-kits.md): install and customize an editable website.
- [Website publication](guides/website-publication.md): publish reviewed drafts or update menus.
- [Scheduled publication](guides/scheduled-publication.md): schedule a saved page revision.
- [RotaPress brand assets](guides/rotapress-brand.md): use the product logo and repository artwork.

## Members, forms and calendars

- [Member portal](guides/member-portal.md): personal accounts and bookings.
- [Forms](guides/forms.md): build forms, share them and review private responses.
- [Calendar](guides/calendar.md): activities, recurrence, imports, subscriptions and reminders.

## Events

- [Events](guides/events.md): create, manage and publish an event.
- [Event page design](guides/event-page-design.md): edit the event's public page.
- [Event registration](guides/event-registration.md): configure free registration.
- [Event copies and cancellation](guides/event-presets.md): reuse configuration and manage cancellation.
- [Guest portal](guides/guest-portal.md): grant private event access.
- [Prize gallery](guides/event-prizes.md): manage prizes and their public showcase.
- [Entry register](guides/event-entries.md): review demonstration entries.
- [Draws and winners](guides/event-draws.md): run a demonstration draw.

## Integrations and AI

- [Email](guides/email.md): senders, templates and delivery.
- [Google sign-in](guides/google-authentication.md): staff authentication and managed domains.
- [Luma](guides/luma.md): event links, imports and purchase records.
- [AI & API connections](guides/ai-and-api.md): choose access and prepare private content with an assistant.
- [REST reference and tester](guides/api-reference.md): endpoints, schemas and request examples.
- [MCP clients](guides/mcp-clients.md): connect Claude, Codex and model-provider APIs.
- [OAuth connections](guides/automation-oauth.md): connect an assistant through sign-in and consent.
- [Automation media](guides/automation-media.md): upload and inspect private images.
- [AI visual review](guides/automation-preview.md): inspect saved page designs on desktop and phone.

## Contribute and develop

Read [Contributing](../CONTRIBUTING.md) and the [Code of Conduct](../CODE_OF_CONDUCT.md)
before opening an issue or pull request.

- [Architecture](development/architecture.md): code layout, data model and security boundaries.
- [Container hosting contract](development/hosting.md): runtime, persistent storage and recovery.
- [Portable hosting plan](development/portable-hosting.md): shared hosting without Docker, MariaDB engine and status.
- [Testing](development/testing.md): commands, critical scenarios and browser journeys.
- [Security testing](development/security-testing.md): attack surfaces and assessment methods.
- [REST/MCP extension contract](development/automation.md): operations, schemas, prompts and compatibility checks.
- [AI workflows](development/automation-workflows.md): website and event preparation.
- [REST/MCP security](development/automation-security.md): authorization and data boundaries.
- [Product UX rules](development/product-ux.md), the [Settings structure and wording guide](development/settings-and-wording.md) and [shared administration workspaces](development/admin-workspaces.md).
- [Calendar provider contributions](contributing/calendar-providers.md).
- [Website template authoring](../skills/rotapress-website-template/SKILL.md).
- [Roadmap](development/roadmap.md): current limitations and planned work.
