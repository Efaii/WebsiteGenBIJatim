'use strict';

/**
 * Skenario 06 — penerbitan mempromosikan dokumentasi ke permukaan publik
 * (T05 / issue #135, D13).
 *
 * Alur operator yang direproduksi:
 *   draft → unggah enam gambar → pilih cover → ajukan → terbitkan.
 *
 * Yang diperiksa di seam HTTP + DB nyata:
 *   1. setelah terbit, proyeksi PUBLIK benar-benar memuat enam gambar
 *      (sebelum perbaikan: tersimpan `STAGED`, proyeksi publik kosong);
 *   2. cover yang dipilih tetap menjadi cover pada proyeksi itu;
 *   3. cermin `foto1..foto6` TIDAK PERNAH berisi kunci staging;
 *   4. berkas yang dipromosikan benar-benar ada di storage publik dan dapat
 *      dimuat lewat HTTP publik.
 */

const fs = require('node:fs/promises');
const fsSync = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const sharp = require('sharp');
const { FIXTURE_PASSWORD } = require('../clone.cjs');
const { defaultCloneUrl } = require('../guard.cjs');

const API_ROOT = path.resolve(__dirname, '..', '..', '..');

const ADMIN_USERNAME = 'tb-admin';
const PROGRAM_TITLE = 'TB Proker Promosi Media T05';
const JPEG_MIME = 'image/jpeg';

/* -------------------------------------------------------------------------- */
/* Penolong injeksi kegagalan + pengamatan storage nyata                       */
/* -------------------------------------------------------------------------- */

/** Root storage yang benar-benar dipakai API run ini. */
function storageRoots(api) {
  const runDir = path.dirname(api.logFile);
  return {
    runDir,
    publicRoot: path.join(runDir, 'storage', 'public'),
    privateRoot: path.join(runDir, 'storage', 'private'),
  };
}

async function listFilesRecursive(root) {
  const found = [];
  const walk = async (dir) => {
    let entries;
    try {
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) await walk(full);
      else if (entry.isFile()) found.push(full);
    }
  };
  await walk(root);
  return found;
}

/** CLI Prisma sebagai skrip JS; sama seperti `clone.cjs` (tanpa shell). */
function resolvePrismaCli() {
  const pkgPath = require.resolve('prisma/package.json', { paths: [API_ROOT] });
  const pkg = require(pkgPath);
  const bin = typeof pkg.bin === 'string' ? pkg.bin : pkg.bin.prisma;
  return path.resolve(path.dirname(pkgPath), bin);
}

/**
 * Menjalankan DDL injektor lewat `prisma db execute`.
 *
 * `$executeRawUnsafe` TIDAK dapat membuat trigger (protokol prepared statement
 * menolak `CREATE TRIGGER`, kode 1295), sedangkan `db execute` mengirim berkas
 * apa adanya. Itulah satu-satunya jalur yang dipakai skenario ini untuk
 * menyuntikkan kegagalan pada transaksi NYATA milik endpoint.
 */
function runSqlFile(runDir, sql) {
  const file = path.join(runDir, 'injector.sql');
  fsSync.writeFileSync(file, sql.replace(/\r\n/g, '\n'), 'utf8');
  const result = spawnSync(
    process.execPath,
    [
      resolvePrismaCli(),
      'db',
      'execute',
      '--file',
      file,
      '--schema',
      path.join(API_ROOT, 'prisma', 'schema.prisma'),
    ],
    { cwd: API_ROOT, env: { ...process.env, DATABASE_URL: defaultCloneUrl() }, encoding: 'utf8' },
  );
  if (result.status !== 0)
    throw new Error(`injektor SQL gagal (status ${result.status}): ${result.stderr || result.stdout}`);
}

const ABORT_TRIGGER = 'tb_t05_publish_audit_abort';

