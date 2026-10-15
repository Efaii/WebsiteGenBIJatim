"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.changeStatusLabel = exports.changeKindLabel = exports.isProspectiveChange = exports.buildMembershipChangeDiff = exports.composeProspectiveDirectory = exports.changeNotFound = exports.baselineStaleConflict = exports.activeChangeConflict = exports.staleEditConflict = exports.normalizeExpectedEditVersion = exports.buildRequestKey = exports.normalizeRequestKey = exports.normalizeChangeReason = exports.assertSubmittableFields = exports.normalizeMembershipChangeFields = exports.buildMembershipPromotionClaim = exports.buildMembershipChangeCancelClaim = exports.buildMembershipChangeSubmitClaim = exports.buildMembershipChangeReopenClaim = exports.buildMembershipChangeSaveClaim = exports.buildMembershipChangeDecisionClaim = exports.buildActiveMembershipKey = exports.detectBaselineDrift = exports.parseMembershipBaselineSnapshot = exports.buildMembershipBaselineSnapshot = exports.isOwnerCancellableChangeStatus = exports.isCancellableChangeStatus = exports.isTerminalChangeStatus = exports.isActiveChangeStatus = exports.MANUAL_WRITER_ROLE = exports.TERMINAL_CHANGE_STATUSES = exports.OWNER_CANCELLABLE_CHANGE_STATUSES = exports.CANCELLABLE_CHANGE_STATUSES = exports.ACTIVE_CHANGE_STATUSES = exports.PROPOSABLE_FIELDS = exports.MEMBERSHIP_CHANGE_FIELD_MAX = exports.MEMBERSHIP_CHANGE_REASON_MAX = exports.MEMBERSHIP_CHANGE_NAME_MAX = exports.BASELINE_SNAPSHOT_VERSION = void 0;
const client_1 = require("@prisma/client");
const api_error_1 = require("../lib/api-error");
/*
 * Domain Awardee lintas periode (T07 / #121).
 *
 * Aturan yang hidup di sini sengaja bebas I/O supaya bisa diuji tanpa database:
 * bentuk baseline, transisi status usulan, kunci klaim aktif, aturan penulisan
 * manual, dan komposisi direktori prospektif. Semua penulisan tetap dijalankan
 * service di bawah lock Periode yang sama (`period-lifecycle.service`).
 *
 * Kosakata: `Membership` adalah data keanggotaan yang stabil. `MembershipChange`
 * adalah usulan yang melekat padanya. Baris `Membership` TIDAK PERNAH berubah
 * status publikasinya karena draft; hanya persetujuan yang mempromosikannya.
 */
/** Versi bentuk `baselineSnapshot`. Naikkan hanya bila bentuknya berubah. */
exports.BASELINE_SNAPSHOT_VERSION = 1;
exports.MEMBERSHIP_CHANGE_NAME_MAX = 191;
exports.MEMBERSHIP_CHANGE_REASON_MAX = 2000;
/** Batas panjang nilai mentah yang diterima dari transport sebelum normalisasi. */
exports.MEMBERSHIP_CHANGE_FIELD_MAX = 4000;
/*
 * NAMED LIMITATION (eskalasi ke koordinator, bukan edit schema).
 *
 * Model `MembershipChange` yang sudah disegel TIDAK memuat `membershipStatus`,
 * sehingga usulan manual hanya membawa empat field konten: nama, jabatan,
 * prodi, dan divisi. Konsekuensinya status `ACTIVE`/`INACTIVE` tidak dapat
 * diajukan lewat review manual pada slice ini; ia hanya berubah lewat koreksi
 * Admin beralasan (T14) yang menaikkan `contentVersion` dan karena itu membuat
 * usulan yang menggantung menjadi usang secara benar.
 *
 * Bila koordinator menambahkan satu field aditif
 * `membershipStatus MembershipStatus @default(ACTIVE)` pada `MembershipChange`,
 * maka cukup: (1) hapus penyaringan `PROPOSABLE_FIELDS` di bawah, (2) ikutkan
 * `membershipStatus` pada `buildMembershipChangeSaveClaim` dan
 * `applyChangeToMembershipTx`. Seluruh sisa modul ini sudah siap.
 */
