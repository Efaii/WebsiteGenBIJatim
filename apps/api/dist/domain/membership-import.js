"use strict";
/*
 * Domain murni untuk impor Awardee ber-scope (T08 / #122).
 *
 * Seluruh aturan yang menentukan nasib satu baris impor hidup di sini, bebas
 * I/O, supaya dapat diuji tanpa database maupun Express:
 *
 *   - resolusi Divisi dari nilai mentah berkas (exact → alias scope → pilihan
 *     operator pada pratinjau) tanpa pernah menebak (fuzzy) dan tanpa pernah
 *     membuat Divisi baru;
 *   - identitas baris dan kecocokan ke baris live tanpa menggabungkan orang
 *     hanya karena nama + prodi sama;
 *   - klasifikasi baris dan hitungan yang menghalangi SELURUH commit;
 *   - jam kedaluwarsa pratinjau dan deteksi baseline usang memakai
 *     `Membership.contentVersion`, BUKAN `updatedAt`.
 *
 * Kosakata: satu "raw value" adalah nilai kolom `Divisi` sebagaimana tertulis
 * di berkas. Satu "mapping" adalah pilihan operator yang mengikat raw value itu
 * ke satu Divisi resmi di dalam scope pratinjau.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.planImportAliasPromotion = exports.planImportMappingDecisions = exports.planImportBatchGate = exports.detectImportContentDrift = exports.detectImportBaselineDrift = exports.isImportPreviewExpired = exports.importPreviewExpiresAt = exports.isPreviewScopeCompatible = exports.isImportPeriodReady = exports.isCompleteImportScope = exports.countBlockingClassificationRows = exports.hasBlockingImportRows = exports.countBlockingImportRows = exports.tallyImportRowCounts = exports.toImportCountColumns = exports.toImportRowCounts = exports.emptyImportRowCounts = exports.classifyImportRow = exports.importRowProblemMessage = exports.IMPORT_ROW_PROBLEM_MESSAGES = exports.matchImportIdentity = exports.buildImportRowIdentity = exports.purgeRetentionDecision = exports.RETAINED_IMPORT_PREVIEW_STATUSES = exports.PURGEABLE_IMPORT_PREVIEW_STATUSES = exports.collectUnresolvedDivisionValues = exports.resolveImportDivision = exports.officialDivisionNameKey = exports.importRawValueKey = exports.normalizeImportRawValue = exports.IMPORT_AWAITING_DECISION_STATUSES = exports.BLOCKING_IMPORT_CLASSIFICATIONS = exports.LARGE_IMPORT_ROW_THRESHOLD = exports.IMPORT_PREVIEW_TTL_MS = exports.IMPORT_MAPPING_VALUE_MAX = void 0;
const client_1 = require("@prisma/client");
/** Panjang kolom `Division.name`/`MembershipImportMapping.rawValue` (VarChar(191)). */
exports.IMPORT_MAPPING_VALUE_MAX = 191;
/** Umur satu pratinjau; setelah ini commit ditolak dan pratinjau harus dibuat ulang. */
exports.IMPORT_PREVIEW_TTL_MS = 30 * 60 * 1000;
/** Ambang konfirmasi eksplisit + bukti cadangan untuk batch besar. */
exports.LARGE_IMPORT_ROW_THRESHOLD = 100;
/** Klasifikasi yang menghalangi SELURUH commit; tidak ada simpan sebagian. */
exports.BLOCKING_IMPORT_CLASSIFICATIONS = [
    client_1.ImportRowClassification.INVALID,
    client_1.ImportRowClassification.AMBIGUOUS_MATCH,
    client_1.ImportRowClassification.DUPLICATE_IN_FILE,
];
/**
 * Status batch yang menunggu keputusan manusia.
 *
 * `COMMITTED` belum diajukan; `SUBMITTED` menunggu Admin. Keduanya adalah
 * pekerjaan hidup, jadi keduanya muncul di inventaris penutupan Periode.
 * `PREVIEW_READY` sengaja tidak termasuk: ia sudah terwakili hitungan built-in
 * `previews` dan akan kedaluwarsa sendiri, sehingga menghitungnya lagi akan
 * menggandakan pekerjaan yang sama.
 */
