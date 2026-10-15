# Sistem kepengurusan lintas periode tanpa coding

## Problem Statement

Pengelola GenBI Jatim sedang menyiapkan website agar pergantian kepengurusan setelah 2025/2026 dapat dioperasikan sendiri oleh Admin Global, Sekretaris umum, dan Sekretaris divisi. Pengurus berikutnya tidak boleh membutuhkan developer, terminal, seed, importer khusus, atau perubahan kode untuk menyiapkan Periode, Divisi, akun, Awardee, Program kerja, dan Berita.

Kemampuan yang sudah ada belum membentuk siklus operasional yang lengkap. Pengelolaan master dan akun tersedia tetapi masih terpusat pada Admin Global; belum ada pengajuan akun Divisi oleh Sekretaris umum, penyerahan kredensial satu kali yang dapat dipulihkan, lifecycle penutupan Periode, atau pemisahan menyeluruh hak membaca histori dari hak mengubah periode penugasan. Daftar periode publik masih berupa daftar tetap dalam kode. Form Program kerja belum mencakup kebutuhan konten dan dokumentasi yang lengkap. Impor Awardee juga harus dapat mengatasi variasi nama Divisi secara operasional tanpa normalisasi kode ulang.

Pengguna tidak ingin sistem yang hanya menyalin Divisi dari periode lama. Periode baru harus dapat disiapkan dari nol, sementara data, dokumentasi, dan histori lama tetap utuh, dapat dibaca sesuai kewenangan, dan tidak berubah akibat pengisian periode baru.

## Solution

Sediakan satu siklus kepengurusan berbasis website: Admin Global membuka Periode dan membuat akun Sekretaris umum; Sekretaris umum menyusun Divisi dan mengajukan akun Sekretaris divisi; Admin Global menyetujui; kredensial sementara diserahkan secara aman; pengurus memasukkan data, memeriksa pratinjau publik, dan mengajukannya untuk diterbitkan. Setelah pekerjaan selesai, periode ditutup bagi perubahan oleh sekretaris tanpa memutus akses baca histori atau operasional Berita.

Awardee mendukung input manual serta impor Excel dengan template kontekstual dan pemetaan nama Divisi. Program kerja sepenuhnya diinput manual dengan deskripsi paragraf, editor teks kaya untuk KPI/Target, Dampak, dan Evaluasi, jadwal fleksibel, paling banyak enam gambar dengan satu cover yang tetap menjadi bagian galeri, serta Proposal/LPJ privat. Berita menggunakan editor website dan tidak dibatasi Periode. Ketiganya mempunyai halaman pratinjau terpisah yang menggunakan presentasi publik yang sama tanpa membocorkan draft.

Gunakan bahasa visual admin clean yang sudah disepakati: putih, garis tipis, radius kecil, bayangan minimal, biru GenBI untuk aksi, serta pola navigasi, formulir, tabel, review, validasi, dan status yang konsisten. Daftar periode publik bersumber dari database, dengan kesiapan konten yang terpisah untuk Awardee, Program kerja, dan Profil.

## User Stories

### Periode, Divisi, dan kesiapan kepengurusan

1. As an Admin Global, I want to create a future Periode through the website, so that the next administration can start without a developer or script.
2. As an Admin Global, I want to manage Periode per Komisariat while retaining a shared period label, so that all nine Komisariat can prepare independently without duplicating public filter labels.
3. As an Admin Global, I want the same global account to remain valid across Periode, so that annual handover does not require replacing the central administrator.
4. As a Sekretaris umum, I want to create the Divisi of my assigned Komisariat–Periode from scratch, so that a new administration is not dependent on the previous structure.
5. As a Sekretaris umum, I want to optionally copy and adapt the previous Periode's Divisi names, so that setup is faster without copying members, accounts, or programs.
6. As a Sekretaris umum, I want each Divisi to use its official local name, so that differences between Komisariat are respected.
7. As a Sekretaris umum, I want to correct a Divisi name without breaking its existing relationships, so that accounts, members, and programs remain connected.
8. As an Admin Global, I want deletion of an in-use Periode or Divisi to be blocked with an explanation, so that operational data is not orphaned.
9. As an operator, I want to see period openness, setup readiness, and publication readiness separately, so that an open but incomplete Periode is not mistaken for published content.
10. As an operator, I want my role, Komisariat, Periode, and Divisi context to remain visible, so that I do not enter data into the wrong scope.

### Akun dan pengajuan

11. As an Admin Global, I want to create a Sekretaris umum account through the website, so that the next administration does not need centrally coded account provisioning.
12. As an Admin Global, I want one active role account per operational scope, so that account ownership is clear and duplicate office accounts are prevented.
13. As a Sekretaris umum, I want to request an account for each existing Divisi in my assigned open Periode, so that six Divisi can receive six distinct scoped accounts.
14. As a Sekretaris umum, I want to see the status and rejection reason of each account request, so that I can follow up without contacting a developer.
15. As an Admin Global, I want to approve or reject account requests with their scope visible, so that only authorized operators receive access.
16. As an Admin Global, I want to create a division account directly when needed, so that I can support setup without bypassing scope and uniqueness checks.
17. As an Admin Global, I want duplicate requests and simultaneous approvals to produce at most one active account, so that concurrency cannot duplicate privileges.
18. As a Sekretaris umum, I want approved account credentials to be available only through my authorized account, so that another Komisariat cannot retrieve them.
19. As an operator, I want approval, credential availability, and first-login completion to be shown as different facts, so that account approval is not confused with successful onboarding.

### Kredensial dan pemulihan