exports.PROPOSABLE_FIELDS = [
    'name',
    'position',
    'studyProgram',
    'divisionId',
];
/** Status usulan yang masih memegang klaim aktif atas satu Membership. */
exports.ACTIVE_CHANGE_STATUSES = [
    client_1.MembershipChangeStatus.DRAFT,
    client_1.MembershipChangeStatus.SUBMITTED,
    client_1.MembershipChangeStatus.REJECTED,
];
/**
 * Status usulan yang boleh dibatalkan/diarsipkan tanpa memutus baris live.
 *
 * - `DRAFT`: pengaju boleh membatalkan pekerjaannya sendiri.
 * - `SUBMITTED`: hanya Admin Global. Pengaju tidak boleh menarik diam-diam
 *   pengajuan yang sedang ditinjau, tetapi Admin HARUS dapat mengarsipkan
 *   pengajuan terbengkalai — kalau tidak, penutupan Periode bisa terkunci
 *   selamanya oleh antrean yang tidak akan pernah diputuskan.
 */
exports.CANCELLABLE_CHANGE_STATUSES = [
    client_1.MembershipChangeStatus.DRAFT,
    client_1.MembershipChangeStatus.SUBMITTED,
];
/** Status yang boleh dibatalkan pengaju non-admin (hanya draft miliknya). */
exports.OWNER_CANCELLABLE_CHANGE_STATUSES = [
    client_1.MembershipChangeStatus.DRAFT,
];
/**
 * Status yang BENAR-BENAR mengakhiri usulan: klaim aktif dilepas, baris live
 * tidak pernah disentuh, dan histori tetap disimpan.
 *
 * `REJECTED` sengaja TIDAK termasuk. Usulan yang ditolak masih memegang klaim
 * supaya pengaju dapat memperbaiki usulan yang sama dan batch impor tidak dapat
 * menimpa pekerjaan yang sedang diperbaiki; klaim baru dilepas ketika usulan itu
 * disetujui, dibatalkan, atau digantikan. Daftar ini harus tetap sinkron dengan
 * `isTerminalChangeStatus` di bawah — dua definisi "terminal" yang berbeda
 * membuat klaim bisa lepas saat penolakan, yang justru membuka celah tumpang
 * tindih yang ingin dicegah.
 */
exports.TERMINAL_CHANGE_STATUSES = [
    client_1.MembershipChangeStatus.APPROVED,
    client_1.MembershipChangeStatus.CANCELLED,
];
/**
 * Peran yang boleh menulis Awardee manual. Hanya Sekretaris umum pada
 * Komisariat–Periode penugasannya; Sekretaris divisi tidak diperluas ke
 * administrasi Awardee, dan Admin global memakai alur koreksi terpisah.
 */
exports.MANUAL_WRITER_ROLE = 'SEKRETARIS_UMUM';
const isActiveChangeStatus = (status) => exports.ACTIVE_CHANGE_STATUSES.includes(status);
exports.isActiveChangeStatus = isActiveChangeStatus;
const isTerminalChangeStatus = (status) => exports.TERMINAL_CHANGE_STATUSES.includes(status);
exports.isTerminalChangeStatus = isTerminalChangeStatus;
const isCancellableChangeStatus = (status) => exports.CANCELLABLE_CHANGE_STATUSES.includes(status);
exports.isCancellableChangeStatus = isCancellableChangeStatus;
const isOwnerCancellableChangeStatus = (status) => exports.OWNER_CANCELLABLE_CHANGE_STATUSES.includes(status);
exports.isOwnerCancellableChangeStatus = isOwnerCancellableChangeStatus;
/**
 * Snapshot sebelum yang immutable. Dipakai untuk menampilkan before/after di
 * kartu review dan untuk mendeteksi baseline usang tanpa bergantung pada
 * `updatedAt` yang ikut berubah oleh penulisan draft.
 */
