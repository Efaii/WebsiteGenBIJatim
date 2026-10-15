"use strict";
/*
 * Domain murni untuk berkas privat Program Kerja (Proposal/LPJ) — T11 / #126.
 *
 * Berkas ini SENGAJA bebas I/O (tanpa Prisma/Express/fs) supaya keputusan yang
 * paling mahal akibatnya dapat diuji sebagai fungsi murni:
 *
 * 1. Validasi PDF yang SEBENARNYA (magic bytes), bukan nama/tipe dari klien.
 * 2. Apakah unggahan boleh, dan apakah ia LANGSUNG dilayani (`LIVE`) atau
 *    menjadi USULAN (`STAGED`) yang menunggu revisi disetujui.
 * 3. Berkas mana yang dilayani versi terbit, dan berkas mana yang aman
 *    direklamasi tanpa menyentuh rujukan terbit/histori/draft lain.
 *
 * Aturan yang dipegang:
 *
 * - `LIVE`   = baris yang dilayani versi terbit untuk kind-nya.
 * - `STAGED` = usulan pengganti yang DIRUJUK sebuah revisi; tidak pernah
 *              menggantikan baris LIVE sebelum revisinya disetujui.
 * - `SUPERSEDED` = pernah LIVE lalu digantikan. Baris dan filenya DIPERTAHANKAN
 *              (tidak ada penghapusan di slice ini), dan akses unduhnya tidak
 *              dicabut secara retroaktif.
 *
 * Tidak ada satu pun fungsi di sini yang menghapus berkas. Reklamasi hanya
 * dilaporkan sebagai rencana (`reclaimableProgramArtifacts`) supaya pemanggil
 * yang berwenang dapat memutuskannya dengan sadar.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.canDownloadProgramArtifactRow = exports.canReadProgramArtifacts = exports.reclaimableProgramArtifacts = exports.planProgramArtifactRollback = exports.planProgramArtifactPromotion = exports.programArtifactSlot = exports.stagedProgramArtifact = exports.currentProgramArtifact = exports.liveProgramArtifacts = exports.normalizeArtifactVisibility = exports.compareProgramArtifacts = exports.planProgramArtifactWrite = exports.PROGRAM_ARTIFACT_MAX_STAGED_PER_KIND = exports.hasPublishedVersion = exports.formatArtifactBytes = exports.validateProgramArtifactFile = exports.PDF_MAGIC_BYTES = exports.PROGRAM_ARTIFACT_EXTENSION = exports.PROGRAM_ARTIFACT_MIME_TYPE = exports.PROGRAM_ARTIFACT_MAX_BYTES = exports.isProgramArtifactKind = exports.PROGRAM_ARTIFACT_KINDS = exports.PROGRAM_ARTIFACT_VISIBILITIES = void 0;
/**
 * Keadaan sebuah baris berkas — cermin `enum ProgramArtifactStatus` di schema.
 *
 * `LIVE` = dilayani versi terbit. `STAGED` = usulan pengganti yang dirujuk
 * sebuah revisi. `SUPERSEDED` = pernah LIVE lalu digantikan, dipertahankan
 * sebagai riwayat dan tidak dihapus (unduhannya tidak dicabut retroaktif).
 */
exports.PROGRAM_ARTIFACT_VISIBILITIES = ['LIVE', 'STAGED', 'SUPERSEDED'];
/** Kind berkas yang dikenal. Nilai lain ditolak, bukan diabaikan. */
exports.PROGRAM_ARTIFACT_KINDS = ['proposal', 'lpj'];
const isProgramArtifactKind = (value) => typeof value === 'string' && exports.PROGRAM_ARTIFACT_KINDS.includes(value);
exports.isProgramArtifactKind = isProgramArtifactKind;
/** Batas unggah yang sudah berlaku dan DIINFORMASIKAN ke pengguna (10 MB). */
exports.PROGRAM_ARTIFACT_MAX_BYTES = 10 * 1024 * 1024;
exports.PROGRAM_ARTIFACT_MIME_TYPE = 'application/pdf';
exports.PROGRAM_ARTIFACT_EXTENSION = '.pdf';
/**
 * Tanda tangan berkas PDF.
 *
 * Diperiksa pada byte 0, sama seperti kemampuan baseline yang sudah berjalan.
 * Sengaja TIDAK dilonggarkan (mis. mencari header di 1024 byte pertama): berkas
 * yang tidak diawali `%PDF-` bukan PDF yang dapat disajikan dengan aman.
 */
