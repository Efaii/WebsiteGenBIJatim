"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.stagedProgramMediaUrl = exports.deleteGalleryMember = exports.cleanupUnreferencedProgramMedia = exports.promoteProgramScopeMedia = exports.revertProgramMediaFilePromotion = exports.publishStagedProgramMediaFile = exports.markGalleryAsManaged = exports.assertGalleryHasRoom = exports.lockProgramForMediaMutation = exports.applyGalleryWrite = exports.projectProgramMedia = exports.loadProgramMediaRows = exports.programMediaScopeWhere = exports.removeProgramMediaFileIfUnreferenced = exports.resolveProgramMediaFile = exports.writeProgramMediaFile = exports.publicProgramMediaKey = exports.stagedProgramMediaKey = exports.stagedProgramMediaDir = exports.convertProgramMedia = exports.safeOriginalFilename = exports.assertProgramMediaUpload = exports.detectImageMimeType = void 0;
const crypto_1 = __importDefault(require("crypto"));
const promises_1 = __importDefault(require("fs/promises"));
const path_1 = __importDefault(require("path"));
const sharp_1 = __importDefault(require("sharp"));
const api_error_1 = require("../lib/api-error");
const storage_1 = require("../lib/storage");
const program_media_1 = require("../domain/program-media");
/* -------------------------------------------------------------------------- */
/* Pemeriksaan berkas                                                         */
/* -------------------------------------------------------------------------- */
/**
 * Tanda tangan berkas sesungguhnya.
 *
 * `mimetype` dan ekstensi nama berkas berasal dari klien dan karena itu hanya
 * dipakai sebagai SINYAL TAMBAHAN: berkas yang isinya bukan gambar yang
 * dideklarasikan ditolak walaupun namanya `.jpg` dan `accept` di browser
 * mengatakan `image/*`. Pemeriksaan ini murni, sehingga dapat diuji tanpa
 * `sharp` maupun disk.
 */
const detectImageMimeType = (buffer) => {
    if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff)
        return 'image/jpeg';
    if (buffer.length >= 8 &&
        buffer[0] === 0x89 &&
        buffer[1] === 0x50 &&
        buffer[2] === 0x4e &&
        buffer[3] === 0x47 &&
        buffer[4] === 0x0d &&
        buffer[5] === 0x0a &&
        buffer[6] === 0x1a &&
        buffer[7] === 0x0a)
        return 'image/png';
    if (buffer.length >= 12 &&
        buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
        buffer.subarray(8, 12).toString('ascii') === 'WEBP')
        return 'image/webp';
    return null;
};
exports.detectImageMimeType = detectImageMimeType;
/**
 * Validasi tipe + ukuran berkas yang BENAR-BENAR diterima.
 *
 * Batasnya sama dengan batas gambar Berita/Konten beranda di repo ini
 * (`PROGRAM_MEDIA_LIMITS`, 5 MB, JPEG/PNG/WebP); tiket ini tidak menaikkannya.
 * Pesan galat menyebut angka nyatanya supaya UI dan server tidak pernah
 * berbeda pendapat tentang batas yang berlaku.
 */