const buildMembershipBaselineSnapshot = (membership) => ({
    schemaVersion: exports.BASELINE_SNAPSHOT_VERSION,
    membershipId: membership.id,
    commissariatId: membership.commissariatId,
    periodId: membership.periodId,
    divisionId: membership.divisionId,
    name: membership.name,
    position: membership.position,
    studyProgram: membership.studyProgram,
    publicationStatus: membership.publicationStatus,
    membershipStatus: membership.membershipStatus,
    contentVersion: membership.contentVersion,
    updatedAt: membership.updatedAt.toISOString(),
});
exports.buildMembershipBaselineSnapshot = buildMembershipBaselineSnapshot;
/** Baca snapshot yang tersimpan tanpa mempercayai bentuknya begitu saja. */
const parseMembershipBaselineSnapshot = (value) => {
    if (!value || typeof value !== 'object')
        return null;
    const raw = value;
    if (typeof raw.membershipId !== 'string')
        return null;
    return {
        schemaVersion: typeof raw.schemaVersion === 'number'
            ? raw.schemaVersion
            : exports.BASELINE_SNAPSHOT_VERSION,
        membershipId: raw.membershipId,
        commissariatId: typeof raw.commissariatId === 'string' ? raw.commissariatId : '',
        periodId: typeof raw.periodId === 'string' ? raw.periodId : '',
        divisionId: typeof raw.divisionId === 'string' ? raw.divisionId : null,
        name: typeof raw.name === 'string' ? raw.name : '',
        position: typeof raw.position === 'string' ? raw.position : '',
        studyProgram: typeof raw.studyProgram === 'string' ? raw.studyProgram : '',
        publicationStatus: (typeof raw.publicationStatus === 'string'
            ? raw.publicationStatus
            : client_1.PublicationStatus.DRAFT),
        membershipStatus: (typeof raw.membershipStatus === 'string'
            ? raw.membershipStatus
            : client_1.MembershipStatus.ACTIVE),
        contentVersion: typeof raw.contentVersion === 'number' ? raw.contentVersion : 0,
        updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : '',
    };
};
exports.parseMembershipBaselineSnapshot = parseMembershipBaselineSnapshot;
/**
 * Apakah usulan masih dapat dipromosikan di atas baris live saat ini?
 *
 * Versi konten diperiksa lebih dulu; snapshot field/status menjadi jaring
 * pengaman untuk penulis legacy yang belum menaikkan `contentVersion`.
 * Perbandingan sengaja TIDAK memakai `updatedAt` sebagai penentu tunggal:
 * setiap simpan draft menaikkannya, sehingga usulan yang sehat akan selalu
 * tampak usang dan penerbitan yang sah akan selalu ditolak.
 */
const detectBaselineDrift = (input) => {
    const reasons = [];
    if (input.change.baselineContentVersion !== input.current.contentVersion)
        reasons.push('CONTENT_VERSION_CHANGED');
    const snapshot = (0, exports.parseMembershipBaselineSnapshot)(input.change.baselineSnapshot);
    if (snapshot) {
        if (snapshot.membershipId !== input.current.id)
            reasons.push('SNAPSHOT_MEMBERSHIP_MISMATCH');
        if (snapshot.commissariatId !== input.current.commissariatId ||
            snapshot.periodId !== input.current.periodId)
            reasons.push('SNAPSHOT_SCOPE_CHANGED');
        if (snapshot.name !== input.current.name ||
            snapshot.position !== input.current.position ||
            snapshot.studyProgram !== input.current.studyProgram ||
            (snapshot.divisionId ?? null) !== (input.current.divisionId ?? null) ||
            snapshot.membershipStatus !== input.current.membershipStatus ||
            snapshot.publicationStatus !== input.current.publicationStatus)
            reasons.push('SNAPSHOT_FIELDS_CHANGED');
    }
    const unique = [...new Set(reasons)];
    return { stale: unique.length > 0, reasons: unique };
};
exports.detectBaselineDrift = detectBaselineDrift;
/* ------------------------------------------------------------------ *
 * Klaim (compare-and-set)
 * ------------------------------------------------------------------ */
/**
 * Kunci klaim aktif satu-usulan-per-Membership.
 *
 * Kolom unik `activeMembershipKey` diisi `membershipId` selama usulan aktif dan
 * dikosongkan (`null`) begitu usulan menjadi terminal. MySQL mengizinkan banyak
 * `NULL` pada kolom unik, jadi pelepasan klaim tidak pernah bentrok.
 */
