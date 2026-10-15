"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const strict_1 = __importDefault(require("node:assert/strict"));
const public_program_1 = require("../domain/public-program");
const program_media_1 = require("../domain/program-media");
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
const day = (value) => new Date(`${value}T00:00:00.000Z`);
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
    photos: [],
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
const asset = (over) => ({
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
const legacy = (0, public_program_1.projectPublicProgram)({
    ...base,
    foto1: '/uploads/proker/a/foto1.webp',
    photos: Array.from({ length: 8 }, (_, index) => ({
        filePath: `/uploads/proker/a/child-${index + 1}.webp`,
    })),
});
strict_1.default.equal(legacy.gallery.length, 9, 'galeri warisan tetap gabungan foto1..foto6 + tabel foto');
// `programGallery` lama tetap bekerja apa adanya untuk pemanggil yang ada.
strict_1.default.deepEqual((0, public_program_1.programGallery)(['/legacy-1.webp', null, '/legacy-2.webp', '/legacy-1.webp'], [
    { filePath: '/child-1.webp' },
]), ['/legacy-1.webp', '/legacy-2.webp', '/child-1.webp'], 'programGallery tidak berubah');
// Baris warisan tanpa dokumentasi tetap sah dan tidak memerlukan unggahan.
const undated = (0, public_program_1.projectPublicProgram)({ ...base });
strict_1.default.deepEqual(undated.gallery, []);
strict_1.default.equal(undated.cover, null, 'program tanpa gambar berarti tanpa cover');
strict_1.default.deepEqual(undated.documentation, []);
/* -------------------------------------------------------------------------- */
/* 2. Cover warisan = gambar efektif pertama yang sudah ditampilkan           */
/* -------------------------------------------------------------------------- */
const legacyWithPhotos = (0, public_program_1.projectPublicProgram)({
    ...base,
    foto1: null,
    foto2: '/uploads/proker/a/second.webp',
    photos: [{ filePath: '/uploads/proker/a/child.webp' }],
});
strict_1.default.equal(legacyWithPhotos.cover, '/uploads/proker/a/second.webp', 'cover derivasi memakai gambar efektif pertama, bukan menebak gambar lain');
strict_1.default.equal(legacyWithPhotos.documentation[0].isCover, true);
strict_1.default.equal(legacyWithPhotos.documentation.filter((item) => item.isCover).length, 1, 'tepat satu cover');
strict_1.default.ok(legacyWithPhotos.gallery.includes(legacyWithPhotos.cover), 'cover tetap anggota galeri pada derivasi warisan');
/* -------------------------------------------------------------------------- */
/* 3. Cover terpilih menang di kartu daftar DAN tetap di galeri detail        */
/* -------------------------------------------------------------------------- */
const chosen = (0, public_program_1.projectPublicProgram)({
    ...base,
    hasManagedGallery: true,
    foto1: '/uploads/proker/a/old.webp',
    photos: [{ filePath: '/uploads/proker/a/old-child.webp' }],
    mediaAssets: [
        asset({ id: 'first', sortOrder: 0 }),
        asset({ id: 'second', sortOrder: 1, coverKey: (0, program_media_1.programMediaCoverKey)('program-1', null) }),
        asset({ id: 'third', sortOrder: 2 }),
    ],
});
// Kartu daftar memakai `cover`, bukan `gallery[0]`.
strict_1.default.equal(chosen.cover, '/uploads/program/program-1/second.webp');
strict_1.default.notEqual(chosen.cover, chosen.gallery[0], 'cover bukan sekadar gambar pertama');
// Galeri detail tetap berisi cover beserta gambar lain sesuai urutan.
strict_1.default.deepEqual(chosen.gallery, [
    '/uploads/program/program-1/first.webp',
    '/uploads/program/program-1/second.webp',
    '/uploads/program/program-1/third.webp',
]);
strict_1.default.deepEqual(chosen.documentation.map((item) => item.src), chosen.gallery, 'dokumentasi mengikuti urutan galeri');
strict_1.default.deepEqual(chosen.documentation.map((item) => item.isCover), [false, true, false], 'penanda cover menempel pada anggota yang dipilih');
strict_1.default.ok(chosen.gallery.includes(chosen.cover), 'cover TIDAK PERNAH menjadi gambar ketujuh di luar galeri');
// Setelah operator mengelola galeri, foto warisan tidak lagi ikut serta.
strict_1.default.ok(!chosen.gallery.some((src) => src.includes('/uploads/proker/')), 'galeri kelolaan otoritatif atas foto warisan');
/* -------------------------------------------------------------------------- */
/* 4. Paritas list/detail/preview memakai proyeksi yang sama                  */
/* -------------------------------------------------------------------------- */
/*
 * `programDocumentation` adalah fungsi yang dipanggil `projectPublicProgram`,
 * daftar CMS, dan pengelola CMS. Menegaskan kesetaraannya di sini berarti
 * pratinjau tidak dapat menyimpang dari halaman publik tanpa membuat tes ini
 * gagal.
 */
const fromHelper = (0, public_program_1.programDocumentation)({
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
        asset({ id: 'second', sortOrder: 1, coverKey: (0, program_media_1.programMediaCoverKey)('program-1', null) }),
        asset({ id: 'third', sortOrder: 2 }),
    ],
});
strict_1.default.deepEqual(fromHelper.gallery, chosen.gallery, 'proyeksi galeri identik di seluruh permukaan');
strict_1.default.equal(fromHelper.cover, chosen.cover, 'cover identik di seluruh permukaan');
strict_1.default.deepEqual(fromHelper.documentation, chosen.documentation);
/* -------------------------------------------------------------------------- */
/* 5. Staging tidak bocor ke permukaan publik                                 */
/* -------------------------------------------------------------------------- */
const stagedProjection = (0, public_program_1.projectPublicProgram)({
    ...base,
    hasManagedGallery: true,
    mediaAssets: [
        asset({ id: 'staged', status: 'STAGED', sortOrder: 0, coverKey: (0, program_media_1.programMediaCoverKey)('program-1', null) }),
        asset({ id: 'live', status: 'PUBLIC', sortOrder: 1 }),
    ],
});
strict_1.default.deepEqual(stagedProjection.gallery, ['/uploads/program/program-1/live.webp'], 'berkas draft tidak pernah muncul di proyeksi publik');
strict_1.default.equal(stagedProjection.cover, '/uploads/program/program-1/live.webp', 'cover publik tidak menunjuk berkas yang ditahan');
strict_1.default.ok(!JSON.stringify(stagedProjection).includes('staged'), 'tidak ada jejak berkas staging pada payload publik');
/* -------------------------------------------------------------------------- */
/* 6. Pemfilteran & pengurutan daftar tetap konsisten                         */
/* -------------------------------------------------------------------------- */
strict_1.default.deepEqual((0, public_program_1.publicProgramWhere)(), {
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
strict_1.default.deepEqual((0, public_program_1.orderProgramsDocumentationFirst)([bare, managedOnly]).map((program) => program.hasManagedGallery ? 'managed' : 'bare'), ['managed', 'bare'], 'program berdokumentasi (termasuk galeri kelolaan) tetap diurut lebih dulu');
/*
 * `hasProgramDocumentation` dan pengurutan harus memakai DEFINISI yang sama.
 * Sebelum diperbaiki, fungsi itu hanya melihat kolom warisan, sehingga program
 * yang dokumentasinya baru diunggah lewat CMS dilaporkan "tanpa dokumentasi"
 * walaupun covernya sudah dipilih operator.
 */
strict_1.default.equal((0, public_program_1.hasProgramDocumentation)(managedOnly), true, 'galeri kelolaan dihitung sebagai dokumentasi');
strict_1.default.equal((0, public_program_1.hasProgramDocumentation)(bare), false, 'tanpa galeri tetap tanpa dokumentasi');
strict_1.default.equal((0, public_program_1.hasProgramDocumentation)({ ...bare, mediaAssets: [] }), false, 'galeri kelolaan yang kosong berarti tanpa dokumentasi, bukan dokumentasi kosong');
strict_1.default.equal((0, public_program_1.hasProgramDocumentation)({
    foto1: '/uploads/proker/a/foto1.webp',
    foto2: null,
    foto3: null,
    foto4: null,
    foto5: null,
    foto6: null,
    photos: [],
}), true, 'pemanggil lama yang hanya mengirim kolom warisan tetap mendapat jawaban lama');
console.log('t10-public-media-parity: semua assertion lulus');
