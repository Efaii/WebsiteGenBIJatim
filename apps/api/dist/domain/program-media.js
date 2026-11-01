"use strict";
/*
 * Domain murni galeri + cover Program Kerja (T10 / issue #124).
 *
 * Berkas ini bebas I/O (tanpa Prisma/Express) supaya SELURUH aturan yang mahal
 * bila salah dapat diuji sebagai fungsi murni:
 *
 * 1. Batas galeri: paling banyak ENAM gambar TOTAL. Cover adalah salah satu
 *    anggota, bukan unggahan ketujuh.
 * 2. Cover eksplisit yang menunjuk anggota galeri; `null` sah hanya bila galeri
 *    kosong.
 * 3. Urutan tersimpan yang dapat diubah operator tanpa menggandakan berkas.
 * 4. Derivasi warisan yang deterministik dan idempoten: baris yang belum pernah
 *    dikelola CMS memakai `foto1..foto6` + `ProgramKerjaPhoto` apa adanya, dan
 *    cover-nya adalah gambar efektif yang SUDAH tampil hari ini.
 * 5. Batas pembersihan berkas: hanya path di storage yang dikelola API untuk
 *    galeri Program Kerja yang boleh dihapus, dan hanya bila tidak ada lagi
 *    baris mana pun yang merujuknya.
 *
 * Sumber angka batasnya adalah `PROGRAM_GALLERY_LIMITS` di `@repo/types`.
 * Nilainya dicerminkan di sini dengan alasan yang sama seperti pencerminan
 * predikat tanggal di `program-write.ts`: `packages/types/dist` adalah artefak
 * build yang tidak dibangun ulang oleh tiket ini, sedangkan domain API harus
 * dapat dikompilasi dan diuji apa adanya. Dua salinan ini harus tetap sama.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.legacyPhotoPaths = exports.planLegacyPhotoMirror = exports.assertGalleryCapacity = exports.planGalleryCover = exports.planGalleryOrder = exports.projectProgramGallery = exports.defaultProgramMediaAlt = exports.derivedLegacyCover = exports.deriveLegacyGallery = exports.filenameFromPath = exports.orderProgramMediaRows = exports.programMediaCoverKey = exports.isDeletableProgramMediaKey = exports.isProgramMediaStagingKey = exports.isManagedProgramMediaPath = exports.PROGRAM_MEDIA_STAGING_PREFIX = exports.PROGRAM_MEDIA_PUBLIC_PREFIX = exports.PROGRAM_MEDIA_LIMITS = void 0;
/** Batas galeri Program Kerja; cerminan `PROGRAM_GALLERY_LIMITS` di @repo/types. */
exports.PROGRAM_MEDIA_LIMITS = {
    maxImages: 6,
    maxBytes: 5 * 1024 * 1024,
    maxAltLength: 300,
    maxFilenameLength: 255,
    maxSide: 1920,
    webpQuality: 80,
    /*
     * Tipe yang diterima untuk galeri. Ini saringan AWAL yang ramah untuk
     * unggahan; keputusan sebenarnya tetap dari tanda tangan isi berkas
     * (`detectProgramImageType`), karena `mimetype` datang dari klien dan tidak
     * pernah cukup untuk menyatakan sebuah berkas benar-benar gambar.
     */
    acceptedMimeTypes: ['image/jpeg', 'image/png', 'image/webp'],
};
/**
 * Prefiks path publik yang dikelola API untuk galeri Program Kerja.
 *
 * Berkas warisan hasil rekonsiliasi hidup di `apps/web/public/uploads/proker`
 * dan **tidak pernah** berada di bawah prefiks ini; itulah pagar yang membuat
 * pembersihan tidak mungkin menyentuh arsip lama.
 */
exports.PROGRAM_MEDIA_PUBLIC_PREFIX = '/uploads/program/';
/** Prefiks kunci privat (relatif terhadap private storage root) untuk staging. */
exports.PROGRAM_MEDIA_STAGING_PREFIX = 'program/';
const isManagedProgramMediaPath = (value) => typeof value === 'string' && value.startsWith(exports.PROGRAM_MEDIA_PUBLIC_PREFIX);
exports.isManagedProgramMediaPath = isManagedProgramMediaPath;
const isProgramMediaStagingKey = (value) => typeof value === 'string' &&
    value.startsWith(exports.PROGRAM_MEDIA_STAGING_PREFIX) &&
    !value.includes('..') &&
    !value.startsWith('/');