const buildActiveMembershipKey = (membershipId) => membershipId;
exports.buildActiveMembershipKey = buildActiveMembershipKey;
/**
 * Klaim transisi status dengan status harapan.
 *
 * `where` memuat status yang diharapkan dan `editVersion` yang dipegang klien,
 * sehingga dua admin yang memutuskan usulan yang sama bersamaan tidak
 * sama-sama menang: klaim kedua membaca nilai yang sudah berubah dan
 * menghasilkan `count` 0 (409), bukan promosi ganda. Diekspor agar kontraknya
 * dapat diuji tanpa database.
 */
const buildMembershipChangeDecisionClaim = (input) => {
    const now = input.now ?? new Date();
    return {
        where: {
            id: input.changeId,
            status: input.expectedStatus,
            ...(input.expectedEditVersion === undefined
                ? {}
                : { editVersion: input.expectedEditVersion }),
        },
        data: {
            status: input.nextStatus,
            rejectionReason: input.nextStatus === client_1.MembershipChangeStatus.REJECTED
                ? (input.rejectionReason ?? null)
                : null,
            ...(input.reviewerAccountId === undefined
                ? {}
                : { reviewerAccountId: input.reviewerAccountId }),
            reviewedAt: input.nextStatus === client_1.MembershipChangeStatus.DRAFT ? null : now,
            /*
             * Klaim aktif dilepas HANYA saat usulan menjadi terminal. Penolakan masih
             * memegang klaim supaya pengaju dapat memperbaiki usulan yang sama dan
             * batch impor tidak dapat menimpa pekerjaan yang sedang diperbaiki.
             */
            ...(exports.TERMINAL_CHANGE_STATUSES.includes(input.nextStatus)
                ? { activeMembershipKey: null }
                : {}),
            ...(input.nextStatus === client_1.MembershipChangeStatus.APPROVED
                ? { appliedAt: now }
                : {}),
            ...(input.nextStatus === client_1.MembershipChangeStatus.CANCELLED
                ? { cancelledAt: now }
                : {}),
        },
    };
};
exports.buildMembershipChangeDecisionClaim = buildMembershipChangeDecisionClaim;
/**
 * Klaim simpan draft dengan CAS `editVersion`.
 *
 * Tanpa `expectedEditVersion` permintaan ditolak: tab editor yang tertinggal
 * tidak boleh menimpa simpanan yang lebih baru.
 */
const buildMembershipChangeSaveClaim = (input) => ({
    where: {
        id: input.changeId,
        editVersion: input.expectedEditVersion,
        ...(input.expectedStatus ? { status: input.expectedStatus } : {}),
    },
    data: {
        name: input.fields.name,
        position: input.fields.position,
        studyProgram: input.fields.studyProgram,
        divisionId: input.fields.divisionId,
        editVersion: { increment: 1 },
    },
});
exports.buildMembershipChangeSaveClaim = buildMembershipChangeSaveClaim;
/**
 * Klaim pemulihan `REJECTED` -> `DRAFT`.
 *
 * Dipakai saat pengaju memperbaiki usulan yang ditolak: hasil penolakan
 * sebelumnya tetap tersimpan pada baris yang sama (`rejectionReason`
 * dikosongkan hanya setelah nilainya sudah tercatat di audit), dan field
 * diperbarui dengan CAS versi supaya tab lama tidak dapat memulihkan usulan
 * yang sudah bergerak.
 */