exports.PDF_MAGIC_BYTES = Buffer.from('%PDF-');
/**
 * Validasi berkas yang SEBENARNYA.
 *
 * Nama dan `Content-Type` dari klien hanya dipakai sebagai sinyal tambahan;
 * keputusan akhirnya adalah isi berkas. Urutannya: ada berkas → ukuran → tipe
 * yang dideklarasikan → ekstensi → magic bytes. Pesan galat menyebut batas yang
 * berlaku supaya pengguna tidak menebak-nebak.
 */
const validateProgramArtifactFile = (file) => {
    const reject = (status, code, message, field = 'file') => ({ ok: false, status, code, message, fields: { [field]: [message] } });
    if (!file || !file.buffer)
        return reject(400, 'VALIDATION_ERROR', 'Berkas PDF Proposal atau LPJ wajib dilampirkan.');
    const size = typeof file.size === 'number' && Number.isFinite(file.size) ? file.size : file.buffer.length;
    if (size <= 0)
        return reject(400, 'VALIDATION_ERROR', 'Berkas PDF kosong tidak dapat diunggah.');
    if (size > exports.PROGRAM_ARTIFACT_MAX_BYTES)
        return reject(415, 'UNSUPPORTED_MEDIA_TYPE', `Ukuran berkas melebihi batas 10 MB (berkas ini ${(0, exports.formatArtifactBytes)(size)}).`);
    const mimetype = (file.mimetype ?? '').trim().toLowerCase();
    const originalname = (file.originalname ?? '').trim();
    const isPdfName = originalname.toLowerCase().endsWith(exports.PROGRAM_ARTIFACT_EXTENSION);
    if (mimetype !== exports.PROGRAM_ARTIFACT_MIME_TYPE || !isPdfName)
        return reject(415, 'UNSUPPORTED_MEDIA_TYPE', 'Hanya berkas PDF (maksimal 10 MB) yang dapat diunggah sebagai Proposal atau LPJ.');
    const buffer = Buffer.isBuffer(file.buffer) ? file.buffer : Buffer.from(file.buffer);
    if (buffer.length < exports.PDF_MAGIC_BYTES.length || !buffer.subarray(0, 5).equals(exports.PDF_MAGIC_BYTES))
        return reject(415, 'UNSUPPORTED_MEDIA_TYPE', 'Isi berkas bukan PDF yang sah (tanda tangan %PDF- tidak ditemukan). Nama .pdf saja tidak cukup.');
    return { ok: true, byteSize: buffer.length };
};
exports.validateProgramArtifactFile = validateProgramArtifactFile;
/** "9.4 MB" / "812 KB" — sama dengan format yang dipakai panel admin. */
const formatArtifactBytes = (size) => size >= 1024 * 1024
    ? `${(size / 1024 / 1024).toFixed(1)} MB`
    : `${Math.max(1, Math.round(size / 1024))} KB`;
exports.formatArtifactBytes = formatArtifactBytes;
/** Status publikasi yang membuat sebuah program punya VERSI TERBIT. */
const PUBLISHED_VERSION_STATUSES = ['PUBLISHED'];
/**
 * Apakah program sudah punya versi terbit.
 *
 * Hanya `PUBLISHED` yang dihitung. `APPROVED` belum tayang, jadi belum ada
 * dokumen terbit yang perlu dilindungi dari penimpaan.
 */
