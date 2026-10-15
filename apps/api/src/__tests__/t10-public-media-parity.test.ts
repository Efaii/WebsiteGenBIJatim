import assert from 'node:assert/strict';
import {
  hasProgramDocumentation,
  orderProgramsDocumentationFirst,
  programDocumentation,
  programGallery,
  projectPublicProgram,
  publicProgramWhere,
} from '../domain/public-program';
import { programMediaCoverKey } from '../domain/program-media';

/*
 * Paritas proyeksi publik ↔ CMS untuk galeri + cover (T10 / issue #124).
 *
 * Yang diuji di sini adalah janji yang paling mudah rusak tanpa disadari:
 * kartu daftar publik menampilkan COVER yang dipilih, galeri detail tetap
 * berisi cover beserta gambar lain sesuai urutan, dan perilaku baris warisan
 * TIDAK berubah dibanding sebelum tiket ini.
 *
 * NOT RUN — dijalankan pada verifikasi terpadu.
 */

const day = (value: string) => new Date(`${value}T00:00:00.000Z`);

const base = {
  id: 'program-1',
  programKe: 1,
  namaProker: 'Program contoh',
  divisi: 'Pendidikan',
  formatPelaksanaan: 'Offline',
  status: 'Completed',
  deskripsiProker: 'Deskripsi',
  kpiTukTarget: null,
  dampak: null,
  evaluasi: null,
  objectives: null,
  foto1: null,
  foto2: null,
  foto3: null,
  foto4: null,
  foto5: null,
  foto6: null,
  photos: [] as Array<{ filePath: string }>,
  publicationStatus: 'PUBLISHED',
  executionStatus: 'COMPLETED',
  scheduleMode: null,
  tanggalProker: null,
  dateLabel: null,
  startDate: null,
  endDate: null,
  commissariat: { name: 'Test Commissariat', slug: 'test-commissariat' },
  period: { label: '2025/2026' },
  hasManagedGallery: false,
  mediaAssets: null,
};

const asset = (over: Record<string, unknown> & { id: string }) => ({
  revisionId: null,
  status: 'PUBLIC',
  storageKey: `/uploads/program/program-1/${over.id}.webp`,
  originalFilename: `${over.id}.webp`,
  alt: '',
  sortOrder: 0,
  coverKey: null,
  createdAt: day('2026-01-01'),
  ...over,
});

/* -------------------------------------------------------------------------- */
/* 1. Perilaku warisan tidak berubah                                          */
/* -------------------------------------------------------------------------- */

// Lima belas foto warisan tetap terproyeksi seperti sebelumnya.
const legacy = projectPublicProgram({
  ...base,
  foto1: '/uploads/proker/a/foto1.webp',
  photos: Array.from({ length: 8 }, (_, index) => ({
    filePath: `/uploads/proker/a/child-${index + 1}.webp`,
  })),
});
assert.equal(legacy.gallery.length, 9, 'galeri warisan tetap gabungan foto1..foto6 + tabel foto');

// `programGallery` lama tetap bekerja apa adanya untuk pemanggil yang ada.
assert.deepEqual(
  programGallery(['/legacy-1.webp', null, '/legacy-2.webp', '/legacy-1.webp'], [
    { filePath: '/child-1.webp' },
  ]),
  ['/legacy-1.webp', '/legacy-2.webp', '/child-1.webp'],
  'programGallery tidak berubah',
);

// Baris warisan tanpa dokumentasi tetap sah dan tidak memerlukan unggahan.
const undated = projectPublicProgram({ ...base });
assert.deepEqual(undated.gallery, []);
assert.equal(undated.cover, null, 'program tanpa gambar berarti tanpa cover');
assert.deepEqual(undated.documentation, []);

/* -------------------------------------------------------------------------- */
/* 2. Cover warisan = gambar efektif pertama yang sudah ditampilkan           */
/* -------------------------------------------------------------------------- */