const buildMembershipChangeReopenClaim = (input) => ({
    where: {
        id: input.changeId,
        status: client_1.MembershipChangeStatus.REJECTED,
        editVersion: input.expectedEditVersion,
    },
    data: {
        name: input.fields.name,
        position: input.fields.position,
        studyProgram: input.fields.studyProgram,
        divisionId: input.fields.divisionId,
        status: client_1.MembershipChangeStatus.DRAFT,
        rejectionReason: null,
        editVersion: { increment: 1 },
    },
});
exports.buildMembershipChangeReopenClaim = buildMembershipChangeReopenClaim;
/** Klaim pengajuan: hanya draft yang dapat diajukan. */
const buildMembershipChangeSubmitClaim = (input) => ({
    where: {
        id: input.changeId,
        status: client_1.MembershipChangeStatus.DRAFT,
        editVersion: input.expectedEditVersion,
    },
    data: {
        status: client_1.MembershipChangeStatus.SUBMITTED,
        submittedAt: input.now ?? new Date(),
        rejectionReason: null,
    },
});
exports.buildMembershipChangeSubmitClaim = buildMembershipChangeSubmitClaim;
/** Klaim pembatalan/pengarsipan usulan yang ditinggalkan. */
const buildMembershipChangeCancelClaim = (input) => ({
    where: {
        id: input.changeId,
        status: input.expectedStatus,
        ...(input.expectedEditVersion === undefined
            ? {}
            : { editVersion: input.expectedEditVersion }),
    },
    data: {
        status: client_1.MembershipChangeStatus.CANCELLED,
        cancellationReason: input.reason,
        cancelledAt: input.now ?? new Date(),
        activeMembershipKey: null,
    },
});
exports.buildMembershipChangeCancelClaim = buildMembershipChangeCancelClaim;
/**
 * Klaim promosi baris live saat persetujuan.
 *
 * `contentVersion` menjadi predikat CAS: bila penulis live lain sudah menaikkan
 * versi di antara pembacaan dan penulisan, `count` 0 membatalkan seluruh
 * transaksi usulan (klaim, audit, promosi) — tidak ada penerbitan ganda.
 */
const buildMembershipPromotionClaim = (input) => ({
    where: { id: input.membershipId, contentVersion: input.expectedContentVersion },
    data: {
        name: input.fields.name,
        position: input.fields.position,
        studyProgram: input.fields.studyProgram,
        divisionId: input.fields.divisionId,
        publicationStatus: client_1.PublicationStatus.PUBLISHED,
        rejectionReason: null,
        contentVersion: { increment: 1 },
    },
});
exports.buildMembershipPromotionClaim = buildMembershipPromotionClaim;
/**
 * Normalisasi + validasi bentuk field usulan.
 *
 * Draft boleh tidak lengkap, jadi string kosong sah untuk disimpan. Pengajuan
 * memakai `assertSubmittableFields` untuk mewajibkan nilai terisi; dengan
 * begitu "simpan draft" tidak dipaksa mengarang data. `null` divisi adalah
 * keadaan yang sah dan TIDAK pernah diganti divisi fiktif.
 */