exports.IMPORT_AWAITING_DECISION_STATUSES = [
    'COMMITTED',
    'SUBMITTED',
];
/* ------------------------------------------------------------------ *
 * Normalisasi nilai mentah
 * ------------------------------------------------------------------ */
/**
 * Bentuk tampilan nilai mentah Divisi.
 *
 * Hanya perbedaan yang tidak terlihat mata yang diseragamkan (spasi tepi,
 * spasi ganda, tab). Huruf besar/kecil dan tanda baca DIPERTAHANKAN pada nilai
 * tampilan karena laporan dan audit harus memperlihatkan apa yang benar-benar
 * ditulis operator di berkas.
 */
const normalizeImportRawValue = (value) => {
    if (typeof value === 'string' || typeof value === 'number')
        return String(value).replace(/\s+/g, ' ').trim();
    return '';
};
exports.normalizeImportRawValue = normalizeImportRawValue;
/**
 * Kunci perbandingan nilai mentah.
 *
 * Dibandingkan tanpa peduli huruf besar/kecil dan tanpa peduli variasi
 * pemisah `&`/`dan`, karena satu nilai mentah yang sama harus mendapat SATU
 * pilihan operator untuk seluruh barisnya. Kunci ini tidak pernah dipakai
 * lintas scope: ia hanya berlaku di dalam satu pratinjau.
 */
const importRawValueKey = (value) => (0, exports.normalizeImportRawValue)(value).toLowerCase();
exports.importRawValueKey = importRawValueKey;
/** Kunci nama Divisi resmi; sama dengan `divisionNameKey` milik master data. */
const officialDivisionNameKey = (value) => (0, exports.normalizeImportRawValue)(value).toLowerCase();
exports.officialDivisionNameKey = officialDivisionNameKey;
/**
 * Resolusi satu nilai mentah Divisi ke Divisi resmi di dalam scope.
 *
 * URUTANNYA MENGIKAT dan sengaja dipilih:
 *
 * 1. `EXACT` — nama resmi yang sama (setelah normalisasi) selalu menang;
 * 2. `CHOSEN` — pilihan operator pada pratinjau ini menang atas alias, karena
 *    operator melihat konteks berkasnya sekarang;
 * 3. `ALIAS` — alias yang SUDAH disetujui Admin untuk scope yang sama;
 * 4. `UNKNOWN` — tidak ada tebakan. Tidak ada pencocokan sebagian, tidak ada
 *    jarak edit, tidak ada pembuatan Divisi baru.
 *
 * Target yang tidak ada di katalog scope ini diabaikan, sehingga alias atau
 * pilihan yang menunjuk Komisariat–Periode lain tidak pernah bocor masuk.
 */
const resolveImportDivision = (input) => {
    const display = (0, exports.normalizeImportRawValue)(input.rawValue);
    if (!display)
        return { status: 'BLANK', divisionId: null, divisionName: null, via: null };
    const key = (0, exports.importRawValueKey)(display);
    const byId = new Map(input.catalog.map((item) => [item.id, item]));
    const exact = input.catalog.find((item) => (0, exports.officialDivisionNameKey)(item.name) === key);
    if (exact)
        return {
            status: 'EXACT',
            divisionId: exact.id,
            divisionName: exact.name,
            via: 'EXACT_OFFICIAL_NAME',
        };
    const chosen = input.mappings?.find((item) => (0, exports.importRawValueKey)(item.rawValue) === key);
    if (chosen) {
        const target = byId.get(chosen.divisionId);
        if (target)
            return {
                status: 'CHOSEN',
                divisionId: target.id,
                divisionName: target.name,
                via: 'PREVIEW_MAPPING',
            };
    }
    const alias = input.aliases?.find((item) => (0, exports.importRawValueKey)(item.rawValue) === key);
    if (alias?.divisionId) {
        const target = byId.get(alias.divisionId);
        if (target)
            return {
                status: 'ALIAS',
                divisionId: target.id,
                divisionName: target.name,
                via: 'APPROVED_ALIAS',
                aliasScope: alias.scoped ? 'SCOPE' : 'PERIOD_ONLY',
            };
    }
    return { status: 'UNKNOWN', divisionId: null, divisionName: null, via: null };
};
exports.resolveImportDivision = resolveImportDivision;
/**
 * Nilai mentah nonempty yang belum punya tujuan di scope ini.
 *
 * Dipakai dua arah: sebagai daftar pilihan yang harus diputuskan operator, dan
 * sebagai gerbang "belum boleh disimpan" — selama daftar ini tidak kosong,
 * validasi dan commit ditolak.
 */