const assertProgramMediaUpload = (file) => {
    const limitMb = Math.round(program_media_1.PROGRAM_MEDIA_LIMITS.maxBytes / (1024 * 1024));
    if (!file.buffer || file.buffer.length === 0)
        throw new api_error_1.ApiError('UNSUPPORTED_MEDIA_TYPE', 'Berkas gambar kosong atau tidak terbaca.', 415);
    if (file.size > program_media_1.PROGRAM_MEDIA_LIMITS.maxBytes || file.buffer.length > program_media_1.PROGRAM_MEDIA_LIMITS.maxBytes)
        throw new api_error_1.ApiError('UNSUPPORTED_MEDIA_TYPE', `Ukuran gambar melebihi ${limitMb} MB.`, 415, { file: [`Ukuran gambar maksimal ${limitMb} MB.`] });
    const detected = (0, exports.detectImageMimeType)(file.buffer);
    if (!detected)
        throw new api_error_1.ApiError('UNSUPPORTED_MEDIA_TYPE', 'Isi berkas bukan gambar JPEG, PNG, atau WebP yang sah.', 415, { file: ['Format gambar harus JPEG, PNG, atau WebP.'] });
    return detected;
};
exports.assertProgramMediaUpload = assertProgramMediaUpload;
/** Nama berkas asli yang aman disimpan/ditampilkan (tanpa path, dipotong). */
const safeOriginalFilename = (value, fallback = 'gambar') => {
    const base = path_1.default.basename(typeof value === 'string' ? value : '').replace(/[\u0000-\u001f]/g, '');
    const trimmed = base.trim();
    const safe = trimmed.length > 0 && trimmed !== '.' && trimmed !== '..' ? trimmed : fallback;
    return safe.slice(0, program_media_1.PROGRAM_MEDIA_LIMITS.maxFilenameLength);
};
exports.safeOriginalFilename = safeOriginalFilename;
/** Konversi ke WebP dengan sisi panjang dibatasi; berkas asli tidak disimpan. */
const convertProgramMedia = async (buffer) => {
    const converted = await (0, sharp_1.default)(buffer)
        .rotate()
        .resize({
        width: program_media_1.PROGRAM_MEDIA_LIMITS.maxSide,
        height: program_media_1.PROGRAM_MEDIA_LIMITS.maxSide,
        fit: 'inside',
        withoutEnlargement: true,
    })
        .webp({ quality: program_media_1.PROGRAM_MEDIA_LIMITS.webpQuality })
        .toBuffer({ resolveWithObject: true });
    return {
        data: converted.data,
        width: converted.info.width,
        height: converted.info.height,
        byteSize: converted.data.length,
    };
};
exports.convertProgramMedia = convertProgramMedia;
/* -------------------------------------------------------------------------- */
/* Lokasi penyimpanan                                                         */
/* -------------------------------------------------------------------------- */
/** Direktori privat per program untuk berkas yang masih ditahan. */
const stagedProgramMediaDir = (programKerjaId) => `${program_media_1.PROGRAM_MEDIA_STAGING_PREFIX}${programKerjaId}`;
exports.stagedProgramMediaDir = stagedProgramMediaDir;
/** Kunci privat satu berkas staging; tidak pernah dapat diakses via HTTP. */
const stagedProgramMediaKey = (programKerjaId, filename) => `${(0, exports.stagedProgramMediaDir)(programKerjaId)}/${filename}`;
exports.stagedProgramMediaKey = stagedProgramMediaKey;
/** Path publik satu berkas galeri setelah dipromosikan. */
const publicProgramMediaKey = (programKerjaId, filename) => `${program_media_1.PROGRAM_MEDIA_PUBLIC_PREFIX}${programKerjaId}/${filename}`;
exports.publicProgramMediaKey = publicProgramMediaKey;
const SAFE_SEGMENT = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const assertSafeProgramSegment = (programKerjaId) => {
    if (!SAFE_SEGMENT.test(programKerjaId))
        throw new Error('Id Program Kerja tidak sah untuk penyimpanan media.');
};
/** Tulis buffer ke salah satu storage; mengembalikan kunci yang dipakai. */
const writeProgramMediaFile = async (input) => {
    assertSafeProgramSegment(input.programKerjaId);
    await (0, storage_1.ensureStorageRoots)();
    const filename = `${crypto_1.default.randomUUID()}.webp`;
    if (input.staged) {
        const relativeDir = (0, exports.stagedProgramMediaDir)(input.programKerjaId);
        await promises_1.default.mkdir((0, storage_1.privateStoragePath)(relativeDir), { recursive: true });
        await promises_1.default.writeFile((0, storage_1.privateStoragePath)(`${relativeDir}/${filename}`), input.buffer);
        return (0, exports.stagedProgramMediaKey)(input.programKerjaId, filename);
    }
    const relativeDir = `${program_media_1.PROGRAM_MEDIA_PUBLIC_PREFIX.replace('/uploads/', '')}${input.programKerjaId}`;
    await promises_1.default.mkdir((0, storage_1.publicStoragePath)(relativeDir), { recursive: true });
    await promises_1.default.writeFile((0, storage_1.publicStoragePath)(`${relativeDir}/${filename}`), input.buffer);
    return (0, exports.publicProgramMediaKey)(input.programKerjaId, filename);
};
exports.writeProgramMediaFile = writeProgramMediaFile;
/** Lokasi fisik absolut sebuah kunci; `null` bila kuncinya bukan milik kita. */
const resolveProgramMediaFile = (storageKey) => {
    if (storageKey.startsWith(program_media_1.PROGRAM_MEDIA_PUBLIC_PREFIX))
        return (0, storage_1.publicStoragePath)(storageKey.slice('/uploads/'.length));
    if (storageKey.startsWith(program_media_1.PROGRAM_MEDIA_STAGING_PREFIX) && !storageKey.includes('..'))
        return (0, storage_1.privateStoragePath)(storageKey);
    return null;
};
exports.resolveProgramMediaFile = resolveProgramMediaFile;
/**
 * Hapus SATU berkas bila — dan hanya bila — tidak ada rujukan tersisa.
 *
 * `isReferenced` sengaja disuntikkan pemanggil: keputusan "masih dipakai" hanya
 * dapat dijawab dengan membaca tabel, dan pemanggil itulah yang tahu transaksi
 * mana yang sedang berjalan. Tanpa jawaban `true` yang eksplisit, berkas TIDAK
 * dihapus — gagal ke arah mempertahankan berkas, bukan kehilangan berkas.
 */