20. As a Sekretaris umum, I want a clear one-time-password warning before opening credentials, so that I can prepare to save and deliver them securely.
21. As a Sekretaris umum, I want to copy credentials and download a Markdown handover file during one disclosure session, so that I can deliver them without manually transcribing the password.
22. As a Sekretaris umum, I want a network retry not to create another account or silently consume an unopened credential, so that a failed connection does not create an operational dead end.
23. As a Sekretaris divisi, I want to be forced to replace the temporary password on first login, so that the initial handover password is not my permanent credential.
24. As a Sekretaris umum, I want to request a password reset for a division account when credentials are lost, so that carelessness or failed delivery can be recovered without a new account.
25. As an Admin Global, I want to approve reset requests or reset an account directly, so that recovery remains centrally authorized.
26. As an account holder, I want a reset to invalidate the old password, old sessions, and obsolete disclosure grants, so that an older credential cannot remain useful.
27. As an Admin Global, I want to disable accounts separately from closing a Periode, so that former operators lose access only through an explicit account decision.
28. As an operator, I want permanent passwords and temporary credentials to be absent from logs, public storage, and ordinary account listings, so that operational convenience does not expose secrets.

### Awardee dan impor Excel

29. As a Sekretaris umum, I want to input an Awardee manually for my assigned open Periode, so that I can handle individual entries without an Excel file.
30. As a Sekretaris umum, I want to download a template with the Divisi available in my scope, so that my spreadsheet matches the current administration.
31. As a Sekretaris umum, I want to upload Awardee Excel through the website, so that batch entry does not require a CLI importer.
32. As a Sekretaris umum, I want to map a name such as Medkom to the official Media Komunikasi Divisi, so that spelling variations do not prevent a valid import.
33. As a Sekretaris umum, I want a mapping to apply to matching source values in my Komisariat–Periode only, so that it neither renames official Divisi nor affects other Komisariat.
34. As a Sekretaris umum, I want unmatched Divisi to require explicit selection instead of fuzzy guesses or automatic creation, so that members are not assigned to the wrong group.
35. As a Sekretaris umum, I want to keep a member without a Divisi when appropriate, so that the system does not invent a Non Staff division.
36. As a Sekretaris umum, I want row numbers, explanations, and counts for new, updated, unchanged, invalid, duplicate, and ambiguous entries, so that I can correct a batch before committing it.
37. As a Sekretaris umum, I want unresolved errors to block the whole batch, so that no partial import is silently accepted.
38. As a Sekretaris umum, I want stale previews to be rejected when source data changes, so that an older preview cannot overwrite newer work.
39. As a Sekretaris umum, I want both a change preview and a public-directory preview, so that I can verify the data and its final presentation before submission.
40. As an Admin Global, I want Awardee submissions and mapping context to be reviewable, so that publication remains an explicit administrative decision.
41. As a visitor, I want an existing published Awardee entry to remain visible while an update is reviewed, so that draft editing does not remove approved public information.

### Program kerja manual

42. As a Sekretaris divisi, I want to create Program kerja using a complete manual form rather than Excel, so that I can manage the activity directly through the website.
43. As a Sekretaris divisi, I want Komisariat, Periode, and Divisi to come from my account and be read-only in the form, so that I cannot accidentally or deliberately create another division's program.
44. As a Sekretaris divisi, I want to write the description as descriptive paragraphs, so that the program has readable narrative context.
45. As a Sekretaris divisi, I want separate rich-text fields for KPI/Target, Dampak, and Evaluasi, so that plans and results can be written as paragraphs, bullets, or numbered lists.
46. As a Sekretaris divisi, I want Enter to continue a list and an empty list item to end it, so that editing behaves like a familiar word processor.
47. As a Sekretaris divisi, I want selecting four paragraphs and choosing a numbered list to create four numbered items, so that formatting does not require manual numbering.
48. As a Sekretaris divisi, I want to mix paragraphs and lists without switching a destructive input mode, so that changing presentation does not erase content.
49. As a Sekretaris divisi, I want to use a single date, a date range, or a text schedule, so that recurring activities do not need invented calendar dates.
50. As a Sekretaris divisi, I want to save incomplete drafts and add results later, so that I do not have to invent Dampak, Evaluasi, photos, or an LPJ before the event.
51. As a Sekretaris divisi, I want execution status to remain separate from publication status, so that a planned activity can be published without being marked completed.
52. As a Sekretaris divisi, I want to upload at most six images and select one as cover, so that the list card has a deliberate image without creating a seventh gallery item.
53. As a Sekretaris divisi, I want the cover image to remain inside the gallery, so that visitors can view it with the other documentation.
54. As a Sekretaris divisi, I want to choose another cover before saving when I delete the current cover and images remain, so that the public card never points to a deleted file.
55. As a Sekretaris divisi, I want to retry an individual failed upload, so that I do not need to upload all images again.
56. As a Sekretaris divisi, I want to manage image order and alternative text, so that documentation is understandable and accessible.
57. As a Sekretaris divisi, I want to attach a Proposal and an LPJ as private artifacts, so that authorized reviewers can inspect documents without publishing them.
58. As a Sekretaris divisi, I want to preview and submit a program without requiring documentation images, so that planned or undocumented activities can still be recorded honestly.
59. As a Sekretaris divisi, I want to propose a revision to my published program during my assigned open Periode, so that results can be completed without bypassing review or editing another period's history.
60. As a visitor, I want the current published version and its media to remain available until a revision is approved, so that editing a draft does not damage the live program.

### Berita, preview, review, dan histori

