'use strict';

/**
 * Skenario 11 — batas Periode tertutup: penolakan tulis lewat HTTP nyata
 * (#140 / KLP-T02).
 *
 * Yang dibuktikan: setiap seam tulis ber-scope Periode menolak mutasi pada
 * Periode yang sudah ditutup dengan status dan kode galat yang benar, sementara
 * (a) Berita tetap dapat ditulis dan (b) jalur koreksi Admin Global beralasan
 * tetap terbuka. Setiap seam diuji DUA KALI atas permintaan yang setara:
 * sekali pada Periode TERBUKA (harus berhasil) dan sekali pada Periode
 * TERTUTUP (harus 403 FORBIDDEN — bukan 400 bentuk, bukan 409).
 *
 * Isolasi: seluruh baris dimiliki Komisariat `tb-batas-periode` beserta
 * Periode/Divisinya sendiri. Skenario ini TIDAK menyentuh `tb-alfa`,
 * `tb-su-alfa`, atau Divisi milik skenario lain.
 *
 * Bukti runtime nyata: HTTP + pembacaan DB klon. Tidak ada klaim "hijau" dari
 * pola sumber atau hasil build lama.
 */

const XLSX = require('@e965/xlsx');
const { createClient } = require('../harness.cjs');
const {
  FIXTURE_PASSWORD,
  COMMISSARIAT_SLUG,
  PERIOD_OPEN_LABEL,
  PERIOD_CLOSED_LABEL,
  SU_OPEN,
  SU_CLOSED,
  ensureCommissariat,
  ensurePeriod,
  ensureDivisions,
  ensureSuAccount,
  resetScenarioContent,
  createProgramFixture,
} = require('./support/period-closed-fixture.cjs');

const ADMIN_USERNAME = 'tb-admin';
const XLSX_MIME =
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

/** PNG 8x8 nyata (dibuat sharp) — berkas uji media yang sah menurut signature. */
const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAAEUlEQVQImWM4IReFFTEMLQkAXhlQAfiJOXUAAAAASUVORK5CYII=',
  'base64',
);

const { randomUUID } = require('node:crypto');

const RUN_TAG = randomUUID().slice(0, 8);

const HEADERS = ['komisariat', 'nama', 'jabatan', 'divisi', 'prodi'];

function workbookBuffer(rows) {
  const sheet = XLSX.utils.aoa_to_sheet([HEADERS, ...rows]);
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, sheet, 'Anggota');
  return XLSX.write(book, { type: 'buffer', bookType: 'xlsx' });
}

function imageForm() {
  const form = new FormData();
  form.append('file', new Blob([TINY_PNG], { type: 'image/png' }), 'tb-t11.png');
  return form;
}

/** Penegakan klausa CLOSED: 403 FORBIDDEN + alasan hanya-baca yang terbaca. */
function expectRefused(response, assert, label) {
  assert(
    response.status === 403,
    `${label}: mutasi Periode tertutup harus 403, dapat ${response.status}: ${JSON.stringify(response.body)}`,
  );
  assert(
    response.body?.error?.code === 'FORBIDDEN',
    `${label}: kode galat harus FORBIDDEN, dapat ${JSON.stringify(response.body?.error?.code)}`,
  );
  const message = String(response.body?.error?.message ?? '');
  assert(
    /ditutup/i.test(message),
    `${label}: pesan harus menyebut Periode ditutup, dapat "${message}"`,
  );
  return { status: response.status, code: response.body.error.code, message };
}

function expectOk(response, assert, label, allowed = [200, 201]) {
  assert(
    allowed.includes(response.status),
    `${label}: harus ${allowed.join('/')}, dapat ${response.status}: ${JSON.stringify(response.body)}`,
  );
  return response.body;
}