exports.isProgramMediaStagingKey = isProgramMediaStagingKey;
/**
 * Apakah `storageKey` boleh dihapus dari disk.
 *
 * HANYA dua bentuk yang kita tulis sendiri. Path warisan (`/uploads/proker/...`),
 * aset statis repo (`/assets/...`), dan apa pun di luar dua prefiks ini
 * dikembalikan `false` sehingga pemanggil tidak akan pernah menghapusnya.
 */
const isDeletableProgramMediaKey = (value) => (0, exports.isManagedProgramMediaPath)(value) || (0, exports.isProgramMediaStagingKey)(value);
exports.isDeletableProgramMediaKey = isDeletableProgramMediaKey;
/**
 * Kunci cover satu cakupan.
 *
 * Dipakai sebagai nilai kolom unik `ProgramMediaAsset.coverKey`, sehingga
 * "paling banyak satu cover per cakupan" ditegakkan DATABASE. Satu cakupan
 * adalah pasangan (program, revisi); galeri program dan galeri revisi yang
 * ditahan tidak pernah berebut kunci yang sama.
 */
const programMediaCoverKey = (programKerjaId, revisionId) => `${programKerjaId}:${revisionId ?? 'LIVE'}`;
exports.programMediaCoverKey = programMediaCoverKey;
const timeOf = (value) => {
    if (!value)
        return 0;
    const time = value instanceof Date ? value.getTime() : new Date(value).getTime();
    return Number.isNaN(time) ? 0 : time;
};
/**
 * Urutan tampil anggota galeri kelolaan.
 *
 * `sortOrder` adalah kebenaran utama (itulah yang diubah tombol urutan);
 * `createdAt` lalu `id` hanya penentu akhir supaya hasilnya tidak bergantung
 * pada urutan baris yang dikembalikan database.
 */
const orderProgramMediaRows = (rows) => [...rows].sort((left, right) => left.sortOrder - right.sortOrder ||
    timeOf(left.createdAt) - timeOf(right.createdAt) ||
    left.id.localeCompare(right.id));
exports.orderProgramMediaRows = orderProgramMediaRows;
/** Nama berkas tampilan dari sebuah path; dipakai sebagai label di pengelola. */
const filenameFromPath = (value) => {
    const trimmed = value.split('?')[0].split('#')[0];
    const last = trimmed.split('/').pop() ?? trimmed;
    return last.length > 0 ? last : trimmed;
};
exports.filenameFromPath = filenameFromPath;
/**
 * Galeri efektif baris WARISAN (`hasManagedGallery = false`).
 *
 * ATURAN DERIVASI (deterministik, idempoten, tanpa menyalin/menghapus berkas):
 *
 *   1. `foto1` … `foto6` dalam URUTAN KOLOM, nilai kosong dilewati;
 *   2. lalu baris `ProgramKerjaPhoto` dalam urutan yang diberikan pemanggil —
 *      kontrak pemanggil adalah `createdAt ASC`, sama seperti seluruh
 *      controller lama membaca tabel itu;
 *   3. duplikat path dibuang, kemunculan PERTAMA yang menang.
 *
 * Ini persis galeri yang sudah tampil di halaman publik hari ini
 * (`programGallery([foto1..foto6], photos)`), sehingga "gambar efektif yang
 * sedang ditampilkan" = anggota PERTAMA daftar ini. Cover warisan karena itu
 * `deriveLegacyGallery(...)[0]`, tanpa menebak gambar kegiatan lain.
 *
 * Fungsi ini TIDAK memotong daftar menjadi enam: pemotongan hanya terjadi
 * ketika operator benar-benar mengelola galeri, sehingga perilaku publik baris
 * warisan tidak berubah hanya karena tiket ini dipasang.
 */
