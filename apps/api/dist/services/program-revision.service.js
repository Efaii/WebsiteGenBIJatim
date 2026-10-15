"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.cleanupOrphanRevisionMedia = exports.PROGRAM_REVISION_MEDIA_LIMIT = exports.revisionScopeMediaCount = exports.readRevisionScopeMedia = exports.releaseStaleRevisionClaims = exports.promoteProgramRevision = exports.programArtifactIdMap = exports.programArtifactSummary = exports.programGallerySummary = void 0;
const promises_1 = __importDefault(require("fs/promises"));
const api_error_1 = require("../lib/api-error");
const program_media_1 = require("../domain/program-media");
const program_revision_1 = require("../domain/program-revision");
const program_media_service_1 = require("./program-media.service");
/**
 * Pindahkan SATU berkas staging ke storage publik.
 *
 * `writeProgramMediaFile` menghasilkan nama berkas acak yang baru, sehingga
 * kunci publik ini dijamin belum pernah dirujuk baris mana pun sebelum
 * permintaan ini. Itulah yang membuat pembatalannya di bawah aman: berkas yang
 * baru dibuat tidak mungkin dipakai baris lain.
 *
 * Berkas lama TIDAK dihapus di sini. Setelah barisnya menunjuk kunci baru,
 * kunci lama menjadi tidak dirujuk dan dibersihkan pemanggil lewat
 * `cleanupUnreferencedProgramMedia` — satu-satunya jalur penghapusan berkas
 * galeri yang sadar-rujukan.
 */
const publishStagedMediaFile = async (input) => {
    const absolute = (0, program_media_service_1.resolveProgramMediaFile)(input.storageKey);
    if (!absolute)
        return null;
    let buffer;
    try {
        buffer = await promises_1.default.readFile(absolute);
    }
    catch {
        /*
         * Berkas fisiknya sudah tidak ada. Barisnya tetap dipromosikan: rujukan
         * database tidak boleh dibatalkan hanya karena berkasnya hilang, dan
         * `resolveProgramMediaFile` pemanggil akan melaporkan berkas yang tidak
         * tersedia. Kegagalan di sini adalah keadaan data, bukan kegagalan promosi.
         */
        return null;
    }
    const publicKey = await (0, program_media_service_1.writeProgramMediaFile)({
        buffer,
        programKerjaId: input.programKerjaId,
        staged: false,
    });
    return { assetId: input.assetId, stagedKey: input.storageKey, publicKey };
};
/**
 * Kembalikan baris ke kunci staging, lalu bersihkan berkas publik yang barusan
 * dibuat.
 *
 * Urutan ini yang penting: baris dikembalikan DULU, sehingga pemeriksaan
 * rujukan di `cleanupUnreferencedProgramMedia` melihat keadaan sebelum
 * permintaan ini dan berkas publik yatim itu benar-benar tidak dirujuk siapa
 * pun. Tanpa langkah pertama, pembersihannya akan menolak menghapus (benar),
 * dan berkas yatimnya tertinggal.
 */
