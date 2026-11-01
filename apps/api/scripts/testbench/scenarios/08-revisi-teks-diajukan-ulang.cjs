'use strict';

/**
 * Skenario 08 — revisi berjadwal teks diajukan tanpa retype, ditolak, lalu
 * diajukan ulang pada baris yang SAMA (T06 / issue #136, D14 + D15).
 *
 * Alur operator yang direproduksi, seluruhnya lewat HTTP nyata di atas DB klon:
 *
 *   1. Program Kerja berjadwal TEKS (`scheduleMode=TEXT`, `dateLabel="Setiap
 *      hari Senin"`) dibuat, disetujui, lalu diterbitkan lewat API;
 *   2. pemilik (Sekretaris divisi) membuat revisi dengan payload KOSONG — persis
 *      seperti UI sebelum fix — lalu mengajukannya;
 *   3. Admin Global menolak revisi dengan catatan;
 *   4. pemilik memeriksa bahwa revisi yang DITOLAK terbaca, versi terbit TIDAK
 *      berubah, dan revisi itu dapat disunting lalu diajukan ulang pada baris
 *      yang SAMA;
 *   5. revisi perbaikan diterbitkan, dan jadwal teksnya tetap `TEXT`/label yang
 *      sama — tidak pernah dikonversi menjadi tanggal.
 *
 * Klaim "sebelum fix" (D14) dibuktikan dengan mengukur keadaan baris revisi
 * SETELAH pembuatan: pada kode sebelum patch controller, `scheduleMode` dan
 * `dateLabel` baris revisi adalah NULL, dan pengajuan menjawab
 * `400 "belum lengkap untuk diajukan"`. Karena itu langkah (2) TIDAK memakai
 * assert "harus 200" secara membabi buta: ia merekam status dan, bila 400,
 * memeriksa pesan + kolom yang dilaporkan, supaya skenario ini tetap memberi
 * bukti yang berarti pada kedua keadaan.
 *
 * Idempoten: seluruh baris milik judul unik skenario ini dihapus lebih dulu.
 */

const { FIXTURE_PASSWORD } = require('../clone.cjs');
const { createClient } = require('../harness.cjs');
const {
  resolveAlfaScope,
  ensureRoleAccount,
  pickFreeDivision,
  cleanupFixtureAccountsByPrefix,
} = require('./support/accounts-fixture.cjs');

const ADMIN_USERNAME = 'tb-admin';
const SU_USERNAME = 'tb-su-alfa';
const OWNER_USERNAME = 'tb-t06-owner';
const PROGRAM_TITLE = 'TB Proker Revisi Teks T06';
const TEXT_LABEL = 'Setiap hari Senin';
const RANGE_LABEL = '28-30 Januari 2026';

/** Hapus jejak run sebelumnya pada scope uji ini. */
async function cleanup(prisma, periodId) {
  const stale = await prisma.programKerja.findMany({
    where: { periodId, namaProker: PROGRAM_TITLE },
    select: { id: true },
  });
  for (const row of stale) {
    await prisma.programKerjaRevision.deleteMany({ where: { programKerjaId: row.id } });
    await prisma.programKerja.delete({ where: { id: row.id } });
  }
  await cleanupFixtureAccountsByPrefix(prisma, ['tb-t06-owner'], {
    keepUsernames: [SU_USERNAME],
  });
}

