"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const strict_1 = __importDefault(require("node:assert/strict"));
const program_media_1 = require("../domain/program-media");
/*
 * Aturan galeri + cover Program Kerja (T10 / issue #124) tanpa database.
 *
 * Fokus tugas ini adalah invariant yang paling mahal bila salah:
 *   - paling banyak ENAM gambar total, cover adalah salah satu anggotanya;
 *   - ada gambar ⟺ tepat satu cover; kosong berarti tanpa cover;
 *   - menghapus cover saat gambar lain tersisa meminta pengganti;
 *   - berkas gagal/belum siap tidak pernah menjadi cover tersimpan;
 *   - pembersihan berkas sadar-rujukan dan tidak pernah menyentuh arsip web.
 *
 * NOT RUN — dijalankan pada verifikasi terpadu.
 */
const asset = (over) => ({
    revisionId: null,
    status: 'PUBLIC',
    storageKey: `/uploads/program/p1/${over.id}.webp`,
    originalFilename: `${over.id}.webp`,
    alt: '',
    sortOrder: 0,
    coverKey: null,
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    ...over,
});
/* -------------------------------------------------------------------------- */
/* Batas enam gambar                                                          */
/* -------------------------------------------------------------------------- */
strict_1.default.equal(program_media_1.PROGRAM_MEDIA_LIMITS.maxImages, 6, 'batas galeri adalah enam gambar TOTAL');
// Enam gambar diterima, gambar ketujuh ditolak — dan cover dihitung sebagai
// anggota, bukan slot tambahan (lima gambar + cover tetap enam).
strict_1.default.equal((0, program_media_1.assertGalleryCapacity)(6), null);
strict_1.default.ok((0, program_media_1.assertGalleryCapacity)(7), 'galeri tujuh gambar harus ditolak');
strict_1.default.equal((0, program_media_1.assertGalleryCapacity)(5, 1), null, 'lima gambar + satu unggahan = enam, sah');
strict_1.default.ok((0, program_media_1.assertGalleryCapacity)(6, 1), 'unggahan yang menjadikannya tujuh harus ditolak');
strict_1.default.match(String((0, program_media_1.assertGalleryCapacity)(7)?.images?.[0]), /maksimal 6 gambar/i, 'pesan galat menyebut angka batasnya');
/*
 * Cover TIDAK menambah kapasitas: enam anggota dengan satu cover tetap enam.
 * Diuji lewat proyeksi supaya klaimnya perilaku, bukan aritmetika di sini.
 */