61. As an active secretary, I want to write and submit Berita for my Komisariat after my assignment Periode closes, so that news operations are not stopped by period closure.
62. As a secretary, I want Berita to be independent of Periode and Divisi selection, so that it follows the Komisariat rather than an annual data-entry window.
63. As a news author, I want edit ownership to be explicit, so that another account does not gain permission to change my draft merely by belonging to the same Komisariat.
64. As an operator, I want a separate authenticated public preview for Awardee, Program kerja, and Berita, so that I can inspect the real presentation without publishing a draft.
65. As an operator, I want unsaved edits to be saved as draft before preview or clearly identified as unsaved, so that I am not misled by a preview of older content.
66. As an Admin Global, I want a consistent review queue with scope filters and a mobile-friendly detail view, so that I can process submissions efficiently.
67. As an Admin Global, I want rejection to require a reason and publication to be one atomic decision, so that authors can correct their work and nothing gets stuck halfway through approval.
68. As an Admin Global, I want revisions to show differences from the published version, so that the review decision is informed.
69. As an operator, I want to distinguish an empty queue from a failed load, so that a service error is not mistaken for completed work.
70. As an Admin Global, I want to inspect unfinished work before closing a Periode, so that draft and pending submissions are not silently stranded.
71. As a secretary, I want all permitted historical Periode to remain readable, so that the next administration can learn from earlier work without an arbitrary two-year limit.
72. As a Sekretaris umum, I want to read my Komisariat's historical Awardee while only changing my assigned open Periode, so that continuity does not grant unrestricted editing rights.
73. As an operator, I want period closure to block every secretary write path including old open forms and direct API requests, so that read-only history is enforced consistently.
74. As an Admin Global, I want to correct closed-period Awardee and Program kerja with a recorded reason, so that historical errors can be fixed without reopening the period or replacing the global account.
75. As a visitor, I want future period choices to appear from published database content, so that a period such as 2027/2028 does not need a code release.
76. As a visitor, I want Profil readiness to remain independent of Awardee and Program kerja readiness, so that publishing a member does not pretend that the annual Profil is complete.
77. As an operator, I want consistent clean tables, forms, status labels, and error messages on desktop and mobile, so that I can work without relearning each screen.
78. As a keyboard or assistive-technology user, I want labeled controls, visible focus, linked validation errors, and alternatives to drag-only interactions, so that I can complete the same workflows.
79. As an Admin Global, I want audit records of sensitive decisions without password contents, so that office-account actions can be investigated without exposing credentials.
80. As an operator, I want existing historical text, images, documents, and relationships preserved during migration, so that adopting the new workflow does not destroy the previous administration's archive.

## Implementation Decisions

### 1. Scope, vocabulary, and baseline

- Use the domain vocabulary Komisariat, Periode, Divisi, Membership, Awardee, Program kerja, Berita, Admin Global, Sekretaris umum, and Sekretaris divisi. Membership is not a login account; Awardee remains the public projection of eligible Membership, not an unrelated duplicate dataset.
- Extend existing master-data, account/session/assignment, membership-import, program lifecycle/revision, news lifecycle, storage, audit, public projection, rich-text, and admin presentation modules. Reuse established services and interfaces instead of replacing the CMS or adding a second admin application.
- Existing manual input and master/account creation are partial foundations, not proof that this end-to-end capability is complete.
- Copying Divisi is optional and copies names only within the same Komisariat. It never copies accounts, members, program content, documents, aliases, or approval history implicitly.
- This spec supersedes the proposal for Program kerja Excel import. Awardee alone needs Excel import in this scope; Program kerja and Berita are entered manually.

### 2. Periode lifecycle and readiness

- Periode remains scoped to one Komisariat and a label; uniqueness of that pair is retained. Add explicit open/closed lifecycle data and the metadata needed to audit closure. Do not derive closure solely from the calendar year, label, or an account's age.
- Admin Global creates and closes Periode. Sekretaris umum manages Divisi only inside the assigned open Komisariat–Periode. Sekretaris divisi reads its context but cannot administer the master list.
- Display openness, setup readiness, and public-content availability separately. Division count, account approval, and public publication are not interchangeable status values.
- Before closure, summarize outstanding drafts, submissions, revisions, and account requests. The ordinary close action requires unresolved work to be addressed; do not introduce silent cancellation or an undocumented force-close path.
- Closing makes Awardee and Program kerja secretary operations read-only, including create, update, import preview/commit, submit, revisions, and media/document mutations. New division-account provisioning for that closed Periode is blocked; existing-account password recovery remains allowed for an otherwise authorized active account because News access can continue. Enforce the current lifecycle at mutation time, not only when the form first loads.
- Closure does not revoke the account, erase history, change published visibility, or stop Berita. Account disablement remains a separate Admin Global action.
- Admin Global can correct closed-period Awardee and Program kerja without reopening. Require an explicit correction action/reason and audit old/new state. Preserve the existing publication/revision model rather than making a closed-period bypass silently publish arbitrary drafts.
- Existing periods require an explicit reviewed lifecycle backfill. Do not automatically close all past-looking labels or close operational 2025/2026 merely by installing code. The agreed operational closure can be performed deliberately after migration verification.

### 3. Divisi identity and safe management

- Divisi uses stable identity within Komisariat–Periode. The official local name is the display name; no cross-Kom is merged from similar names or functions.
- Add scoped rename support without changing identity, moving the Divisi, or propagating changes to another Periode. Normalize harmless whitespace/case for validation and reject duplicate names with friendly errors backed by database constraints.
- Sekretaris umum cannot rename/delete closed-period Divisi. Admin corrections must be explicit and audited where they affect closed history. Reject moving an in-use Divisi between scopes.
- Delete only unused Divisi/Periode and explain dependencies including accounts, membership, programs, previews, or mappings. Do not cascade-delete operational history.
- No automatic division continuity is inferred across periods. A program from an earlier Periode remains owned by that earlier Divisi identity even if names are similar.

### 4. Role, assignment, and read/write authorization