const removeProgramMediaFileIfUnreferenced = async (input) => {
    if (!(0, program_media_1.isDeletableProgramMediaKey)(input.storageKey))
        return false;
    if (await input.isReferenced())
        return false;
    const absolute = (0, exports.resolveProgramMediaFile)(input.storageKey);
    if (!absolute)
        return false;
    try {
        await promises_1.default.unlink(absolute);
    }
    catch {
        // Berkas yang sudah hilang bukan kegagalan: barisnya tetap dibersihkan.
    }
    return true;
};
exports.removeProgramMediaFileIfUnreferenced = removeProgramMediaFileIfUnreferenced;
/** Filter Prisma untuk cakupan: `null` berarti galeri program itu sendiri. */
const programMediaScopeWhere = (programKerjaId, revisionId) => ({ programKerjaId, revisionId });
exports.programMediaScopeWhere = programMediaScopeWhere;
/**
 * Baris galeri satu cakupan, terurut.
 *
 * `revisionId: null` ditulis eksplisit sebagai `null`, bukan dibiarkan kosong,
 * supaya filter tidak pernah tanpa sengaja mengambil galeri revisi.
 */
const loadProgramMediaRows = async (db, programKerjaId, revisionId) => {
    const rows = await db.programMediaAsset.findMany({
        where: (0, exports.programMediaScopeWhere)(programKerjaId, revisionId),
        orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
    });
    return (0, program_media_1.orderProgramMediaRows)(rows);
};
exports.loadProgramMediaRows = loadProgramMediaRows;
/**
 * Proyeksi galeri untuk CMS/pratinjau.
 *
 * Berkas staging TIDAK punya `src` publik; pemanggil CMS memberi `resolveSrc`
 * yang menghasilkan URL endpoint privat terautentikasi, sehingga pratinjau
 * dapat menampilkan berkas yang belum terbit tanpa membocorkannya ke publik
 * (proyeksi publik memakai `resolveSrc` bawaan yang menolak berkas staging).
 */
const projectProgramMedia = (input) => (0, program_media_1.projectProgramGallery)({
    programKerjaId: input.programKerjaId,
    revisionId: input.revisionId,
    hasManagedGallery: input.hasManagedGallery,
    legacyPhotos: input.legacyPhotos,
    photos: input.photos,
    mediaAssets: input.mediaAssets,
    title: input.title,
    ...(input.resolveSrc ? { resolveSrc: input.resolveSrc } : {}),
});
exports.projectProgramMedia = projectProgramMedia;
/**
 * Terapkan urutan, alt, dan cover yang diminta, lalu tulis cermin warisan.
 *
 * Semua penulisan memakai `tx` yang sama dengan pemeriksaan Periode dan
 * kepemilikan, sehingga penutupan Periode di tengah unggahan tetap membatalkan
 * seluruh perubahan — bukan sebagian.
 *
 * `complete` menandai perubahan galeri LENGKAP, yaitu saat invariant "ada
 * gambar ⇒ tepat satu cover" wajib dipenuhi sebelum menyimpan.
 */