const normalizeMembershipChangeFields = (input, options = {}) => {
    const errors = {};
    const read = (value, field) => {
        if (value === undefined || value === null)
            return '';
        if (typeof value !== 'string') {
            errors[field] = ['INVALID_TYPE'];
            return '';
        }
        if (value.length > exports.MEMBERSHIP_CHANGE_FIELD_MAX) {
            errors[field] = ['TOO_LONG'];
            return '';
        }
        const trimmed = value.trim();
        if (trimmed.length > exports.MEMBERSHIP_CHANGE_NAME_MAX) {
            errors[field] = [`MAX_${exports.MEMBERSHIP_CHANGE_NAME_MAX}`];
            return '';
        }
        if (options.requireComplete && !trimmed) {
            errors[field] = ['REQUIRED'];
            return '';
        }
        return trimmed;
    };
    const name = read(input.name, 'name');
    const position = read(input.position, 'position');
    const studyProgram = read(input.studyProgram, 'studyProgram');
    let divisionId = null;
    if (input.divisionId !== undefined &&
        input.divisionId !== null &&
        input.divisionId !== '') {
        if (typeof input.divisionId !== 'string') {
            errors.divisionId = ['INVALID_TYPE'];
        }
        else if (input.divisionId.length > 191) {
            errors.divisionId = ['TOO_LONG'];
        }
        else {
            divisionId = input.divisionId.trim() || null;
        }
    }
    if (Object.keys(errors).length > 0)
        throw new api_error_1.ApiError('VALIDATION_ERROR', 'Data Awardee tidak valid. Periksa kolom yang ditandai.', 400, errors);
    return { name, position, studyProgram, divisionId };
};
exports.normalizeMembershipChangeFields = normalizeMembershipChangeFields;
/** Field wajib saat diajukan; draft tidak dipaksa lengkap. */
const assertSubmittableFields = (fields) => {
    const errors = {};
    if (!fields.name.trim())
        errors.name = ['REQUIRED'];
    if (!fields.position.trim())
        errors.position = ['REQUIRED'];
    if (!fields.studyProgram.trim())
        errors.studyProgram = ['REQUIRED'];
    if (Object.keys(errors).length > 0)
        throw new api_error_1.ApiError('VALIDATION_ERROR', 'Lengkapi nama, jabatan, dan program studi sebelum mengajukan.', 400, errors);
};
exports.assertSubmittableFields = assertSubmittableFields;
const normalizeChangeReason = (value, field) => {
    const reason = typeof value === 'string' ? value.trim() : '';
    if (!reason)
        throw new api_error_1.ApiError('VALIDATION_ERROR', field === 'rejectionReason'
            ? 'Catatan penolakan wajib diisi.'
            : 'Alasan pembatalan wajib diisi.', 400, { [field]: ['REQUIRED'] });
    if (reason.length > exports.MEMBERSHIP_CHANGE_REASON_MAX)
        throw new api_error_1.ApiError('VALIDATION_ERROR', 'Catatan terlalu panjang (maksimal 2000 karakter).', 400, { [field]: ['MAX_2000'] });
    return reason;
};
exports.normalizeChangeReason = normalizeChangeReason;
/** `requestKey` idempotensi: harus UUID canonical bila dikirim klien. */
const normalizeRequestKey = (value) => {
    if (value === undefined || value === null || value === '')
        return null;
    if (typeof value !== 'string')
        throw new api_error_1.ApiError('VALIDATION_ERROR', 'operationId tidak valid.', 400, {
            operationId: ['INVALID_TYPE'],
        });
    const key = value.trim();
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(key))
        throw new api_error_1.ApiError('VALIDATION_ERROR', 'operationId tidak valid.', 400, {
            operationId: ['INVALID_UUID'],
        });
    return key;
};
exports.normalizeRequestKey = normalizeRequestKey;
/**
 * Kunci permintaan idempotensi yang mengikat pelaku terautentikasi.
 *
 * ID dari klien tidak pernah menjadi kapabilitas: kunci selalu diawali ID akun
 * sehingga akun lain tidak dapat memakai ulang (atau menebak) kunci milik akun
 * lain untuk mengambil alih hasilnya.
 */
const buildRequestKey = (accountId, operationId) => `${accountId}:${operationId}`;
exports.buildRequestKey = buildRequestKey;
/* ------------------------------------------------------------------ *
 * Edit version
 * ------------------------------------------------------------------ */
const normalizeExpectedEditVersion = (value, field = 'expectedEditVersion') => {
    if (value === undefined || value === null || value === '')
        return undefined;
    const parsed = typeof value === 'number' ? value : Number(value);
    if (!Number.isSafeInteger(parsed) || parsed < 0)
        throw new api_error_1.ApiError('VALIDATION_ERROR', `${field} tidak valid.`, 400, {
            [field]: ['INVALID_VERSION'],
        });
    return parsed;
};
exports.normalizeExpectedEditVersion = normalizeExpectedEditVersion;
/** Pesan konflik yang dapat ditindaklanjuti operator tanpa membocorkan data. */
const staleEditConflict = () => new api_error_1.ApiError('CONFLICT', 'Usulan ini sudah berubah sejak terakhir dimuat. Muat ulang data sebelum menyimpan lagi.', 409, { change: ['STALE_EDIT'] });
exports.staleEditConflict = staleEditConflict;
const activeChangeConflict = (kind) => new api_error_1.ApiError('CONFLICT', kind === 'import'
    ? 'Awardee ini sudah memiliki usulan yang sedang diproses. Selesaikan atau batalkan usulan itu sebelum batch impor menyentuhnya.'
    : 'Awardee ini sudah memiliki usulan aktif. Selesaikan, batalkan, atau lanjutkan usulan tersebut alih-alih membuat yang baru.', 409, { change: ['ACTIVE_CHANGE_EXISTS'] });