const revertPublishedMediaFile = async (tx, file) => {
    try {
        await tx.programMediaAsset.updateMany({
            where: { id: file.assetId, storageKey: file.publicKey },
            data: { storageKey: file.stagedKey },
        });
        await (0, program_media_service_1.cleanupUnreferencedProgramMedia)({ tx, storageKey: file.publicKey });
    }
    catch {
        /*
         * Pemulihan bersifat best-effort: kegagalannya tidak boleh menutupi galat
         * asli yang membuat transaksi dibatalkan. Sisa berkas yatim pada kegagalan
         * berantai adalah bahan audit penyimpanan, bukan alasan menelan galat.
         */
    }
};
/* -------------------------------------------------------------------------- */
/* Pembacaan yang dibutuhkan promosi                                          */
/* -------------------------------------------------------------------------- */
const mediaRowSelect = {
    id: true,
    revisionId: true,
    status: true,
    storageKey: true,
    originalFilename: true,
    alt: true,
    sortOrder: true,
    coverKey: true,
    createdAt: true,
};
const loadRevisionScopeMedia = async (tx, programKerjaId, revisionId) => (0, program_media_service_1.loadProgramMediaRows)(tx, programKerjaId, revisionId);
/** Ringkasan galeri satu cakupan untuk snapshot dan diff. */
const programGallerySummary = (programKerjaId, revisionId, rows) => {
    const key = (0, program_media_1.programMediaCoverKey)(programKerjaId, revisionId);
    const coverRow = rows.find((row) => row.coverKey === key) ?? rows.find((row) => row.coverKey) ?? null;
    return {
        gallery: rows.map((row) => row.storageKey),
        cover: coverRow?.storageKey ?? null,
        assetIds: rows.map((row) => row.id),
    };
};
exports.programGallerySummary = programGallerySummary;
/** Ringkasan dokumen berlaku per kind, dari baris mentah T11. */
const programArtifactSummary = (rows) => {
    const summary = {};
    for (const row of rows) {
        const visibility = (row.visibility ?? 'LIVE').toUpperCase();
        if (visibility !== 'LIVE')
            continue;
        summary[row.kind] = row.originalFilename;
    }
    return summary;
};
exports.programArtifactSummary = programArtifactSummary;
/** Id dokumen berlaku per kind, untuk snapshot retensi. */
const programArtifactIdMap = (rows) => {
    const map = {};
    for (const row of rows) {
        if ((row.visibility ?? 'LIVE').toUpperCase() !== 'LIVE')
            continue;
        map[row.kind] = row.id;
    }
    return map;
};
exports.programArtifactIdMap = programArtifactIdMap;
/**
 * Jalankan seluruh promosi di dalam `tx` milik pemanggil.
 *
 * Urutan langkahnya persis `PROGRAM_REVISION_PROMOTION_STEPS` di domain, dan
 * urutan itu bukan selera:
 *
 *   - baris media harus DIPINDAHKAN ke cakupan program SEBELUM baris revisi
 *     diarsipkan/dihapus, karena `ProgramMediaAsset.revisionId` adalah foreign
 *     key ber-`ON DELETE CASCADE`;
 *   - kunci cover lama harus DILEPAS lebih dulu, karena `coverKey` unik dan
 *     menulis cover baru sementara yang lama masih memegang kunci akan ditolak
 *     database;
 *   - baris media/dokumen versi lama dipindahkan ke baris arsip SEBELUM kunci
 *     cover dipakai ulang, supaya tidak ada keadaan antara dengan dua pemegang
 *     kunci.
 */