- Admin Global remains unscoped and uses the same account across Periode. Sekretaris umum has Komisariat–Periode assignment; Sekretaris divisi additionally has Divisi assignment. New secretary accounts are created per Periode rather than silently transferring old account scope.
- Keep one active operational account per secretary role/scope. Validate uniqueness when creating directly, submitting/approving a request, or enabling an existing account; deactivation retains audit history. Do not equate the current one-active-assignment-per-account rule with this new role/scope uniqueness rule.
- Separate historical read policy from mutation policy. Sekretaris umum can read Awardee history for its Komisariat across all retained Periode, but mutate only its assigned open Periode. The period filter is a read context, not an assignment switch.
- Preserve approved/published cross-Kom program browsing and authorized document rules. Reading history does not expose another Komisariat's private drafts or broaden Sekretaris divisi into Awardee administration.
- Display role, Komisariat, Periode, Divisi when applicable, and open/read-only status consistently. Never accept a client-selected scope that contradicts the authenticated assignment.
- Enforce authorization on every API operation, asset retrieval, request-detail lookup, and credential retrieval. Disabled accounts and expired/revoked sessions cannot continue using previously opened screens.

### 5. Account requests and approval

- Admin Global creates Sekretaris umum through the existing account-management surface. No public registration or unapproved self-service role selection is introduced.
- Sekretaris umum requests Sekretaris divisi accounts for existing Divisi in the assigned open scope. It cannot request Admin Global privileges, another Komisariat, or an arbitrary future assignment.
- Extend account administration with persistent account/reset request records: requester, request type, target scope/account, pending/approved/rejected outcome, reviewer, timestamps, reason where applicable, and resulting account relationship. Approval metadata and credential-delivery state remain distinct.
- Approval of a new-account request atomically records the decision, creates exactly one scoped active account/assignment, generates a temporary credential, sets mandatory password change, and writes audit metadata. Failure must not leave an approved request without its account.
- Block duplicate pending requests and duplicate active accounts with database-backed constraints or equivalent atomic claims. A repeated request/decision returns its current result or a clear conflict, never a second account.
- Rejection requires a reason. The Sekretaris umum can correct the issue and submit an explicit new request; do not mutate an already-decided request's history.
- Admin Global can create an account directly using the same scope, uniqueness, temporary-password, and audit rules. Show request approval, credential availability, retrieval completion, and first password change as separate indicators.

### 6. Temporary credentials, Markdown download, and recovery

- Generate random temporary passwords using a cryptographically secure source; retain the existing secure permanent-password hashing approach. Do not put credentials in request text, audit payloads, logs, query strings, public files, or normal account-list responses.
- Display the warning before disclosure: password is shown once; save/download it before leaving; if lost, request reset; first login requires replacement.
- One-time means one authorized bounded disclosure session, not one allowed button click. The session can offer copy username, copy password, download credentials as Markdown, and an explicit completion action. Simply listing requests or opening the page must not consume disclosure.
- The Markdown file contains login URL, username, role/scope, temporary password, first-login steps, and a confidentiality/deletion warning. It contains no permanent-password hash or unrelated account data. Download through an authorized private/no-store response or in-memory browser export; do not persist a plaintext downloadable server artifact.
- If temporary delivery needs persistence, use encrypted, short-lived storage with server-side key/configuration validation and controlled expiry. Fail closed when secure configuration is missing; never fall back to plaintext storage. Erase or invalidate the temporary disclosure material when consumed, expired, reset, or the password is replaced.
- A bounded retry associated with the same authenticated disclosure session must not duplicate account creation or let another session reclaim a consumed secret. Use explicit lifecycle/atomic claims and no-store responses. Browser receipt is not proof that a human saved the file; a true exactly-once human delivery guarantee is not claimed. Ambiguous or expired delivery falls back to reset.
- Disclosed credentials are available only to the requesting authorized Sekretaris umum or the authorized direct-creation Admin flow, not other secretaries or request-list viewers. A new Sekretaris umum account's initial credentials are handed over by Admin Global through the same safe direct-creation principles.
- First temporary-password authentication leads to a restricted password-change flow; ordinary CMS operations are unavailable until change succeeds. Allow password managers/paste. Enforce current password rules and prevent the temporary password from remaining the permanent password.
- Sekretaris umum requests reset only for the division accounts in its scope. Admin Global approves or resets directly. Reset atomically invalidates the old password, sessions, and delivery grants, issues a new temporary credential, and requires replacement again. It does not recreate the account or lose content authorship/history.
- Deactivating an account revokes sessions and retrieval eligibility. Closing Periode alone does not do so. Existing Admin Global recovery remains an administrative deployment concern; this feature does not promise recovery from loss of every administrator credential.

### 7. Admin information architecture and design system

- Continue the shared clean admin visual direction rather than redesigning the whole site: white background/surfaces, thin borders, minimal shadow, GenBI blue for actions/focus, semantic colors for status/validation, existing font and existing icon family.
- Shared clean geometry: buttons/inputs 6 px, panels 10 px, badges 4 px; consistent spacing based on the existing 4/8 px rhythm. Do not restyle public components or unrelated admin modules by changing a global radius token.
- Standard page pattern: title and short explanation; primary action; visible role/scope/lifecycle context; filters; table/form/content; pagination or save actions. Restrict the number of competing primary actions.
- Reuse shared page headers, fields, buttons, status badges, read-only banners, validation summary, dialogs, table/filter patterns, media manager, and rich-text editor. Do not implement one-off styling for each new workflow.
- Extend role-filtered navigation: Admin Global retains data, approvals and account management; Sekretaris umum gets scoped Divisi and division-account requests in addition to Awardee/News; Sekretaris divisi gets own programs, program history/cross-Kom browsing, and News. Use clear account/reset review grouping without forcing an unrelated dashboard/sidebar redesign.
- Desktop review uses queue plus detail; mobile uses a focused full-screen detail. Forms become one column on mobile, not clipped desktop layouts. Toolbars remain usable, sticky actions do not obscure content/focus, and controls cannot depend solely on hover.
- Label all controls, use visible keyboard focus, non-color status labels, appropriate announcements, adequate contrast, and buttons/keyboard alternatives for reordering. Failed submit presents a focused linked error summary plus field-specific errors; a toast alone is insufficient.
- Keep motion subtle and honor reduced-motion preference. No new design library, font, icon package, ornamental gradients, dashboard charts, or glass-style panels are required.

