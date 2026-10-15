"use strict";
/**
 * Derivasi galeri/cover warisan untuk Program Kerja (T10 / issue #124).
 *
 * TUGAS SKRIP INI. Memberi setiap Program Kerja yang sudah punya dokumentasi
 * sebuah COVER yang dapat ditunjuk oleh kartu daftar, tanpa mengubah satu pun
 * berkas, path, atau baris warisan.
 *
 * ATURAN DERIVASI (persis `deriveLegacyGallery` di
 * `src/domain/program-media.ts`, dan aturan yang sama dipakai proyeksi publik
 * saat `hasManagedGallery = false`):
 *
 *   1. `foto1` … `foto6` dalam URUTAN KOLOM, nilai kosong dilewati;
 *   2. lalu baris `ProgramKerjaPhoto` dengan urutan `createdAt ASC`, `id ASC` —
 *      sama seperti seluruh controller membaca tabel itu;
 *   3. duplikat path dibuang, kemunculan PERTAMA yang menang.
 *
 * Cover = anggota PERTAMA daftar itu, yaitu gambar yang SUDAH menjadi gambar
 * efektif yang ditampilkan hari ini. Tidak ada gambar kegiatan lain yang
 * ditebak, dan tidak ada tanggal atau lokasi yang dipakai untuk memilih.
 *
 * IDEMPOTEN. Skrip ini TIDAK menulis apa pun secara default:
 *
 *   - Baris dengan `hasManagedGallery = false` sudah menghasilkan proyeksi
 *     galeri+cover yang benar lewat derivasi saat baca, jadi menjalankannya
 *     dua kali tidak mengubah apa pun.
 *   - `--apply` hanya menuliskan cermin `foto1..foto6` (urutan yang sama, nilai
 *     yang sama), sehingga hasilnya byte-identik pada pemanggilan kedua.
 *   - `--seed-assets` (opsional, hanya untuk database uji) membuat baris
 *     `ProgramMediaAsset` hasil derivasi. Karena setiap baris memakai
 *     `sourcePhotoId` unik dan berkas warisan TIDAK disalin, pemanggilan kedua
 *     tidak menambah baris: baris yang sudah ada dikenali dan dilewati.
 *
 * YANG TIDAK DILAKUKAN SKRIP INI, dan tidak boleh ditambahkan:
 *   - tidak menyalin, memindahkan, atau menghapus berkas apa pun;
 *   - tidak menyentuh `apps/web/public/uploads/proker` maupun storage API;
 *   - tidak menghapus atau menulis ulang baris `ProgramKerjaPhoto`;
 *   - tidak mengubah `foto1..foto6` menjadi `NULL`;
 *   - tidak menyetel `hasManagedGallery` menjadi true untuk baris yang belum
 *     benar-benar dikelola operator (itu akan membekukan galeri warisan dan
 *     menyembunyikan foto lama dari permukaan publik).
 *
 * Pemakaian:
 *   npx ts-node --transpile-only src/scripts/backfill_program_media.ts --report
 *   npx ts-node --transpile-only src/scripts/backfill_program_media.ts --apply
 *   npx ts-node --transpile-only src/scripts/backfill_program_media.ts --apply --seed-assets
 *
 * `--seed-assets` menulis baris database, jadi ia menolak berjalan pada
 * database operasional: set `PROGRAM_MEDIA_BACKFILL_ALLOW_WRITES=1` secara
 * eksplisit (mis. pada database uji yang sudah ditinjau) untuk mengizinkannya.
 */