const promoteProgramRevision = async (tx, input) => {
    const { programKerjaId, revisionId, revision, artifacts, now } = input;
    const claim = (0, program_revision_1.programRevisionClaimKey)(programKerjaId);
    /* --- 2. Klaim keadaan: hanya satu permintaan yang boleh menang. --------- */
    /*
     * CAS pada baris revisi: klaim aktif + status yang boleh diterbitkan + belum
     * dibatalkan. Dua permintaan bersamaan (klik ganda atau dua admin) membaca
     * baris yang sama, tetapi hanya satu yang menemukan klaimnya masih utuh;
     * yang kalah menerima 409 dengan keadaan terbaru, bukan promosi kedua.
     */
    const claimed = await tx.programKerjaRevision.updateMany({
        where: {
            id: revisionId,
            programKerjaId,
            cancelledAt: null,
            activeClaimKey: claim,
            publicationStatus: { in: ['SUBMITTED', 'APPROVED'] },
        },
        data: { publishedAt: now },
    });
    if (claimed.count !== 1) {
        const current = await tx.programKerjaRevision.findUnique({
            where: { id: revisionId },
            select: { publicationStatus: true, cancelledAt: true },
        });
        const state = current
            ? `${current.publicationStatus}${current.cancelledAt ? ' (dibatalkan)' : ''}`
            : 'record sudah tidak tersedia';
        throw new api_error_1.ApiError('CONFLICT', `Penerbitan revisi dibatalkan: revisi sudah diproses permintaan lain (status terbaru ${state}). Muat ulang antrean lalu periksa versi terbit yang berlaku.`, 409);
    }
    /* --- 3. Baca himpunan yang akan dipindahkan. ---------------------------- */
    const liveRows = await (0, program_media_service_1.loadProgramMediaRows)(tx, programKerjaId, null);
    const revisionRows = await loadRevisionScopeMedia(tx, programKerjaId, revisionId);
    const artifactRows = (await tx.programArtifact.findMany({
        where: { programKerjaId },
        select: { id: true, kind: true, originalFilename: true, visibility: true },
    }));
    const live = (0, exports.programGallerySummary)(programKerjaId, null, liveRows);
    const previousSnapshot = (0, program_revision_1.programVersionSnapshot)({
        program: input.program,
        gallery: live.gallery,
        cover: live.cover,
        mediaAssetIds: live.assetIds,
        artifacts: (0, exports.programArtifactIdMap)(artifactRows),
    });
    /*
     * Revisi TANPA anggota galeri berarti "galeri tidak disentuh", bukan "galeri
     * dikosongkan". Keputusan ini disengaja dan konservatif: galeri terbit hanya
     * pernah digantikan oleh galeri yang benar-benar disusun operator pada
     * cakupan revisi, sehingga penerbitan tidak dapat menghapus dokumentasi yang
     * sedang tayang. (Mengosongkan galeri program terbit tidak termasuk cakupan
     * revisi ini; lihat handoff.)
     */
    const replacesGallery = revisionRows.length > 0;
    /* --- 4. Arsipkan versi lama sebagai baris revisi tersendiri. ------------ */
    const archived = await tx.programKerjaRevision.create({
        data: {
            programKerjaId,
            namaProker: previousSnapshot.namaProker,
            divisi: previousSnapshot.divisi,
            deskripsiProker: previousSnapshot.deskripsiProker,
            formatPelaksanaan: previousSnapshot.formatPelaksanaan,
            kpiTukTarget: previousSnapshot.kpiTukTarget,
            dampak: previousSnapshot.dampak,
            evaluasi: previousSnapshot.evaluasi,
            scheduleMode: previousSnapshot.scheduleMode,
            dateLabel: previousSnapshot.dateLabel,
            startDate: previousSnapshot.startDate ? new Date(`${previousSnapshot.startDate}T00:00:00.000Z`) : null,
            endDate: previousSnapshot.endDate ? new Date(`${previousSnapshot.endDate}T00:00:00.000Z`) : null,
            tanggalProker: previousSnapshot.tanggalProker
                ? new Date(`${previousSnapshot.tanggalProker}T00:00:00.000Z`)
                : null,
            objectives: previousSnapshot.objectives,
            publicationStatus: 'ARCHIVED',
            /* Baris arsip tidak pernah memegang klaim revisi aktif. */
            activeClaimKey: null,
            publishedAt: null,
        },
        select: { id: true },
    });
    const archivedRevisionId = archived.id;
    /*
     * Anggota galeri versi lama menjadi milik baris arsip. Isinya tidak diubah;
     * yang berubah hanya kepemilikannya, dan kunci covernya dipindahkan ke
     * cakupan arsip supaya galeri riwayat tetap punya cover yang benar.
     */
    const retainedMediaIds = [];
    for (const row of liveRows) {
        retainedMediaIds.push(row.id);
        await tx.programMediaAsset.update({
            where: { id: row.id },
            data: {
                revisionId: archivedRevisionId,
                /* Kunci `:LIVE` dilepas lebih dulu — kunci itu akan dipakai galeri baru. */
                coverKey: null,
            },
        });
    }
    for (const row of liveRows) {
        const wasCover = live.cover !== null && live.cover === row.storageKey;
        if (!wasCover)
            continue;
        await tx.programMediaAsset.update({
            where: { id: row.id },
            data: { coverKey: (0, program_media_1.programMediaCoverKey)(programKerjaId, archivedRevisionId) },
        });
    }
    /* --- 5. Galeri revisi naik menjadi galeri program. --------------------- */
    const publishedFiles = [];
    const promotedMediaIds = [];
    const releaseAfterCommit = [];
    let nextGallery = previousSnapshot.gallery;
    let nextCover = previousSnapshot.cover;
    /*
     * Rencana promosi dokumen dideklarasikan di sini supaya nilainya dapat
     * dilaporkan setelah blok `try` selesai; `null` berarti langkah dokumen belum
     * sempat berjalan ketika transaksi dibatalkan.
     */
    let artifactPlan = null;
    try {
        if (replacesGallery) {
            const revisionCoverKey = (0, program_media_1.programMediaCoverKey)(programKerjaId, revisionId);
            const chosenCoverId = revisionRows.find((row) => row.coverKey === revisionCoverKey)?.id ?? null;
            for (const row of revisionRows) {
                promotedMediaIds.push(row.id);
                let storageKey = row.storageKey;
                if (row.status !== 'PUBLIC') {
                    const published = await publishStagedMediaFile({
                        programKerjaId,
                        assetId: row.id,
                        storageKey: row.storageKey,
                    });
                    if (published) {
                        publishedFiles.push(published);
                        storageKey = published.publicKey;
                        releaseAfterCommit.push(published.stagedKey);
                    }
                }
                await tx.programMediaAsset.update({
                    where: { id: row.id },
                    data: {
                        revisionId: null,
                        status: 'PUBLIC',
                        storageKey,
                        coverKey: null,
                    },
                });
            }
            /*
             * Cover baru ditulis SETELAH semua kunci lama dilepas, sehingga indeks
             * unik `coverKey` tidak pernah melihat dua pemegang kunci sekaligus.
             */
            const orderedKeys = revisionRows.map((row) => row.storageKey);
            nextGallery = orderedKeys.map((key) => publishedFiles.find((file) => file.stagedKey === key)?.publicKey ?? key);
            nextCover = chosenCoverId
                ? nextGallery[revisionRows.findIndex((row) => row.id === chosenCoverId)] ?? nextGallery[0] ?? null
                : nextGallery[0] ?? null;
            const coverRowId = chosenCoverId ?? revisionRows[0]?.id ?? null;
            if (coverRowId)
                await tx.programMediaAsset.update({
                    where: { id: coverRowId },
                    data: { coverKey: (0, program_media_1.programMediaCoverKey)(programKerjaId, null) },
                });
        }
        /* --- 6. Dokumen privat: pipeline T11, bukan salinan kedua. ----------- */
        const plan = await artifacts.promote(tx, { programKerjaId, revisionId });
        artifactPlan = plan;
        /*
         * Dokumen lama yang dipensiunkan tetap DIRUJUK baris arsip, bukan dibiarkan
         * menggantung: `SUPERSEDED` tanpa rujukan akan terlihat seperti dokumen
         * yatim dan mudah tersapu pembersihan berikutnya. Unduhannya tidak dicabut —
         * kelayakannya tetap mengikuti aturan T11 apa adanya.
         */
        if (plan.supersede.length > 0)
            await tx.programArtifact.updateMany({
                where: { programKerjaId, id: { in: plan.supersede } },
                data: { revisionId: archivedRevisionId },
            });
        /* --- 7. Baris program: isi, jadwal, dan cermin foto warisan. ---------- */
        const orderedRows = revisionRows.map((row) => ({
            storageKey: publishedFiles.find((file) => file.stagedKey === row.storageKey)?.publicKey ?? row.storageKey,
        }));
        const content = (0, program_revision_1.programContentWrite)(revision, previousSnapshot);
        await tx.programKerja.update({
            where: { id: programKerjaId },
            data: {
                ...content,
                ...(replacesGallery
                    ? {
                        /*
                         * Cermin `foto1..foto6` ditulis di sini karena `applyGalleryWrite`
                         * sengaja MELEWATINYA untuk cakupan revisi (T10). Cerminnya tetap
                         * non-destruktif: sisa slot diisi path warisan yang belum ikut
                         * tercantum, bukan dikosongkan.
                         */
                        hasManagedGallery: true,
                        ...(0, program_media_1.planLegacyPhotoMirror)(orderedRows, (0, program_media_1.legacyPhotoPaths)(input.program)),
                    }
                    : {}),
            },
        });
        /* --- 8. Baris revisi: jadi versi terbit, klaim dilepas. -------------- */
        await tx.programKerjaRevision.update({
            where: { id: revisionId },
            data: {
                publicationStatus: 'PUBLISHED',
                rejectionReason: null,
                activeClaimKey: null,
                publishedAt: now,
                archivedRevisionId,
                previousSnapshot: {
                    version: previousSnapshot,
                    archivedRevisionId,
                },
            },
        });
    }
    catch (error) {
        /*
         * Berkas publik yang sudah dibuat dikembalikan dan dibersihkan; transaksi
         * yang dibatalkan pemanggil mengembalikan database. Tidak ada berkas yang
         * dihapus dengan `unlink` langsung: pembersihannya lewat jalur
         * sadar-rujukan yang sama dengan seluruh modul galeri.
         */
        for (const file of [...publishedFiles].reverse())
            await revertPublishedMediaFile(tx, file);
        throw error;
    }
    /* --- 9. Lepaskan berkas staging yang sudah tidak dirujuk. -------------- */
    const released = (0, program_revision_1.promotionCleanupCandidates)({
        previousGalleryKeys: releaseAfterCommit,
        promotedGalleryKeys: nextGallery,
        managedPublicPrefix: program_media_1.PROGRAM_MEDIA_PUBLIC_PREFIX,
        managedStagingPrefix: program_media_1.PROGRAM_MEDIA_STAGING_PREFIX,
    });
    for (const storageKey of released)
        await (0, program_media_service_1.cleanupUnreferencedProgramMedia)({ tx, storageKey });
    return {
        programKerjaId,
        revisionId,
        archivedRevisionId,
        previousSnapshot,
        promotedMediaIds,
        retainedMediaIds,
        promotedArtifactIds: artifactPlan?.promote ?? [],
        supersededArtifactIds: artifactPlan?.supersede ?? [],
        gallery: nextGallery,
        cover: nextCover,
    };
};
exports.promoteProgramRevision = promoteProgramRevision;
/* -------------------------------------------------------------------------- */
/* Penolakan & pembatalan                                                     */
/* -------------------------------------------------------------------------- */
/**
 * Lepaskan klaim revisi aktif dari baris yang sudah tidak aktif.
 *
 * Dipakai pada dua jalur yang tidak boleh saling mengetahui:
 *
 * 1. SEBELUM membuat revisi baru — riwayat yang ditolak/dibatalkan/diarsipkan
 *    mungkin masih memegang kunci klaimnya (mis. dibatalkan oleh tindakan
 *    penyelesaian pekerjaan Admin pada penutupan Periode). Kunci yang tertinggal
 *    akan memblokir revisi berikutnya selamanya; melepasnya di sini bersifat
 *    menyembuhkan diri dan tetap aman karena hanya baris yang TERBUKTI tidak
 *    aktif yang dilepas.
 * 2. SESUDAH keputusan penolakan, supaya pengaju dapat membuat revisi
 *    perbaikan tanpa menyentuh histori penolakannya.
 */