const applyGalleryWrite = async (input) => {
    const { tx } = input;
    const rows = (0, program_media_1.orderProgramMediaRows)(input.rows);
    const refs = rows.map((row) => ({
        id: row.id,
        storageKey: row.storageKey,
        revisionId: row.revisionId,
    }));
    const orderPlan = (0, program_media_1.planGalleryOrder)(refs, input.requestedOrder);
    if (!orderPlan.ok)
        throw new api_error_1.ApiError('VALIDATION_ERROR', 'Urutan galeri tidak valid.', 400, orderPlan.fields);
    const coverKey = `${input.programKerjaId}:${input.revisionId ?? 'LIVE'}`;
    const currentCover = rows.find((row) => row.coverKey === coverKey)?.id ??
        rows.find((row) => row.coverKey)?.id ??
        null;
    const coverPlan = (0, program_media_1.planGalleryCover)({
        members: rows.map((row) => ({
            id: row.id,
            /*
             * Anggota yang berkasnya gagal/tidak ada tidak pernah menjadi cover
             * tersimpan: cover yang menunjuk berkas belum siap akan tampil rusak di
             * kartu daftar publik.
             */
            ready: row.status === 'PUBLIC' || row.status === 'STAGED',
        })),
        currentCoverId: currentCover,
        requested: input.requestedCover,
        complete: input.complete,
    });
    if (!coverPlan.ok)
        throw new api_error_1.ApiError('VALIDATION_ERROR', 'Cover galeri belum ditentukan dengan benar.', 400, coverPlan.fields);
    /*
     * Cover lama dilepas LEBIH DULU. `coverKey` unik, jadi menulis cover baru
     * sementara yang lama masih memegang kunci akan ditolak database — dan
     * kegagalan itu justru benar: dua permintaan bersamaan tidak dapat
     * menghasilkan dua cover.
     */
    const nextCoverKey = coverPlan.coverAssetId ? coverKey : null;
    if (currentCover && currentCover !== coverPlan.coverAssetId) {
        await tx.programMediaAsset.updateMany({
            where: { id: currentCover, coverKey },
            data: { coverKey: null },
        });
    }
    for (const entry of orderPlan.data) {
        const row = rows.find((candidate) => candidate.id === entry.id);
        if (!row)
            continue;
        const alt = input.altUpdates?.[entry.id];
        const nextAlt = typeof alt === 'string' ? alt.trim().slice(0, program_media_1.PROGRAM_MEDIA_LIMITS.maxAltLength) : undefined;
        const nextCoverKey = entry.id === coverPlan.coverAssetId ? coverKey : null;
        const sortOrder = entry.sortOrder;
        if (row.sortOrder === sortOrder &&
            row.coverKey === nextCoverKey &&
            (nextAlt === undefined || nextAlt === (row.alt ?? '').trim()))
            continue;
        await tx.programMediaAsset.update({
            where: { id: entry.id },
            data: {
                sortOrder,
                coverKey: nextCoverKey,
                ...(nextAlt === undefined ? {} : { alt: nextAlt }),
            },
        });
    }
    /*
     * Cermin `foto1..foto6`. Diperbarui hanya untuk galeri PROGRAM (bukan galeri
     * revisi yang ditahan): kolom itu milik baris terbit, dan revisi yang belum
     * disetujui tidak boleh mengubahnya.
     */
    if (input.revisionId === null) {
        const ordered = orderPlan.data
            .map((entry) => rows.find((row) => row.id === entry.id))
            .filter((row) => Boolean(row))
            .map((row) => ({ storageKey: row.storageKey }));
        await tx.programKerja.update({
            where: { id: input.programKerjaId },
            data: {
                hasManagedGallery: true,
                ...(0, program_media_1.planLegacyPhotoMirror)(ordered, input.legacyPaths),
            },
        });
    }
    const updated = await (0, exports.loadProgramMediaRows)(tx, input.programKerjaId, input.revisionId);
    return {
        rows: updated,
        coverAssetId: updated.find((row) => row.coverKey === coverKey)?.id ?? null,
    };
};
exports.applyGalleryWrite = applyGalleryWrite;
/**
 * Kunci baris Program Kerja untuk mutasi galeri.
 *
 * BATAS ENAM TIDAK DAPAT DITEGAKKAN oleh `COUNT` biasa: di bawah REPEATABLE READ,
 * dua transaksi yang bersamaan sama-sama membaca lima baris dan sama-sama
 * menyisipkan yang keenam — hasilnya tujuh gambar. `COUNT` juga tidak mengunci
 * rentang yang belum ada, jadi tidak ada baris yang bisa "ditahan" untuk
 * mencegahnya.
 *
 * Karena itu mutasi galeri mengambil kunci baris PROGRAM lebih dulu. Sesudah
 * ini, transaksi kedua menunggu sampai yang pertama commit, lalu menghitung
 * ulang dan melihat jumlah yang sudah benar. Urutannya penting: kunci diambil
 * SEBELUM hitungan, bukan sesudahnya.
 *
 * Kunci ini juga yang membuat "paling banyak satu cover" aman dari sisi
 * aplikasi; indeks unik `coverKey` tetap menjadi jaring pengaman terakhirnya.
 */