const collectUnresolvedDivisionValues = (input) => {
    const seen = new Map();
    for (const rawValue of input.rawValues) {
        const resolution = (0, exports.resolveImportDivision)({
            rawValue,
            catalog: input.catalog,
            aliases: input.aliases,
            mappings: input.mappings,
        });
        if (resolution.status !== 'UNKNOWN')
            continue;
        const display = (0, exports.normalizeImportRawValue)(rawValue);
        if (!seen.has((0, exports.importRawValueKey)(display)))
            seen.set((0, exports.importRawValueKey)(display), display);
    }
    return [...seen.values()];
};
exports.collectUnresolvedDivisionValues = collectUnresolvedDivisionValues;
/* ------------------------------------------------------------------ *
 * Retensi laporan
 * ------------------------------------------------------------------ */
/**
 * Status batch yang laporannya boleh dibuang setelah masa retensi.
 *
 * `COMMITTED`, `SUBMITTED`, `PREVIEW_READY`, dan `STALE` SENGAJA DIKELUARKAN:
 * keempatnya masih memuat pekerjaan hidup atau keputusan yang belum final.
 * Menghapus batch `COMMITTED`/`SUBMITTED` akan mencascade barisnya dan mencabut
 * usulan `MembershipChange` dari antrean review — pekerjaan hilang tanpa jejak.
 */
/*
 * Daftar ini bertipe `ImportPreviewStatus[]` (bukan `string[]`) supaya dapat
 * dipakai langsung sebagai filter Prisma. Dengan `string[]`, pemakaian
 * `status: { in: [...DAFTAR] }` ditolak typecheck — dan memperlebar tipe di
 * titik pemakaian akan melepas jaminan bahwa setiap nilai memang status yang
 * dikenal enum.
 */
exports.PURGEABLE_IMPORT_PREVIEW_STATUSES = [
    client_1.ImportPreviewStatus.EXPIRED,
    client_1.ImportPreviewStatus.FAILED,
    client_1.ImportPreviewStatus.APPROVED,
    client_1.ImportPreviewStatus.REJECTED,
];
/** Status batch yang tidak pernah dibuang karena masih memuat pekerjaan. */
exports.RETAINED_IMPORT_PREVIEW_STATUSES = [
    client_1.ImportPreviewStatus.PREVIEW_READY,
    client_1.ImportPreviewStatus.COMMITTED,
    client_1.ImportPreviewStatus.SUBMITTED,
    client_1.ImportPreviewStatus.STALE,
];
/**
 * Putusan retensi untuk satu batch.
 *
 * URUTANNYA MENGIKAT: riwayat keputusan menang atas masa retensi. Batch yang
 * masih punya usulan tidak pernah dibuang, walau statusnya "sudah selesai" —
 * baris impornya adalah satu-satunya jejak asal usulan itu.
 *
 * Diekspor sebagai fungsi murni supaya aturan ini dapat diuji tanpa database
 * dan tidak dapat dilanggar diam-diam oleh perubahan daftar status.
 */
const purgeRetentionDecision = (input) => {
    if (input.hasLinkedProposal)
        return 'RETAIN_PROPOSAL';
    /*
     * Status yang tidak dikenal SELALU dipertahankan (fail closed): lebih baik
     * menyimpan batch yang sebenarnya sudah mati daripada menghapus batch yang
     * ternyata masih memuat pekerjaan. Karena itu pencocokannya memakai
     * perbandingan string, bukan `includes` bertipe enum.
     */
    if (!exports.PURGEABLE_IMPORT_PREVIEW_STATUSES.some((status) => status === input.status))
        return 'RETAIN_STATUS';
    return 'PURGE';
};
exports.purgeRetentionDecision = purgeRetentionDecision;
/* ------------------------------------------------------------------ *
 * Identitas baris dan kecocokan ke baris live
 * ------------------------------------------------------------------ */