const releaseStaleRevisionClaims = async (tx, programKerjaId) => {
    const claim = (0, program_revision_1.programRevisionClaimKey)(programKerjaId);
    const released = await tx.programKerjaRevision.updateMany({
        where: {
            programKerjaId,
            activeClaimKey: claim,
            OR: [
                { cancelledAt: { not: null } },
                { publicationStatus: { notIn: [...program_revision_1.ACTIVE_PROGRAM_REVISION_STATUSES] } },
            ],
        },
        data: { activeClaimKey: null },
    });
    return released.count;
};
exports.releaseStaleRevisionClaims = releaseStaleRevisionClaims;
/** Baca anggota galeri satu cakupan untuk keperluan tampilan/pratinjau. */
const readRevisionScopeMedia = async (tx, programKerjaId, revisionId) => {
    const rows = await tx.programMediaAsset.findMany({
        where: { programKerjaId, revisionId },
        select: mediaRowSelect,
        orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
    });
    return rows;
};
exports.readRevisionScopeMedia = readRevisionScopeMedia;
/**
 * Berapa banyak berkas publik yang masih dipakai satu cakupan.
 *
 * Dipakai panel revisi untuk mengatakan apa adanya: "N gambar ditahan". Batas
 * enam tetap milik galeri (`PROGRAM_MEDIA_LIMITS`), dan modul ini tidak pernah
 * mengubahnya.
 */