const lockProgramForMediaMutation = async (tx, programKerjaId) => {
    const rows = await tx.$queryRaw `
    SELECT id FROM program_kerja WHERE id = ${programKerjaId} FOR UPDATE
  `;
    if (rows.length === 0)
        throw new api_error_1.ApiError('NOT_FOUND', 'Program Kerja not found.', 404);
};
exports.lockProgramForMediaMutation = lockProgramForMediaMutation;
/**
 * Lempar VALIDATION_ERROR bila galeri sudah penuh.
 *
 * Pemanggil WAJIB sudah memegang kunci program; lihat
 * `lockProgramForMediaMutation` untuk alasan `COUNT` saja tidak cukup.
 */
const assertGalleryHasRoom = async (tx, programKerjaId, revisionId, adding = 1) => {
    const count = await tx.programMediaAsset.count({
        where: (0, exports.programMediaScopeWhere)(programKerjaId, revisionId),
    });
    const fields = (0, program_media_1.assertGalleryCapacity)(count, adding);
    if (fields)
        throw new api_error_1.ApiError('VALIDATION_ERROR', 'Galeri Program Kerja sudah penuh.', 400, fields);
};
exports.assertGalleryHasRoom = assertGalleryHasRoom;
/**
 * Tandai galeri program sebagai KELOLAAN.
 *
 * Unggahan PERTAMA sudah membuat baris kelolaan otoritatif, dan proyeksi CMS
 * memutuskan lewat `hasManagedGallery` apakah baris kelolaan dipakai atau galeri
 * warisan. Tanpa penulisan ini, operator mengunggah enam gambar, setiap berkas
 * dilaporkan "Berhasil", tetapi panel tetap memproyeksikan galeri warisan dan
 * menampilkan `0 dari 6` (D10) — dan penerbitan tidak pernah mempromosikan
 * dokumentasi itu ke permukaan publik (D13).
 *
 * Hanya untuk cakupan PROGRAM. Flag ini milik baris terbit, jadi pemanggil pada
 * cakupan revisi yang belum disetujui tidak boleh memakainya.
 */
const markGalleryAsManaged = async (tx, programKerjaId) => {
    await tx.programKerja.update({
        where: { id: programKerjaId },
        data: { hasManagedGallery: true },
    });
};
exports.markGalleryAsManaged = markGalleryAsManaged;
/**
 * Salin SATU berkas staging ke storage publik, lalu kembalikan kunci barunya.
 *
 * KETAT SEJAK #135. Sebelumnya berkas yang tidak terbaca mengembalikan `null`
 * dan pemanggil melewatinya, sehingga penerbitan menjawab 200 dengan galeri
 * PUBLIK yang KEHILANGAN satu gambar — tepat "keadaan separuh" yang dilarang
 * acceptance criteria. Sekarang sumber yang tidak terbaca MELEMPAR, sehingga
 * seluruh transaksi penerbitan dibatalkan (termasuk berkas publik yang sudah
 * dibuat lebih dulu di permintaan yang sama) alih-alih menerbitkan galeri
 * separuh.
 *
 * Alasan berkas hilang tidak dipulihkan diam-diam: baris galeri tetap menunjuk
 * kunci staging yang tidak dapat disajikan, dan tidak ada jalan bagi server
 * untuk mengarang isi berkas. Operator harus mengunggah ulang.
 *
 * Berkas lama TIDAK dihapus di sini. Setelah barisnya menunjuk kunci baru,
 * pemanggil membersihkan kunci lama lewat `cleanupUnreferencedProgramMedia`.
 */
