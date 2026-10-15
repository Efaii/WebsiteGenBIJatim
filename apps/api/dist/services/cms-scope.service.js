"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.isOwnAssignmentScope = exports.assertScopeAccess = void 0;
const client_1 = require("@prisma/client");
const api_error_1 = require("../lib/api-error");
/**
 * Satu-satunya gerbang scope CMS.
 *
 * Aturan yang berlaku (spec §4 "Role, assignment, and read/write authorization"):
 *
 * - `ADMIN_GLOBAL` tidak ter-scope dan memakai akun yang sama lintas Periode.
 * - `write` selalu terikat Komisariat DAN Periode penugasan; Sekretaris divisi
 *   juga terikat Divisi penugasannya. Tidak ada penulisan lintas periode hanya
 *   karena nama Divisi/Komisariat sama.
 * - `read` adalah KONTEKS HISTORI, bukan pengalihan penugasan: ia melepas
 *   ikatan Periode (dan Divisi) supaya histori periode lama tetap terbaca tanpa
 *   batas dua tahun. Komisariat tidak pernah dilepas.
 *
 * KONSEKUENSI YANG WAJIB DIPENUHI PEMANGGIL `read`
 * -------------------------------------------------
 * Karena Periode/Divisi tidak lagi menjadi pembatas, `read` TIDAK boleh dipakai
 * sebagai satu-satunya penjaga untuk baris privat. Setiap pemanggil `read` yang
 * mengambil Periode/Divisi dari client WAJIB, di query-nya sendiri:
 *
 *   1. membatasi data privat/draft (`DRAFT`, `SUBMITTED`, `REJECTED`) hanya
 *      pada penugasan akun pelaku, ATAU
 *   2. hanya membaca `APPROVED`/`PUBLISHED`.
 *
 * Contoh yang sudah memenuhi kontrak ini:
 * - `program.controller.ts#listCmsPrograms` — `where.OR` hanya membuka
 *   `APPROVED`/`PUBLISHED` lintas scope, ditambah draft milik penugasan sendiri.
 * - `membership-cms.controller.ts#listCmsMemberships` — `where.commissariatId`
 *   selalu berasal dari penugasan, sehingga `periodId` dari client hanya
 *   mempersempit di dalam Komisariat akun, tidak pernah membuka Komisariat lain.
 * - `membership-import.controller.ts#getMembershipImport` — non-admin hanya
 *   boleh membaca pratinjau miliknya sendiri.
 *
 * Gerbang ini sengaja TIDAK menyentuh Berita maupun pemulihan password akun
 * yang sudah ada: keduanya tidak boleh ikut terkunci penutupan Periode.
 */
const assertScopeAccess = (session, scope, operation = 'write') => {
    const role = session.cmsAccount.role;
    if (role === client_1.CmsRole.ADMIN_GLOBAL)
        return;
    const assignment = session.cmsAccount.assignments[0];
    if (!assignment)
        throw new api_error_1.ApiError('FORBIDDEN', 'No active CMS assignment.', 403);
    const isHistoryRead = operation === 'read';
    // Komisariat selalu terikat; hanya Periode yang dilepas pada pembacaan histori.
    const commissariatMatches = assignment.commissariatId === scope.commissariatId;
    const periodMatches = isHistoryRead || assignment.periodId === scope.periodId;
    // Divisi hanya membatasi penulisan. Pembacaan histori tetap dapat menampilkan
    // dokumentasi terbit Divisi lain; penyaringan draft privatnya ada di kontrak
    // pemanggil di atas, bukan di sini.
    const divisionMatches = role !== client_1.CmsRole.SEKRETARIS_DIVISI || isHistoryRead || assignment.divisionId === scope.divisionId;
    if (!commissariatMatches || !periodMatches || !divisionMatches)
        throw new api_error_1.ApiError('FORBIDDEN', 'The requested resource is outside the active CMS scope.', 403);
};
exports.assertScopeAccess = assertScopeAccess;
/**
 * Apakah scope yang diminta adalah penugasan tulis akun pelaku.
 *
 * Dipakai modul yang perlu membedakan "menulis periode sendiri" dari "membaca
 * histori periode lain" tanpa menggandakan perbandingan ID. Murni, tanpa query.
 */
const isOwnAssignmentScope = (session, scope) => {
    const role = session.cmsAccount.role;
    if (role === client_1.CmsRole.ADMIN_GLOBAL)
        return true;
    const assignment = session.cmsAccount.assignments[0];
    if (!assignment?.commissariatId || !assignment.periodId)
        return false;
    if (assignment.commissariatId !== scope.commissariatId || assignment.periodId !== scope.periodId)
        return false;
    return role !== client_1.CmsRole.SEKRETARIS_DIVISI || assignment.divisionId === scope.divisionId;
};
exports.isOwnAssignmentScope = isOwnAssignmentScope;