/**
 * Gagalkan commit penerbitan TEPAT pada penulisan audit SETELAH helper promosi.
 *
 * Dua aksi dicakup sekaligus karena keduanya adalah jalur penerbitan berbeda
 * dengan titik kegagalan yang sama: penerbitan Program Kerja langsung
 * (`PUBLISHED`) dan penerbitan REVISI (`PROGRAM_REVISION_PUBLISHED`).
 */
const installAuditAbortTrigger = (runDir) =>
  runSqlFile(
    runDir,
    `DROP TRIGGER IF EXISTS ${ABORT_TRIGGER};\n` +
      `CREATE TRIGGER ${ABORT_TRIGGER} BEFORE INSERT ON auditevent FOR EACH ROW\n` +
      `BEGIN\n` +
      `  IF NEW.action IN ('PUBLISHED', 'PROGRAM_REVISION_PUBLISHED') THEN\n` +
      `    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'tb t05 audit abort';\n` +
      `  END IF;\n` +
      `END;\n`,
  );

const dropAuditAbortTrigger = (runDir) =>
  runSqlFile(runDir, `DROP TRIGGER IF EXISTS ${ABORT_TRIGGER};\n`);

async function jpegBuffer(seed) {
  return sharp({
    create: {
      width: 16,
      height: 16,
      channels: 3,
      background: { r: 20 * seed, g: 200 - 15 * seed, b: 90 },
    },
  })
    .jpeg()
    .toBuffer();
}

/** Program + enam unggahan + galeri lengkap; dipakai beberapa probe. */
async function seedProgramWithGallery({ client, prisma, scope, title, divisionId }) {
  await prisma.programKerja.deleteMany({ where: { periodId: scope.period.id, namaProker: title } });
  const created = await client.post('/api/v1/programs', {
    body: {
      commissariatId: scope.commissariat.id,
      periodId: scope.period.id,
      divisionId,
      title,
      description: 'Program testbench T05 untuk pemeriksaan atomisitas promosi.',
      format: 'Offline',
      kpiTukTarget: '<p>Enam gambar terdokumentasi</p>',
      scheduleMode: 'TEXT',
      dateLabel: 'Setiap hari Senin',
    },
  });
  if (created.status !== 200 && created.status !== 201)
    throw new Error(`seed ${title}: buat program dapat ${created.status}: ${JSON.stringify(created.body)}`);
  const programId = created.body.data?.id ?? created.body.data?.program?.id;
  const uploadIds = [];
  for (let seed = 1; seed <= 6; seed += 1) {
    const form = new FormData();
    form.append('file', new Blob([await jpegBuffer(seed)], { type: JPEG_MIME }), `tb-t05-${seed}.jpg`);
    const response = await client.post(`/api/v1/programs/${programId}/media`, { body: form });
    if (response.status !== 200)
      throw new Error(`seed ${title}: unggahan ${seed} dapat ${response.status}: ${JSON.stringify(response.body)}`);
    uploadIds.push(response.body.data?.uploadedId);
  }
  const saved = await client.patch(`/api/v1/programs/${programId}/media`, {
    body: { order: uploadIds, cover: uploadIds[2], complete: true },
  });
  if (saved.status !== 200)
    throw new Error(`seed ${title}: simpan galeri dapat ${saved.status}: ${JSON.stringify(saved.body)}`);
  return { programId, uploadIds };
}