### 8. Awardee manual input, template, mapping, and history

- Preserve manual entry and Excel import through the website. General-secretary import scope is locked to the assignment; Admin Global explicitly chooses a real Komisariat–Periode. A closed period cannot be used through a secretary's import path.
- Template columns remain compatible with the existing Awardee contract; document them clearly. Add scope-specific official Divisi choices/guidance. Template dropdowns improve entry but never replace server validation.
- Require a prepared Periode/Divisi list before the scoped import path. A truly divisionless member remains valid with no division; never invent a Non Staff division or silently treat an unknown nonempty name as blank.
- Match exact normalized official names or existing accepted scoped mappings; unknown nonempty values require explicit user mapping. No fuzzy assignment and no automatic master creation.
- Sekretaris umum can select mappings within the preview and apply a source value to matching rows in the same scope. Mapping is not official renaming or global normalization. Persist the explicit mapping with the preview/proposed batch so validation and draft commit can complete without a separate preapproval round. Admin sees that mapping with the submitted data; only the accepted scoped mapping may be promoted to a reusable approved alias when the batch is approved. A rejected/unsubmitted mapping cannot become an automatically trusted alias for later imports or another scope. Preserve the existing Admin alias-review authority without making it a hidden prerequisite for an operator-completable preview.
- Show row numbers, original value, selected target, classification, errors, and totals for new/updated/unchanged/invalid/ambiguous/duplicate rows. Block the whole commit while blocking issues remain; no silent partial save or identity merging based only on a shared name.
- Flow: template/upload, validation and mapping, data-change preview, public-directory preview, save draft, submit, Admin review. Scope changes invalidate preview after warning. Expired previews can be recreated; changed baseline data requires refresh rather than overwriting.
- Rejected batches remain in history and can be replaced through an explicit corrected-file/new-preview flow. Whole-batch decisions and individual manual decisions retain their established distinctions; no mass approval shortcut is added.
- Preserve the current published Awardee while an update is drafted/reviewed. Store proposed changes separately from live publication state; rejection must not remove the previously approved public entry. Publication atomically replaces the approved projection.
- Historical Awardee for the secretary's own Komisariat remains readable across all retained periods. Default period selection can favor the assigned/current context, but there is no two-year retention/access limit.

### 9. Manual Program kerja form, text, and schedule

- No Program kerja Excel upload or bulk-import endpoint/UI is added. Do not adapt the destructive historical CLI importer into this workflow.
- Form sections: identity/planning; outcome fields; documentation gallery; private artifacts. Retain existing useful fields such as title, objectives and execution format. A single form with clear section navigation is preferred over a forced multi-screen wizard.
- Komisariat, Periode, and Divisi are visible locked context from the authenticated Sekretaris divisi assignment. Only that role's own current open-period program can be created/edited/revised; Admin uses explicit management/correction surfaces. Sekretaris umum remains a reader of programs, not a division-program author.
- Description is narrative plain paragraphs, not a list-mode field. Do not mechanically enforce whether prose is semantically descriptive or rewrite the user's text. Preserve existing legacy description rendering.
- KPI/Target, Dampak, and Evaluasi are separate shared rich-text fields supporting paragraphs, unordered and ordered lists. No destructive mutually exclusive mode switch is needed. Preserve mixed paragraphs/lists, Enter continuation, empty-item list exit, multi-paragraph selection-to-list, undo/redo, and safe pasting. Visible editor behavior must be verified in a browser rather than inferred from toolbar presence.
- Extend the existing shared sanitizer/rendering boundary, consistent with ADR 0017. Store only sanitized supported markup; unsafe scripts, event attributes, and link schemes cannot execute. Continue safely rendering legacy plain text without blindly treating every old string as HTML.
- Schedule supports one date, a valid start/end range, or nonempty text for recurring/conditional timing. Do not invent dates, require a calendar date for text schedules, or parse arbitrary schedule text at runtime. Preserve ADR 0008/0009: confirmed date chronology only, range end as calendar marker, descriptive schedule retained, and consistent preview/public labels.
- Draft saving allows incomplete fields. Submission requires title, narrative description, KPI/Target, execution format, a valid schedule, and any already-established required planning fields; show the actual missing fields. Dampak, Evaluasi, images, and LPJ are not required before the activity; do not invent outcomes or require images to submit. Retain existing Proposal requirements only where the established lifecycle requires them; this spec does not newly mandate a Proposal at draft creation.
- Execution status remains independent of publication status. Saving a draft or updating execution details does not bypass approval or falsely mark a planned activity completed.
- Save responses must preserve unchanged fields and program identity; do not drop legacy content by using an incomplete new payload.

### 10. Gallery, cover, and private documents

- Model an ordered gallery of at most six images and an explicit cover reference to a member of that gallery. Cover is not a separate seventh upload. Preserve legacy photo compatibility through the existing adapter/projection boundary rather than exposing persistence fields as a new public contract.
- With images present, exactly one must be selected as cover before saving a complete gallery change. No images is valid and means no cover. Deleting a selected cover while others remain asks for a replacement; deleting all clears it. Changing cover does not duplicate files or reorder images implicitly.
- Display thumbnail, filename, upload progress/success/failure, cover marker, select-cover, replace/delete, order controls, and alternative text. Reordering is not drag-only.
- Validate actual file type, size, ownership and scope server-side, not just filename or client accept attributes. Reuse existing image/PDF limits and document visible limits before upload; do not arbitrarily increase them. Enforce the six-image limit in the final stored revision as well as the UI.
- An individual failed upload can be retried without reuploading successful assets. Unsaved/failed uploads cannot become a broken live cover; prevent a false saved-state indicator.
- Stage new media for drafts/revisions. Neither replacement nor deletion can change media still referenced by the published version, another active draft, or historical retained content. Cleanup is reference-aware; do not bulk-delete shared uploads.
- Proposal and LPJ remain private authenticated artifacts. Admin Global can inspect submitted artifacts during review; cross-Kom secretary downloads retain approved-content eligibility. Public endpoints, previews without authentication, and guessed static paths never expose these artifacts. Responses are private/no-store.