exports.activeChangeConflict = activeChangeConflict;
const baselineStaleConflict = (reasons) => new api_error_1.ApiError('CONFLICT', 'Data Awardee sudah berubah setelah usulan ini dibuat, jadi isinya tidak lagi di atas versi terbit saat ini. Muat ulang lalu perbaiki usulan sebelum diterbitkan.', 409, { change: ['BASELINE_STALE'], reason: reasons });
exports.baselineStaleConflict = baselineStaleConflict;
const changeNotFound = () => new api_error_1.ApiError('NOT_FOUND', 'Usulan Awardee tidak ditemukan.', 404);
exports.changeNotFound = changeNotFound;
/**
 * Susun direktori prospektif: baris live yang memenuhi syarat publik, lalu
 * overlay usulan berdasarkan ID Membership yang stabil.
 *
 * Hasilnya adalah HASIL AKHIR YANG DIHARAPKAN bila seluruh usulan yang
 * di-overlay diterbitkan — bukan tabel input mentah. Karena itu:
 *
 * - kelayakan publik (ACTIVE + PUBLISHED) dinilai SETELAH overlay, sehingga
 *   usulan baru (CREATE) muncul persis seperti wujudnya nanti, dan usulan atas
 *   baris yang tidak lagi layak ikut hilang;
 * - setiap baris membawa `proposed`/`live`, dan pemanggil WAJIB menandai baris
 *   `proposed` sebagai belum diterbitkan — pratinjau yang mencampurnya tanpa
 *   penanda akan menyesatkan operator;
 * - baris yang terlihat operator tetapi TIDAK akan menjadi publik tetap
 *   dilaporkan terpisah (`pendingRows`), bukan dibuang diam-diam;
 * - nama tidak pernah dipakai sebagai identitas: dua orang bernama sama tetap
 *   dua baris terpisah.
 */
