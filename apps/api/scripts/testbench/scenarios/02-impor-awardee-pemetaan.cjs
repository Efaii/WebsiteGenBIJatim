'use strict';

/**
 * Skenario 02 — impor Awardee: pemetaan tersimpan harus membuat commit benar-benar
 * bisa dijalankan (T02 / #132, defect F2 + F2b).
 *
 * Alur yang direproduksi persis seperti operator:
 *   1. Sekretaris umum masuk.
 *   2. Unggah berkas berisi satu baris dengan Divisi yang belum dikenal.
 *   3. Halaman detail menyatakan batch siap setelah pemetaan disimpan.
 *   4. Commit dijalankan pada pratinjau yang SAMA.
 *
 * Sebelum perbaikan, langkah 4 ditolak `400 BLOCKING_ROWS` karena klasifikasi
 * baris dan counter ringkasan masih menyimpan keadaan lama, sementara halaman
 * detail sudah menghitung ulang dari pemetaan. Skenario ini menuntut keadaan
 * akhir yang benar: commit berhasil tanpa unggah ulang.
 */

const XLSX = require('@e965/xlsx');
const bcrypt = require('bcrypt');

const HEADERS = ['komisariat', 'nama', 'jabatan', 'divisi', 'prodi'];
const UNMAPPED_DIVISION = 'Divisi Yang Belum Dipetakan';
const SU_USERNAME = 'tb-su-alfa';
const SU_PASSWORD = 'testbench-only-password';
const XLSX_MIME =
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

function workbookBuffer(rows) {
  const sheet = XLSX.utils.aoa_to_sheet([HEADERS, ...rows]);
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, sheet, 'Anggota');
  return XLSX.write(book, { type: 'buffer', bookType: 'xlsx' });
}

/**
 * Skenario harus aman dijalankan berulang pada klon yang sama, jadi akun
 * dipakai ulang (`upsert`) alih-alih dihapus — menghapusnya melanggar FK dari
 * audit event dan pratinjau yang sudah ada.
 */
async function ensureSuAccount(prisma, commissariatId, periodId) {
  const passwordHash = await bcrypt.hash(SU_PASSWORD, 10);
  const user = await prisma.user.upsert({
    where: { username: SU_USERNAME },
    update: { password: passwordHash, name: 'TB Sekretaris Umum Alfa' },
    create: {
      username: SU_USERNAME,
      password: passwordHash,
      name: 'TB Sekretaris Umum Alfa',
      role: 'ADMIN',
    },
  });
  const existing = await prisma.cmsAccount.findUnique({ where: { userId: user.id } });
  const account = existing
    ? await prisma.cmsAccount.update({
        where: { id: existing.id },
        data: { role: 'SEKRETARIS_UMUM', status: 'ACTIVE', mustChangePassword: false },
      })
    : await prisma.cmsAccount.create({
        data: {
          userId: user.id,
          role: 'SEKRETARIS_UMUM',
          mustChangePassword: false,
          status: 'ACTIVE',
        },
      });
  await prisma.cmsAssignment.upsert({
    where: { activeAccountKey: `TB-SU-${account.id}` },
    update: { commissariatId, periodId, active: true, activeScopeKey: `SU:${commissariatId}:${periodId}` },
    create: {
      cmsAccountId: account.id,
      commissariatId,
      periodId,
      active: true,
      activeAccountKey: `TB-SU-${account.id}`,
      activeScopeKey: `SU:${commissariatId}:${periodId}`,
    },
  });
  return account;
}

const FIXTURE_MEMBERS = ['TB Anggota Dipetakan', 'TB Anggota Bersih'];