const publishStagedProgramMediaFile = async (input) => {
    const absolute = (0, exports.resolveProgramMediaFile)(input.storageKey);
    if (!absolute)
        throw new api_error_1.ApiError('CONFLICT', 'Berkas gambar yang ditahan tidak dapat dipromosikan karena kuncinya tidak dikenal. ' +
            'Unggah ulang gambar itu sebelum menerbitkan.', 409);
    let buffer;
    try {
        buffer = await promises_1.default.readFile(absolute);
    }
    catch {
        throw new api_error_1.ApiError('CONFLICT', 'Berkas gambar yang ditahan tidak ditemukan di storage, sehingga penerbitan dibatalkan ' +
            'agar galeri publik tidak separuh. Unggah ulang gambar itu sebelum menerbitkan.', 409);
    }
    const publicKey = await (0, exports.writeProgramMediaFile)({
        buffer,
        programKerjaId: input.programKerjaId,
        staged: false,
    });
    return { assetId: input.assetId, stagedKey: input.storageKey, publicKey };
};
exports.publishStagedProgramMediaFile = publishStagedProgramMediaFile;
/**
 * Kembalikan baris ke kunci staging, lalu hapus berkas publik yang dibuat
 * promosi itu BILA tidak ada rujukan tersisa.
 *
 * Dipakai DUA keadaan, dan keduanya butuh urutan yang sama:
 *
 *   1. di dalam transaksi yang masih hidup (pemulihan internal); dan
 *   2. SETELAH transaksi pemanggil gagal/rollback — transaksi database sudah
 *      mengembalikan barisnya, jadi berkas publik yang ditulis sebelum
 *      kegagalan itu YATIM. `db` yang dikirim pemanggil ketika itu adalah klien
 *      BIASA, bukan `tx` yang sudah mati.
 *
 * Karena itu `updateMany` di bawah mungkin tidak mengenai baris mana pun pada
 * keadaan (2); itu memang benar dan tidak berbahaya — yang penting berkas yatim
 * benar-benar tidak dirujuk sebelum dihapus. Kunci publik selalu nama acak baru
 * milik satu permintaan, sehingga tidak mungkin dipakai permintaan lain.
 */
const revertProgramMediaFilePromotion = async (input) => {
    for (const file of [...input.files].reverse()) {
        try {
            await input.db.programMediaAsset.updateMany({
                where: { id: file.assetId, storageKey: file.publicKey },
                data: { storageKey: file.stagedKey, status: 'STAGED' },
            });
            await (0, exports.cleanupUnreferencedProgramMedia)({ tx: input.db, storageKey: file.publicKey });
        }
        catch {
            /*
             * Pemulihan best-effort: kegagalannya tidak boleh menutupi galat asli
             * yang menyebabkan pembatalan. Sisa berkas yatim pada kegagalan berantai
             * adalah bahan audit storage, bukan alasan menelan galat.
             */
        }
    }
};
exports.revertProgramMediaFilePromotion = revertProgramMediaFilePromotion;
/**
 * Primitif promosi media cakupan PROGRAM — dipakai jalur penerbitan Program
 * Kerja langsung (T05 / #135) dan jalur penerbitan revisi.
 *
 * Semua langkah berjalan di `tx` MILIK PEMANGGIL, sehingga kegagalan di langkah
 * mana pun membatalkan seluruh keputusan penerbitan. Berkas ditulis sebelum
 * barisnya diubah, dan bila langkah berikutnya gagal, baris dikembalikan ke
 * kunci staging lalu berkas publik baru dibersihkan lewat jalur sadar-rujukan.
 *
 * ATOMISITAS LINTAS-BATAS (#135). Pemulihan di `catch` hanya mencakup kegagalan
 * DI DALAM fungsi ini. Kegagalan pemanggil SESUDAH fungsi ini kembali (mis.
 * penulisan audit atau commit) tidak terlihat di sini — itulah sebabnya hasilnya
 * membawa `files`: pemanggil WAJIB memanggil `revertProgramMediaFilePromotion`
 * dengan klien DB biasa pada kegagalan pasca-transaksi, atau berkas publik
 * yatim akan tertinggal permanen.
 *
 * Cermin `foto1..foto6` ditulis dari kunci PUBLIK saja. Inilah yang membuat
 * dokumentasi yang sudah diunggah benar-benar tampil setelah diterbitkan: tanpa
 * promosi ini, baris `STAGED` tetap menunjuk storage privat dan proyeksi publik
 * — yang hanya memakai baris `PUBLIC` — selamanya jatuh ke galeri warisan kosong
 * (D13).
 */