/**
 * Kunci identitas di dalam berkas: Komisariat + Nama + Prodi.
 *
 * Dipakai untuk mendeteksi baris ganda DI DALAM satu berkas, bukan untuk
 * memutuskan bahwa dua baris adalah orang yang sama.
 */
const buildImportRowIdentity = (row) => [
    (0, exports.normalizeImportRawValue)(row.komisariat).toLowerCase(),
    (0, exports.normalizeImportRawValue)(row.nama).toLowerCase(),
    (0, exports.normalizeImportRawValue)(row.prodi).toLowerCase(),
].join('|');
exports.buildImportRowIdentity = buildImportRowIdentity;
/**
 * Kecocokan identitas satu baris impor ke baris live.
 *
 * ATURAN YANG SENGAJA DIPILIH: nama + prodi saja TIDAK PERNAH menggabungkan
 * orang. Bila lebih dari satu entri live memakai nama + prodi yang sama, hasilnya
 * `AMBIGUOUS` dan baris itu memblokir commit sampai operator memperbaiki berkas
 * atau memakai importer per orang. Menggabungkan dua orang berbeda akan
 * menimpa data orang lain, dan itu tidak dapat dibatalkan oleh operator.
 */
const matchImportIdentity = (row, candidates) => {
    const key = [
        (0, exports.normalizeImportRawValue)(row.nama).toLowerCase(),
        (0, exports.normalizeImportRawValue)(row.prodi).toLowerCase(),
    ].join('|');
    const matches = candidates.filter((item) => [
        (0, exports.normalizeImportRawValue)(item.name).toLowerCase(),
        (0, exports.normalizeImportRawValue)(item.studyProgram).toLowerCase(),
    ].join('|') === key);
    if (matches.length === 0)
        return { kind: 'NONE', membershipId: null, candidateCount: 0 };
    if (matches.length > 1)
        return { kind: 'AMBIGUOUS', membershipId: null, candidateCount: matches.length };
    return { kind: 'ONE', membershipId: matches[0].id, candidateCount: 1 };
};
exports.matchImportIdentity = matchImportIdentity;
/**
 * Pesan operator untuk setiap kode masalah.
 *
 * Dikirim bersama barisnya supaya UI tidak perlu menerjemahkan kode sendiri dan
 * supaya pesan yang dibaca reviewer sama dengan yang dibaca pengunggah.
 */
exports.IMPORT_ROW_PROBLEM_MESSAGES = {
    INVALID_COMMISSARIAT: 'Nama komisariat tidak cocok dengan scope yang dipilih.',
    INVALID_ROW: 'Nama, jabatan, atau program studi belum terisi.',
    UNMAPPED_DIVISION: 'Nilai Divisi belum dikenali di periode ini dan belum dipetakan.',
    DUPLICATE_IN_FILE: 'Sama dengan baris lain di berkas ini.',
    AMBIGUOUS_MATCH: 'Nama dan program studi cocok dengan lebih dari satu entri Awardee, jadi baris ini tidak dapat digabungkan tanpa keputusan operator.',
};
const importRowProblemMessage = (code) => exports.IMPORT_ROW_PROBLEM_MESSAGES[code] ?? code;
exports.importRowProblemMessage = importRowProblemMessage;
/** Klasifikasi kanonik dari kode masalah + hasil kecocokan. */
const classifyImportRow = (input) => {
    if (input.errors.includes('DUPLICATE_IN_FILE'))
        return client_1.ImportRowClassification.DUPLICATE_IN_FILE;
    if (input.errors.includes('AMBIGUOUS_MATCH'))
        return client_1.ImportRowClassification.AMBIGUOUS_MATCH;
    if (input.errors.length)
        return client_1.ImportRowClassification.INVALID;
    if (!input.hasMatch)
        return client_1.ImportRowClassification.NEW;
    return input.unchanged
        ? client_1.ImportRowClassification.UNCHANGED
        : client_1.ImportRowClassification.UPDATED;
};
exports.classifyImportRow = classifyImportRow;
const emptyImportRowCounts = () => ({
    totalRows: 0,
    newCount: 0,
    updatedCount: 0,
    unchangedCount: 0,
    invalidCount: 0,
    ambiguousCount: 0,
    duplicateCount: 0,
});
exports.emptyImportRowCounts = emptyImportRowCounts;
/**
 * Terjemahkan kolom hitungan database menjadi bentuk domain.
 *
 * Satu penerjemah supaya nama kolom dan nama field tidak pernah berbeda antara
 * jalur unggah, jalur pemetaan ulang, dan jalur baca.
 */