const deriveLegacyGallery = (legacyPhotos, photos) => {
    const members = [];
    const seen = new Set();
    const push = (storageKey, sourcePhotoId) => {
        const value = storageKey.trim();
        if (value.length === 0 || seen.has(value))
            return;
        seen.add(value);
        members.push({ storageKey: value, sourcePhotoId, filename: (0, exports.filenameFromPath)(value) });
    };
    for (const photo of legacyPhotos) {
        if (typeof photo === 'string')
            push(photo, null);
    }
    for (const photo of photos) {
        if (!photo || typeof photo.filePath !== 'string')
            continue;
        push(photo.filePath, photo.id ?? null);
    }
    return members;
};
exports.deriveLegacyGallery = deriveLegacyGallery;
/** Cover efektif baris warisan: gambar pertama yang benar-benar tampil. */
const derivedLegacyCover = (members) => members.length > 0 ? members[0].storageKey : null;
exports.derivedLegacyCover = derivedLegacyCover;
/** Alt bawaan bila operator belum menulisnya; selalu menyebut posisinya. */
const defaultProgramMediaAlt = (title, position, total) => `Dokumentasi ${(title ?? '').trim() || 'Program Kerja'}, foto ${position + 1} dari ${total}`;
exports.defaultProgramMediaAlt = defaultProgramMediaAlt;
/**
 * Proyeksi galeri untuk SATU cakupan.
 *
 * Aturan yang dipegang:
 * - Baris kelolaan (`hasManagedGallery`) OTORITATIF, termasuk saat kosong:
 *   galeri kosong berarti "tanpa dokumentasi", bukan "kembali ke foto lama".
 * - Baris warisan memakai derivasi deterministik di atas.
 * - Tepat satu cover bila ada gambar. Bila data melanggar (mis. kolom cover
 *   hilang karena intervensi manual), proyeksi MEMULIHKAN diri ke anggota
 *   pertama alih-alih menghasilkan cover kosong di tengah galeri berisi —
 *   "tidak pernah ada cover yang rusak" lebih penting daripada melaporkan
 *   pelanggaran invariant di permukaan publik.
 * - `src` `null` berarti anggota itu tidak dapat disajikan pada permukaan ini;
 *   ia TIDAK dimasukkan ke `gallery`/`documentation`, tetapi tetap dihitung
 *   untuk penetapan cover agar cover tidak pernah menunjuk anggota tak tampil.
 */
const projectProgramGallery = (input) => {
    const resolve = input.resolveSrc ??
        ((member) => member.staged ? null : member.storageKey);
    let resolved;
    let coverStorageKey;
    if (input.hasManagedGallery) {
        const rows = (0, exports.orderProgramMediaRows)(input.mediaAssets ?? []);
        coverStorageKey = null;
        resolved = rows.map((row) => {
            const staged = row.status !== 'PUBLIC';
            return {
                id: row.id,
                storageKey: row.storageKey,
                alt: (row.alt ?? '').trim(),
                filename: row.originalFilename || (0, exports.filenameFromPath)(row.storageKey),
                staged,
                derived: false,
            };
        });
        const coverKey = (0, exports.programMediaCoverKey)(input.programKerjaId, input.revisionId ?? null);
        const flagged = rows.find((row) => row.coverKey === coverKey) ?? null;
        const fallback = rows.find((row) => row.coverKey) ?? null;
        coverStorageKey = (flagged ?? fallback)?.storageKey ?? null;
    }
    else {
        const derived = (0, exports.deriveLegacyGallery)(input.legacyPhotos, input.photos);
        resolved = derived.map((member) => ({
            id: null,
            storageKey: member.storageKey,
            alt: '',
            filename: member.filename,
            /*
             * Berkas warisan sudah tersaji publik (dilayani web/API); ia tidak pernah
             * berstatus "ditahan". Menandainya staged akan menyembunyikan seluruh
             * arsip lama dari halaman publik.
             */
            staged: false,
            derived: true,
        }));
        coverStorageKey = (0, exports.derivedLegacyCover)(derived);
    }
    const total = resolved.length;
    const members = [];
    for (const row of resolved) {
        const src = resolve({ storageKey: row.storageKey, id: row.id, staged: row.staged });
        if (!src)
            continue;
        if (coverStorageKey === null)
            coverStorageKey = row.storageKey;
        members.push({
            ...row,
            src,
            position: members.length,
            isCover: false,
            alt: row.alt || (0, exports.defaultProgramMediaAlt)(input.title, members.length, total),
        });
    }
    /*
     * Cover harus menunjuk anggota yang benar-benar tampil. Bila cover tersimpan
     * tidak dapat disajikan (mis. berkas staging pada permukaan publik), anggota
     * pertama yang tampil mengambil alih — cover tidak pernah menjadi tautan mati.
     */
    let coverIndex = members.findIndex((member) => member.storageKey === coverStorageKey);
    if (coverIndex === -1 && members.length > 0)
        coverIndex = 0;
    if (coverIndex >= 0)
        members[coverIndex] = { ...members[coverIndex], isCover: true };
    return {
        members,
        gallery: members.map((member) => member.src),
        cover: coverIndex >= 0 ? members[coverIndex].src : null,
        documentation: members.map((member) => ({
            src: member.src,
            alt: member.alt,
            filename: member.filename,
            position: member.position,
            isCover: member.isCover,
        })),
    };
};
exports.projectProgramGallery = projectProgramGallery;
/**
 * Urutan baru untuk himpunan anggota yang sudah ada.
 *
 * Aturan:
 * - daftar yang diminta harus MENYEBUT SETIAP anggota tepat sekali; anggota
 *   yang hilang atau asing adalah kesalahan pemanggil, bukan sesuatu yang
 *   ditebak server (menebak berarti diam-diam menghapus dokumentasi);
 * - tanpa `requested`, urutan tersimpan dipertahankan.
 */