const legacyWithPhotos = projectPublicProgram({
  ...base,
  foto1: null,
  foto2: '/uploads/proker/a/second.webp',
  photos: [{ filePath: '/uploads/proker/a/child.webp' }],
});
assert.equal(
  legacyWithPhotos.cover,
  '/uploads/proker/a/second.webp',
  'cover derivasi memakai gambar efektif pertama, bukan menebak gambar lain',
);
assert.equal(legacyWithPhotos.documentation[0].isCover, true);
assert.equal(
  legacyWithPhotos.documentation.filter((item) => item.isCover).length,
  1,
  'tepat satu cover',
);
assert.ok(
  legacyWithPhotos.gallery.includes(legacyWithPhotos.cover as string),
  'cover tetap anggota galeri pada derivasi warisan',
);

/* -------------------------------------------------------------------------- */
/* 3. Cover terpilih menang di kartu daftar DAN tetap di galeri detail        */
/* -------------------------------------------------------------------------- */

const chosen = projectPublicProgram({
  ...base,
  hasManagedGallery: true,
  foto1: '/uploads/proker/a/old.webp',
  photos: [{ filePath: '/uploads/proker/a/old-child.webp' }],
  mediaAssets: [
    asset({ id: 'first', sortOrder: 0 }),
    asset({ id: 'second', sortOrder: 1, coverKey: programMediaCoverKey('program-1', null) }),
    asset({ id: 'third', sortOrder: 2 }),
  ],
});

// Kartu daftar memakai `cover`, bukan `gallery[0]`.
assert.equal(chosen.cover, '/uploads/program/program-1/second.webp');
assert.notEqual(chosen.cover, chosen.gallery[0], 'cover bukan sekadar gambar pertama');

// Galeri detail tetap berisi cover beserta gambar lain sesuai urutan.
assert.deepEqual(chosen.gallery, [
  '/uploads/program/program-1/first.webp',
  '/uploads/program/program-1/second.webp',
  '/uploads/program/program-1/third.webp',
]);
assert.deepEqual(
  chosen.documentation.map((item) => item.src),
  chosen.gallery,
  'dokumentasi mengikuti urutan galeri',
);
assert.deepEqual(
  chosen.documentation.map((item) => item.isCover),
  [false, true, false],
  'penanda cover menempel pada anggota yang dipilih',
);
assert.ok(
  chosen.gallery.includes(chosen.cover as string),
  'cover TIDAK PERNAH menjadi gambar ketujuh di luar galeri',
);

// Setelah operator mengelola galeri, foto warisan tidak lagi ikut serta.
assert.ok(
  !chosen.gallery.some((src) => src.includes('/uploads/proker/')),
  'galeri kelolaan otoritatif atas foto warisan',
);

/* -------------------------------------------------------------------------- */
/* 4. Paritas list/detail/preview memakai proyeksi yang sama                  */
/* -------------------------------------------------------------------------- */

/*
 * `programDocumentation` adalah fungsi yang dipanggil `projectPublicProgram`,
 * daftar CMS, dan pengelola CMS. Menegaskan kesetaraannya di sini berarti
 * pratinjau tidak dapat menyimpang dari halaman publik tanpa membuat tes ini
 * gagal.
 */
const fromHelper = programDocumentation({
  id: 'program-1',
  namaProker: 'Program contoh',
  foto1: null,
  foto2: null,
  foto3: null,
  foto4: null,
  foto5: null,
  foto6: null,
  photos: [],
  hasManagedGallery: true,
  mediaAssets: [
    asset({ id: 'first', sortOrder: 0 }),
    asset({ id: 'second', sortOrder: 1, coverKey: programMediaCoverKey('program-1', null) }),
    asset({ id: 'third', sortOrder: 2 }),
  ],
});
assert.deepEqual(fromHelper.gallery, chosen.gallery, 'proyeksi galeri identik di seluruh permukaan');
assert.equal(fromHelper.cover, chosen.cover, 'cover identik di seluruh permukaan');
assert.deepEqual(fromHelper.documentation, chosen.documentation);