const hasPublishedVersion = (publicationStatus) => PUBLISHED_VERSION_STATUSES.includes(publicationStatus);
exports.hasPublishedVersion = hasPublishedVersion;
/** Satu usulan pengganti per kind sudah cukup; usulan tidak ditumpuk. */
exports.PROGRAM_ARTIFACT_MAX_STAGED_PER_KIND = 1;
/**
 * Rencana penulisan berkas: langsung dilayani, dijadikan usulan, atau ditolak.
 *
 * Aturan baseline (jenis berkas ↔ status program) DIPERTAHANKAN apa adanya:
 *
 * | kind     | status yang mengizinkan         |
 * |----------|---------------------------------|
 * | proposal | DRAFT, REJECTED                 |
 * | lpj      | APPROVED, PUBLISHED             |
 *
 * Yang ditambahkan hanya jalur USULAN untuk MENGGANTI dokumen yang sudah
 * berlaku pada program terbit:
 *
 * | kondisi                                          | hasil                          |
 * |--------------------------------------------------|--------------------------------|
 * | terbit + dokumen kind ini sudah ada + revisi     | `STAGED` — dirujuk revisi itu  |
 * | terbit + dokumen kind ini sudah ada, tanpa revisi| 403 "ajukan revisi lebih dulu" |
 * | terbit + belum ada dokumen kind ini (LPJ pertama)| `LIVE` — melengkapi, bukan ganti |
 * | draft/penolakan + proposal                       | `LIVE`, baris lama di-SUPERSEDE |
 * | disetujui + LPJ                                  | `LIVE`, baris lama di-SUPERSEDE |
 * | Proposal pada program terbit tanpa dokumen       | 403 (aturan baseline)          |
 *
 * URUTAN PEMERIKSAAN PENTING. Kasus PENGGANTIAN diperiksa LEBIH DULU daripada
 * gerbang status baseline. Tanpa itu, mengganti Proposal pada program terbit
 * akan ditolak oleh aturan "Proposal hanya untuk draft" — padahal justru itulah
 * kasus yang harus dilayani sebagai usulan. Gerbang status tetap berlaku untuk
 * semua kasus lain, sehingga aturan lama tidak dilonggarkan.
 *
 * Inti aturannya: **dokumen yang sedang dilayani versi terbit tidak pernah
 * diganti di tempat**. Mengganti berarti menunggu revisi disetujui; melengkapi
 * dokumen yang belum ada bukan penggantian, sehingga tetap boleh langsung dan
 * tidak memaksa operator membuat revisi hanya untuk mengunggah LPJ pertama.
 */
const planProgramArtifactWrite = (input) => {
    if (!(0, exports.isProgramArtifactKind)(input.kind))
        return {
            ok: false,
            status: 400,
            code: 'VALIDATION_ERROR',
            message: 'Jenis berkas harus "proposal" atau "lpj".',
            fields: { kind: ['Jenis berkas harus "proposal" atau "lpj".'] },
        };
    const status = input.publicationStatus;
    /*
     * (1) PENGGANTIAN dokumen yang sudah berlaku pada program terbit. Diperiksa
     *     paling awal supaya tidak tertutup gerbang status di bawah.
     */
    if ((0, exports.hasPublishedVersion)(status) && input.hasLiveArtifact) {
        const activeRevisionId = input.activeRevisionId ?? null;
        if (!activeRevisionId)
            return {
                ok: false,
                status: 403,
                code: 'FORBIDDEN',
                message: 'Dokumen Program Kerja ini sudah terbit, sehingga tidak dapat diganti langsung. Ajukan revisi lebih dulu, lalu unggah penggantinya sebagai usulan yang menunggu persetujuan.',
            };
        if ((input.stagedCount ?? 0) >= exports.PROGRAM_ARTIFACT_MAX_STAGED_PER_KIND)
            return {
                ok: false,
                status: 409,
                code: 'CONFLICT',
                message: 'Sudah ada usulan pengganti yang menunggu persetujuan untuk jenis berkas ini. Selesaikan atau batalkan usulan itu lebih dulu.',
            };
        return { ok: true, visibility: 'STAGED', revisionId: activeRevisionId, supersedeLive: false };
    }
    /*
     * (2) Gerbang status BASELINE, tidak diubah: jenis berkas ↔ status program.
     */
    const allowed = input.kind === 'proposal'
        ? status === 'DRAFT' || status === 'REJECTED'
        : status === 'APPROVED' || status === 'PUBLISHED';
    if (!allowed)
        return {
            ok: false,
            status: 403,
            code: 'FORBIDDEN',
            message: input.kind === 'proposal'
                ? 'Proposal hanya dapat diunggah pada Program Kerja draft atau hasil penolakan.'
                : 'LPJ hanya dapat diunggah setelah Program Kerja disetujui.',
        };
    /*
     * (3) PELENGKAPAN: belum ada dokumen berlaku untuk kind ini (mis. LPJ pertama
     *     setelah kegiatan selesai), jadi tidak ada versi publik yang dilindungi.
     *
     * Baris lama yang mungkin ada (APPROVED/REJECTED belum tayang, atau sisa
     * unggahan berganda baseline) dipensiunkan menjadi `SUPERSEDED` supaya tepat
     * satu dokumen berlaku — berkasnya TIDAK dihapus dan unduhannya tetap
     * mengikuti aturan yang sama seperti sebelumnya.
     */
    return { ok: true, visibility: 'LIVE', revisionId: null, supersedeLive: true };
};
exports.planProgramArtifactWrite = planProgramArtifactWrite;
/** Urutan stabil: terlama dulu, seri diputus oleh id. */
const compareProgramArtifacts = (left, right) => {
    const leftTime = new Date(left.createdAt).getTime();
    const rightTime = new Date(right.createdAt).getTime();
    if (leftTime !== rightTime)
        return leftTime - rightTime;
    return left.id < right.id ? -1 : left.id > right.id ? 1 : 0;
};
exports.compareProgramArtifacts = compareProgramArtifacts;
const normalizeArtifactVisibility = (value) => {
    const normalized = (value ?? '').trim().toUpperCase();
    if (normalized === 'STAGED' || normalized === 'SUPERSEDED')
        return normalized;
    /*
     * Baris warisan (dan nilai tak dikenal) diperlakukan `LIVE`: baris lama tetap
     * dapat diunduh dengan aturan yang sudah berlaku. "Tidak diketahui" tidak
     * pernah berarti "sembunyikan dokumen lama".
     */
    return 'LIVE';
};
exports.normalizeArtifactVisibility = normalizeArtifactVisibility;
const liveProgramArtifacts = (rows) => rows
    .filter((row) => (0, exports.normalizeArtifactVisibility)(row.visibility) === 'LIVE')
    .sort(exports.compareProgramArtifacts);