const planGalleryOrder = (members, requested) => {
    if (requested === undefined)
        return { ok: true, data: members.map((member, index) => ({ id: member.id, sortOrder: index })) };
    const known = new Map(members.map((member) => [member.id, member]));
    const unknown = requested.filter((id) => !known.has(id));
    if (unknown.length > 0)
        return {
            ok: false,
            fields: { order: ['Urutan memuat gambar yang bukan bagian dari galeri ini.'] },
        };
    const unique = new Set(requested);
    if (unique.size !== requested.length)
        return { ok: false, fields: { order: ['Setiap gambar hanya boleh muncul sekali dalam urutan.'] } };
    if (requested.length !== members.length)
        return {
            ok: false,
            fields: { order: ['Urutan harus menyebut seluruh gambar galeri, tanpa ada yang hilang.'] },
        };
    return {
        ok: true,
        data: requested.map((id, index) => ({ id, sortOrder: index })),
    };
};
exports.planGalleryOrder = planGalleryOrder;
/**
 * Putuskan cover akhir dari galeri yang benar-benar akan tersimpan.
 *
 * Aturan (spec §10):
 * - galeri kosong → tanpa cover, `null` yang sah;
 * - ada gambar, cover disebut dan merupakan ANGGOTA galeri → cover itu;
 * - ada gambar, cover tidak disebut → cover tersimpan dipertahankan BILA masih
 *   anggota; selain itu galeri lengkap tidak boleh disimpan tanpa pilihan;
 * - cover disebut `null` padahal masih ada gambar → operator harus memilih
 *   pengganti (inilah aturan "hapus cover saat gambar lain tersisa meminta
 *   pengganti"), KECUALI perubahan itu bukan perubahan galeri lengkap.
 * - anggota yang belum tersaji (staged/failed) TIDAK pernah menjadi cover
 *   tersimpan: cover yang menunjuk berkas belum siap akan menjadi cover rusak.
 */
const planGalleryCover = (input) => {
    const memberIds = new Set(input.members.map((member) => member.id));
    const readyIds = new Set(input.members.filter((member) => member.ready).map((member) => member.id));
    if (input.requested !== undefined && input.requested !== null) {
        if (!memberIds.has(input.requested))
            return {
                ok: false,
                fields: { cover: ['Cover harus salah satu gambar di dalam galeri ini.'] },
            };
        if (!readyIds.has(input.requested))
            return {
                ok: false,
                fields: {
                    cover: ['Gambar yang belum selesai diunggah belum dapat dijadikan cover.'],
                },
            };
        return { ok: true, coverAssetId: input.requested };
    }
    if (input.members.length === 0) {
        /*
         * Menghapus semua gambar mengosongkan cover. Ini satu-satunya jalan sah
         * menuju "tanpa cover", jadi permintaan `null` di sini bukan kesalahan.
         */
        return { ok: true, coverAssetId: null };
    }
    const current = input.currentCoverId && memberIds.has(input.currentCoverId) && readyIds.has(input.currentCoverId)
        ? input.currentCoverId
        : null;
    if (input.requested === null) {
        if (!input.complete)
            return { ok: true, coverAssetId: current };
        return {
            ok: false,
            fields: {
                cover: [
                    'Pilih salah satu gambar sebagai cover sebelum menyimpan: masih ada gambar lain di galeri.',
                ],
            },
        };
    }
    if (current)
        return { ok: true, coverAssetId: current };
    if (!input.complete)
        return { ok: true, coverAssetId: null };
    return {
        ok: false,
        fields: { cover: ['Pilih salah satu gambar sebagai cover sebelum menyimpan galeri.'] },
    };
};
exports.planGalleryCover = planGalleryCover;
/**
 * Periksa batas enam pada himpunan AKHIR yang akan tersimpan.
 *
 * Dipanggil di dalam transaksi mutasi, bukan hanya di UI. Pemanggilnya WAJIB
 * sudah memegang kunci baris program: hitungan biasa tidak mengunci baris yang
 * belum ada, sehingga dua unggahan bersamaan dapat sama-sama melihat lima
 * gambar. Lihat `lockProgramForMediaMutation` di `program-media.service.ts`.
 */