### 11. Revisions and publication consistency

- Reuse and complete the existing Program kerja revision lifecycle, including the missing requester UI tracked in issue #92. Provide create/edit revision, preview, submit, review diff, rejection reason, and approve/publish actions; do not create a second conflicting revision system.
- Secretary revision permission is restricted to owned programs in the assigned open Periode. It does not authorize the next administration to edit a predecessor's historical program. Admin corrections are the explicit exception described above.
- Live content/media remain unchanged until a revision is approved. Rejection retains the old public version and the proposed revision/history. Approval atomically promotes the new content, cover/gallery and eligible artifact state.
- Apply the same live-vs-proposed principle to published Awardee updates. Keep existing News revision semantics and extend author-facing behavior only as needed for this end-to-end flow.
- Publication is one consistent server-side decision, not a UI sequence that can stop at APPROVED. Use existing conditional transition patterns, transactional persistence where appropriate, and safe asset promotion/cleanup on conflict.

### 12. Berita without Periode boundaries

- Preserve ADR 0016: both secretary roles can write/submit Berita in their Komisariat, Admin Global can publish, and no additional Sekretaris umum approval layer is introduced for news.
- Do not add mandatory Periode/Divisi fields or block News when an assignment Periode is closed. Account status and Komisariat access still apply. An active old-period account can continue News; an explicitly disabled account cannot.
- Preserve central GenBI Jatim channel behavior for Admin Global and existing byline conventions; do not attach central News to an arbitrary Komisariat or display Divisi in public attribution.
- Make authorship ownership explicit: secretaries may read their Komisariat's news list but do not gain write rights to another account's draft merely by sharing Komisariat. Admin retains authorized management. Assess legacy author metadata conservatively; do not guess ownership or make all legacy drafts freely editable.
- News stays a manual editor/media flow. No generic news Excel importer or reuse of the custom historical news script is included.

### 13. Public previews and unsaved state

- Awardee, Program kerja, and Berita each have a separate authenticated preview page, using the same public presentation/view-model boundary as the visitor surface.
- Public-facing content layout, list formatting, schedules, cover/gallery and empty values must match. An admin-only preview banner and navigation are allowed; private Proposal/LPJ and admin metadata are not inserted into the public layout.
- Mark preview clearly as not published. It is not indexed, included in sitemap, or accessible via a public content endpoint; no cache leaks across users/scopes.
- Unsaved editing must trigger save-draft-and-preview or an explicit unsaved warning. Saving for preview never submits or publishes. Return-to-editor preserves the relevant record/revision and does not destroy the form.
- Awardee preview composes the prospective directory within its Komisariat–Periode, including pending changes, without committing them publicly. Do not confuse tabular import validation with presentation preview.

### 14. Review UI and reliable state transitions

- Preserve the common review workspace from the existing redesign: scoped filters/search, oldest pending submissions first, queue/detail desktop, dedicated detail mobile, confirm approve/publish, mandatory rejection reason, and sensible next-item selection after completion.
- Reviewers inspect and decide; do not edit a submission in the review card. Admin's explicit correction workflow is separate from approval review.
- Add account/reset review using consistent interaction patterns without implying that credential approval is content publication. Do not introduce bulk approval.
- Repeat clicks or concurrent administrators cannot duplicate decisions, accounts, resets, or publication. Return a current result or conflict with recovery guidance. Following an ambiguous connection failure, refetch status before retrying the mutation.
- Distinguish initial loading, retryable error, empty dataset, empty filtered result, and completed queue. A load error is never an empty successful response.

### 15. Database-backed public Periode and Profil compatibility

- Replace the curated hardcoded public-label registry with a canonical database-backed period source usable by master setup, CMS selectors, and public services. Keep existing label-to-slug conventions and envelope compatibility; do not make existing public URLs invalid because the source changed.
- The implementation must define the canonical database relationship between a distinct label and per-Kom Periode rows/Profile content. Avoid maintaining a second manually edited list. Deduplicate labels across the nine Komisariat and order by actual period chronology, not accidental insertion or lexical ordering.
- Public Awardee period options require eligible published Awardee; Program kerja options require published Program kerja. Draft-only master rows do not make those filters look populated. Content-dependent defaults select an appropriate latest available period and preserve access to older published data.
- Profil availability is independent, as required by ADR 0020. A registered period can still show the existing Profil-not-available presentation; the Profil default remains the latest with actual Profil content. Publishing an Awardee or program cannot fabricate Profil completeness, copy older text/photos, or change its direct-save publication model.
- Supersede ADR 0002's curated-source decision explicitly as part of implementation documentation; revise only the period-source dependency of ADR 0020. Do not undo its independent per-period content, preview, empty-state, or publication rules.
- Register future labels from database operations, including years beyond 2026/2027, without rebuilding code. Preserve still-valid known labels needed by existing Profil content/links during migration even if a particular Komisariat has no corresponding content.

### 16. API, schema, audit, and failure contracts