module.exports = {
  name: '02-impor-awardee-pemetaan-membuka-commit',
  async run({ client, prisma, record, assert, log }) {
    const commissariat = await prisma.commissariat.findFirst({ where: { slug: 'tb-alfa' } });
    assert(commissariat, 'fixture komisariat tb-alfa tidak ada; jalankan testbench:clone lebih dulu');

    const periods = await prisma.period.findMany({
      where: { commissariatId: commissariat.id },
      orderBy: { label: 'asc' },
    });
    const period = periods[periods.length - 1];
    const divisions = await prisma.division.findMany({
      where: { periodId: period.id },
      orderBy: { name: 'asc' },
    });
    assert(divisions.length >= 6, `fixture butuh 6 Divisi, ada ${divisions.length}`);
    record('scope uji', { commissariat: commissariat.slug, period: period.label, divisions: divisions.length });

    await prisma.membership.deleteMany({
      where: {
        commissariatId: commissariat.id,
        periodId: period.id,
        name: { in: FIXTURE_MEMBERS },
      },
    });

    await ensureSuAccount(prisma, commissariat.id, period.id);
    const login = await client.post('/api/v1/auth/login', {
      body: { username: SU_USERNAME, password: SU_PASSWORD },
    });
    assert(login.status === 200, `login Sekretaris umum harus 200, dapat ${login.status}: ${JSON.stringify(login.body)}`);
    record('login Sekretaris umum', { status: login.status });

    const before = await prisma.membership.count({
      where: { commissariatId: commissariat.id, periodId: period.id },
    });

    const file = workbookBuffer([
      [commissariat.slug, 'TB Anggota Dipetakan', 'Anggota', UNMAPPED_DIVISION, 'Informatika'],
      [commissariat.slug, 'TB Anggota Bersih', 'Anggota', divisions[0].name, 'Sistem Informasi'],
    ]);

    const form = new FormData();
    form.append('commissariatId', commissariat.id);
    form.append('periodId', period.id);
    form.append('file', new Blob([file], { type: XLSX_MIME }), 'tb-import.xlsx');

    const previewResponse = await client.post('/api/v1/membership-imports/preview', { body: form });
    assert(
      previewResponse.status === 200 || previewResponse.status === 201,
      `unggah pratinjau harus 200/201, dapat ${previewResponse.status}: ${JSON.stringify(previewResponse.body)}`,
    );
    const previewId = previewResponse.body?.data?.previewId;
    assert(previewId, 'respons pratinjau harus memuat previewId');
    record('pratinjau dibuat', {
      previewId,
      counts: previewResponse.body.data.counts,
      status: previewResponse.body.data.status,
    });

    const beforeFix = await client.get(`/api/v1/membership-imports/${previewId}`);
    const blockingRow = beforeFix.body.data.rows.find((row) => row.rawDivision === UNMAPPED_DIVISION);
    record('keadaan sebelum pemetaan', {
      gate: beforeFix.body.data.gate,
      counts: beforeFix.body.data.preview.counts,
      barisBermasalah: blockingRow
        ? { rowNumber: blockingRow.rowNumber, classification: blockingRow.classification, problems: blockingRow.problems }
        : null,
    });
    assert(
      blockingRow && blockingRow.classification !== 'NEW',
      'baris dengan Divisi tak dikenal harus menghalangi sebelum dipetakan',
    );

    const target = divisions.find((division) => division.name === 'TB Divisi Pendidikan') ?? divisions[0];
    const mappingResponse = await client.patch(`/api/v1/membership-imports/${previewId}/mappings`, {
      body: { mappings: [{ rawValue: UNMAPPED_DIVISION, divisionId: target.id }] },
    });
    assert(mappingResponse.status === 200, `simpan pemetaan harus 200, dapat ${mappingResponse.status}: ${JSON.stringify(mappingResponse.body)}`);
    record('pemetaan disimpan', {
      rawValue: UNMAPPED_DIVISION,
      divisionName: target.name,
      counts: mappingResponse.body.data.preview.counts,
      gate: mappingResponse.body.data.gate,
    });

    const afterSave = await client.get(`/api/v1/membership-imports/${previewId}`);
    const mappedRow = afterSave.body.data.rows.find((row) => row.rawDivision === UNMAPPED_DIVISION);
    record('keadaan setelah pemetaan (halaman detail)', {
      gate: afterSave.body.data.gate,
      counts: afterSave.body.data.preview.counts,
      baris: mappedRow
        ? { classification: mappedRow.classification, mappedDivisionName: mappedRow.mappedDivisionName, problems: mappedRow.problems }
        : null,
    });
    assert(
      mappedRow && mappedRow.problems.length === 0,
      `setelah pemetaan baris harus bersih, dapat problems=${JSON.stringify(mappedRow?.problems)}`,
    );

    const stored = await prisma.membershipImportRow.findFirst({
      where: { previewId, rowNumber: mappedRow.rowNumber },
      select: { classification: true, errorCode: true, mappedDivisionId: true },
    });
    record('keadaan TERSIMPAN di database (dibaca gerbang commit)', stored);

    const commit = await client.post('/api/v1/membership-imports/commit', { body: { previewId } });
    record('commit', { status: commit.status, body: commit.body });
    assert(
      commit.status === 200,
      `commit pada pratinjau yang sudah dipetakan harus 200, dapat ${commit.status}: ${JSON.stringify(commit.body)}`,
    );

    const after = await prisma.membership.count({
      where: { commissariatId: commissariat.id, periodId: period.id },
    });
    record('anggota setelah commit', { sebelum: before, sesudah: after });
    assert(after === before + 2, `commit harus menambah 2 anggota, ${before} → ${after}`);

    const mapped = await prisma.membership.findFirst({
      where: { commissariatId: commissariat.id, periodId: period.id, name: 'TB Anggota Dipetakan' },
      select: { divisionId: true, name: true },
    });
    record('anggota hasil pemetaan', mapped);
    assert(mapped && mapped.divisionId === target.id, 'anggota hasil pemetaan harus memakai Divisi hasil pemetaan');

    // A second PREVIEW of identical member values tests UNCHANGED, unlike
    // committing the same preview twice (which tests only idempotency).
    const repeatForm = new FormData();
    repeatForm.append('commissariatId', commissariat.id);
    repeatForm.append('periodId', period.id);
    repeatForm.append('file', new Blob([workbookBuffer([
      [commissariat.slug, 'TB Anggota Dipetakan', 'Anggota', target.name, 'Informatika'],
      [commissariat.slug, 'TB Anggota Bersih', 'Anggota', divisions[0].name, 'Sistem Informasi'],
    ])], { type: XLSX_MIME }), 'tb-import-unchanged.xlsx');
    const repeatUpload = await client.post('/api/v1/membership-imports/preview', { body: repeatForm });
    assert([200, 201].includes(repeatUpload.status), `preview ulang harus berhasil: ${JSON.stringify(repeatUpload.body)}`);
    const repeatId = repeatUpload.body.data.previewId;
    const repeatDetail = await client.get(`/api/v1/membership-imports/${repeatId}`);
    assert(repeatDetail.status === 200, 'detail preview ulang harus dapat dibaca');
    const unchangedRows = repeatDetail.body.data.rows;
    record('preview baru atas nilai identik (bukan replay commit)', {
      classifications: unchangedRows.map((row) => row.classification),
      gate: repeatDetail.body.data.gate,
      counts: repeatDetail.body.data.preview.counts,
    });
    assert(unchangedRows.length === 2 && unchangedRows.every((row) => row.classification === 'UNCHANGED'),
      `dua baris identik harus UNCHANGED: ${JSON.stringify(unchangedRows.map((row) => row.classification))}`);
    assert(repeatDetail.body.data.gate.canCommit === true, 'UNCHANGED tidak boleh memblokir gerbang commit');
    const repeatCommit = await client.post('/api/v1/membership-imports/commit', { body: { previewId: repeatId } });
    assert(repeatCommit.status === 200, `batch UNCHANGED harus berhasil: ${JSON.stringify(repeatCommit.body)}`);
    assert(await prisma.membership.count({ where: { commissariatId: commissariat.id, periodId: period.id } }) === after,
      'commit batch UNCHANGED tidak boleh menambah anggota');

    log(`impor Awardee: pemetaan tersimpan → commit 200, ${before} → ${after} anggota; preview UNCHANGED tidak memblokir`);
  },
};