const assertGalleryCapacity = (finalCount, adding = 0) => {
    if (finalCount + adding <= exports.PROGRAM_MEDIA_LIMITS.maxImages)
        return null;
    return {
        images: [
            `Galeri maksimal ${exports.PROGRAM_MEDIA_LIMITS.maxImages} gambar (termasuk cover). Hapus atau ganti gambar yang ada terlebih dahulu.`,
        ],
    };
};
exports.assertGalleryCapacity = assertGalleryCapacity;
/**
 * Cermin kompatibilitas `foto1..foto6`.
 *
 * Kolom warisan itu masih dibaca kode lama (mis. `programGallery` di
 * `cms-program-detail.ts`, `program-presentation.mjs` di web), jadi setelah
 * operator mengelola galeri, keenam kolom menjadi PROYEKSI dari galeri
 * kelolaan — maksimal enam nilai, berurutan dari anggota terpilih.
 *
 * ATURAN NON-DESTRUKTIF. Sisa slot diisi path warisan yang belum ikut
 * tercantum, BUKAN dikosongkan. Alasannya: menghapus rujukan kolom berarti
 * menyembunyikan gambar arsip dari setiap pembaca lama yang belum memakai
 * proyeksi baru, dan itu bertentangan dengan "mempertahankan path/gambar
 * historis". Berkasnya sendiri tidak pernah disentuh fungsi ini; baris
 * `ProgramKerjaPhoto` juga tidak pernah dihapus, sehingga arsip tetap utuh
 * sekalipun jumlahnya melebihi enam dan sebagian tidak lagi muat di kolom.
 *
 * KUNCI STAGING TIDAK PERNAH MASUK CERMIN. `foto1..foto6` dibaca juga oleh
 * pemanggil lama yang TIDAK memakai proyeksi galeri kelolaan, dan kunci staging
 * (`program/{id}/...`) menunjuk storage privat tanpa URL publik. Menulisnya ke
 * cermin akan menjadi gambar rusak pada proyeksi warisan (D13), jadi anggota
 * yang belum dipromosikan dilewati — sisa slot tetap diisi path warisan.
 */
const planLegacyPhotoMirror = (members, legacyPaths = []) => {
    const ordered = [];
    const seen = new Set();
    const push = (value) => {
        const text = typeof value === 'string' ? value.trim() : '';
        if (text.length === 0 || seen.has(text) || (0, exports.isProgramMediaStagingKey)(text))
            return;
        seen.add(text);
        ordered.push(text);
    };
    for (const member of members)
        push(member.storageKey);
    for (const path of legacyPaths)
        push(path);
    const mirror = {};
    for (let index = 0; index < exports.PROGRAM_MEDIA_LIMITS.maxImages; index += 1) {
        mirror[`foto${index + 1}`] = ordered[index] ?? null;
    }
    return mirror;
};
exports.planLegacyPhotoMirror = planLegacyPhotoMirror;
/** Path warisan sebuah program, dalam urutan kolom; dipakai cermin di atas. */
const legacyPhotoPaths = (program) => [
    program.foto1 ?? null,
    program.foto2 ?? null,
    program.foto3 ?? null,
    program.foto4 ?? null,
    program.foto5 ?? null,
    program.foto6 ?? null,
];
exports.legacyPhotoPaths = legacyPhotoPaths;