- Extend the canonical versioned response envelope and existing session/cookie authorization. Schema additions cover period lifecycle, account/reset requests, delivery state/grants, scope uniqueness, program gallery/cover or compatibility projection, proposed published-Awardee changes, and audit metadata as needed. Prefer existing equivalent entities over parallel models.
- Validate request shape at transport, scope/lifecycle/transition at application boundary, domain invariants in shared policy, and uniqueness/references in persistence. Do not rely only on client validation.
- Use the established HTTP error taxonomy: invalid input is a clear validation error; unauthenticated requests require login; unauthorized scope/closed-period writes are denied; stale/duplicate transitions return conflict; missing/inaccessible resources follow existing non-disclosure conventions. Structured errors include actionable context without secrets or cross-scope data.
- Use a consistent lifecycle/access policy so create, update, submit, import, revision and upload cannot disagree. Keep News exemption explicit rather than globally disabling the period rule.
- Audit account/scope, request/decision, period lifecycle, master changes, resets, credential-delivery events without contents, publication and closed-period corrections with reason and before/after metadata. Shared office accounts identify the account/scope, not a provable individual person.
- Use existing cookie/CSRF/origin protection and private storage conventions. No new packages or service dependencies unless demonstrated necessary during implementation; do not introduce a new notification platform or test framework.

### 17. Migration and operational safety

- Use additive/reviewed migration with database and media backup, a rehearsed restoration procedure, and before/after checks for counts, relations, schedules, program documents, images, public publication state, and account access. Run destructive/integration checks only against a reviewed test database, never the operational database by default.
- Do not rerun the historical importer, bulk-normalize Divisi, delete upload directories, auto-close all legacy periods, or auto-merge people. Preserve existing content IDs, document paths/access, Program kerja histories, and published Awardee.
- Existing accounts may violate the newly required role/scope uniqueness. Inventory and report collisions before enforcing constraints; resolve by an explicit reviewed administrative decision, never silently deactivate accounts or reassign their authorship.
- Preserve legacy plain text and gallery data. Backfill a missing cover deterministically from the current effective displayed image when possible and verify it; no guessing a different activity's image. A program with no image remains valid.
- Secure-delivery configuration is a one-time deployment setup concern, not something future yearly handovers require coding. Validate it before enabling account approval, and document operator-facing setup and recovery steps without exposing secrets.

### 18. Delivery boundaries and definition of done

- Deliver vertical slices covering UI, API/policy and tests: foundation; Periode/Divisi; accounts/credentials; Awardee; Program kerja; review/history integration; end-to-end verification. Shared schema/contracts are coordinated first; parallel work has non-overlapping ownership.
- Completion requires the whole next-administration scenario to work, not only rendering individual screens or passing typecheck. A browser operator must create an unlisted future period, prepare accounts/divisions, enter content, preview, publish, close, and read history without terminal/code steps.
- Build/type/lint/test results, browser interaction evidence, role/security checks, migration evidence and limitations are reported honestly. Implementation does not include commit, push or deployment unless separately requested.

## Testing Decisions

### Approved testing seams

The user explicitly confirmed the seam choice before this spec was written: the highest primary acceptance seam is the existing browser-based role workflow, from Periode and Divisi setup through account provisioning, input, preview, publication, closure and history. Supplement it through the existing authenticated API/application seams for authorization, credential secrecy, stale-state handling and concurrent decisions. No new testing framework or test-only public interface is required.

Good tests assert externally meaningful outcomes: an account exists exactly once; a secretary cannot write a closed period; a Markdown credential is private; live content remains unchanged during review; a future period appears when eligible data is published. Do not assert component structure, CSS class names, exact ORM query construction or sanitizer-library internals as the main acceptance proof. Reuse focused policy tests for fast exhaustive edge cases, but simulations alone do not prove database concurrency or browser delivery.

### Modules and prior art

- Extend existing scope and assignment tests, membership-import scope/classification/template/lifecycle tests, master-data tests, program status/detail/public projection/revision tests, news lifecycle/acceptance tests, public Awardee/structure/period tests, and shared rich-text sanitizer tests.
- Existing approval-concurrency tests provide conditional-transition prior art; complement them with an isolated real-database integration check for critical request approval/reset/publication uniqueness when claiming concurrent safety.
- Existing browser verification of role screens, master setup/copy, public previews, import and artifact access provides the acceptance starting point. Consolidate reusable authenticated setup/fixtures rather than duplicating ad-hoc harnesses for every feature.
- Keep the existing isolated API unit runner behavior. Unit tests do not connect to MySQL; any DB-backed integration suite uses an explicitly reviewed isolated database, deterministic fixtures and cleanup, not operational credentials by accident.

### Required acceptance scenarios

