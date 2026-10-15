import assert from 'node:assert/strict';
import {
  PROGRAM_MEDIA_LIMITS,
  PROGRAM_MEDIA_PUBLIC_PREFIX,
  PROGRAM_MEDIA_STAGING_PREFIX,
  assertGalleryCapacity,
  defaultProgramMediaAlt,
  deriveLegacyGallery,
  derivedLegacyCover,
  filenameFromPath,
  isDeletableProgramMediaKey,
  isManagedProgramMediaPath,
  isProgramMediaStagingKey,
  legacyPhotoPaths,
  orderProgramMediaRows,
  planGalleryCover,
  planGalleryOrder,
  planLegacyPhotoMirror,
  programMediaCoverKey,
  projectProgramGallery,
  type ProgramMediaRow,
} from '../domain/program-media';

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

const asset = (over: Partial<ProgramMediaRow> & { id: string }): ProgramMediaRow => ({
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

assert.equal(PROGRAM_MEDIA_LIMITS.maxImages, 6, 'batas galeri adalah enam gambar TOTAL');

// Enam gambar diterima, gambar ketujuh ditolak — dan cover dihitung sebagai
// anggota, bukan slot tambahan (lima gambar + cover tetap enam).
assert.equal(assertGalleryCapacity(6), null);
assert.ok(assertGalleryCapacity(7), 'galeri tujuh gambar harus ditolak');
assert.equal(assertGalleryCapacity(5, 1), null, 'lima gambar + satu unggahan = enam, sah');
assert.ok(assertGalleryCapacity(6, 1), 'unggahan yang menjadikannya tujuh harus ditolak');
assert.match(
  String(assertGalleryCapacity(7)?.images?.[0]),
  /maksimal 6 gambar/i,
  'pesan galat menyebut angka batasnya',
);
/*
 * Cover TIDAK menambah kapasitas: enam anggota dengan satu cover tetap enam.
 * Diuji lewat proyeksi supaya klaimnya perilaku, bukan aritmetika di sini.
 */
const sixWithCover = projectProgramGallery({
  programKerjaId: 'p1',
  hasManagedGallery: true,
  legacyPhotos: [],
  photos: [],
  mediaAssets: [0, 1, 2, 3, 4, 5].map((index) =>
    asset({ id: `a${index}`, sortOrder: index, coverKey: index === 2 ? 'p1:LIVE' : null }),
  ),
});
assert.equal(sixWithCover.members.length, 6, 'enam anggota termasuk cover');
assert.equal(sixWithCover.cover, '/uploads/program/p1/a2.webp', 'cover menunjuk anggota galeri');
assert.equal(
  sixWithCover.members.filter((member) => member.isCover).length,
  1,
  'tepat satu anggota ditandai cover',
);

/* -------------------------------------------------------------------------- */
/* Derivasi warisan deterministik + idempoten                                 */
/* -------------------------------------------------------------------------- */

const legacyPhotos = ['/uploads/proker/x/foto1.webp', '/uploads/proker/x/foto2.webp', null];
const legacyRows = [
  { id: 'photo-1', filePath: '/uploads/proker/x/aaa.webp', createdAt: new Date('2026-01-02T00:00:00.000Z') },
  { id: 'photo-2', filePath: '/uploads/proker/x/bbb.webp', createdAt: new Date('2026-01-03T00:00:00.000Z') },
];

const derived = deriveLegacyGallery(legacyPhotos, legacyRows);
assert.deepEqual(
  derived.map((member) => member.storageKey),
  [
    '/uploads/proker/x/foto1.webp',
    '/uploads/proker/x/foto2.webp',
    '/uploads/proker/x/aaa.webp',
    '/uploads/proker/x/bbb.webp',
  ],
  'urutan derivasi: foto1..foto6 lebih dulu, lalu ProgramKerjaPhoto',
);
assert.deepEqual(
  derived.map((member) => member.sourcePhotoId),
  [null, null, 'photo-1', 'photo-2'],
  'hanya anggota dari tabel foto yang punya id sumber',
);
assert.equal(
  derivedLegacyCover(derived),
  '/uploads/proker/x/foto1.webp',
  'cover warisan = gambar efektif PERTAMA yang sudah tampil',
);

// Duplikat dibuang, kemunculan pertama menang.
const deduped = deriveLegacyGallery(
  ['/a.webp', null, '/a.webp', '/b.webp'],
  [{ id: 'p', filePath: '/a.webp' }, { id: 'q', filePath: '/c.webp' }],
);
assert.deepEqual(
  deduped.map((member) => member.storageKey),
  ['/a.webp', '/b.webp', '/c.webp'],
  'path kembar tidak menghasilkan anggota kembar',
);

// Idempoten: memanggil ulang atas hasil yang sama menghasilkan daftar identik.
assert.deepEqual(
  deriveLegacyGallery(legacyPhotos, legacyRows),
  deriveLegacyGallery(legacyPhotos, legacyRows),
  'derivasi idempoten',
);

// Program tanpa gambar tetap valid dan TIDAK memerlukan unggahan ulang.
const empty = deriveLegacyGallery([null, null, null, null, null, null], []);
assert.deepEqual(empty, [], 'program tanpa gambar menghasilkan galeri kosong');
assert.equal(derivedLegacyCover(empty), null, 'tanpa gambar berarti tanpa cover');

// Urutan baris foto mengikuti createdAt, bukan urutan array yang diberikan
// terbalik: `orderProgramMediaRows` yang menegakkannya di jalur baca.
const outOfOrder = orderProgramMediaRows([
  asset({ id: 'late', sortOrder: 1, createdAt: new Date('2026-02-01T00:00:00.000Z') }),
  asset({ id: 'early', sortOrder: 0, createdAt: new Date('2026-01-01T00:00:00.000Z') }),
]);
assert.deepEqual(outOfOrder.map((row) => row.id), ['early', 'late'], 'sortOrder menentukan urutan');

/* -------------------------------------------------------------------------- */
/* Cover: ada gambar ⇒ tepat satu; kosong ⇒ tanpa cover                       */
/* -------------------------------------------------------------------------- */

const members = [
  { id: 'a', ready: true },
  { id: 'b', ready: true },
  { id: 'c', ready: true },
];

// Galeri kosong: tanpa cover, dan itu SAH tanpa perlu pernyataan khusus.
assert.deepEqual(planGalleryCover({ members: [], currentCoverId: null, complete: true }), {
  ok: true,
  coverAssetId: null,
});

// Ada gambar + cover disebut dan merupakan anggota: diterima.
assert.deepEqual(
  planGalleryCover({ members, currentCoverId: null, requested: 'b', complete: true }),
  { ok: true, coverAssetId: 'b' },
);

// Cover yang BUKAN anggota galeri ditolak: cover tidak pernah berkas ketujuh.
const foreign = planGalleryCover({ members, currentCoverId: null, requested: 'z', complete: true });
assert.equal(foreign.ok, false);
assert.match(String(foreign.ok === false ? foreign.fields.cover?.[0] : ''), /salah satu gambar/i);

// Menyimpan galeri lengkap tanpa memilih cover ditolak.
const missing = planGalleryCover({ members, currentCoverId: null, complete: true });
assert.equal(missing.ok, false, 'galeri berisi tanpa cover tidak boleh disimpan');
assert.match(String(missing.ok === false ? missing.fields.cover?.[0] : ''), /cover/i);

// Cover tersimpan dipertahankan bila masih anggota (menyimpan ulang tidak
// memaksa operator memilih lagi).
assert.deepEqual(
  planGalleryCover({ members, currentCoverId: 'a', complete: true }),
  { ok: true, coverAssetId: 'a' },
);

// Cover tersimpan yang sudah tidak ada di galeri TIDAK dipertahankan diam-diam.
const stale = planGalleryCover({ members, currentCoverId: 'gone', complete: true });
assert.equal(stale.ok, false, 'cover basi tidak boleh dipertahankan tanpa pilihan');

// Menghapus cover saat gambar lain tersisa MEMINTA pengganti.
const cleared = planGalleryCover({ members, currentCoverId: 'a', requested: null, complete: true });
assert.equal(cleared.ok, false, 'menghapus cover saat masih ada gambar lain harus meminta pengganti');
assert.match(
  String(cleared.ok === false ? cleared.fields.cover?.[0] : ''),
  /pilih salah satu gambar/i,
);

// Menghapus SEMUA gambar mengosongkan cover — satu-satunya jalan sah ke `null`.
assert.deepEqual(planGalleryCover({ members: [], currentCoverId: 'a', requested: null, complete: true }), {
  ok: true,
  coverAssetId: null,
});

// Berkas yang belum siap TIDAK pernah menjadi cover tersimpan.
const notReady = planGalleryCover({
  members: [{ id: 'a', ready: false }],
  currentCoverId: null,
  requested: 'a',
  complete: true,
});
assert.equal(notReady.ok, false, 'gambar yang gagal/belum siap tidak dapat dijadikan cover');
assert.match(
  String(notReady.ok === false ? notReady.fields.cover?.[0] : ''),
  /belum selesai diunggah/i,
);

// Cover tersimpan yang berubah menjadi tidak siap juga tidak dipertahankan.
const staleUnready = planGalleryCover({
  members: [{ id: 'a', ready: false }, { id: 'b', ready: true }],
  currentCoverId: 'a',
  complete: true,
});
assert.equal(staleUnready.ok, false, 'cover yang berkasnya tidak siap tidak dipertahankan');

// Perubahan sebagian (mis. hanya alt) tidak dipaksa menentukan cover.
assert.deepEqual(
  planGalleryCover({ members, currentCoverId: 'a', complete: false }),
  { ok: true, coverAssetId: 'a' },
);

/* -------------------------------------------------------------------------- */
/* Urutan: tidak menghapus atau menggandakan anggota                          */
/* -------------------------------------------------------------------------- */

const refs = members.map((member) => ({
  id: member.id,
  storageKey: `/uploads/program/p1/${member.id}.webp`,
  revisionId: null,
}));

assert.deepEqual(
  planGalleryOrder(refs, ['c', 'a', 'b']),
  {
    ok: true,
    data: [
      { id: 'c', sortOrder: 0 },
      { id: 'a', sortOrder: 1 },
      { id: 'b', sortOrder: 2 },
    ],
  },
  'urutan baru dipetakan ke sortOrder berurutan',
);

// Tanpa permintaan urutan, urutan tersimpan dipertahankan.
assert.deepEqual(planGalleryOrder(refs, undefined), {
  ok: true,
  data: [
    { id: 'a', sortOrder: 0 },
    { id: 'b', sortOrder: 1 },
    { id: 'c', sortOrder: 2 },
  ],
});

// Urutan yang menghilangkan anggota ditolak: itu berarti menghapus dokumentasi
// tanpa pernah menyatakannya.
const dropped = planGalleryOrder(refs, ['a', 'b']);
assert.equal(dropped.ok, false, 'urutan yang menghilangkan anggota harus ditolak');

// Urutan dengan id asing ditolak: bukan milik galeri ini.
assert.equal(planGalleryOrder(refs, ['a', 'b', 'z']).ok, false, 'id asing dalam urutan ditolak');

// Urutan dengan id kembar ditolak.
assert.equal(planGalleryOrder(refs, ['a', 'a', 'b']).ok, false, 'id kembar dalam urutan ditolak');

/* -------------------------------------------------------------------------- */
/* Proyeksi bersama publik/CMS/pratinjau                                      */
/* -------------------------------------------------------------------------- */

// Baris warisan: galeri = derivasi, cover = gambar efektif pertama.
const legacyProjection = projectProgramGallery({
  programKerjaId: 'p1',
  hasManagedGallery: false,
  legacyPhotos,
  photos: legacyRows,
  title: 'Bakti Sosial',
});
assert.deepEqual(legacyProjection.gallery, [
  '/uploads/proker/x/foto1.webp',
  '/uploads/proker/x/foto2.webp',
  '/uploads/proker/x/aaa.webp',
  '/uploads/proker/x/bbb.webp',
]);
assert.equal(legacyProjection.cover, '/uploads/proker/x/foto1.webp');
assert.equal(legacyProjection.documentation[0].isCover, true);
assert.equal(
  legacyProjection.members.filter((member) => member.isCover).length,
  1,
  'tepat satu cover pada proyeksi warisan',
);
assert.match(
  legacyProjection.documentation[0].alt,
  /Bakti Sosial.*foto 1 dari 4/,
  'alt bawaan menyebut judul program dan posisi foto',
);

// Baris kelolaan dengan urutan pilihan: cover tetap anggota galeri.
const managed = projectProgramGallery({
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
assert.deepEqual(
  managed.gallery,
  [
    '/uploads/program/p1/m1.webp',
    '/uploads/program/p1/m2.webp',
    '/uploads/program/p1/m3.webp',
  ],
  'galeri kelolaan OTORITATIF: foto warisan tidak lagi ikut',
);
assert.equal(managed.cover, '/uploads/program/p1/m2.webp', 'cover = anggota yang dipilih');
assert.ok(
  managed.gallery.includes(managed.cover as string),
  'cover tetap menjadi anggota galeri (bukan berkas ketujuh)',
);
assert.equal(managed.documentation[0].alt, 'Peserta membawa sembako', 'alt operator dipakai apa adanya');
assert.deepEqual(
  managed.documentation.map((item) => item.position),
  [0, 1, 2],
  'posisi 0-based berurutan',
);

// Galeri kelolaan yang KOSONG berarti "tanpa dokumentasi", bukan "kembali ke
// foto warisan": ini yang membuat penghapusan semua gambar oleh operator
// benar-benar terlihat.
const emptied = projectProgramGallery({
  programKerjaId: 'p1',
  hasManagedGallery: true,
  legacyPhotos,
  photos: legacyRows,
  mediaAssets: [],
});
assert.deepEqual(emptied.gallery, [], 'galeri kelolaan kosong tidak menghidupkan lagi foto warisan');
assert.equal(emptied.cover, null);

// Berkas staging tidak pernah muncul di permukaan publik (tanpa resolveSrc).
const staged = projectProgramGallery({
  programKerjaId: 'p1',
  hasManagedGallery: true,
  legacyPhotos: [],
  photos: [],
  mediaAssets: [
    asset({ id: 's1', status: 'STAGED', sortOrder: 0, coverKey: 'p1:LIVE' }),
    asset({ id: 's2', status: 'PUBLIC', sortOrder: 1 }),
  ],
});
assert.deepEqual(
  staged.gallery,
  ['/uploads/program/p1/s2.webp'],
  'berkas yang ditahan tidak punya src publik',
);
assert.equal(
  staged.cover,
  '/uploads/program/p1/s2.webp',
  'cover tidak pernah menunjuk berkas yang tidak dapat disajikan',
);

// Dengan penerjemah CMS, berkas staging dapat ditampilkan lewat URL bersesi.
const cmsView = projectProgramGallery({
  programKerjaId: 'p1',
  hasManagedGallery: true,
  legacyPhotos: [],
  photos: [],
  mediaAssets: [
    asset({ id: 's1', status: 'STAGED', sortOrder: 0, coverKey: 'p1:LIVE' }),
    asset({ id: 's2', status: 'PUBLIC', sortOrder: 1 }),
  ],
  resolveSrc: (member) =>
    member.staged ? `/api/v1/programs/p1/media/${member.id}/file` : member.storageKey,
});
assert.deepEqual(cmsView.gallery, [
  '/api/v1/programs/p1/media/s1/file',
  '/uploads/program/p1/s2.webp',
]);
assert.equal(cmsView.cover, '/api/v1/programs/p1/media/s1/file', 'CMS melihat cover staging');

// Pelanggaran invariant dipulihkan, bukan dibiarkan menghasilkan cover kosong
// di tengah galeri berisi.
const noCoverFlag = projectProgramGallery({
  programKerjaId: 'p1',
  hasManagedGallery: true,
  legacyPhotos: [],
  photos: [],
  mediaAssets: [asset({ id: 'x', sortOrder: 0 }), asset({ id: 'y', sortOrder: 1 })],
});
assert.equal(noCoverFlag.members.filter((member) => member.isCover).length, 1, 'cover dipulihkan');
assert.equal(noCoverFlag.cover, '/uploads/program/p1/x.webp', 'pemulihan memakai anggota pertama');

/* -------------------------------------------------------------------------- */
/* Cermin foto1..foto6 non-destruktif                                         */
/* -------------------------------------------------------------------------- */

const mirror = planLegacyPhotoMirror(
  [{ storageKey: '/uploads/program/p1/new1.webp' }],
  ['/uploads/proker/x/foto1.webp', '/uploads/proker/x/foto2.webp'],
);
assert.deepEqual(mirror, {
  foto1: '/uploads/program/p1/new1.webp',
  foto2: '/uploads/proker/x/foto1.webp',
  foto3: '/uploads/proker/x/foto2.webp',
  foto4: null,
  foto5: null,
  foto6: null,
}, 'anggota terpilih lebih dulu, sisa slot diisi path warisan tanpa dilepas');

assert.deepEqual(
  legacyPhotoPaths({ foto1: '/a.webp', foto2: null, foto3: null, foto4: null, foto5: null, foto6: null }),
  ['/a.webp', null, null, null, null, null],
);

/* -------------------------------------------------------------------------- */
/* Pagar penyimpanan: hanya berkas kelolaan yang boleh dihapus                */
/* -------------------------------------------------------------------------- */

assert.equal(isManagedProgramMediaPath('/uploads/program/p1/a.webp'), true);
assert.equal(isManagedProgramMediaPath('/uploads/proker/its/abc/foto1.webp'), false, 'arsip web TIDAK dikelola API');
assert.equal(isManagedProgramMediaPath('/uploads/news/a.webp'), false, 'unggahan modul lain tidak disentuh');
assert.equal(isManagedProgramMediaPath('/assets/images/a.jpg'), false);
assert.equal(isManagedProgramMediaPath(42), false);
assert.equal(isProgramMediaStagingKey('program/p1/a.webp'), true);
assert.equal(isProgramMediaStagingKey('/uploads/program/p1/a.webp'), false);
assert.equal(isProgramMediaStagingKey('program/../../etc/passwd'), false, 'naik direktori ditolak');

assert.equal(isDeletableProgramMediaKey('/uploads/program/p1/a.webp'), true);
assert.equal(isDeletableProgramMediaKey('program/p1/a.webp'), true);
assert.equal(
  isDeletableProgramMediaKey('/uploads/proker/its/abc/foto1.webp'),
  false,
  'berkas warisan hasil rekonsiliasi TIDAK PERNAH dapat dihapus jalur ini',
);
assert.equal(isDeletableProgramMediaKey('/assets/images/raker.jpg'), false);

assert.equal(
  programMediaCoverKey('p1', null),
  'p1:LIVE',
  'galeri program dan galeri revisi memakai kunci cover yang berbeda',
);
assert.equal(programMediaCoverKey('p1', 'rev-1'), 'p1:rev-1');

/* -------------------------------------------------------------------------- */
/* Utilitas                                                                   */
/* -------------------------------------------------------------------------- */

assert.equal(filenameFromPath('/uploads/program/p1/abc.webp'), 'abc.webp');
assert.equal(filenameFromPath('/uploads/proker/x/foto1.webp?v=2'), 'foto1.webp');
assert.equal(defaultProgramMediaAlt(null, 0, 3), 'Dokumentasi Program Kerja, foto 1 dari 3');
assert.equal(PROGRAM_MEDIA_PUBLIC_PREFIX, '/uploads/program/');
assert.equal(PROGRAM_MEDIA_STAGING_PREFIX, 'program/');

console.log('t10-program-media-domain: semua assertion lulus');