const revisionScopeMediaCount = (rows) => rows.length;
exports.revisionScopeMediaCount = revisionScopeMediaCount;
exports.PROGRAM_REVISION_MEDIA_LIMIT = program_media_1.PROGRAM_MEDIA_LIMITS.maxImages;
/**
 * Hapus berkas yatim akibat pembatalan usulan dokumen atau media.
 *
 * Sengaja TIDAK dipanggil dari jalur permintaan mana pun pada slice ini:
 * penghapusan berkas hanya boleh terjadi lewat pemeriksaan rujukan, dan
 * pemanggilnya harus punya alasan kuat untuk melakukannya. Diekspor supaya
 * pembersihan berkala dapat memakainya tanpa menulis jalur kedua.
 */
const cleanupOrphanRevisionMedia = async (tx, storageKey) => (0, program_media_service_1.removeProgramMediaFileIfUnreferenced)({
    storageKey,
    isReferenced: async () => {
        const [assetCount, legacyColumnCount, legacyPhotoCount] = await Promise.all([
            tx.programMediaAsset.count({ where: { storageKey } }),
            tx.programKerja.count({
                where: {
                    OR: [
                        { foto1: storageKey },
                        { foto2: storageKey },
                        { foto3: storageKey },
                        { foto4: storageKey },
                        { foto5: storageKey },
                        { foto6: storageKey },
                    ],
                },
            }),
            tx.programKerjaPhoto.count({ where: { filePath: storageKey } }),
        ]);
        return assetCount + legacyColumnCount + legacyPhotoCount > 0;
    },
});
exports.cleanupOrphanRevisionMedia = cleanupOrphanRevisionMedia;