1. Create 2027/2028 and another later Periode not named in source; verify setup and eventual public selection work without editing/rebuilding code. Labels shared by multiple Komisariat deduplicate publicly.
2. Create a new Periode from scratch, and separately copy/adapt names from a previous Periode. Assert that accounts, memberships, aliases and programs are not implicitly copied.
3. Create one Sekretaris umum account and request six Sekretaris divisi accounts for six Divisi. Test direct creation, rejection/resubmission, duplicate requests, cross-scope tampering and simultaneous approvals. Exactly one active role account per scope is produced.
4. Verify the warning, copy and Markdown actions, authorization, no-store handling, no password in logs/normal responses/URLs, disclosure retry, expiry/consumption, and inability of another account to retrieve credentials.
5. Simulate a connection interruption before and after disclosure/approval. Assert no duplicate account or guessed successful delivery. Demonstrate that reset always provides a usable authorized recovery path.
6. Verify temporary login is limited to changing password; password change releases normal authorized use. Reset invalidates the previous password/session/grant, and disablement revokes access.
7. Test Awardee manual input and Excel with correct names, case/whitespace variants, explicit aliases, unknown names, no division, duplicates, ambiguous identities and stale baseline. Invalid batches never partially commit; mappings do not leak across Komisariat/Periode.
8. Draft an update to an already published Awardee. Public entry remains unchanged while draft/rejected; approval replaces the live projection atomically. Show directory preview before publication.
9. Create Program kerja only through the manual UI. Verify locked scope, narrative description, planning validation and incomplete draft save without outcomes/photos/LPJ.
10. In a real browser, type numbered items with Enter, exit a blank item, select four paragraphs and convert to four items, mix paragraphs/bullets/numbers, undo/redo and paste from Word. Verify content survives save/reload/preview/publication with no unsafe HTML execution.
11. Cover single-date, range and text schedules; invalid ranges; recurring text without date; legacy reconciled schedules; consistent preview/public calendar labels and chronology feed exclusions.
12. Upload six images, reject a seventh, select any member as cover, reorder, replace, delete the cover with/without remaining images, retry one failed upload, and verify the cover stays in the gallery and never duplicates storage entries.
13. Stage gallery/document replacements on a published program. Live media and private downloads remain valid during draft/rejected revision; approval promotes the intended revision; guessed public artifact access is denied.
14. Complete own-program revision UI and Admin diff/review while an open period permits it. Reject cross-Divisi/cross-period writes and reuse the existing revision lifecycle rather than an alternate publication path.
15. Verify authenticated previews for all three content types, save-draft-and-preview for dirty forms, matching presentation, no indexing/public listing of drafts, and no unauthenticated preview access.
16. Close a Periode after resolving outstanding work. Attempt secretary mutations via fresh UI, previously opened form, API directly, upload, import, submit, revision and stale queued action; all remain blocked. Open-period operations continue normally.
17. Verify new secretary accounts can read all allowed history, including more than two periods, without changing assignment or gaining write access. Cross-Kom private drafts and Awardee administration remain protected.
18. Verify closed-period Admin correction requires a reason and audit, does not replace the Admin account or reopen secretary access, and preserves publication consistency.
19. Verify an active old-period secretary can create/submit Berita after closure, but a disabled account cannot. Check Komisariat ownership, author edit restrictions, central News channel and attribution.
20. Test simultaneous approve/reject, duplicate clicks and lost-response retry across content/account/reset workflows. One decision wins and the UI can recover the actual state; no records remain accidentally half-published.
21. Verify public period filters/defaults per content type, preserved historical URLs, and independent Profil empty/default behavior. Draft-only data cannot fabricate public availability.
22. Exercise desktop, tablet and narrow mobile forms/review; keyboard-only use; focusable error summary; linked field errors; screen-reader status labels; reduced motion; non-drag reorder; no hidden/obscured primary actions.
23. Regression-check existing historical counts, relationships, published content, text, images, document access and effective covers before/after a rehearsed migration. Test restore against isolated backup fixtures.
24. Run relevant API unit/integration checks, API/web typecheck, changed-surface lint, production build and browser acceptance. Build failure, a genuine runtime failure or unverified security behavior is not declared complete merely because another check passed.

### Evidence and cleanup

Use reproducible fixtures and remove only test-owned data/assets. Capture outcomes and limitations without secrets. A source audit is not runtime evidence; a mocked conditional update is not a real concurrent database transaction; a visible toolbar is not proof that Enter/list-selection interactions work. Do not run a destructive operational import to generate test data.

## Out of Scope

- Program kerja Excel import, generic Berita Excel import, or reusing the historical destructive import scripts as the next-period operator workflow.
- Public self-registration, secretary self-approval, personal-identity account conversion, or auditable identification of the individual behind a shared office account.
- Email/WhatsApp automation, bulk approval, automatic cross-Kom division normalization, automatic person merging, or guessing unknown division mappings.
- Automatic rollover/reassignment of old account scopes, automatic disablement at year change, deletion of old history, or an arbitrary two-period read limit.
- Allowing a new secretary to edit old-period Awardee/programs simply because the Komisariat or Divisi name matches.
- A full redesign of the public website, dashboard, all unrelated admin pages, or the independently approved Profil layout/content model.
- Public Proposal/LPJ access, a plaintext credential archive, permanent-password retrieval, or a guarantee that a human actually saved a one-time password.
- A new mandatory notification provider, design framework, testing framework, autosave subsystem, or analytics dashboard.
- Automatically adding new Komisariat or global cross-Kom Divisi categories; the nine canonical Komisariat remain the organizational scope.
- Running operational data mutations, closing 2025/2026, committing, pushing, or deploying merely because this spec is published.

## Further Notes

- This spec synthesizes the completed grilling rounds and the detailed plan approved by the user. The user separately approved the browser-first plus existing API testing seams during spec preparation. Implementation is a separate next instruction.
- Related baseline: [issue #106 — admin data/approval redesign](https://github.com/Efaii/WebsiteGenBIJatim/issues/106). Reuse its clean surfaces, review interaction patterns and private-artifact rules; its earlier five-page scope does not limit this newly approved cross-period feature.
- Overlapping work: [issue #92 — requester UI for published Program kerja revisions](https://github.com/Efaii/WebsiteGenBIJatim/issues/92). This spec includes that capability. Coordinate/link delivery rather than implement two systems or close #92 solely because this spec exists. Leave unrelated issues unchanged.
- ADR 0002's curated public-period source is intentionally superseded by the approved no-code future-period requirement. ADR 0016's secretary-authored/admin-published Berita principle remains; one-step atomic publication supersedes its historical two-call description. ADR 0017's shared sanitized rich text extends to the new program fields. ADR 0008/0009 scheduling rules and ADR 0020's independent Profil completeness/default behavior are retained.
- Existing foundation and UI/API gaps were source-inspected during planning. This document does not claim that proposed behavior already passes runtime tests.
- Operational success criterion: a future administration can complete setup, account handover/recovery, data entry, public preview, publication, period closure and historical reading entirely through the website, with no yearly developer intervention and no loss of prior-period data.