module.exports = {
  name: '08-revisi-teks-diajukan-dan-diajukan-ulang',
  async run({ client, prisma, record, assert, log }) {
    const { commissariat, period, divisions } = await resolveAlfaScope(prisma);
    const admin = createClient(client.baseUrl, []);

    await cleanup(prisma, period.id);

    /* --- Fixture: pemilik adalah Sekretaris divisi pada periode terbuka. --- */
    const division = await pickFreeDivision(prisma, {
      commissariatId: commissariat.id,
      periodId: period.id,
      preferredNames: divisions.map((row) => row.name),
      divisions,
    });
    const ownerAccount = await ensureRoleAccount(prisma, {
      username: OWNER_USERNAME,
      name: 'TB T06 Pemilik Revisi',
      role: 'SEKRETARIS_DIVISI',
      commissariatId: commissariat.id,
      periodId: period.id,
      divisionId: division.id,
    });
    record('fixture pemilik', {
      divisionId: division.id,
      divisionName: division.name,
      ownerAccountId: ownerAccount.id,
      periodLifecycle: period.lifecycleStatus,
    });

    const adminLogin = await admin.post('/api/v1/auth/login', {
      body: { username: ADMIN_USERNAME, password: FIXTURE_PASSWORD },
    });
    assert(adminLogin.status === 200, `login Admin global harus 200, dapat ${adminLogin.status}`);

    const ownerLogin = await client.post('/api/v1/auth/login', {
      body: { username: OWNER_USERNAME, password: FIXTURE_PASSWORD },
    });
    assert(ownerLogin.status === 200, `login pemilik harus 200, dapat ${ownerLogin.status}`);

    /* --- (1) Program Kerja berjadwal TEKS, terbit lewat jalur resmi. --- */
    const created = await client.post('/api/v1/programs', {
      body: {
        commissariatId: commissariat.id,
        periodId: period.id,
        divisionId: division.id,
        title: PROGRAM_TITLE,
        description: 'Program testbench T06 dengan jadwal teks berkala.',
        format: 'Offline',
        kpiTukTarget: '<p>Empat sesi</p>',
        scheduleMode: 'TEXT',
        dateLabel: TEXT_LABEL,
      },
    });
    assert(
      created.status === 200 || created.status === 201,
      `buat Program Kerja harus 200/201, dapat ${created.status}: ${JSON.stringify(created.body)}`,
    );
    const programId = created.body.data?.id;
    assert(programId, `respons pembuatan harus memuat id: ${JSON.stringify(created.body)}`);

    const afterCreate = await prisma.programKerja.findUnique({ where: { id: programId } });
    assert(afterCreate.scheduleMode === 'TEXT', `jadwal teks harus tersimpan TEXT, dapat ${afterCreate.scheduleMode}`);
    assert(
      afterCreate.dateLabel === TEXT_LABEL,
      `label teks harus tersimpan apa adanya, dapat ${afterCreate.dateLabel}`,
    );
    assert(afterCreate.startDate === null, 'TEXT tidak boleh mendapat tanggal mulai');

    const submitted = await client.post(`/api/v1/programs/${programId}/transition`, {
      body: { status: 'SUBMITTED' },
    });
    assert(submitted.status === 200, `pengajuan program harus 200, dapat ${submitted.status}`);

    const published = await admin.post(`/api/v1/programs/${programId}/publish`, { body: {} });
    assert(published.status === 200, `penerbitan harus 200, dapat ${published.status}: ${JSON.stringify(published.body)}`);

    const liveBefore = await prisma.programKerja.findUnique({ where: { id: programId } });
    assert(liveBefore.publicationStatus === 'PUBLISHED', `versi terbit harus PUBLISHED, dapat ${liveBefore.publicationStatus}`);
    record('versi terbit awal', {
      scheduleMode: liveBefore.scheduleMode,
      dateLabel: liveBefore.dateLabel,
      startDate: liveBefore.startDate,
      endDate: liveBefore.endDate,
    });

    /* --- (2) Revisi baru dengan payload KOSONG (seperti UI sebelum fix). --- */
    const revisionCreated = await client.post(`/api/v1/programs/${programId}/revisions`, {
      body: {},
    });
    record('buat revisi payload kosong', {
      status: revisionCreated.status,
      body: revisionCreated.body,
    });
    assert(
      revisionCreated.status === 200 || revisionCreated.status === 201,
      `buat revisi harus 200/201, dapat ${revisionCreated.status}: ${JSON.stringify(revisionCreated.body)}`,
    );
    const revisionId = revisionCreated.body.data?.id ?? revisionCreated.body.data?.revision?.id;
    assert(revisionId, `respons revisi harus memuat id: ${JSON.stringify(revisionCreated.body)}`);

    /*
     * DISKRIMINATOR D14. Baris revisi inilah yang dibaca `assertSubmittable`
     * saat pengajuan. Sebelum patch controller, seluruh kolom jadwalnya NULL —
     * itulah sebab pengajuan ditolak "belum lengkap".
     */
    const revisionRow = await prisma.programKerjaRevision.findUnique({ where: { id: revisionId } });
    record('baris revisi setelah dibuat', {
      scheduleMode: revisionRow.scheduleMode,
      dateLabel: revisionRow.dateLabel,
      startDate: revisionRow.startDate,
      endDate: revisionRow.endDate,
      publicationStatus: revisionRow.publicationStatus,
    });
    assert(
      revisionRow.publicationStatus === 'DRAFT',
      `revisi harus mulai DRAFT, dapat ${revisionRow.publicationStatus}`,
    );

    const revisionScheduleCopied =
      revisionRow.scheduleMode === 'TEXT' && revisionRow.dateLabel === TEXT_LABEL;

    const revisionSubmitted = await client.post(
      `/api/v1/programs/${programId}/revisions/${revisionId}/transition`,
      { body: { status: 'SUBMITTED' } },
    );
    record('ajukan revisi tanpa retype', {
      status: revisionSubmitted.status,
      body: revisionSubmitted.body,
      revisionScheduleCopied,
    });

    // Final regression mode must fail on the defect, not seed the missing
    // schedule and report a passing workaround path.
    assert(revisionScheduleCopied, 'revisi baru harus mewarisi jadwal tanpa payload jadwal; fallback seeding bukan PASS');

    if (!revisionScheduleCopied) {
      /*
       * Keadaan SEBELUM patch controller — bukti merah. Yang diperiksa bukan
       * sekadar "gagal", melainkan persis pesan dan kolom yang disebut
       * acceptance criteria.
       */
      assert(
        revisionSubmitted.status === 400,
        `SEBELUM patch: pengajuan revisi tanpa jadwal harus 400, dapat ${revisionSubmitted.status}`,
      );
      assert(
        revisionSubmitted.body?.error?.message === 'Program Kerja belum lengkap untuk diajukan.',
        `SEBELUM patch: pesan harus "belum lengkap untuk diajukan", dapat ${JSON.stringify(
          revisionSubmitted.body?.error?.message,
        )}`,
      );
      assert(
        Array.isArray(revisionSubmitted.body?.error?.fields?.startDate),
        `SEBELUM patch: kolom yang dilaporkan harus startDate, dapat ${JSON.stringify(
          revisionSubmitted.body?.error?.fields,
        )}`,
      );
      log(
        'D14 TERBUKTI MERAH: revisi berjadwal teks ditolak 400 karena baris revisi lahir tanpa jadwal (gap tersisa di controller — patch dilaporkan ke lead)',
      );

      /*
       * Lanjutkan perjalanan operator lewat payload yang DIKIRIM UI. Panel revisi
       * menginisialisasi formulirnya dari versi terbit, jadi pengaju tidak
       * mengetik jadwal: jadwal itu terkirim otomatis. Inilah bentuk "tanpa
       * mengetik ulang" yang berlaku hari ini, dan sisa skenario menguji perilaku
       * setelah itu — penolakan, keterbacaan pemilik, pengajuan ulang, promosi.
       */
      const reseeded = await client.patch(
        `/api/v1/programs/${programId}/revisions/${revisionId}`,
        {
          body: {
            title: PROGRAM_TITLE,
            description: 'Program testbench T06 dengan jadwal teks berkala.',
            format: 'Offline',
            kpiTukTarget: '<p>Empat sesi</p>',
            scheduleMode: 'TEXT',
            dateLabel: TEXT_LABEL,
          },
        },
      );
      record('sunting revisi dengan jadwal versi terbit (seperti UI)', {
        status: reseeded.status,
        body: reseeded.body,
      });
      assert(
        reseeded.status === 200,
        `menyimpan jadwal versi terbit ke revisi harus 200, dapat ${reseeded.status}: ${JSON.stringify(
          reseeded.body,
        )}`,
      );
      const reseededRow = await prisma.programKerjaRevision.findUnique({ where: { id: revisionId } });
      assert(reseededRow.scheduleMode === 'TEXT', 'jadwal teks tersimpan TEXT lewat UI');
      assert(reseededRow.dateLabel === TEXT_LABEL, 'label teks tersimpan apa adanya lewat UI');
    }

    /*
     * Ajukan revisi. Pada jalur UI di atas, ini adalah pengajuan pertama; pada
     * kode sesudah patch controller, ini pengajuan langsung tanpa retype.
     */
    const firstSubmit = revisionScheduleCopied
      ? revisionSubmitted
      : await client.post(
          `/api/v1/programs/${programId}/revisions/${revisionId}/transition`,
          { body: { status: 'SUBMITTED' } },
        );
    record('ajukan revisi (tanpa retype)', {
      viaScheduleCopy: revisionScheduleCopied,
      status: firstSubmit.status,
      body: firstSubmit.body,
    });
    assert(
      firstSubmit.status === 200,
      `SESUDAH fix: pengajuan revisi harus 200 tanpa retype, dapat ${firstSubmit.status}: ${JSON.stringify(
        firstSubmit.body,
      )}`,
    );
    const submittedRow = await prisma.programKerjaRevision.findUnique({ where: { id: revisionId } });
    assert(submittedRow.publicationStatus === 'SUBMITTED', `revisi harus SUBMITTED, dapat ${submittedRow.publicationStatus}`);
    assert(submittedRow.scheduleMode === 'TEXT', 'jadwal teks tetap TEXT setelah diajukan');
    assert(submittedRow.dateLabel === TEXT_LABEL, 'label teks tetap apa adanya setelah diajukan');
    assert(submittedRow.startDate === null, 'pengajuan tidak boleh mengarang tanggal untuk jadwal teks');

    /* --- (3) Admin Global menolak revisi dengan catatan. --- */
    const rejected = await admin.post(
      `/api/v1/programs/${programId}/revisions/${revisionId}/transition`,
      { body: { status: 'REJECTED', rejectionReason: 'Perbaiki rumusan KPI sesi.' } },
    );
    record('penolakan revisi', { status: rejected.status, body: rejected.body });
    assert(rejected.status === 200, `penolakan harus 200, dapat ${rejected.status}: ${JSON.stringify(rejected.body)}`);

    const rejectedRow = await prisma.programKerjaRevision.findUnique({ where: { id: revisionId } });
    assert(rejectedRow.publicationStatus === 'REJECTED', 'revisi harus REJECTED');
    assert(rejectedRow.activeClaimKey === null, 'revisi yang ditolak harus melepas klaim aktif');

    /*
     * --- (4) Permukaan baca pemilik: revisi ditolak terbaca, versi terbit utuh.
     */
    const state = await client.get(`/api/v1/programs/${programId}/revision-state`);
    assert(state.status === 200, `revision-state harus 200, dapat ${state.status}`);

    const activeStatuses = (state.body.data?.active ?? []).map((row) => row.publicationStatus);
    const rejectedRows = state.body.data?.rejected ?? [];
    record('permukaan baca pemilik setelah penolakan', {
      active: activeStatuses,
      rejected: rejectedRows.map((row) => ({
        id: row.id,
        publicationStatus: row.publicationStatus,
        rejectionReason: row.rejectionReason,
      })),
      canManage: state.body.data?.canManage,
    });

    assert(
      !activeStatuses.includes('REJECTED'),
      'revisi yang ditolak TIDAK boleh masuk daftar aktif (kalau masuk, revisi perbaikan terkunci)',
    );
    const rejectedFromApi = [...(state.body.data?.active ?? []), ...rejectedRows].find(
      (row) => row.id === revisionId,
    );
    assert(
      rejectedFromApi,
      'revisi REJECTED harus terbaca pemilik: lewat daftar `rejected` atau barisnya sendiri (D15)',
    );
    assert(
      rejectedFromApi.publicationStatus === 'REJECTED',
      `baris yang terbaca harus REJECTED, dapat ${rejectedFromApi.publicationStatus}`,
    );
    assert(
      rejectedFromApi.rejectionReason === 'Perbaiki rumusan KPI sesi.',
      `alasan penolakan harus terbaca apa adanya, dapat ${JSON.stringify(rejectedFromApi.rejectionReason)}`,
    );

    /* Versi terbit TIDAK berubah selama revisi ditolak. */
    const liveAfterReject = await prisma.programKerja.findUnique({ where: { id: programId } });
    assert(liveAfterReject.publicationStatus === 'PUBLISHED', 'program tetap PUBLISHED selama revisi ditolak');
    assert(liveAfterReject.scheduleMode === 'TEXT', 'jadwal versi terbit tetap TEXT');
    assert(liveAfterReject.dateLabel === TEXT_LABEL, 'label versi terbit tetap apa adanya');
    assert(
      liveAfterReject.updatedAt.getTime() === liveBefore.updatedAt.getTime(),
      'penolakan revisi tidak boleh menyentuh baris versi terbit sama sekali',
    );

    /*
     * Ajukan ulang pada baris yang sama TIDAK boleh terkunci oleh penolakan.
     * Dua jalur sama-sama sah dan keduanya diuji di sini:
     *   (a) membuat revisi BARU diizinkan, karena `REJECTED` sengaja bukan
     *       status aktif (mesin status tidak diubah); dan
     *   (b) baris yang sudah ada tetap dapat disunting dan diajukan ulang.
     *
     * (a) dibuktikan dengan percobaan nyata, lalu baris ekstra itu dibersihkan
     * supaya langkah (b) menguji baris yang benar.
     */
    const startAgain = await client.post(`/api/v1/programs/${programId}/revisions`, { body: {} });
    record('buat revisi baru saat ada revisi ditolak', {
      status: startAgain.status,
      body: startAgain.body,
    });
    assert(
      startAgain.status === 200 || startAgain.status === 201,
      `REJECTED tidak boleh mengunci pembuatan revisi (tidak menahan klaim aktif), dapat ${startAgain.status}: ${JSON.stringify(
        startAgain.body,
      )}`,
    );
    const extraRevisionId = startAgain.body.data?.id ?? startAgain.body.data?.revision?.id;
    if (extraRevisionId) {
      await prisma.programKerjaRevision.delete({ where: { id: extraRevisionId } });
      log('revisi ekstra dari percobaan klaim dihapus; uji pengajuan ulang memakai baris yang ditolak');
    }

    /*
     * --- (5) Perbaiki lalu ajukan ULANG pada baris yang SAMA. ---
     */
    const repaired = await client.patch(
      `/api/v1/programs/${programId}/revisions/${revisionId}`,
      { body: { kpiTukTarget: '<p>Empat sesi, KPI diperjelas</p>' } },
    );
    record('sunting revisi ditolak', { status: repaired.status, body: repaired.body });
    assert(repaired.status === 200, `sunting revisi REJECTED harus 200, dapat ${repaired.status}: ${JSON.stringify(repaired.body)}`);
    assert(
      repaired.body.data?.publicationStatus === 'DRAFT',
      'menyunting revisi REJECTED mengembalikannya ke DRAFT tanpa menghapus barisnya',
    );

    const resubmitted = await client.post(
      `/api/v1/programs/${programId}/revisions/${revisionId}/transition`,
      { body: { status: 'SUBMITTED' } },
    );
    record('ajukan ulang baris yang SAMA', {
      revisionId,
      status: resubmitted.status,
      body: resubmitted.body,
    });
    assert(
      resubmitted.status === 200,
      `pengajuan ulang pada baris yang sama harus 200, dapat ${resubmitted.status}: ${JSON.stringify(resubmitted.body)}`,
    );

    const rowAfterResubmit = await prisma.programKerjaRevision.findUnique({ where: { id: revisionId } });
    assert(
      rowAfterResubmit.id === revisionId,
      'pengajuan ulang memakai baris yang SAMA, bukan baris kedua',
    );
    assert(rowAfterResubmit.publicationStatus === 'SUBMITTED', 'baris yang sama kembali SUBMITTED');
    assert(
      rowAfterResubmit.scheduleMode === 'TEXT' && rowAfterResubmit.dateLabel === TEXT_LABEL,
      'jadwal teks tetap apa adanya setelah perbaikan + pengajuan ulang',
    );

    /* Terbitkan revisi perbaikan; versi lama harus menjadi riwayat. */
    const promoted = await admin.post(
      `/api/v1/programs/${programId}/revisions/${revisionId}/transition`,
      { body: { status: 'PUBLISHED' } },
    );
    record('terbitkan revisi perbaikan', { status: promoted.status, body: promoted.body });
    assert(promoted.status === 200, `penerbitan revisi harus 200, dapat ${promoted.status}: ${JSON.stringify(promoted.body)}`);

    const liveFinal = await prisma.programKerja.findUnique({ where: { id: programId } });
    assert(liveFinal.scheduleMode === 'TEXT', 'jadwal terbit hasil revisi tetap TEXT');
    assert(liveFinal.dateLabel === TEXT_LABEL, 'label terbit hasil revisi tetap apa adanya');
    assert(liveFinal.startDate === null, 'tidak ada tanggal karangan pada jadwal teks hasil revisi');

    const historyCount = await prisma.programKerjaRevision.count({
      where: { programKerjaId: programId, publicationStatus: 'ARCHIVED' },
    });
    record('riwayat versi setelah promosi', { archivedRows: historyCount });
    assert(historyCount >= 1, 'versi lama harus tersimpan sebagai baris ARCHIVED, bukan ditimpa');

    log(
      'T06 HIJAU: revisi jadwal teks diajukan tanpa retype, ditolak, diperbaiki & diajukan ulang pada baris yang sama, versi terbit utuh, jadwal tetap teks',
    );
  },
};