/* -------------------------------------------------------------------------- */
/* 5. Staging tidak bocor ke permukaan publik                                 */
/* -------------------------------------------------------------------------- */

const stagedProjection = projectPublicProgram({
  ...base,
  hasManagedGallery: true,
  mediaAssets: [
    asset({ id: 'staged', status: 'STAGED', sortOrder: 0, coverKey: programMediaCoverKey('program-1', null) }),
    asset({ id: 'live', status: 'PUBLIC', sortOrder: 1 }),
  ],
});
assert.deepEqual(
  stagedProjection.gallery,
  ['/uploads/program/program-1/live.webp'],
  'berkas draft tidak pernah muncul di proyeksi publik',
);
assert.equal(
  stagedProjection.cover,
  '/uploads/program/program-1/live.webp',
  'cover publik tidak menunjuk berkas yang ditahan',
);
assert.ok(
  !JSON.stringify(stagedProjection).includes('staged'),
  'tidak ada jejak berkas staging pada payload publik',
);

/* -------------------------------------------------------------------------- */
/* 6. Pemfilteran & pengurutan daftar tetap konsisten                         */
/* -------------------------------------------------------------------------- */

assert.deepEqual(publicProgramWhere(), {
  publicationStatus: 'PUBLISHED',
  executionStatus: { not: 'CANCELLED' },
  status: { not: { contains: 'cancel' } },
});

// Pengurutan "dokumentasi lebih dulu" menghormati galeri KELOLAAN, bukan hanya
// kolom warisan: program yang dokumentasinya dikelola tetap terurut sebagai
// berdokumentasi.
const managedOnly = {
  foto1: null,
  foto2: null,
  foto3: null,
  foto4: null,
  foto5: null,
  foto6: null,
  photos: [],
  hasManagedGallery: true,
  mediaAssets: [asset({ id: 'only', sortOrder: 0 })],
};
const bare = {
  foto1: null,
  foto2: null,
  foto3: null,
  foto4: null,
  foto5: null,
  foto6: null,
  photos: [],
  hasManagedGallery: false,
  mediaAssets: null,
};
assert.deepEqual(
  orderProgramsDocumentationFirst([bare, managedOnly]).map((program) =>
    program.hasManagedGallery ? 'managed' : 'bare',
  ),
  ['managed', 'bare'],
  'program berdokumentasi (termasuk galeri kelolaan) tetap diurut lebih dulu',
);

/*
 * `hasProgramDocumentation` dan pengurutan harus memakai DEFINISI yang sama.
 * Sebelum diperbaiki, fungsi itu hanya melihat kolom warisan, sehingga program
 * yang dokumentasinya baru diunggah lewat CMS dilaporkan "tanpa dokumentasi"
 * walaupun covernya sudah dipilih operator.
 */
assert.equal(
  hasProgramDocumentation(managedOnly),
  true,
  'galeri kelolaan dihitung sebagai dokumentasi',
);
assert.equal(hasProgramDocumentation(bare), false, 'tanpa galeri tetap tanpa dokumentasi');
assert.equal(
  hasProgramDocumentation({ ...bare, mediaAssets: [] }),
  false,
  'galeri kelolaan yang kosong berarti tanpa dokumentasi, bukan dokumentasi kosong',
);
assert.equal(
  hasProgramDocumentation({
    foto1: '/uploads/proker/a/foto1.webp',
    foto2: null,
    foto3: null,
    foto4: null,
    foto5: null,
    foto6: null,
    photos: [],
  }),
  true,
  'pemanggil lama yang hanya mengirim kolom warisan tetap mendapat jawaban lama',
);

console.log('t10-public-media-parity: semua assertion lulus');