const toImportRowCounts = (preview) => ({
    totalRows: preview.newCount +
        preview.updatedCount +
        preview.unchangedCount +
        preview.invalidCount +
        preview.ambiguousCount +
        preview.duplicateCount,
    newCount: preview.newCount,
    updatedCount: preview.updatedCount,
    unchangedCount: preview.unchangedCount,
    invalidCount: preview.invalidCount,
    ambiguousCount: preview.ambiguousCount,
    duplicateCount: preview.duplicateCount,
});
exports.toImportRowCounts = toImportRowCounts;
/** Kebalikannya: bentuk domain menjadi kolom `MembershipImportPreview`. */
const toImportCountColumns = (counts) => ({
    newCount: counts.newCount,
    updatedCount: counts.updatedCount,
    unchangedCount: counts.unchangedCount,
    invalidCount: counts.invalidCount,
    ambiguousCount: counts.ambiguousCount,
    duplicateCount: counts.duplicateCount,
});
exports.toImportCountColumns = toImportCountColumns;
const tallyImportRowCounts = (rows) => rows.reduce((acc, row) => {
    acc.totalRows += 1;
    switch (row.classification) {
        case client_1.ImportRowClassification.NEW:
            acc.newCount += 1;
            break;
        case client_1.ImportRowClassification.UPDATED:
            acc.updatedCount += 1;
            break;
        case client_1.ImportRowClassification.UNCHANGED:
            acc.unchangedCount += 1;
            break;
        case client_1.ImportRowClassification.AMBIGUOUS_MATCH:
            acc.ambiguousCount += 1;
            break;
        case client_1.ImportRowClassification.DUPLICATE_IN_FILE:
            acc.duplicateCount += 1;
            break;
        default:
            acc.invalidCount += 1;
            break;
    }
    return acc;
}, (0, exports.emptyImportRowCounts)());
exports.tallyImportRowCounts = tallyImportRowCounts;
const countBlockingImportRows = (summary) => summary.invalidCount + summary.ambiguousCount + summary.duplicateCount;
exports.countBlockingImportRows = countBlockingImportRows;
const hasBlockingImportRows = (summary) => (0, exports.countBlockingImportRows)(summary) > 0;
exports.hasBlockingImportRows = hasBlockingImportRows;
/**
 * Penghalang tingkat baris sebagai lapisan kedua.
 *
 * Counter pada pratinjau dapat tidak sinkron dengan barisnya (mis. perubahan
 * kode di masa lalu). Commit membaca baris, jadi baris yang tetap menentukan —
 * counter yang salah tidak boleh meloloskan batch bermasalah.
 */
const countBlockingClassificationRows = (rows) => rows.filter((row) => exports.BLOCKING_IMPORT_CLASSIFICATIONS.includes(row.classification)).length;
exports.countBlockingClassificationRows = countBlockingClassificationRows;
/* ------------------------------------------------------------------ *
 * Kesiapan scope dan kedaluwarsa
 * ------------------------------------------------------------------ */
/**
 * Scope impor hanya lengkap bila kedua ID canonical terisi.
 *
 * Bentuk ini sengaja identik dengan `ImportScope` pada service supaya nilai
 * yang sama dapat dipakai lintas lapisan tanpa konversi.
 */
const isCompleteImportScope = (scope) => Boolean(scope?.commissariatId && scope?.periodId);
exports.isCompleteImportScope = isCompleteImportScope;
/** Apakah sebuah Periode siap dipakai impor Awardee (punya Divisi dan terbuka). */
const isImportPeriodReady = (period) => period.lifecycleStatus !== 'CLOSED' &&
    (period.divisionCount === undefined || period.divisionCount > 0);