const promoteProgramScopeMedia = async (input) => {
    const { tx } = input;
    const promotedFiles = [];
    const promotedIds = [];
    const skippedIds = [];
    /*
     * Program TANPA galeri kelolaan tidak disentuh sama sekali. Menulis
     * `hasManagedGallery: true` untuknya akan membuat galeri kelolaan kosong
     * menjadi otoritatif di panel CMS dan MENYEMBUNYIKAN arsip foto warisan —
     * regresi yang tidak diminta tiket ini, dan perilaku warisan tidak boleh
     * berubah hanya karena penerbitan baru.
     */
    if (input.rows.length === 0)
        return {
            rows: [],
            promotedIds: [],
            skippedIds: [],
            files: [],
            mirror: {},
            gallery: [],
            cover: null,
        };
    try {
        for (const row of input.rows) {
            if (row.status === 'PUBLIC') {
                promotedIds.push(row.id);
                continue;
            }
            /*
             * KETAT: `publishStagedProgramMediaFile` melempar bila berkasnya tidak
             * dapat dibaca, sehingga `catch` di bawah mengembalikan berkas yang sudah
             * dipromosikan di permintaan ini dan transaksi pemanggil dibatalkan.
             * Tidak ada lagi galeri publik separuh yang mengeklaim berhasil.
             */
            const published = await (0, exports.publishStagedProgramMediaFile)({
                programKerjaId: input.program.id,
                assetId: row.id,
                storageKey: row.storageKey,
            });
            promotedFiles.push(published);
            promotedIds.push(row.id);
            await tx.programMediaAsset.update({
                where: { id: row.id },
                data: { status: 'PUBLIC', storageKey: published.publicKey },
            });
        }
        const updated = await (0, exports.loadProgramMediaRows)(tx, input.program.id, null);
        const served = updated.filter((row) => row.status === 'PUBLIC');
        const mirror = (0, program_media_1.planLegacyPhotoMirror)(served, (0, program_media_1.legacyPhotoPaths)(input.program));
        await tx.programKerja.update({
            where: { id: input.program.id },
            data: { hasManagedGallery: true, ...mirror },
        });
        const coverKey = (0, program_media_1.programMediaCoverKey)(input.program.id, null);
        const flagged = served.find((row) => row.coverKey === coverKey);
        return {
            rows: updated,
            promotedIds,
            skippedIds,
            files: promotedFiles,
            mirror,
            gallery: served.map((row) => row.storageKey),
            cover: (flagged ?? served[0])?.storageKey ?? null,
        };
    }
    catch (error) {
        /*
         * Urutan kebalikannya penting: baris dikembalikan ke kunci staging DULU,
         * sehingga pemeriksaan rujukan melihat keadaan sebelum permintaan ini dan
         * berkas publik yatim itu benar-benar tidak dirujuk siapa pun.
         */
        await (0, exports.revertProgramMediaFilePromotion)({ db: tx, files: promotedFiles });
        throw error;
    }
};
exports.promoteProgramScopeMedia = promoteProgramScopeMedia;
/* -------------------------------------------------------------------------- */
/* Pembersihan sadar-rujukan                                                  */
/* -------------------------------------------------------------------------- */
/**
 * Hapus berkas anggota galeri yang benar-benar sudah tidak dirujuk siapa pun.
 *
 * DUA pemeriksaan, keduanya wajib:
 *
 *   1. `programMediaAsset` — masih ada baris (di cakupan mana pun, termasuk
 *      revisi yang ditahan dan galeri program) yang memakai kunci itu?
 *   2. `programKerjaPhoto` / `foto1..foto6` — galeri/kolom WARISAN juga
 *      dirujuk lewat `gallery` yang diproyeksikan; menghapus berkasnya akan
 *      merusak kartu daftar lama.
 *
 * Berkas warisan (`/uploads/proker/...`) tidak pernah lolos
 * `isDeletableProgramMediaKey`, jadi arsip hasil rekonsiliasi aman sekalipun
 * rujukannya kebetulan cocok.
 */