const sixWithCover = (0, program_media_1.projectProgramGallery)({
    programKerjaId: 'p1',
    hasManagedGallery: true,
    legacyPhotos: [],
    photos: [],
    mediaAssets: [0, 1, 2, 3, 4, 5].map((index) => asset({ id: `a${index}`, sortOrder: index, coverKey: index === 2 ? 'p1:LIVE' : null })),
});
strict_1.default.equal(sixWithCover.members.length, 6, 'enam anggota termasuk cover');
strict_1.default.equal(sixWithCover.cover, '/uploads/program/p1/a2.webp', 'cover menunjuk anggota galeri');
strict_1.default.equal(sixWithCover.members.filter((member) => member.isCover).length, 1, 'tepat satu anggota ditandai cover');
/* -------------------------------------------------------------------------- */
/* Derivasi warisan deterministik + idempoten                                 */
/* -------------------------------------------------------------------------- */
const legacyPhotos = ['/uploads/proker/x/foto1.webp', '/uploads/proker/x/foto2.webp', null];
const legacyRows = [
    { id: 'photo-1', filePath: '/uploads/proker/x/aaa.webp', createdAt: new Date('2026-01-02T00:00:00.000Z') },
    { id: 'photo-2', filePath: '/uploads/proker/x/bbb.webp', createdAt: new Date('2026-01-03T00:00:00.000Z') },
];
const derived = (0, program_media_1.deriveLegacyGallery)(legacyPhotos, legacyRows);
strict_1.default.deepEqual(derived.map((member) => member.storageKey), [
    '/uploads/proker/x/foto1.webp',
    '/uploads/proker/x/foto2.webp',
    '/uploads/proker/x/aaa.webp',
    '/uploads/proker/x/bbb.webp',
], 'urutan derivasi: foto1..foto6 lebih dulu, lalu ProgramKerjaPhoto');
strict_1.default.deepEqual(derived.map((member) => member.sourcePhotoId), [null, null, 'photo-1', 'photo-2'], 'hanya anggota dari tabel foto yang punya id sumber');
strict_1.default.equal((0, program_media_1.derivedLegacyCover)(derived), '/uploads/proker/x/foto1.webp', 'cover warisan = gambar efektif PERTAMA yang sudah tampil');
// Duplikat dibuang, kemunculan pertama menang.
const deduped = (0, program_media_1.deriveLegacyGallery)(['/a.webp', null, '/a.webp', '/b.webp'], [{ id: 'p', filePath: '/a.webp' }, { id: 'q', filePath: '/c.webp' }]);
strict_1.default.deepEqual(deduped.map((member) => member.storageKey), ['/a.webp', '/b.webp', '/c.webp'], 'path kembar tidak menghasilkan anggota kembar');
// Idempoten: memanggil ulang atas hasil yang sama menghasilkan daftar identik.
strict_1.default.deepEqual((0, program_media_1.deriveLegacyGallery)(legacyPhotos, legacyRows), (0, program_media_1.deriveLegacyGallery)(legacyPhotos, legacyRows), 'derivasi idempoten');
// Program tanpa gambar tetap valid dan TIDAK memerlukan unggahan ulang.
const empty = (0, program_media_1.deriveLegacyGallery)([null, null, null, null, null, null], []);
strict_1.default.deepEqual(empty, [], 'program tanpa gambar menghasilkan galeri kosong');
strict_1.default.equal((0, program_media_1.derivedLegacyCover)(empty), null, 'tanpa gambar berarti tanpa cover');
// Urutan baris foto mengikuti createdAt, bukan urutan array yang diberikan
// terbalik: `orderProgramMediaRows` yang menegakkannya di jalur baca.
const outOfOrder = (0, program_media_1.orderProgramMediaRows)([
    asset({ id: 'late', sortOrder: 1, createdAt: new Date('2026-02-01T00:00:00.000Z') }),
    asset({ id: 'early', sortOrder: 0, createdAt: new Date('2026-01-01T00:00:00.000Z') }),
]);
strict_1.default.deepEqual(outOfOrder.map((row) => row.id), ['early', 'late'], 'sortOrder menentukan urutan');
/* -------------------------------------------------------------------------- */
/* Cover: ada gambar ⇒ tepat satu; kosong ⇒ tanpa cover                       */
/* -------------------------------------------------------------------------- */
const members = [
    { id: 'a', ready: true },
    { id: 'b', ready: true },
    { id: 'c', ready: true },
];
// Galeri kosong: tanpa cover, dan itu SAH tanpa perlu pernyataan khusus.
strict_1.default.deepEqual((0, program_media_1.planGalleryCover)({ members: [], currentCoverId: null, complete: true }), {
    ok: true,
    coverAssetId: null,
});
// Ada gambar + cover disebut dan merupakan anggota: diterima.
strict_1.default.deepEqual((0, program_media_1.planGalleryCover)({ members, currentCoverId: null, requested: 'b', complete: true }), { ok: true, coverAssetId: 'b' });
// Cover yang BUKAN anggota galeri ditolak: cover tidak pernah berkas ketujuh.
const foreign = (0, program_media_1.planGalleryCover)({ members, currentCoverId: null, requested: 'z', complete: true });
strict_1.default.equal(foreign.ok, false);
strict_1.default.match(String(foreign.ok === false ? foreign.fields.cover?.[0] : ''), /salah satu gambar/i);
// Menyimpan galeri lengkap tanpa memilih cover ditolak.
const missing = (0, program_media_1.planGalleryCover)({ members, currentCoverId: null, complete: true });
strict_1.default.equal(missing.ok, false, 'galeri berisi tanpa cover tidak boleh disimpan');
strict_1.default.match(String(missing.ok === false ? missing.fields.cover?.[0] : ''), /cover/i);
// Cover tersimpan dipertahankan bila masih anggota (menyimpan ulang tidak
// memaksa operator memilih lagi).
strict_1.default.deepEqual((0, program_media_1.planGalleryCover)({ members, currentCoverId: 'a', complete: true }), { ok: true, coverAssetId: 'a' });
// Cover tersimpan yang sudah tidak ada di galeri TIDAK dipertahankan diam-diam.
const stale = (0, program_media_1.planGalleryCover)({ members, currentCoverId: 'gone', complete: true });
strict_1.default.equal(stale.ok, false, 'cover basi tidak boleh dipertahankan tanpa pilihan');
// Menghapus cover saat gambar lain tersisa MEMINTA pengganti.
const cleared = (0, program_media_1.planGalleryCover)({ members, currentCoverId: 'a', requested: null, complete: true });
strict_1.default.equal(cleared.ok, false, 'menghapus cover saat masih ada gambar lain harus meminta pengganti');
strict_1.default.match(String(cleared.ok === false ? cleared.fields.cover?.[0] : ''), /pilih salah satu gambar/i);
// Menghapus SEMUA gambar mengosongkan cover — satu-satunya jalan sah ke `null`.
strict_1.default.deepEqual((0, program_media_1.planGalleryCover)({ members: [], currentCoverId: 'a', requested: null, complete: true }), {
    ok: true,
    coverAssetId: null,
});
// Berkas yang belum siap TIDAK pernah menjadi cover tersimpan.
const notReady = (0, program_media_1.planGalleryCover)({
    members: [{ id: 'a', ready: false }],
    currentCoverId: null,
    requested: 'a',
    complete: true,
});
strict_1.default.equal(notReady.ok, false, 'gambar yang gagal/belum siap tidak dapat dijadikan cover');
strict_1.default.match(String(notReady.ok === false ? notReady.fields.cover?.[0] : ''), /belum selesai diunggah/i);
// Cover tersimpan yang berubah menjadi tidak siap juga tidak dipertahankan.
const staleUnready = (0, program_media_1.planGalleryCover)({
    members: [{ id: 'a', ready: false }, { id: 'b', ready: true }],
    currentCoverId: 'a',
    complete: true,
});
strict_1.default.equal(staleUnready.ok, false, 'cover yang berkasnya tidak siap tidak dipertahankan');
// Perubahan sebagian (mis. hanya alt) tidak dipaksa menentukan cover.
strict_1.default.deepEqual((0, program_media_1.planGalleryCover)({ members, currentCoverId: 'a', complete: false }), { ok: true, coverAssetId: 'a' });
/* -------------------------------------------------------------------------- */
/* Urutan: tidak menghapus atau menggandakan anggota                          */
/* -------------------------------------------------------------------------- */
const refs = members.map((member) => ({
    id: member.id,
    storageKey: `/uploads/program/p1/${member.id}.webp`,
    revisionId: null,
}));
strict_1.default.deepEqual((0, program_media_1.planGalleryOrder)(refs, ['c', 'a', 'b']), {
    ok: true,
    data: [
        { id: 'c', sortOrder: 0 },
        { id: 'a', sortOrder: 1 },
        { id: 'b', sortOrder: 2 },
    ],
}, 'urutan baru dipetakan ke sortOrder berurutan');
// Tanpa permintaan urutan, urutan tersimpan dipertahankan.
strict_1.default.deepEqual((0, program_media_1.planGalleryOrder)(refs, undefined), {
    ok: true,
    data: [
        { id: 'a', sortOrder: 0 },
        { id: 'b', sortOrder: 1 },
        { id: 'c', sortOrder: 2 },
    ],
});
// Urutan yang menghilangkan anggota ditolak: itu berarti menghapus dokumentasi
// tanpa pernah menyatakannya.
const dropped = (0, program_media_1.planGalleryOrder)(refs, ['a', 'b']);
strict_1.default.equal(dropped.ok, false, 'urutan yang menghilangkan anggota harus ditolak');
// Urutan dengan id asing ditolak: bukan milik galeri ini.
strict_1.default.equal((0, program_media_1.planGalleryOrder)(refs, ['a', 'b', 'z']).ok, false, 'id asing dalam urutan ditolak');
// Urutan dengan id kembar ditolak.
strict_1.default.equal((0, program_media_1.planGalleryOrder)(refs, ['a', 'a', 'b']).ok, false, 'id kembar dalam urutan ditolak');
/* -------------------------------------------------------------------------- */
/* Proyeksi bersama publik/CMS/pratinjau                                      */
/* -------------------------------------------------------------------------- */
// Baris warisan: galeri = derivasi, cover = gambar efektif pertama.
const legacyProjection = (0, program_media_1.projectProgramGallery)({
    programKerjaId: 'p1',
    hasManagedGallery: false,
    legacyPhotos,
    photos: legacyRows,
    title: 'Bakti Sosial',
});
strict_1.default.deepEqual(legacyProjection.gallery, [
    '/uploads/proker/x/foto1.webp',
    '/uploads/proker/x/foto2.webp',
    '/uploads/proker/x/aaa.webp',
    '/uploads/proker/x/bbb.webp',
]);
strict_1.default.equal(legacyProjection.cover, '/uploads/proker/x/foto1.webp');
strict_1.default.equal(legacyProjection.documentation[0].isCover, true);
strict_1.default.equal(legacyProjection.members.filter((member) => member.isCover).length, 1, 'tepat satu cover pada proyeksi warisan');
strict_1.default.match(legacyProjection.documentation[0].alt, /Bakti Sosial.*foto 1 dari 4/, 'alt bawaan menyebut judul program dan posisi foto');
// Baris kelolaan dengan urutan pilihan: cover tetap anggota galeri.
const managed = (0, program_media_1.projectProgramGallery)({
    programKerjaId: 'p1',
    hasManagedGallery: true,
    legacyPhotos,
    photos: legacyRows,
    title: 'Bakti Sosial',
    mediaAssets: [
        asset({ id: 'm1', sortOrder: 0, alt: 'Peserta membawa sembako' }),
        asset({ id: 'm2', sortOrder: 1, coverKey: 'p1:LIVE' }),
        asset({ id: 'm3', sortOrder: 2 }),
    ],
});
strict_1.default.deepEqual(managed.gallery, [
    '/uploads/program/p1/m1.webp',
    '/uploads/program/p1/m2.webp',
    '/uploads/program/p1/m3.webp',
], 'galeri kelolaan OTORITATIF: foto warisan tidak lagi ikut');
strict_1.default.equal(managed.cover, '/uploads/program/p1/m2.webp', 'cover = anggota yang dipilih');
strict_1.default.ok(managed.gallery.includes(managed.cover), 'cover tetap menjadi anggota galeri (bukan berkas ketujuh)');
strict_1.default.equal(managed.documentation[0].alt, 'Peserta membawa sembako', 'alt operator dipakai apa adanya');
strict_1.default.deepEqual(managed.documentation.map((item) => item.position), [0, 1, 2], 'posisi 0-based berurutan');
// Galeri kelolaan yang KOSONG berarti "tanpa dokumentasi", bukan "kembali ke
// foto warisan": ini yang membuat penghapusan semua gambar oleh operator
// benar-benar terlihat.
const emptied = (0, program_media_1.projectProgramGallery)({
    programKerjaId: 'p1',
    hasManagedGallery: true,
    legacyPhotos,
    photos: legacyRows,
    mediaAssets: [],
});
strict_1.default.deepEqual(emptied.gallery, [], 'galeri kelolaan kosong tidak menghidupkan lagi foto warisan');
strict_1.default.equal(emptied.cover, null);
// Berkas staging tidak pernah muncul di permukaan publik (tanpa resolveSrc).
const staged = (0, program_media_1.projectProgramGallery)({
    programKerjaId: 'p1',
    hasManagedGallery: true,
    legacyPhotos: [],
    photos: [],
    mediaAssets: [
        asset({ id: 's1', status: 'STAGED', sortOrder: 0, coverKey: 'p1:LIVE' }),
        asset({ id: 's2', status: 'PUBLIC', sortOrder: 1 }),
    ],
});
strict_1.default.deepEqual(staged.gallery, ['/uploads/program/p1/s2.webp'], 'berkas yang ditahan tidak punya src publik');
strict_1.default.equal(staged.cover, '/uploads/program/p1/s2.webp', 'cover tidak pernah menunjuk berkas yang tidak dapat disajikan');
// Dengan penerjemah CMS, berkas staging dapat ditampilkan lewat URL bersesi.
const cmsView = (0, program_media_1.projectProgramGallery)({
    programKerjaId: 'p1',
    hasManagedGallery: true,
    legacyPhotos: [],
    photos: [],
    mediaAssets: [
        asset({ id: 's1', status: 'STAGED', sortOrder: 0, coverKey: 'p1:LIVE' }),
        asset({ id: 's2', status: 'PUBLIC', sortOrder: 1 }),
    ],
    resolveSrc: (member) => member.staged ? `/api/v1/programs/p1/media/${member.id}/file` : member.storageKey,
});
strict_1.default.deepEqual(cmsView.gallery, [
    '/api/v1/programs/p1/media/s1/file',
    '/uploads/program/p1/s2.webp',
]);
strict_1.default.equal(cmsView.cover, '/api/v1/programs/p1/media/s1/file', 'CMS melihat cover staging');
// Pelanggaran invariant dipulihkan, bukan dibiarkan menghasilkan cover kosong
// di tengah galeri berisi.
const noCoverFlag = (0, program_media_1.projectProgramGallery)({
    programKerjaId: 'p1',
    hasManagedGallery: true,
    legacyPhotos: [],
    photos: [],
    mediaAssets: [asset({ id: 'x', sortOrder: 0 }), asset({ id: 'y', sortOrder: 1 })],
});
strict_1.default.equal(noCoverFlag.members.filter((member) => member.isCover).length, 1, 'cover dipulihkan');
strict_1.default.equal(noCoverFlag.cover, '/uploads/program/p1/x.webp', 'pemulihan memakai anggota pertama');
/* -------------------------------------------------------------------------- */
/* Cermin foto1..foto6 non-destruktif                                         */
/* -------------------------------------------------------------------------- */
const mirror = (0, program_media_1.planLegacyPhotoMirror)([{ storageKey: '/uploads/program/p1/new1.webp' }], ['/uploads/proker/x/foto1.webp', '/uploads/proker/x/foto2.webp']);
strict_1.default.deepEqual(mirror, {
    foto1: '/uploads/program/p1/new1.webp',
    foto2: '/uploads/proker/x/foto1.webp',
    foto3: '/uploads/proker/x/foto2.webp',
    foto4: null,
    foto5: null,
    foto6: null,
}, 'anggota terpilih lebih dulu, sisa slot diisi path warisan tanpa dilepas');
strict_1.default.deepEqual((0, program_media_1.legacyPhotoPaths)({ foto1: '/a.webp', foto2: null, foto3: null, foto4: null, foto5: null, foto6: null }), ['/a.webp', null, null, null, null, null]);
/* -------------------------------------------------------------------------- */
/* Pagar penyimpanan: hanya berkas kelolaan yang boleh dihapus                */
/* -------------------------------------------------------------------------- */
strict_1.default.equal((0, program_media_1.isManagedProgramMediaPath)('/uploads/program/p1/a.webp'), true);
strict_1.default.equal((0, program_media_1.isManagedProgramMediaPath)('/uploads/proker/its/abc/foto1.webp'), false, 'arsip web TIDAK dikelola API');
strict_1.default.equal((0, program_media_1.isManagedProgramMediaPath)('/uploads/news/a.webp'), false, 'unggahan modul lain tidak disentuh');
strict_1.default.equal((0, program_media_1.isManagedProgramMediaPath)('/assets/images/a.jpg'), false);
strict_1.default.equal((0, program_media_1.isManagedProgramMediaPath)(42), false);
strict_1.default.equal((0, program_media_1.isProgramMediaStagingKey)('program/p1/a.webp'), true);
strict_1.default.equal((0, program_media_1.isProgramMediaStagingKey)('/uploads/program/p1/a.webp'), false);
strict_1.default.equal((0, program_media_1.isProgramMediaStagingKey)('program/../../etc/passwd'), false, 'naik direktori ditolak');
strict_1.default.equal((0, program_media_1.isDeletableProgramMediaKey)('/uploads/program/p1/a.webp'), true);
strict_1.default.equal((0, program_media_1.isDeletableProgramMediaKey)('program/p1/a.webp'), true);
strict_1.default.equal((0, program_media_1.isDeletableProgramMediaKey)('/uploads/proker/its/abc/foto1.webp'), false, 'berkas warisan hasil rekonsiliasi TIDAK PERNAH dapat dihapus jalur ini');
strict_1.default.equal((0, program_media_1.isDeletableProgramMediaKey)('/assets/images/raker.jpg'), false);
strict_1.default.equal((0, program_media_1.programMediaCoverKey)('p1', null), 'p1:LIVE', 'galeri program dan galeri revisi memakai kunci cover yang berbeda');
strict_1.default.equal((0, program_media_1.programMediaCoverKey)('p1', 'rev-1'), 'p1:rev-1');
/* -------------------------------------------------------------------------- */
/* Utilitas                                                                   */
/* -------------------------------------------------------------------------- */
strict_1.default.equal((0, program_media_1.filenameFromPath)('/uploads/program/p1/abc.webp'), 'abc.webp');
strict_1.default.equal((0, program_media_1.filenameFromPath)('/uploads/proker/x/foto1.webp?v=2'), 'foto1.webp');
strict_1.default.equal((0, program_media_1.defaultProgramMediaAlt)(null, 0, 3), 'Dokumentasi Program Kerja, foto 1 dari 3');
strict_1.default.equal(program_media_1.PROGRAM_MEDIA_PUBLIC_PREFIX, '/uploads/program/');
strict_1.default.equal(program_media_1.PROGRAM_MEDIA_STAGING_PREFIX, 'program/');
console.log('t10-program-media-domain: semua assertion lulus');