exports.isImportPeriodReady = isImportPeriodReady;
/** Pratinjau hanya sah untuk scope tempat ia dibuat. */
const isPreviewScopeCompatible = (previewScope, requestedScope) => (0, exports.isCompleteImportScope)(previewScope) &&
    (0, exports.isCompleteImportScope)(requestedScope) &&
    previewScope.commissariatId === requestedScope.commissariatId &&
    previewScope.periodId === requestedScope.periodId;
exports.isPreviewScopeCompatible = isPreviewScopeCompatible;
/** Batas berlaku sebuah pratinjau; dihitung sekali agar konsisten. */
const importPreviewExpiresAt = (createdAt) => new Date(createdAt.getTime() + exports.IMPORT_PREVIEW_TTL_MS);
exports.importPreviewExpiresAt = importPreviewExpiresAt;
const isImportPreviewExpired = (input) => input.expiresAt.getTime() <= input.now.getTime();
exports.isImportPreviewExpired = isImportPreviewExpired;
/**
 * Deteksi pekerjaan yang lebih baru atas baris yang akan ditimpa.
 *
 * MEMAKAI `contentVersion`, BUKAN `updatedAt`: setiap simpan draft dan setiap
 * penulisan lain menaikkan `updatedAt` tanpa mengubah isi terbit, sehingga
 * memakai `updatedAt` akan menandai batch yang sehat sebagai usang. Sebaliknya
 * `contentVersion` hanya naik ketika isi yang dipromosikan benar-benar berubah.
 */
const detectImportBaselineDrift = (input) => {
    const reasons = [];
    if (input.baselineContentVersion === null || input.baselineContentVersion === undefined)
        reasons.push('BASELINE_VERSION_MISSING');
    else if (input.current.contentVersion !== input.baselineContentVersion)
        reasons.push('CONTENT_VERSION_CHANGED');
    return { stale: reasons.length > 0, reasons };
};
exports.detectImportBaselineDrift = detectImportBaselineDrift;
/**
 * Deteksi baris live yang berubah sejak pratinjau dibuat, untuk lapisan kedua
 * saat commit: `contentVersion` batch tidak bergerak, tetapi isi field live
 * dapat berubah lewat koreksi Admin beralasan.
 */
const detectImportContentDrift = (input) => {
    const reasons = [];
    if (input.snapshot.name !== input.current.name)
        reasons.push('NAME_CHANGED');
    if (input.snapshot.position !== input.current.position)
        reasons.push('POSITION_CHANGED');
    if (input.snapshot.studyProgram !== input.current.studyProgram)
        reasons.push('STUDY_PROGRAM_CHANGED');
    if ((input.snapshot.divisionId ?? null) !== (input.current.divisionId ?? null))
        reasons.push('DIVISION_CHANGED');
    return { stale: reasons.length > 0, reasons };
};
exports.detectImportContentDrift = detectImportContentDrift;
/**
 * Gerbang aksi batch dari satu tempat.
 *
 * UI dan server memanggil fungsi yang sama supaya tombol yang tampak aktif tidak
 * pernah ditolak server dengan alasan yang tidak terlihat pengguna. Server tetap
 * otoritatif: ia memanggilnya lagi di dalam transaksinya.
 */