const cleanupUnreferencedProgramMedia = async (input) => (0, exports.removeProgramMediaFileIfUnreferenced)({
    storageKey: input.storageKey,
    isReferenced: async () => {
        const [assetCount, legacyColumnCount, legacyPhotoCount] = await Promise.all([
            input.tx.programMediaAsset.count({ where: { storageKey: input.storageKey } }),
            /*
             * Kolom `foto1..foto6` adalah enam kolom, bukan relasi; OR eksplisit
             * lebih jelas daripada pencarian dinamis dan tetap satu query.
             */
            input.tx.programKerja.count({
                where: {
                    OR: [
                        { foto1: input.storageKey },
                        { foto2: input.storageKey },
                        { foto3: input.storageKey },
                        { foto4: input.storageKey },
                        { foto5: input.storageKey },
                        { foto6: input.storageKey },
                    ],
                },
            }),
            input.tx.programKerjaPhoto.count({ where: { filePath: input.storageKey } }),
        ]);
        return assetCount + legacyColumnCount + legacyPhotoCount > 0;
    },
});
exports.cleanupUnreferencedProgramMedia = cleanupUnreferencedProgramMedia;
/**
 * Hapus anggota galeri, lalu bersihkan berkasnya hanya bila tidak dirujuk lagi.
 *
 * Urutan ini penting: baris dihapus lebih dulu di dalam transaksi, dan
 * penghapusan berkas dilakukan SETELAH baris benar-benar hilang dari semua
 * tabel. Karena itu "berkas hilang padahal masih dirujuk" tidak mungkin terjadi
 * akibat kegagalan di tengah jalan.
 */
const deleteGalleryMember = async (input) => {
    const asset = await input.tx.programMediaAsset.findFirst({
        where: { id: input.assetId, ...(0, exports.programMediaScopeWhere)(input.programKerjaId, input.revisionId) },
    });
    if (!asset)
        throw new api_error_1.ApiError('NOT_FOUND', 'Gambar galeri tidak ditemukan pada Program Kerja ini.', 404);
    await input.tx.programMediaAsset.deleteMany({ where: { id: asset.id } });
    /*
     * Urutan dan cermin disusun ulang dari sisa anggota, sehingga tidak ada
     * `sortOrder` berlubang dan cover yang dihapus tidak meninggalkan rujukan.
     */
    const remaining = await (0, exports.loadProgramMediaRows)(input.tx, input.programKerjaId, input.revisionId);
    const refs = remaining.map((row) => ({
        id: row.id,
        storageKey: row.storageKey,
        revisionId: row.revisionId,
    }));
    const orderPlan = (0, program_media_1.planGalleryOrder)(refs, undefined);
    if (orderPlan.ok) {
        for (const entry of orderPlan.data) {
            const row = remaining.find((candidate) => candidate.id === entry.id);
            if (!row || row.sortOrder === entry.sortOrder)
                continue;
            await input.tx.programMediaAsset.update({
                where: { id: entry.id },
                data: { sortOrder: entry.sortOrder },
            });
        }
    }
    if (input.revisionId === null) {
        await input.tx.programKerja.update({
            where: { id: input.programKerjaId },
            data: {
                hasManagedGallery: true,
                ...(0, program_media_1.planLegacyPhotoMirror)(remaining, input.legacyPaths),
            },
        });
    }
    await (0, exports.cleanupUnreferencedProgramMedia)({ tx: input.tx, storageKey: asset.storageKey });
    return {
        storageKey: asset.storageKey,
        remaining: await (0, exports.loadProgramMediaRows)(input.tx, input.programKerjaId, input.revisionId),
    };
};
exports.deleteGalleryMember = deleteGalleryMember;
/**
 * URL privat terautentikasi untuk berkas staging.
 *
 * Pratinjau/CMS memakainya supaya operator dapat melihat gambar yang belum
 * terbit. Endpoint itu sendiri memeriksa sesi, kepemilikan program, dan
 * cakupan Periode; path publik TIDAK pernah menunjuk berkas staging, jadi
 * permukaan publik tetap tidak dapat membacanya.
 */
const stagedProgramMediaUrl = (programKerjaId, assetId) => `/api/v1/programs/${programKerjaId}/media/${assetId}/file`;
exports.stagedProgramMediaUrl = stagedProgramMediaUrl;