const composeProspectiveDirectory = (input) => {
    const byMembership = new Map();
    for (const membership of input.live)
        byMembership.set(membership.id, {
            base: membership,
            change: null,
            changeIds: [],
        });
    const appliedChangeIds = [];
    for (const change of input.changes) {
        const entry = byMembership.get(change.membershipId) ?? {
            base: null,
            change: null,
            changeIds: [],
        };
        entry.change = change;
        entry.changeIds = [...entry.changeIds, change.changeId];
        byMembership.set(change.membershipId, entry);
        appliedChangeIds.push(change.changeId);
    }
    const all = [];
    for (const [membershipId, entry] of byMembership) {
        const divisionId = entry.change?.divisionId ?? entry.base?.divisionId ?? null;
        const membershipStatus = entry.base?.membershipStatus ?? client_1.MembershipStatus.ACTIVE;
        /*
         * Usulan BELUM diterbitkan. Pratinjau langsung menyusun versi prospektif,
         * tetapi kelayakan publik harus tetap jujur: baris yang hanya berasal dari
         * usulan tidak boleh dihitung "terbit" — kalau tidak, pratinjau menjanjikan
         * sesuatu yang belum ada di halaman publik. Kelayakannya karena itu
         * mengikuti status publikasi baris dasar (usulan atas baris yang sudah
         * terbit tetap layak, dengan isi yang diusulkan).
         */
        const basePublicationStatus = entry.base?.publicationStatus ?? client_1.PublicationStatus.DRAFT;
        const publicationStatus = entry.change
            ? entry.base
                ? basePublicationStatus
                : client_1.PublicationStatus.DRAFT
            : basePublicationStatus;
        all.push({
            membershipId,
            name: entry.change?.name ?? entry.base?.name ?? '',
            position: entry.change?.position ?? entry.base?.position ?? '',
            studyProgram: entry.change?.studyProgram ?? entry.base?.studyProgram ?? '',
            divisionId,
            /*
             * `divisionName` memakai placeholder `'-'` yang SAMA dengan proyeksi
             * publik (`public-membership`). Pratinjau harus menampilkan apa yang nanti
             * dilihat pengunjung; membiarkan `null` membuat pratinjau dan halaman
             * publik berbeda untuk anggota tanpa Divisi.
             */
            divisionName: divisionId
                ? (input.divisionNames.get(divisionId) ?? '-')
                : '-',
            membershipStatus,
            live: Boolean(entry.base),
            proposed: Boolean(entry.change),
            changeIds: entry.changeIds,
            publicationStatus,
            // Kelayakan publik dinilai SETELAH overlay, tetapi hanya baris dasar yang
            // sudah terbit yang layak; usulan tidak pernah menaikkan kelayakan.
            eligible: membershipStatus === client_1.MembershipStatus.ACTIVE &&
                publicationStatus === client_1.PublicationStatus.PUBLISHED,
        });
    }
    const byName = (left, right) => left.name.localeCompare(right.name, 'id') ||
        left.membershipId.localeCompare(right.membershipId);
    const eligibleRows = all.filter((row) => row.eligible).sort(byName);
    /*
     * Baris yang TIDAK akan tampil publik tetap dilaporkan, bukan dibuang:
     * pratinjau harus dapat menjelaskan kepada operator mengapa sebuah baris
     * yang ia lihat di CMS tidak muncul di direktori. `proposed` menandai baris
     * yang datang dari usulan, sehingga pemanggil dapat memisahkan "usulan yang
     * belum terbit" dari "baris lama yang memang tidak layak publik".
     */
    const pendingRows = all.filter((row) => !row.eligible).sort(byName);
    return {
        rows: all,
        eligibleRows,
        pendingRows,
        appliedChangeIds,
        eligibleCount: eligibleRows.length,
        notEligibleCount: all.length - eligibleRows.length,
    };
};
exports.composeProspectiveDirectory = composeProspectiveDirectory;
const buildMembershipChangeDiff = (input) => {
    const baseline = (0, exports.parseMembershipBaselineSnapshot)(input.baseline);
    const before = {
        name: baseline?.name ?? '',
        position: baseline?.position ?? '',
        studyProgram: baseline?.studyProgram ?? '',
        division: input.baselineDivisionName ?? null,
    };
    const after = {
        name: input.proposed.name,
        position: input.proposed.position,
        studyProgram: input.proposed.studyProgram,
        division: input.proposedDivisionName ?? null,
    };
    return [
        {
            field: 'name',
            label: 'Nama',
            before: before.name,
            after: after.name,
            changed: before.name !== after.name,
        },
        {
            field: 'position',
            label: 'Jabatan',
            before: before.position,
            after: after.position,
            changed: before.position !== after.position,
        },
        {
            field: 'division',
            label: 'Divisi',
            before: before.division ?? 'Tanpa divisi',
            after: after.division ?? 'Tanpa divisi',
            changed: (before.division ?? null) !== (after.division ?? null),
        },
        {
            field: 'studyProgram',
            label: 'Program studi',
            before: before.studyProgram,
            after: after.studyProgram,
            changed: before.studyProgram !== after.studyProgram,
        },
    ];
};
exports.buildMembershipChangeDiff = buildMembershipChangeDiff;
/**
 * Apakah sebuah usulan relevan sebagai bagian dari komposisi prospektif.
 * Usulan yang dibatalkan atau sudah digantikan tidak pernah di-overlay.
 */
const isProspectiveChange = (change) => change.status !== client_1.MembershipChangeStatus.CANCELLED &&
    change.cancelledAt === null &&
    change.supersededAt === null;
exports.isProspectiveChange = isProspectiveChange;
const changeKindLabel = (kind) => kind === client_1.MembershipChangeKind.CREATE ? 'Entri baru' : 'Perubahan data';
exports.changeKindLabel = changeKindLabel;
const changeStatusLabel = (status) => {
    switch (status) {
        case client_1.MembershipChangeStatus.DRAFT:
            return 'Draft';
        case client_1.MembershipChangeStatus.SUBMITTED:
            return 'Menunggu persetujuan';
        case client_1.MembershipChangeStatus.APPROVED:
            return 'Diterbitkan';
        case client_1.MembershipChangeStatus.REJECTED:
            return 'Ditolak';
        case client_1.MembershipChangeStatus.CANCELLED:
            return 'Dibatalkan';
        default:
            return status;
    }
};
exports.changeStatusLabel = changeStatusLabel;