exports.liveProgramArtifacts = liveProgramArtifacts;
/**
 * Baris yang DILAYANI versi terbit untuk satu kind.
 *
 * Baris warisan hasil unggahan berganda (kemampuan baseline selalu `create`,
 * sehingga satu kind dapat punya beberapa baris) semuanya `LIVE`; yang berlaku
 * adalah yang TERBARU. Semua baris lama tetap dapat diunduh dengan aturan yang
 * sama seperti sebelumnya — pemilihan ini hanya menentukan mana yang ditampilkan
 * sebagai dokumen berlaku.
 */
const currentProgramArtifact = (rows, kind) => {
    const candidates = (0, exports.liveProgramArtifacts)(rows).filter((row) => row.kind === kind);
    return candidates.length > 0 ? candidates[candidates.length - 1] : null;
};
exports.currentProgramArtifact = currentProgramArtifact;
/** Usulan pengganti yang menunggu revisi, terbaru bila ada beberapa. */
const stagedProgramArtifact = (rows, kind, revisionId) => {
    const candidates = rows
        .filter((row) => (0, exports.normalizeArtifactVisibility)(row.visibility) === 'STAGED')
        .filter((row) => row.kind === kind)
        .filter((row) => (revisionId === undefined ? true : row.revisionId === revisionId))
        .sort(exports.compareProgramArtifacts);
    return candidates.length > 0 ? candidates[candidates.length - 1] : null;
};
exports.stagedProgramArtifact = stagedProgramArtifact;
const programArtifactSlot = (rows, kind) => {
    const live = (0, exports.currentProgramArtifact)(rows, kind);
    const staged = (0, exports.stagedProgramArtifact)(rows, kind);
    const historyCount = rows.filter((row) => row.kind === kind && (0, exports.normalizeArtifactVisibility)(row.visibility) === 'SUPERSEDED').length;
    return { live, staged, historyCount };
};
exports.programArtifactSlot = programArtifactSlot;
/**
 * Rencana promosi satu revisi.
 *
 * Dipakai T12 di dalam transaksi penerbitan revisinya: SATU keputusan
 * mempromosikan konten + galeri + berkas. Baris lama TIDAK dihapus, hanya
 * ditandai `SUPERSEDED`, sehingga berkas yang pernah terbit tetap ada dan
 * rujukan historis tidak putus.
 *
 * Per-kind: usulan terbaru milik revisi menang; seluruh baris LIVE kind itu
 * (termasuk sisa unggahan berganda warisan) ditandai `SUPERSEDED` supaya hanya
 * SATU dokumen berlaku setelah promosi.
 */
const planProgramArtifactPromotion = (rows, revisionId) => {
    const promote = [];
    const supersede = [];
    for (const kind of exports.PROGRAM_ARTIFACT_KINDS) {
        const staged = (0, exports.stagedProgramArtifact)(rows, kind, revisionId);
        if (!staged)
            continue;
        promote.push(staged.id);
        for (const live of (0, exports.liveProgramArtifacts)(rows).filter((row) => row.kind === kind))
            supersede.push(live.id);
    }
    return { promote, supersede };
};
exports.planProgramArtifactPromotion = planProgramArtifactPromotion;
/**
 * Kebalikan dari promosi, untuk kegagalan yang harus menggulung promosi parsial.
 * Hanya baris yang benar-benar dipromosikan yang dikembalikan ke `STAGED`; baris
 * yang tadinya `SUPERSEDED` dikembalikan `LIVE`.
 */
