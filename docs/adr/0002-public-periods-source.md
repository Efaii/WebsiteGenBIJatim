# Source public periods from a curated list, not empty database rows

- Status: **superseded** — the curated-source decision below is replaced by the database-source decision in this ADR (KLP T01 / issue #115).

## Current decision: database-backed registration and independent readiness

The canonical label registry is the distinct union of `Period.label` and labels decoded from existing `ProfileContent.periodSlug`. A Period remains owned by a Komisariat; the existing unique Komisariat–label pair is unchanged. Profile-only historical content retains its label and URL even without a corresponding Komisariat Period. There is no second manually edited registry and no new schema/table.

`GET /api/v1/periods` retains the canonical envelope and `{ periods, defaultPeriod }` shape. Without a content parameter it lists registered labels (including labels without published content). Additive `?content=awardee|program`, optionally scoped by `commissariatSlug`, selects only periods with the corresponding eligible public content: ACTIVE + PUBLISHED Membership for Awardee, the existing public-program projection predicate for Program kerja. Labels deduplicate and sort by numeric start/end year descending. The default is the first eligible label, or `null` for an empty set. Database failure propagates rather than inventing labels.

Profil readiness remains separate: its default is the latest registered label with ProfileContent, while registered labels without Profil still return `content: null`. Syntax parsing never establishes registration; public Awardee/structure and Profil read/save/upload boundaries resolve against the database registry. Existing label-to-slug URLs remain unchanged. Program and Membership tabs resolve independent scoped defaults when crossing the content boundary.

No migration or importer runs as part of this change. Before cutover, inventory the former curated labels against Period and ProfileContent in a reviewed database; any still-required label with neither backing record must be registered through the existing Admin master operation before switching source. In particular, verify the formerly exposed empty `2026/2027` link. Do not create fake ProfileContent merely to retain a URL. Retain database/media backups and verify counts, relationships and existing links; the code change itself is read-only and requires no content backfill. Rollback restores the old source behavior without deleting newly created Periods or content.

This replaces the earlier presentational choice because annual setup must work without a code release. A new master Period registers its label automatically but does not claim content readiness, copy old content, or change publication workflows.

## Superseded decision (historical rationale)

Public pages need a period selector (the Profil hover menu and list filters) that shows `2026/2027` before any data exists for it. We keep one curated list of period labels in the app and treat the database as the source of the data *within* a period, instead of inserting empty `Period` rows so a label appears.

## Considered Options

- **Insert empty `Period` rows for future periods.** Rejected: the clean initial-production source is verified against exact counts; adding empty period rows changes that verified shape for a purely presentational concern.
- **Show only periods that already have data.** Rejected: the operator wants `2026/2027` visible now as a forward-looking option.
- **Curated list (chosen).** One list drives the navbar and the filters; pages render an empty state when a period has no data.

## Consequences

A period label can exist in the UI without a database row, so code must not assume a `Period` row exists for every label. When a real `2026/2027` import happens, the curated list must be updated to match the imported label.

New public endpoints for this work live under `/api/v1/...` with the canonical response envelope; existing legacy public paths keep working.