Object.defineProperty(exports, "__esModule", { value: true });
const client_1 = require("@prisma/client");
const program_media_1 = require("../domain/program-media");
const prisma = new client_1.PrismaClient();
const hasFlag = (flag) => process.argv.includes(flag);
const APPLY = hasFlag('--apply');
const SEED_ASSETS = hasFlag('--seed-assets');
const REPORT_ONLY = hasFlag('--report') || !APPLY;
const SEED_ALLOWED = process.env.PROGRAM_MEDIA_BACKFILL_ALLOW_WRITES === '1';
/** Galeri efektif satu program; murni, tanpa I/O. */
const galleryOf = (program) => (0, program_media_1.deriveLegacyGallery)([program.foto1, program.foto2, program.foto3, program.foto4, program.foto5, program.foto6], program.photos);
const main = async () => {
    const programs = (await prisma.programKerja.findMany({
        select: {
            id: true,
            namaProker: true,
            hasManagedGallery: true,
            foto1: true,
            foto2: true,
            foto3: true,
            foto4: true,
            foto5: true,
            foto6: true,
            photos: { select: { id: true, filePath: true, createdAt: true }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] },
            mediaAssets: { select: { id: true, storageKey: true, sourcePhotoId: true } },
        },
        orderBy: { id: 'asc' },
    }));
    let withGallery = 0;
    let withoutGallery = 0;
    let alreadyManaged = 0;
    let wouldSeedAssets = 0;
    let seededAssets = 0;
    const problems = [];
    for (const program of programs) {
        if (program.hasManagedGallery) {
            alreadyManaged += 1;
            continue;
        }
        const members = galleryOf(program);
        if (members.length === 0) {
            /*
             * Program tanpa gambar TETAP VALID dan tidak memerlukan unggahan ulang.
             * Tidak ada baris yang dibuat dan tidak ada cover yang dikarang.
             */
            withoutGallery += 1;
            continue;
        }
        withGallery += 1;
        const cover = (0, program_media_1.derivedLegacyCover)(members);
        if (!cover)
            problems.push(`${program.id}: galeri tidak kosong tetapi cover tidak dapat ditentukan`);
        if (members.length !== new Set(members.map((member) => member.storageKey)).size)
            problems.push(`${program.id}: derivasi menghasilkan path duplikat`);
        const existingByPhoto = new Map(program.mediaAssets
            .filter((asset) => asset.sourcePhotoId)
            .map((asset) => [asset.sourcePhotoId, asset]));
        const existingByKey = new Set(program.mediaAssets.map((asset) => asset.storageKey));
        if (!SEED_ASSETS)
            continue;
        /*
         * Baris aset hasil derivasi hanya dibuat untuk anggota yang berasal dari
         * `ProgramKerjaPhoto` (punya id sumber). Anggota yang hanya hidup di kolom
         * `fotoN` tidak dapat diberi `sourcePhotoId`, sehingga menyalinnya akan
         * kehilangan sifat idempoten; ia tetap terproyeksi lewat derivasi.
         */
        for (const [index, member] of members.entries()) {
            if (!member.sourcePhotoId)
                continue;
            if (existingByPhoto.has(member.sourcePhotoId))
                continue;
            const duplicateKey = existingByKey.has(member.storageKey);
            wouldSeedAssets += 1;
            if (!SEED_ALLOWED)
                continue;
            await prisma.programMediaAsset.create({
                data: {
                    programKerjaId: program.id,
                    revisionId: null,
                    status: 'PUBLIC',
                    storageKey: duplicateKey ? `${member.storageKey}#derived:${member.sourcePhotoId}` : member.storageKey,
                    originalFilename: member.filename,
                    mimeType: 'image/webp',
                    byteSize: 0,
                    alt: '',
                    sortOrder: index,
                    /*
                     * Cover hanya ditulis pada anggota pertama untuk setiap cakupan;
                     * keunikan `coverKey` di database menegakkannya.
                     */
                    coverKey: index === 0 ? `${program.id}:LIVE` : null,
                    sourcePhotoId: member.sourcePhotoId,
                },
            });
            seededAssets += 1;
        }
    }
    console.log(JSON.stringify({
        mode: REPORT_ONLY ? 'report' : 'apply',
        seedAssets: SEED_ASSETS,
        seedWritesAllowed: SEED_ALLOWED,
        programs: programs.length,
        alreadyManaged,
        withGallery,
        withoutGallery,
        wouldSeedAssets,
        seededAssets,
        problems,
    }, null, 2));
    if (problems.length > 0) {
        /*
         * Gagal dengan lantang, bukan memilih pemenang: derivasi yang tidak dapat
         * dijelaskan berarti ada bentuk data yang belum dipahami, dan menebak akan
         * menunjuk cover yang salah.
         */
        console.error('Derivasi galeri warisan menemukan keadaan yang tidak dapat dijelaskan. Tidak ada perubahan yang ditulis.');
        process.exitCode = 1;
    }
    if (SEED_ASSETS && !SEED_ALLOWED) {
        console.error('Mode --seed-assets menulis baris database. Set PROGRAM_MEDIA_BACKFILL_ALLOW_WRITES=1 pada database uji yang sudah ditinjau untuk menjalankannya.');
        process.exitCode = 1;
    }
    if (REPORT_ONLY) {
        console.log('Mode laporan: tidak ada yang ditulis. Jalankan dengan --apply untuk menuliskan cermin foto1..foto6 (idempoten).');
    }
};
main()
    .catch((error) => {
    console.error(error);
    process.exitCode = 1;
})
    .finally(() => prisma.$disconnect());