const planProgramArtifactRollback = (plan) => ({
    demote: [...plan.promote],
    restore: [...plan.supersede],
});
exports.planProgramArtifactRollback = planProgramArtifactRollback;
const reclaimableProgramArtifacts = (rows, activeRevisionIds) => {
    const active = new Set(activeRevisionIds);
    const retain = [];
    const reclaimable = [];
    for (const row of rows) {
        const visibility = (0, exports.normalizeArtifactVisibility)(row.visibility);
        if (visibility === 'SUPERSEDED')
            reclaimable.push(row);
        else if (visibility === 'STAGED' && (row.revisionId === null || !active.has(row.revisionId)))
            reclaimable.push(row);
        else
            retain.push(row);
    }
    return { retain, reclaimable };
};
exports.reclaimableProgramArtifacts = reclaimableProgramArtifacts;
/* -------------------------------------------------------------------------- */
/* Kelayakan baca/unduh                                                       */
/* -------------------------------------------------------------------------- */
/**
 * Peran CMS yang dikenal, cermin `enum CmsRole`.
 *
 * Peran di luar daftar ini DITOLAK, bukan diperlakukan sebagai sekretaris biasa:
 * himpunan perannya tertutup, sehingga nilai tak dikenal berarti baris yang
 * rusak/korup — dan memperlakukannya sebagai "sekretaris" akan memberi akses
 * kepada akun yang tidak jelas kewenangannya.
 */
const KNOWN_PROGRAM_ARTIFACT_ROLES = [
    'ADMIN_GLOBAL',
    'SEKRETARIS_UMUM',
    'SEKRETARIS_DIVISI',
];
/**
 * Boleh tidaknya METADATA berkas dibaca.
 *
 * Cerminan kebijakan baca `listCmsPrograms` (keputusan koordinator #9), supaya
 * daftar berkas tidak menjadi pintu belakang untuk melihat nama dokumen draft
 * scope lain:
 *
 * - ADMIN_GLOBAL: selalu.
 * - lintas Komisariat: hanya `APPROVED`/`PUBLISHED` (kelayakan konten terbit).
 * - PEMILIK pada penugasan tulisnya: draft/penolakan miliknya sendiri, dengan
 *   Komisariat + Periode (+ Divisi untuk Sekretaris divisi) yang cocok.
 *
 * Tanpa akun, atau baris warisan tanpa pemilik, selalu ditolak.
 */
const canReadProgramArtifacts = (input) => {
    const role = input.role;
    /* Himpunan peran tertutup: nilai kosong ATAU tak dikenal selalu ditolak. */
    if (!role || !KNOWN_PROGRAM_ARTIFACT_ROLES.includes(role))
        return false;
    if (role === 'ADMIN_GLOBAL')
        return true;
    if (input.publicationStatus === 'APPROVED' || input.publicationStatus === 'PUBLISHED')
        return true;
    if (!input.actorAccountId || !input.authorAccountId)
        return false;
    if (input.authorAccountId !== input.actorAccountId)
        return false;
    if (!input.actorCommissariatId || input.actorCommissariatId !== input.programCommissariatId)
        return false;
    if (!input.actorPeriodId || input.actorPeriodId !== input.programPeriodId)
        return false;
    if (role === 'SEKRETARIS_DIVISI' && input.actorDivisionId !== input.programDivisionId)
        return false;
    return true;
};
exports.canReadProgramArtifacts = canReadProgramArtifacts;
/**
 * Boleh tidaknya ISI berkas diunduh.
 *
 * Aturan lama (`canDownloadProgramArtifact`) TIDAK diubah. Lapisan ini hanya
 * menambahkan satu pembatas: usulan pengganti (`STAGED`) hanya dapat dibuka
 * ADMIN_GLOBAL untuk keperluan review; sekretaris tetap memakai kelayakan
 * konten terbit yang sudah berlaku. Baris `SUPERSEDED` sengaja TIDAK dicabut
 * aksesnya, supaya dokumen lama tidak berubah statusnya diam-diam.
 */
const canDownloadProgramArtifactRow = (input) => {
    if (!input.eligible)
        return false;
    if ((0, exports.normalizeArtifactVisibility)(input.visibility) !== 'STAGED')
        return true;
    return input.role === 'ADMIN_GLOBAL';
};
exports.canDownloadProgramArtifactRow = canDownloadProgramArtifactRow;