module.exports = {
  name: '06-promosi-media-publikasi',
  async run({ api, client, prisma, record, assert, log }) {
    const commissariat = await prisma.commissariat.findFirst({ where: { slug: 'tb-alfa' } });
    const periods = await prisma.period.findMany({
      where: { commissariatId: commissariat.id },
      orderBy: { label: 'asc' },
    });
    const period = periods[periods.length - 1];
    const divisions = await prisma.division.findMany({
      where: { periodId: period.id },
      orderBy: { name: 'asc' },
    });

    const login = await client.post('/api/v1/auth/login', {
      body: { username: ADMIN_USERNAME, password: FIXTURE_PASSWORD },
    });
    assert(login.status === 200, `login Admin global harus 200, dapat ${login.status}`);

    await prisma.programKerja.deleteMany({
      where: { periodId: period.id, namaProker: PROGRAM_TITLE },
    });

    const created = await client.post('/api/v1/programs', {
      body: {
        commissariatId: commissariat.id,
        periodId: period.id,
        divisionId: divisions[0].id,
        title: PROGRAM_TITLE,
        description: 'Program testbench untuk promosi dokumentasi ke permukaan publik.',
        format: 'Offline',
        kpiTukTarget: '<p>Enam gambar terdokumentasi</p>',
        scheduleMode: 'TEXT',
        dateLabel: 'Setiap hari Senin',
      },
    });
    assert(
      created.status === 200 || created.status === 201,
      `buat Program kerja harus 200/201, dapat ${created.status}: ${JSON.stringify(created.body)}`,
    );
    const programId = created.body.data?.id ?? created.body.data?.program?.id;
    assert(programId, `respons pembuatan harus memuat id program: ${JSON.stringify(created.body)}`);

    const uploadIds = [];
    for (let seed = 1; seed <= 6; seed += 1) {
      const form = new FormData();
      form.append(
        'file',
        new Blob([await jpegBuffer(seed)], { type: JPEG_MIME }),
        `tb-promosi-${seed}.jpg`,
      );
      const response = await client.post(`/api/v1/programs/${programId}/media`, { body: form });
      assert(
        response.status === 200,
        `unggahan ke-${seed} harus 200, dapat ${response.status}: ${JSON.stringify(response.body)}`,
      );
      uploadIds.push(response.body.data?.uploadedId);
    }
    record('enam unggahan draft', { uploadIds });

    /*
     * Cover dipilih eksplisit (gambar ketiga) supaya "cover terpilih yang benar"
     * benar-benar diuji, bukan kebetulan anggota pertama.
     */
    const chosenCoverId = uploadIds[2];
    const gallerySaved = await client.patch(`/api/v1/programs/${programId}/media`, {
      body: { order: uploadIds, cover: chosenCoverId, complete: true },
    });
    assert(
      gallerySaved.status === 200,
      `simpan urutan+cover harus 200, dapat ${gallerySaved.status}: ${JSON.stringify(gallerySaved.body)}`,
    );
    record('cover terpilih', { chosenCoverId, statuses: gallerySaved.body.data?.images?.map((i) => i.staged) });

    const stagedRows = await prisma.programMediaAsset.count({
      where: { programKerjaId: programId, revisionId: null, status: 'STAGED' },
    });
    assert(stagedRows === 6, `enam baris harus STAGED sebelum terbit, dapat ${stagedRows}`);

    const submitted = await client.post(`/api/v1/programs/${programId}/transition`, {
      body: { status: 'SUBMITTED' },
    });
    assert(
      submitted.status === 200,
      `pengajuan harus 200, dapat ${submitted.status}: ${JSON.stringify(submitted.body)}`,
    );

    const published = await client.post(`/api/v1/programs/${programId}/publish`, { body: {} });
    record('penerbitan', { status: published.status, body: published.body });
    assert(
      published.status === 200,
      `penerbitan harus 200, dapat ${published.status}: ${JSON.stringify(published.body)}`,
    );

    /*
     * (1) + (2) Proyeksi PUBLIK. Endpoint publik diakses TANPA cookie sesi —
     * permukaan publik tidak boleh bergantung pada sesi CMS.
     */
    const publicDetail = await client.get(`/api/commissariats/proker/${programId}`, {
      headers: { cookie: '' },
    });
    assert(
      publicDetail.status === 200,
      `detail publik harus 200, dapat ${publicDetail.status}: ${JSON.stringify(publicDetail.body)}`,
    );
    const gallery = publicDetail.body.gallery ?? [];
    const cover = publicDetail.body.cover ?? null;
    record('proyeksi publik setelah terbit', {
      jumlahGambar: gallery.length,
      cover,
      coverTerpilih: chosenCoverId,
      gallery,
    });

    /*
     * DISKRIMINATOR D13. Tanpa promosi, baris tetap `STAGED`; proyeksi publik
     * jatuh ke derivasi warisan dan memakai cermin `foto1..foto6` yang berisi
     * KUNCI STAGING (`program/...`) — bukan URL yang dilayani permukaan publik.
     * Karena itu yang diperiksa bukan sekadar jumlahnya, melainkan bahwa setiap
     * entri benar-benar dapat dimuat di origin publik.
     */
    assert(
      gallery.length === 6,
      `galeri publik harus memuat 6 gambar setelah terbit, dapat ${gallery.length}`,
    );
    assert(
      gallery.every((entry) => typeof entry === 'string' && entry.startsWith('/uploads/program/')),
      `setiap gambar publik harus menunjuk storage publik, dapat ${JSON.stringify(gallery)} (kunci staging tidak dilayani permukaan publik)`,
    );
    assert(
      typeof cover === 'string' && cover.startsWith('/uploads/program/'),
      `cover publik harus menunjuk storage publik, dapat ${cover}`,
    );

    /*
     * (3) Cermin warisan tidak pernah menyimpan kunci staging.
     */
    const program = await prisma.programKerja.findUnique({ where: { id: programId } });
    const mirror = [program.foto1, program.foto2, program.foto3, program.foto4, program.foto5, program.foto6];
    record('cermin foto1..foto6', { mirror, hasManagedGallery: program.hasManagedGallery });
    assert(
      mirror.every((value) => value === null || typeof value === 'string'),
      `cermin harus berisi string/null`,
    );
    assert(
      mirror.filter((value) => value !== null).every((value) => value.startsWith('/uploads/program/')),
      `cermin tidak boleh berisi kunci staging: ${JSON.stringify(mirror)}`,
    );
    assert(
      mirror.filter(Boolean).length === 6,
      `cermin harus memuat enam kunci publik, dapat ${mirror.filter(Boolean).length}`,
    );
    assert(
      cover === mirror[2],
      `cover proyeksi publik harus sama dengan kunci publik gambar yang dipilih (diharapkan ${mirror[2]}, dapat ${cover})`,
    );

    /*
     * (4) Berkas yang dipromosikan benar-benar dapat dimuat lewat HTTP publik.
     */
    const servedCover = await client.get(cover, { headers: { cookie: '' } });
    record('GET cover publik', { url: cover, status: servedCover.status });
    assert(
      servedCover.status === 200,
      `cover publik harus benar-benar dapat dimuat tanpa sesi, dapat ${servedCover.status}`,
    );

    const remainingStaged = await prisma.programMediaAsset.count({
      where: { programKerjaId: programId, revisionId: null, status: { not: 'PUBLIC' } },
    });
    assert(remainingStaged === 0, `tidak boleh ada baris tersisa non-PUBLIC, dapat ${remainingStaged}`);

    log(`promosi: ${gallery.length} gambar publik, cover cocok, cermin + berkas publik terverifikasi`);

    /*
     * Kedua probe di bawah MENGGAGALKAN skenario ini (merah-capable). Keduanya
     * tetap dijalankan walau yang pertama gagal, supaya satu kali run
     * menghasilkan bukti lengkap tentang KEDUA cacat atomisitas — bukan berhenti
     * pada temuan pertama.
     */
    const probeFailures = [];

    /* ====================================================================== */
    /* PROBE A — sumber berkas hilang di tengah promosi                       */
    /* ====================================================================== */

    /*
     * DISKRIMINATOR "kegagalan di tengah tidak meninggalkan keadaan separuh"
     * (AC #135). Sumber staging satu anggota dihapus dari DISK setelah baris DB
     * dibuat — persis keadaan yang dapat terjadi bila berkas privat hilang.
     *
     * Perilaku yang DITUNTUT: penerbitan TIDAK boleh mengklaim sukses dengan
     * galeri separuh. Entah ia menolak (non-2xx) dan mempertahankan status
     * draft, atau ia sukses dengan galeri LENGKAP. Yang tidak boleh: 200 dengan
     * galeri publik berisi sebagian.
     */
    try {
      const sourceMissing = await seedProgramWithGallery({
        client,
        prisma,
        scope: { commissariat, period },
        title: 'TB Proker Promosi Media T05 Sumber Hilang',
        divisionId: divisions[0].id,
      });
      const missingRows = await prisma.programMediaAsset.findMany({
        where: { programKerjaId: sourceMissing.programId, revisionId: null },
        orderBy: { sortOrder: 'asc' },
      });
      assert(missingRows.length === 6, `seed probe A harus 6 baris, dapat ${missingRows.length}`);

      const submittedA = await client.post(`/api/v1/programs/${sourceMissing.programId}/transition`, {
        body: { status: 'SUBMITTED' },
      });
      assert(submittedA.status === 200, `probe A: pengajuan harus 200, dapat ${submittedA.status}`);

      const rootsA = storageRoots(api);
      const victim = missingRows[3];
      assert(
        victim.storageKey.startsWith('program/'),
        `probe A: sumber harus kunci staging privat, dapat ${victim.storageKey}`,
      );
      const victimAbsolute = path.join(rootsA.privateRoot, victim.storageKey.replace(/\//g, path.sep));
      await fs.unlink(victimAbsolute);

      const publishA = await client.post(`/api/v1/programs/${sourceMissing.programId}/publish`, { body: {} });
      const publicFilesA = (await listFilesRecursive(rootsA.publicRoot)).filter((file) =>
        file.includes(path.sep + sourceMissing.programId + path.sep),
      );
      const rowA = await prisma.programKerja.findUnique({ where: { id: sourceMissing.programId } });
      const mirrorA = [rowA.foto1, rowA.foto2, rowA.foto3, rowA.foto4, rowA.foto5, rowA.foto6].filter(Boolean);
      const publicRowsA = await prisma.programMediaAsset.count({
        where: { programKerjaId: sourceMissing.programId, revisionId: null, status: 'PUBLIC' },
      });
      record('PROBE A — sumber staging hilang saat promosi', {
        deletedSource: victim.storageKey,
        publishStatus: publishA.status,
        publishBody: publishA.body,
        programStatus: rowA.publicationStatus,
        publicRows: publicRowsA,
        mirrorCount: mirrorA.length,
        mirror: mirrorA,
        publicFileCount: publicFilesA.length,
        publicFiles: publicFilesA.map((file) => path.relative(rootsA.publicRoot, file)),
      });

      /*
       * Kegagalan di tengah tidak boleh menyisakan keadaan separuh: galeri
       * publik yang mengeklaim terbit, tetapi kehilangan satu gambar. Dua
       * invarian sekaligus: baris PUBLIC tidak boleh sebagian, DAN berkas
       * publik baru yang sudah terlanjur disalin harus dibersihkan.
       */
      if (publishA.status === 200 && publicRowsA > 0 && publicRowsA < 6)
        probeFailures.push(
          `PROBE A: penerbitan dengan satu sumber hilang menghasilkan keadaan SEPARUH ` +
            `(status ${publishA.status}, ${publicRowsA}/6 baris PUBLIC, mirror ${mirrorA.length}/6) — ` +
            `harusnya menolak atau mempromosikan lengkap`,
        );
      if (publicFilesA.length > 0 && publicRowsA !== publicFilesA.length)
        probeFailures.push(
          `PROBE A: ${publicFilesA.length} berkas publik untuk program ini, tetapi hanya ` +
            `${publicRowsA} baris menunjuknya — berkas yatim setelah promosi gagal di tengah`,
        );
    } catch (error) {
      probeFailures.push(`PROBE A tidak dapat dijalankan: ${error.message}`);
    }

    /* ====================================================================== */
    /* PROBE B — transaksi LUAR gagal SETELAH helper promosi mengembalikan    */
    /* ====================================================================== */

    /*
     * CACAT YANG DIBIDIK: `promoteProgramScopeMedia` menulis BERKAS publik di
     * dalam transaksi DB pemanggil, lalu `publishProgram` menulis `auditEvent`
     * SESUDAH helper itu mengembalikan nilai. Bila penulisan audit (atau commit)
     * gagal, transaksi DB di-rollback, TETAPI berkas publik yang sudah ditulis
     * tidak pernah dibersihkan: `catch` internal helper tidak lagi aktif karena
     * helper sudah SELESAI, bukan gagal.
     *
     * Injektornya adalah trigger MySQL pada `auditevent` yang hanya menolak
     * baris audit penerbitan PROGRAM. Itu tepat di titik setelah helper pulang.
     */
    const rootsB = storageRoots(api);
    await installAuditAbortTrigger(rootsB.runDir);
    let probeB = null;
    try {
      const seeded = await seedProgramWithGallery({
        client,
        prisma,
        scope: { commissariat, period },
        title: 'TB Proker Promosi Media T05 Audit Gagal',
        divisionId: divisions[0].id,
      });
      const submittedB = await client.post(`/api/v1/programs/${seeded.programId}/transition`, {
        body: { status: 'SUBMITTED' },
      });
      assert(submittedB.status === 200, `probe B: pengajuan harus 200, dapat ${submittedB.status}`);

      const beforeFiles = await listFilesRecursive(rootsB.publicRoot);
      const publishB = await client.post(`/api/v1/programs/${seeded.programId}/publish`, { body: {} });
      const afterFiles = await listFilesRecursive(rootsB.publicRoot);
      const rowB = await prisma.programKerja.findUnique({ where: { id: seeded.programId } });
      const rowsB = await prisma.programMediaAsset.findMany({
        where: { programKerjaId: seeded.programId, revisionId: null },
      });
      const createdFiles = afterFiles.filter((file) => !beforeFiles.includes(file));

      probeB = {
        programId: seeded.programId,
        injector: ABORT_TRIGGER,
        publishStatus: publishB.status,
        publishBody: publishB.body,
        programStatus: rowB.publicationStatus,
        assets: rowsB.map((row) => ({ id: row.id, status: row.status, storageKey: row.storageKey })),
        publicRows: rowsB.filter((row) => row.status === 'PUBLIC').length,
        orphanPublicFilesCreated: createdFiles.length,
        createdFiles: createdFiles.map((file) => path.relative(rootsB.publicRoot, file)),
      };
      record('PROBE B — transaksi luar gagal setelah helper promosi selesai', probeB);
    } catch (error) {
      probeFailures.push(`PROBE B tidak dapat dijalankan: ${error.message}`);
    } finally {
      await dropAuditAbortTrigger(rootsB.runDir);
    }

    if (probeB) {
      /*
       * Dua invarian, keduanya acceptance criteria #135:
       *   1. penerbitan yang gagal TIDAK boleh mengubah status menjadi terbit;
       *   2. TIDAK boleh ada berkas publik yatim yang tertinggal dari percobaan
       *      yang gagal — berkas tanpa rujukan adalah kebocoran storage permanen.
       *
       * Invarian (2) yang saat ini MERAH pada `publishProgram`: berkas publik baru
       * dibuat sebelum `auditEvent.create`, dan rollback transaksi tidak
       * mengembalikan berkas.
       */
      if (!(probeB.publishStatus >= 400))
        probeFailures.push(
          `PROBE B: penerbitan harus GAGAL (>=400) saat audit gagal, dapat ${probeB.publishStatus}`,
        );
      if (probeB.programStatus === 'PUBLISHED')
        probeFailures.push(
          `PROBE B: transaksi yang gagal tidak boleh meninggalkan status PUBLISHED, dapat ${probeB.programStatus}`,
        );
      if (probeB.orphanPublicFilesCreated > 0)
        probeFailures.push(
          `PROBE B: ${probeB.orphanPublicFilesCreated} berkas publik YATIM ditinggalkan setelah transaksi ` +
            `dibatalkan (${JSON.stringify(probeB.createdFiles)}) — berkas ditulis sebelum audit, tanpa pemulihan ` +
            `di luar transaksi; itu kebocoran storage permanen`,
        );
    }

    /* ====================================================================== */
    /* PROBE C — jalur REVISI: sumber hilang di tengah promosi                */
    /* ====================================================================== */

    /*
     * AC #135 menuntut KEDUA jalur penerbitan memakai primitif promosi yang
     * SAMA. Saat ini jalur revisi masih menyalin logikanya
     * (`publishStagedMediaFile` di `program-revision.service.ts`) dan masih
     * menelan galat baca berkas dengan `return null`, lalu tetap menaikkan
     * barisnya menjadi PUBLIC. Probe ini membuktikannya di endpoint revisi:
     * sumber staging revisi yang hilang tidak boleh menghasilkan versi terbit
     * dengan galeri separuh.
     */
    try {
      const revisionScope = await seedProgramWithGallery({
        client,
        prisma,
        scope: { commissariat, period },
        title: 'TB Proker Promosi Media T05 Revisi Sumber Hilang',
        divisionId: divisions[0].id,
      });
      const submittedC = await client.post(`/api/v1/programs/${revisionScope.programId}/transition`, {
        body: { status: 'SUBMITTED' },
      });
      assert(submittedC.status === 200, `probe C: pengajuan program harus 200, dapat ${submittedC.status}`);
      const publishedC = await client.post(`/api/v1/programs/${revisionScope.programId}/publish`, { body: {} });
      assert(publishedC.status === 200, `probe C: penerbitan program harus 200, dapat ${publishedC.status}`);

      const revisionCreated = await client.post(`/api/v1/programs/${revisionScope.programId}/revisions`, {
        body: {},
      });
      assert(
        revisionCreated.status === 200 || revisionCreated.status === 201,
        `probe C: buat revisi harus 200/201, dapat ${revisionCreated.status}: ${JSON.stringify(revisionCreated.body)}`,
      );
      const revisionId = revisionCreated.body.data?.id ?? revisionCreated.body.data?.revision?.id;
      assert(revisionId, `probe C: respons revisi harus memuat id`);

      const revisionUploadIds = [];
      for (let seed = 1; seed <= 4; seed += 1) {
        const form = new FormData();
        form.append('file', new Blob([await jpegBuffer(seed + 1)], { type: JPEG_MIME }), `tb-t05-rev-${seed}.jpg`);
        const response = await client.post(
          `/api/v1/programs/${revisionScope.programId}/revisions/${revisionId}/media`,
          { body: form },
        );
        assert(
          response.status === 200,
          `probe C: unggahan revisi ${seed} harus 200, dapat ${response.status}: ${JSON.stringify(response.body)}`,
        );
        revisionUploadIds.push(response.body.data?.uploadedId);
      }
      const revisionGallery = await client.patch(
        `/api/v1/programs/${revisionScope.programId}/revisions/${revisionId}/media`,
        { body: { order: revisionUploadIds, cover: revisionUploadIds[1], complete: true } },
      );
      assert(
        revisionGallery.status === 200,
        `probe C: simpan galeri revisi harus 200, dapat ${revisionGallery.status}: ${JSON.stringify(revisionGallery.body)}`,
      );

      const revisionRows = await prisma.programMediaAsset.findMany({
        where: { programKerjaId: revisionScope.programId, revisionId },
        orderBy: { sortOrder: 'asc' },
      });
      assert(revisionRows.length === 4, `probe C: galeri revisi harus 4 baris, dapat ${revisionRows.length}`);

      const rootsC = storageRoots(api);
      const victimC = revisionRows[2];
      const victimCAbsolute = path.join(rootsC.privateRoot, victimC.storageKey.replace(/\//g, path.sep));
      await fs.unlink(victimCAbsolute);

      const revisionSubmitted = await client.post(
        `/api/v1/programs/${revisionScope.programId}/revisions/${revisionId}/transition`,
        { body: { status: 'SUBMITTED' } },
      );
      assert(
        revisionSubmitted.status === 200,
        `probe C: ajukan revisi harus 200, dapat ${revisionSubmitted.status}: ${JSON.stringify(revisionSubmitted.body)}`,
      );
      const revisionPublished = await client.post(
        `/api/v1/programs/${revisionScope.programId}/revisions/${revisionId}/transition`,
        { body: { status: 'PUBLISHED' } },
      );
      const liveRowsC = await prisma.programMediaAsset.findMany({
        where: { programKerjaId: revisionScope.programId, revisionId: null },
        orderBy: { sortOrder: 'asc' },
      });
      const liveC = await prisma.programKerja.findUnique({ where: { id: revisionScope.programId } });
      const mirrorC = [liveC.foto1, liveC.foto2, liveC.foto3, liveC.foto4, liveC.foto5, liveC.foto6].filter(Boolean);
      const stagingKeyedPublicRows = liveRowsC.filter(
        (row) => row.status === 'PUBLIC' && row.storageKey.startsWith('program/'),
      );
      const publicFilesC = await listFilesRecursive(rootsC.publicRoot);
      const servedPublicRows = liveRowsC.filter((row) => row.status === 'PUBLIC');
      const unresolvablePublicRows = servedPublicRows.filter((row) => {
        const key = row.storageKey.startsWith('/uploads/') ? row.storageKey.slice('/uploads/'.length) : null;
        if (!key) return true;
        return !publicFilesC.some((file) => path.relative(rootsC.publicRoot, file).replace(/\\/g, '/') === key);
      });

      record('PROBE C — jalur revisi, sumber staging hilang', {
        deletedSource: victimC.storageKey,
        revisionPublishStatus: revisionPublished.status,
        livePublicRows: servedPublicRows.length,
        liveRows: liveRowsC.map((row) => ({ status: row.status, storageKey: row.storageKey })),
        stagingKeyedPublicRows: stagingKeyedPublicRows.map((row) => row.storageKey),
        unresolvablePublicRows: unresolvablePublicRows.map((row) => row.storageKey),
        mirrorCount: mirrorC.length,
        mirror: mirrorC,
      });

      /*
       * Bentuk cacat pada jalur revisi BUKAN jumlah baris yang berkurang
       * (barisnya tetap dinaikkan), melainkan baris PUBLIK yang kuncinya MASIH
       * staging privat — gambar rusak sekaligus kunci privat bocor ke proyeksi
       * publik, dan berkasnya tidak pernah ada di storage publik.
       */
      if (revisionPublished.status === 200 && stagingKeyedPublicRows.length > 0)
        probeFailures.push(
          `PROBE C: jalur REVISI mempublikasikan ${stagingKeyedPublicRows.length} baris yang kuncinya MASIH ` +
            `staging privat (${JSON.stringify(stagingKeyedPublicRows.map((row) => row.storageKey))}) setelah sumber ` +
            `berkasnya hilang — baris tidak boleh menjadi PUBLIC tanpa berkas publik yang benar-benar ada`,
        );
      if (revisionPublished.status === 200 && unresolvablePublicRows.length > 0)
        probeFailures.push(
          `PROBE C: ${unresolvablePublicRows.length} baris PUBLIK menunjuk berkas yang TIDAK ada di storage publik ` +
            `(${JSON.stringify(unresolvablePublicRows.map((row) => row.storageKey))}) — proyeksi publik akan ` +
            `menghasilkan gambar rusak`,
        );
    } catch (error) {
      probeFailures.push(`PROBE C tidak dapat dijalankan: ${error.message}`);
    }

    if (probeFailures.length > 0) throw new Error(probeFailures.join(' | '));
  },
};