module.exports = {
  name: '11-batas-periode-tertutup-penolakan-tulis',
  async run({ api, client, prisma, record, assert, log }) {
    /* Setiap klien memakai journal yang SAMA, sehingga evidence memuat seluruh
     * pertukaran HTTP mentah (metode, rute, status, body) — bukan hanya ringkasan. */
    const journal = client?.journal ?? [];
    void api;
    /* ------------------------------------------------------------------ *
     * 1. Fixture terisolasi
     * ------------------------------------------------------------------ */

    const commissariat = await ensureCommissariat(prisma);
    const openPeriod = await ensurePeriod(prisma, {
      commissariatId: commissariat.id,
      label: PERIOD_OPEN_LABEL,
      lifecycleStatus: 'OPEN',
    });
    const closedPeriod = await ensurePeriod(prisma, {
      commissariatId: commissariat.id,
      label: PERIOD_CLOSED_LABEL,
      lifecycleStatus: 'CLOSED',
    });
    assert(openPeriod.lifecycleStatus === 'OPEN', 'fixture Periode TERBUKA harus OPEN');
    assert(closedPeriod.lifecycleStatus === 'CLOSED', 'fixture Periode TERTUTUP harus CLOSED');

    const divisionsOpen = await ensureDivisions(prisma, {
      commissariatId: commissariat.id,
      periodId: openPeriod.id,
    });
    const divisionsClosed = await ensureDivisions(prisma, {
      commissariatId: commissariat.id,
      periodId: closedPeriod.id,
    });
    assert(divisionsOpen.length === 6, `fixture butuh 6 Divisi terbuka, ada ${divisionsOpen.length}`);

    const suOpen = await ensureSuAccount(prisma, {
      username: SU_OPEN.username,
      name: SU_OPEN.name,
      commissariatId: commissariat.id,
      periodId: openPeriod.id,
    });
    const suClosed = await ensureSuAccount(prisma, {
      username: SU_CLOSED.username,
      name: SU_CLOSED.name,
      commissariatId: commissariat.id,
      periodId: closedPeriod.id,
    });
    const adminAccount = await prisma.cmsAccount.findFirst({
      where: { user: { username: ADMIN_USERNAME } },
      select: { id: true },
    });
    assert(adminAccount, 'akun Admin global fixture (`tb-admin`) tidak ditemukan');

    await resetScenarioContent(prisma, {
      periodIds: [openPeriod.id, closedPeriod.id],
      accountIds: [adminAccount.id, suOpen.id, suClosed.id],
    });

    const scenarioPeriodIds = [openPeriod.id, closedPeriod.id];
    record('scope uji (terisolasi)', {
      commissariat: commissariat.slug,
      openPeriod: { label: openPeriod.label, lifecycleStatus: openPeriod.lifecycleStatus },
      closedPeriod: { label: closedPeriod.label, lifecycleStatus: closedPeriod.lifecycleStatus },
      divisionsEach: 6,
      akun: { terbuka: SU_OPEN.username, tertutup: SU_CLOSED.username, admin: ADMIN_USERNAME },
    });

    /* Program Kerja fixture: baris DRAFT lengkap untuk sunting/media/transisi,
     * baris PUBLISHED untuk pobrevisi. Satu himpunan per Periode. */
    const completeContent = {
      title: `TB T11 Proker ${RUN_TAG}`,
      description: 'Deskripsi fixture untuk uji batas Periode.',
      format: 'Offline',
      dateLabel: 'Setiap hari Senin',
      kpiTukTarget: 'Indikator fixture uji batas Periode',
    };
    const makeProgram = (period, division, extra) =>
      createProgramFixture(prisma, {
        commissariatId: commissariat.id,
        periodId: period.id,
        divisionId: division.id,
        divisi: division.name,
        authorAccountId: adminAccount.id,
        ...completeContent,
        ...extra,
      });

    const programUpdateOpen = await makeProgram(openPeriod, divisionsOpen[0], {
      title: `TB T11 Sunting Terbuka ${RUN_TAG}`,
      publicationStatus: 'DRAFT',
    });
    const programUpdateClosed = await makeProgram(closedPeriod, divisionsClosed[0], {
      title: `TB T11 Sunting Tertutup ${RUN_TAG}`,
      publicationStatus: 'DRAFT',
    });
    const programMediaOpen = await makeProgram(openPeriod, divisionsOpen[1], {
      title: `TB T11 Media Terbuka ${RUN_TAG}`,
      publicationStatus: 'DRAFT',
    });
    const programMediaClosed = await makeProgram(closedPeriod, divisionsClosed[1], {
      title: `TB T11 Media Tertutup ${RUN_TAG}`,
      publicationStatus: 'DRAFT',
    });
    const programTransitionOpen = await makeProgram(openPeriod, divisionsOpen[2], {
      title: `TB T11 Transisi Terbuka ${RUN_TAG}`,
      publicationStatus: 'DRAFT',
    });
    const programTransitionClosed = await makeProgram(closedPeriod, divisionsClosed[2], {
      title: `TB T11 Transisi Tertutup ${RUN_TAG}`,
      publicationStatus: 'DRAFT',
    });
    const programRevisionOpen = await makeProgram(openPeriod, divisionsOpen[3], {
      title: `TB T11 Revisi Terbuka ${RUN_TAG}`,
      publicationStatus: 'PUBLISHED',
    });
    const programRevisionClosed = await makeProgram(closedPeriod, divisionsClosed[3], {
      title: `TB T11 Revisi Tertutup ${RUN_TAG}`,
      publicationStatus: 'PUBLISHED',
    });

    /* Awardee terbit pada Periode tertutup — target koreksi Admin beralasan. */
    const correctionTarget = await prisma.membership.create({
      data: {
        commissariatId: commissariat.id,
        periodId: closedPeriod.id,
        divisionId: divisionsClosed[0].id,
        name: `TB T11 Awardee Koreksi ${RUN_TAG}`,
        position: 'Anggota',
        studyProgram: 'Informatika',
        publicationStatus: 'PUBLISHED',
        membershipStatus: 'ACTIVE',
        contentVersion: 0,
      },
    });

    /* Pratinjau impor PREVIEW_READY yang dibuat pada Periode tertutup: bentuk
     * "formulir yang sudah terbuka sebelum Periode ditutup". */
    const stalePreview = await prisma.membershipImportPreview.create({
      data: {
        cmsAccountId: suClosed.id,
        commissariatId: commissariat.id,
        periodId: closedPeriod.id,
        sourceFilename: `tb-t11-stale-${RUN_TAG}.xlsx`,
        sourceFileHash: `tb-t11-hash-${RUN_TAG}`,
        status: 'PREVIEW_READY',
        totalRows: 1,
        newCount: 1,
        expiresAt: new Date(Date.now() + 60 * 60 * 1000),
        rows: {
          create: [
            {
              rowNumber: 1,
              rawValues: {
                komisariat: COMMISSARIAT_SLUG,
                nama: `TB T11 Anggota Usang ${RUN_TAG}`,
                jabatan: 'Anggota',
                divisi: divisionsClosed[0].name,
                prodi: 'Informatika',
              },
              classification: 'NEW',
            },
          ],
        },
      },
    });

    /* Pengajuan akun PENDING pada Periode tertutup. */
    const pendingRequest = await prisma.accountRequest.create({
      data: {
        kind: 'NEW_ACCOUNT',
        status: 'PENDING',
        requesterAccountId: suClosed.id,
        commissariatId: commissariat.id,
        periodId: closedPeriod.id,
        divisionId: divisionsClosed[4].id,
        requestedRole: 'SEKRETARIS_DIVISI',
        activeRequestKey: `tb-t11-pending-${RUN_TAG}`,
        requestKey: `tb-t11-request-${RUN_TAG}`,
      },
    });

    /* ------------------------------------------------------------------ *
     * 2. Sesi nyata (login HTTP)
     * ------------------------------------------------------------------ */

    const admin = createClient(api.baseUrl, journal);
    const suOpenClient = createClient(api.baseUrl, journal);
    const suClosedClient = createClient(api.baseUrl, journal);

    const loginAdmin = await admin.post('/api/v1/auth/login', {
      body: { username: ADMIN_USERNAME, password: FIXTURE_PASSWORD },
    });
    assert(loginAdmin.status === 200, `login Admin harus 200, dapat ${loginAdmin.status}`);
    const loginOpen = await suOpenClient.post('/api/v1/auth/login', {
      body: { username: SU_OPEN.username, password: FIXTURE_PASSWORD },
    });
    assert(
      loginOpen.status === 200,
      `login Sekretaris umum Periode terbuka harus 200, dapat ${loginOpen.status}: ${JSON.stringify(loginOpen.body)}`,
    );
    const loginClosed = await suClosedClient.post('/api/v1/auth/login', {
      body: { username: SU_CLOSED.username, password: FIXTURE_PASSWORD },
    });
    assert(
      loginClosed.status === 200,
      `login Sekretaris umum Periode tertutup harus 200, dapat ${loginClosed.status}: ${JSON.stringify(loginClosed.body)}`,
    );
    record('login HTTP ketiga peran', {
      admin: loginAdmin.status,
      sekretarisTerbuka: loginOpen.status,
      sekretarisTertutup: loginClosed.status,
    });

    /* ------------------------------------------------------------------ *
     * 3. Seam 1 — Awardee entri manual
     * ------------------------------------------------------------------ */

    const membershipFieldsOpen = {
      name: `TB T11 Anggota Manual Terbuka ${RUN_TAG}`,
      position: 'Anggota',
      studyProgram: 'Informatika',
      divisionId: divisionsOpen[0].id,
    };
    const membershipOpen = await suOpenClient.post('/api/v1/memberships/cms', {
      body: { fields: membershipFieldsOpen },
    });
    expectOk(membershipOpen, assert, 'Awardee manual (OPEN)');
    record('seam 1 OPEN: Awardee manual dibuat', {
      status: membershipOpen.status,
      changeId: membershipOpen.body.data?.id ?? null,
      changeStatus: membershipOpen.body.data?.status ?? null,
    });

    const membershipClosed = await suClosedClient.post('/api/v1/memberships/cms', {
      body: {
        fields: {
          name: `TB T11 Anggota Manual Tertutup ${RUN_TAG}`,
          position: 'Anggota',
          studyProgram: 'Informatika',
          divisionId: divisionsClosed[0].id,
        },
      },
    });
    record('seam 1 CLOSED: Awardee manual ditolak', {
      request: { route: 'POST /api/v1/memberships/cms', period: closedPeriod.label },
      response: membershipClosed.body,
      status: membershipClosed.status,
    });
    expectRefused(membershipClosed, assert, 'Awardee manual (CLOSED)');
    assert(
      (await prisma.membership.count({
        where: { periodId: closedPeriod.id, name: `TB T11 Anggota Manual Tertutup ${RUN_TAG}` },
      })) === 0,
      'penolakan Awardee manual tidak boleh menyisakan baris Membership',
    );

    /* ------------------------------------------------------------------ *
     * 4. Seam 2 & 3 — impor Awardee: pratinjau dan commit usang
     * ------------------------------------------------------------------ */

    const previewFile = workbookBuffer([
      [COMMISSARIAT_SLUG, `TB T11 Anggota Impor ${RUN_TAG}`, 'Anggota', divisionsOpen[1].name, 'Informatika'],
    ]);
    const previewForm = new FormData();
    previewForm.append('commissariatId', commissariat.id);
    previewForm.append('periodId', openPeriod.id);
    previewForm.append('file', new Blob([previewFile], { type: XLSX_MIME }), 'tb-t11-open.xlsx');
    const previewOpen = await suOpenClient.post('/api/v1/membership-imports/preview', {
      body: previewForm,
    });
    expectOk(previewOpen, assert, 'impor pratinjau (OPEN)');
    const openPreviewId = previewOpen.body.data?.previewId;
    assert(openPreviewId, 'pratinjau OPEN harus memuat previewId');
    record('seam 2 OPEN: pratinjau impor berhasil', {
      previewId: openPreviewId,
      status: previewOpen.status,
    });

    const commitOpen = await suOpenClient.post('/api/v1/membership-imports/commit', {
      body: { previewId: openPreviewId },
    });
    expectOk(commitOpen, assert, 'impor commit (OPEN)');
    record('seam 3 OPEN: commit pratinjau berhasil', {
      previewId: openPreviewId,
      status: commitOpen.status,
    });

    const previewClosedForm = new FormData();
    previewClosedForm.append('commissariatId', commissariat.id);
    previewClosedForm.append('periodId', closedPeriod.id);
    previewClosedForm.append(
      'file',
      new Blob([workbookBuffer([
        [COMMISSARIAT_SLUG, `TB T11 Anggota Impor Tertutup ${RUN_TAG}`, 'Anggota', divisionsClosed[1].name, 'Informatika'],
      ])], { type: XLSX_MIME }),
      'tb-t11-closed.xlsx',
    );
    const previewClosed = await suClosedClient.post('/api/v1/membership-imports/preview', {
      body: previewClosedForm,
    });
    record('seam 2 CLOSED: pratinjau impor ditolak', {
      request: { route: 'POST /api/v1/membership-imports/preview', period: closedPeriod.label },
      response: previewClosed.body,
      status: previewClosed.status,
    });
    expectRefused(previewClosed, assert, 'impor pratinjau (CLOSED)');

    const commitClosed = await suClosedClient.post('/api/v1/membership-imports/commit', {
      body: { previewId: stalePreview.id },
    });
    record('seam 3 CLOSED: commit usang ditolak', {
      request: { route: 'POST /api/v1/membership-imports/commit', previewId: stalePreview.id },
      response: commitClosed.body,
      status: commitClosed.status,
    });
    expectRefused(commitClosed, assert, 'impor commit usang (CLOSED)');
    assert(
      (await prisma.membershipImportPreview.findUnique({ where: { id: stalePreview.id } }))
        ?.status === 'PREVIEW_READY',
      'commit tertutup tidak boleh mengubah status pratinjau',
    );

    /* ------------------------------------------------------------------ *
     * 5. Seam 4 — Program Kerja: sunting
     * ------------------------------------------------------------------ */

    const patchOpen = await admin.patch(`/api/v1/programs/${programUpdateOpen.id}`, {
      body: { title: `TB T11 Disunting Terbuka ${RUN_TAG}` },
    });
    expectOk(patchOpen, assert, 'sunting Proker (OPEN)');
    record('seam 4 OPEN: sunting Proker berhasil', {
      programId: programUpdateOpen.id,
      status: patchOpen.status,
    });

    const patchClosed = await admin.patch(`/api/v1/programs/${programUpdateClosed.id}`, {
      body: { title: `TB T11 Disunting Tertutup ${RUN_TAG}` },
    });
    record('seam 4 CLOSED: sunting Proker ditolak', {
      request: { route: `PATCH /api/v1/programs/:id`, programId: programUpdateClosed.id },
      response: patchClosed.body,
      status: patchClosed.status,
    });
    expectRefused(patchClosed, assert, 'sunting Proker (CLOSED)');
    assert(
      (await prisma.programKerja.findUnique({ where: { id: programUpdateClosed.id } }))?.namaProker ===
        `TB T11 Sunting Tertutup ${RUN_TAG}`,
      'penolakan sunting tidak boleh mengubah judul Proker',
    );

    /* ------------------------------------------------------------------ *
     * 6. Seam 5 — media Program Kerja
     * ------------------------------------------------------------------ */

    const mediaOpen = await admin.post(`/api/v1/programs/${programMediaOpen.id}/media`, {
      body: imageForm(),
    });
    expectOk(mediaOpen, assert, 'unggah media (OPEN)');
    record('seam 5 OPEN: unggah media berhasil', {
      programId: programMediaOpen.id,
      status: mediaOpen.status,
    });

    const mediaClosed = await admin.post(`/api/v1/programs/${programMediaClosed.id}/media`, {
      body: imageForm(),
    });
    record('seam 5 CLOSED: unggah media ditolak', {
      request: { route: 'POST /api/v1/programs/:id/media', programId: programMediaClosed.id },
      response: mediaClosed.body,
      status: mediaClosed.status,
    });
    expectRefused(mediaClosed, assert, 'unggah media (CLOSED)');
    assert(
      (await prisma.programMediaAsset.count({ where: { programKerjaId: programMediaClosed.id } })) === 0,
      'penolakan unggah media tidak boleh menyisakan aset tersimpan',
    );

    /* ------------------------------------------------------------------ *
     * 7. Seam 6 — revisi Program Kerja terbit
     * ------------------------------------------------------------------ */

    const revisionOpen = await admin.post(`/api/v1/programs/${programRevisionOpen.id}/revisions`, {
      body: { title: `TB T11 Revisi Terbuka ${RUN_TAG}` },
    });
    expectOk(revisionOpen, assert, 'buat revisi (OPEN)');
    record('seam 6 OPEN: revisi dibuat', {
      programId: programRevisionOpen.id,
      revisionId: revisionOpen.body.data?.id ?? null,
      status: revisionOpen.status,
    });

    const revisionClosed = await admin.post(`/api/v1/programs/${programRevisionClosed.id}/revisions`, {
      body: { title: `TB T11 Revisi Tertutup ${RUN_TAG}` },
    });
    record('seam 6 CLOSED: revisi ditolak', {
      request: { route: 'POST /api/v1/programs/:id/revisions', programId: programRevisionClosed.id },
      response: revisionClosed.body,
      status: revisionClosed.status,
    });
    expectRefused(revisionClosed, assert, 'buat revisi (CLOSED)');
    assert(
      (await prisma.programKerjaRevision.count({ where: { programKerjaId: programRevisionClosed.id } })) === 0,
      'penolakan revisi tidak boleh menyisakan baris revisi',
    );

    /* ------------------------------------------------------------------ *
     * 8. Seam 7 — transisi publikasi
     * ------------------------------------------------------------------ */

    const transitionOpen = await admin.post(`/api/v1/programs/${programTransitionOpen.id}/transition`, {
      body: { status: 'SUBMITTED' },
    });
    expectOk(transitionOpen, assert, 'transisi publikasi (OPEN)');
    assert(
      (await prisma.programKerja.findUnique({ where: { id: programTransitionOpen.id } }))
        ?.publicationStatus === 'SUBMITTED',
      'transisi OPEN harus benar-benar menaikkan status publikasi',
    );
    record('seam 7 OPEN: transisi DRAFT→SUBMITTED berhasil', {
      programId: programTransitionOpen.id,
      status: transitionOpen.status,
    });

    const transitionClosed = await admin.post(`/api/v1/programs/${programTransitionClosed.id}/transition`, {
      body: { status: 'SUBMITTED' },
    });
    record('seam 7 CLOSED: transisi publikasi ditolak', {
      request: { route: 'POST /api/v1/programs/:id/transition', to: 'SUBMITTED' },
      response: transitionClosed.body,
      status: transitionClosed.status,
    });
    expectRefused(transitionClosed, assert, 'transisi publikasi (CLOSED)');
    assert(
      (await prisma.programKerja.findUnique({ where: { id: programTransitionClosed.id } }))
        ?.publicationStatus === 'DRAFT',
      'penolakan transisi tidak boleh mengubah status publikasi',
    );

    /* ------------------------------------------------------------------ *
     * 9. Seam 8 — tulis master Divisi
     * ------------------------------------------------------------------ */

    const divisionOpen = await suOpenClient.post('/api/v1/masters/divisions', {
      body: {
        name: `TB T11 Divisi Baru ${RUN_TAG}`,
        commissariatId: commissariat.id,
        periodId: openPeriod.id,
      },
    });
    expectOk(divisionOpen, assert, 'tulis Divisi (OPEN)');
    record('seam 8 OPEN: Divisi dibuat', {
      status: divisionOpen.status,
      divisionId: divisionOpen.body.data?.id ?? null,
    });

    const divisionClosed = await suClosedClient.post('/api/v1/masters/divisions', {
      body: {
        name: `TB T11 Divisi Tertutup ${RUN_TAG}`,
        commissariatId: commissariat.id,
        periodId: closedPeriod.id,
      },
    });
    record('seam 8 CLOSED: tulis Divisi ditolak', {
      request: { route: 'POST /api/v1/masters/divisions', period: closedPeriod.label },
      response: divisionClosed.body,
      status: divisionClosed.status,
    });
    expectRefused(divisionClosed, assert, 'tulis Divisi (CLOSED)');
    assert(
      (await prisma.division.count({ where: { periodId: closedPeriod.id, name: `TB T11 Divisi Tertutup ${RUN_TAG}` } })) === 0,
      'penolakan tulis Divisi tidak boleh menyisakan baris Divisi',
    );

    /* ------------------------------------------------------------------ *
     * 10. Seam 9 — persetujuan pengajuan akun
     * ------------------------------------------------------------------ */

    const requestOpen = await suOpenClient.post('/api/v1/cms-account-requests', {
      body: { operationKey: `tb-t11-open-${RUN_TAG}`, divisionId: divisionsOpen[2].id },
    });
    expectOk(requestOpen, assert, 'ajukan akun (OPEN)');
    const requestOpenId = requestOpen.body.data?.request?.requestId;
    assert(requestOpenId, `respons pengajuan OPEN harus memuat requestId: ${JSON.stringify(requestOpen.body)}`);
    const approveOpen = await admin.post(`/api/v1/cms-account-requests/${requestOpenId}/approve`, { body: {} });
    expectOk(approveOpen, assert, 'setujui pengajuan akun (OPEN)');
    record('seam 9 OPEN: pengajuan disetujui', {
      status: approveOpen.status,
      requestId: requestOpenId,
      submitStatus: requestOpen.status,
      approveStatus: approveOpen.status,
    });

    const approveClosed = await admin.post(
      `/api/v1/cms-account-requests/${pendingRequest.id}/approve`,
      { body: {} },
    );
    record('seam 9 CLOSED: persetujuan pengajuan ditolak', {
      request: { route: `POST /api/v1/cms-account-requests/:id/approve`, requestId: pendingRequest.id },
      response: approveClosed.body,
      status: approveClosed.status,
    });
    expectRefused(approveClosed, assert, 'setujui pengajuan akun (CLOSED)');
    const pendingAfter = await prisma.accountRequest.findUnique({
      where: { id: pendingRequest.id },
      select: { status: true, resultingAccountId: true },
    });
    assert(
      pendingAfter?.status === 'PENDING',
      `pengajuan PENDING harus tetap PENDING setelah penolakan, dapat ${pendingAfter?.status}`,
    );
    assert(pendingAfter.resultingAccountId === null, 'penolakan tidak boleh menautkan akun hasil');
    record('state DB pengajuan setelah penolakan', pendingAfter);

    /* ------------------------------------------------------------------ *
     * 11. Klausa 10 — Berita tetap dapat ditulis pada Periode tertutup
     * ------------------------------------------------------------------ */

    const newsAdmin = await admin.post('/api/v1/news', {
      body: {
        title: `TB T11 Berita Admin ${RUN_TAG}`,
        excerpt: 'Berita Admin pada Periode tertutup.',
        content: 'Isi berita fixture untuk membuktikan Berita tidak terikat Periode.',
        category: 'KEGIATAN',
      },
    });
    expectOk(newsAdmin, assert, 'tulis Berita (Admin, CLOSED)');
    const newsSecretary = await suClosedClient.post('/api/v1/news', {
      body: {
        title: `TB T11 Berita Sekretaris ${RUN_TAG}`,
        excerpt: 'Berita Sekretaris pada Periode tertutup.',
        content: 'Isi berita fixture dari akun yang Periode-nya sudah ditutup.',
        category: 'KEGIATAN',
      },
    });
    expectOk(newsSecretary, assert, 'tulis Berita (Sekretaris, CLOSED)');
    record('klausa 10: Berita tetap dapat ditulis saat Periode tertutup', {
      adminStatus: newsAdmin.status,
      adminId: newsAdmin.body.data?.id ?? null,
      sekretarisStatus: newsSecretary.status,
      sekretarisId: newsSecretary.body.data?.id ?? null,
      periodMasih: (await prisma.period.findUnique({ where: { id: closedPeriod.id }, select: { lifecycleStatus: true } }))?.lifecycleStatus,
    });

    /* ------------------------------------------------------------------ *
     * 12. Klausa 11 — koreksi Admin beralasan tetap diperbolehkan
     * ------------------------------------------------------------------ */

    const targets = await admin.get(
      `/api/v1/cms-admin-corrections/periods/${closedPeriod.id}/targets?kind=AWARDEE`,
    );
    expectOk(targets, assert, 'daftar target koreksi (CLOSED)');
    const targetRow = (targets.body.data?.awardees ?? []).find((row) => row.id === correctionTarget.id);
    assert(targetRow, `target koreksi harus terdaftar: ${JSON.stringify((targets.body.data?.awardees ?? []).map((r) => r.id))}`);
    record('klausa 11: target koreksi tersedia', {
      baselineVersion: targetRow.baselineVersion,
      publicationStatus: targetRow.publicationStatus,
    });

    const reason = `Koreksi fixture skenario 11 untuk Awardee periode tertutup (${RUN_TAG}).`;
    const startCorrection = await admin.post('/api/v1/cms-admin-corrections', {
      body: {
        kind: 'AWARDEE',
        commissariatId: commissariat.id,
        periodId: closedPeriod.id,
        targetId: correctionTarget.id,
        baselineVersion: targetRow.baselineVersion,
        reason,
      },
    });
    expectOk(startCorrection, assert, 'mulai koreksi (CLOSED)');
    const correctionId = startCorrection.body.data?.correctionId;
    assert(correctionId, 'respons koreksi harus memuat correctionId');
    assert(
      startCorrection.body.data?.outcome === 'PREVIEW_READY',
      `koreksi awal harus PREVIEW_READY, dapat ${startCorrection.body.data?.outcome}`,
    );

    const saveCorrection = await admin.patch(`/api/v1/cms-admin-corrections/${correctionId}`, {
      body: { payload: { name: `TB T11 Awardee Terkoreksi ${RUN_TAG}` } },
    });
    expectOk(saveCorrection, assert, 'simpan koreksi (CLOSED)');
    assert(
      saveCorrection.body.data?.outcome === 'SAVED',
      `koreksi tersimpan harus SAVED, dapat ${saveCorrection.body.data?.outcome}`,
    );

    const commitCorrection = await admin.post(`/api/v1/cms-admin-corrections/${correctionId}/commit`, {
      body: {},
    });
    expectOk(commitCorrection, assert, 'terapkan koreksi (CLOSED)');
    assert(
      commitCorrection.body.data?.outcome === 'APPLIED',
      `koreksi harus APPLIED, dapat ${commitCorrection.body.data?.outcome}`,
    );
    const corrected = await prisma.membership.findUnique({
      where: { id: correctionTarget.id },
      select: { name: true, contentVersion: true, periodId: true },
    });
    assert(
      corrected?.name === `TB T11 Awardee Terkoreksi ${RUN_TAG}`,
      `koreksi harus mengubah data terbit, dapat "${corrected?.name}"`,
    );
    const lifecycleAfterCorrection = await prisma.period.findUnique({
      where: { id: closedPeriod.id },
      select: { lifecycleStatus: true },
    });
    assert(
      lifecycleAfterCorrection?.lifecycleStatus === 'CLOSED',
      'koreksi tidak boleh membuka kembali Periode yang ditutup',
    );
    record('klausa 11: koreksi Admin beralasan diterapkan', {
      correctionId,
      outcome: commitCorrection.body.data.outcome,
      correctedName: corrected.name,
      contentVersion: corrected.contentVersion,
      periodLifecycle: lifecycleAfterCorrection.lifecycleStatus,
    });

    log(
      `batas Periode tertutup: 9 seam tulis ber-scope ditolak 403 FORBIDDEN pada Periode tertutup ` +
        `dan berhasil pada Periode terbuka; Berita tetap dapat ditulis; koreksi Admin beralasan diterapkan ` +
        `tanpa membuka kembali Periode`,
    );
  },
};
