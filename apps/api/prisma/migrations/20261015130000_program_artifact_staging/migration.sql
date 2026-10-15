-- T11 / issue #126 — additive staging marker for private Program Kerja documents.
--
-- Purely additive: no column is dropped, renamed or narrowed, no DML runs here,
-- and no existing value is rewritten. Every existing `ProgramArtifact` row
-- becomes `visibility = 'LIVE'` through the column DEFAULT, which is exactly
-- what it already was in practice: the baseline upload path only ever inserted
-- directly-served documents, so no row changes meaning and no document loses
-- access. `storageKey` uniqueness and the `(programKerjaId, kind)` index keep
-- working unchanged.
--
-- Ordering: this directory sorts AFTER every migration directory that existed
-- when it was authored — 20261014090000_period_lifecycle,
-- 20261015090000_account_credential_delivery,
-- 20261015100000_sealed_cross_ticket_fields,
-- 20261015110000_program_media_gallery_cover and
-- 20261015120000_account_request_workflow — so it is the LAST migration in the
-- chain. Checked against the directory listing before naming.
--
-- Why a staging marker instead of a second table: a replacement document needs
-- the same metadata as the live one (kind, storageKey, filename, mime, size) and
-- only differs by WHICH revision references it and WHETHER it is served yet.
-- Reusing `ProgramArtifact` keeps one lifecycle, one download-eligibility rule
-- and one reference-aware retention query, instead of a parallel model that
-- would have to be kept in sync. The coordinator's schema lease permits this
-- explicitly: "Prefer reusing ProgramArtifact plus an explicit staging/version
-- marker over a new parallel table."
--
-- `revisionId` is deliberately NOT a foreign key. Revision rows are cancelled or
-- archived rather than deleted, and a historical document must not disappear
-- because a revision stopped being active — the row with a stale revision
-- reference has to stay readable as history. `ProgramMediaAsset` (T10) keeps its
-- FK because gallery members are per-revision working copies with no history
-- value; private documents are the opposite case.
--
-- Rollback: additive and reversible without data loss. `ALTER TABLE
-- ProgramArtifact DROP COLUMN visibility, DROP COLUMN revisionId; DROP INDEX
-- ProgramArtifact_programKerjaId_visibility_idx ON ProgramArtifact; DROP TYPE`
-- equivalent for the enum is not needed on MySQL (the enum is inline). The
-- files under the private storage root are never touched by this migration.

-- 1. Document state. Existing rows default to LIVE (directly served), so the
--    baseline behaviour of every already-uploaded Proposal/LPJ is preserved and
--    no legacy document becomes unreachable.
ALTER TABLE `ProgramArtifact`
  ADD COLUMN `visibility` ENUM('LIVE', 'STAGED', 'SUPERSEDED') NOT NULL DEFAULT 'LIVE',
  ADD COLUMN `revisionId` VARCHAR(191) NULL;

-- 2. Listing private documents by state, which is how the served document is
--    selected and how staged replacements are found for a revision.
CREATE INDEX `ProgramArtifact_programKerjaId_visibility_idx`
  ON `ProgramArtifact` (`programKerjaId`, `visibility`);