const planImportBatchGate = (input) => {
    const blocking = (0, exports.countBlockingImportRows)(input.counts);
    const unresolved = input.unresolvedDivisionValues?.length ?? 0;
    const expired = input.status === 'PREVIEW_READY' && (0, exports.isImportPreviewExpired)(input);
    const closed = {
        canCommit: false,
        canSubmit: false,
        canApprove: false,
        blockedBy: null,
        message: null,
    };
    if (input.status === 'SUBMITTED')
        return { ...closed, canApprove: true };
    if (input.status === 'COMMITTED')
        return { ...closed, canSubmit: true };
    if (input.status === 'APPROVED' || input.status === 'STALE')
        return {
            ...closed,
            blockedBy: input.status === 'STALE' ? 'PREVIEW_STALE' : 'ALREADY_APPROVED',
            message: input.status === 'STALE'
                ? 'Batch ini ditandai usang: data dasar berubah. Buat pratinjau baru dari berkas yang sudah diperbaiki.'
                : 'Batch ini sudah disetujui dan diterbitkan.',
        };
    if (input.status !== 'PREVIEW_READY' && input.status !== 'REJECTED')
        return {
            ...closed,
            blockedBy: 'INVALID_STATUS',
            message: 'Batch ini tidak berada pada keadaan yang dapat disimpan.',
        };
    if (expired)
        return {
            ...closed,
            blockedBy: 'PREVIEW_EXPIRED',
            message: 'Pratinjau sudah kedaluwarsa. Unggah ulang berkas untuk membuat pratinjau baru; pemetaan lama tidak dipakai ulang.',
        };
    if (blocking > 0)
        return {
            ...closed,
            blockedBy: 'BLOCKING_ROWS',
            message: `${blocking} baris masih bermasalah. Perbaiki semuanya; batch disimpan seluruhnya atau tidak sama sekali.`,
        };
    if (unresolved > 0)
        return {
            ...closed,
            blockedBy: 'UNMAPPED_DIVISION',
            message: `${unresolved} nilai Divisi belum dipetakan. Pilih Divisi resminya sebelum menyimpan.`,
        };
    return {
        canCommit: true,
        canSubmit: false,
        canApprove: false,
        blockedBy: null,
        message: null,
    };
};
exports.planImportBatchGate = planImportBatchGate;
/**
 * Nilai mentah mana yang harus diberi pilihan operator, beserta jumlah barisnya.
 *
 * Hanya nilai yang benar-benar muncul di berkas yang ditawarkan: operator tidak
 * boleh disibukkan kandidat yang tidak dipakai.
 */
const planImportMappingDecisions = (input) => {
    const decisions = new Map();
    for (const row of input.rows) {
        const resolution = (0, exports.resolveImportDivision)({
            rawValue: row.rawValue,
            catalog: input.catalog,
            aliases: input.aliases,
            mappings: input.mappings,
        });
        if (resolution.status !== 'UNKNOWN')
            continue;
        const display = (0, exports.normalizeImportRawValue)(row.rawValue);
        const key = (0, exports.importRawValueKey)(display);
        const current = decisions.get(key) ?? { rawValue: display, rowNumbers: [] };
        current.rowNumbers.push(row.rowNumber);
        decisions.set(key, current);
    }
    return [...decisions.entries()].map(([key, value]) => ({
        rawValue: value.rawValue,
        rawValueKey: key,
        rowNumbers: value.rowNumbers.sort((a, b) => a - b),
        choices: [...input.catalog],
    }));
};
exports.planImportMappingDecisions = planImportMappingDecisions;
/**
 * Pilihan mana yang boleh dipromosikan menjadi alias tepercaya.
 *
 * HANYA dipanggil pada jalur persetujuan batch. Pemetaan draft/ditolak tidak
 * pernah melewati fungsi ini, sehingga tidak dapat menjadi tepercaya untuk impor
 * berikutnya atau untuk scope lain — itu keputusan koordinator yang eksplisit.
 *
 * Pilihan yang menunjuk Divisi di luar scope dibuang (fail closed) alih-alih
 * ditulis sebagai alias: alias lintas scope adalah kebocoran yang tidak dapat
 * ditarik kembali oleh operator.
 */
const planImportAliasPromotion = (input) => {
    const byId = new Map(input.catalog.map((item) => [item.id, item]));
    const seen = new Map();
    for (const mapping of input.mappings) {
        const target = byId.get(mapping.divisionId);
        const rawValue = (0, exports.normalizeImportRawValue)(mapping.rawValue);
        if (!target || !rawValue)
            continue;
        const key = (0, exports.importRawValueKey)(rawValue);
        if (seen.has(key))
            continue;
        seen.set(key, {
            kind: 'DIVISION',
            rawValue,
            divisionId: target.id,
            divisionName: target.name,
        });
    }
    return [...seen.values()];
};
exports.planImportAliasPromotion = planImportAliasPromotion;
