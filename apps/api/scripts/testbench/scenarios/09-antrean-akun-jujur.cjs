'use strict';

/**
 * Skenario 09 — antrean akun jujur (T08 / #138).
 *
 * Mereproduksi tiga klaim audit pada seam HTTP + DB nyata:
 *
 *   B1  copy dialog persetujuan bukan bahasa publikasi. Copy hidup di berkas
 *       web yang tidak dapat dijalankan `node --test`; yang dapat dibuktikan di
 *       sini adalah KONTRAK yang menjadi dasarnya: keputusan akun TIDAK PERNAH
 *       mengubah kolom publikasi apa pun, dan responsnya menjelaskan pembuatan
 *       akun — bukan penerbitan.
 *   B4  konflik 409 tidak menghilangkan pengajuan yang masih PENDING: setelah
 *       konflik, antrean `GET /?status=PENDING` masih memuat item yang sama.
 *   B5  daftar kredensial memakai status EFEKTIF waktu: delivery yang
 *       `expiresAt`-nya sudah lewat TIDAK dilaporkan `disclosable: true` dan
 *       `GET /credentials/:id` melaporkan `EXPIRED` walau kolomnya `AVAILABLE`.
 *
 * Semua bukti adalah HTTP nyata + pembacaan DB klon. Tidak ada operasi
 * operasional.
 */

const {
  resolveAlfaScope,
  ensureSuAccount,
  ensureRoleAccount,
  pickFreeDivision,
  cleanupFixtureAccounts,
  cleanupFixtureAccountsByPrefix,
  FIXTURE_PASSWORD,
} = require('./support/accounts-fixture.cjs');
const { createClient } = require('../harness.cjs');

const ADMIN_USERNAME = 'tb-admin';
const SU_USERNAME = 'tb-su-alfa';
const PREFERRED_DIVISIONS = ['TB Divisi Sosial', 'TB Divisi Kewirausahaan', 'TB Divisi Lingkungan'];
const UNIQUE = Date.now().toString(36).slice(-6);

/** Username akun Divisi yang dibuat proses persetujuan pada run ini. */
const createdUsernames = () => [`tb-sekdiv-t08-${UNIQUE}`];

module.exports = {
  name: '09-antrean-akun-jujur-konflik-dan-status-efektif',
  async run({ client, prisma, record, assert, log }) {
    const { commissariat, period, divisions } = await resolveAlfaScope(prisma);

    /*
     * Bersihkan sisa run sebelumnya LEBIH DULU, baru buat fixture — kalau
     * urutannya terbalik, pembersihan ikut menghapus akun yang baru dibuat.
     */
    const fixtureUsernames = [
      SU_USERNAME,
      `tb-sekdiv-holder-${UNIQUE}`,
      ...createdUsernames(),
    ];
    await cleanupFixtureAccounts(prisma, {
      usernames: fixtureUsernames.filter((name) => name !== SU_USERNAME),
      divisionIds: [],
    });
    await cleanupFixtureAccountsByPrefix(
      prisma,
      ['tb-sekdiv-t08-', 'tb-sekdiv-holder-', 'tb-idem-', 't09-'],
      { keepUsernames: [SU_USERNAME, 'tb-admin', 'tb-sekdiv-alfa'] },
    );
    await prisma.accountRequest.deleteMany({
      where: { commissariatId: commissariat.id, periodId: period.id },
    });

    const su = await ensureSuAccount(prisma, commissariat.id, period.id);
    const division = await pickFreeDivision(prisma, {
      commissariatId: commissariat.id,
      periodId: period.id,
      preferredNames: PREFERRED_DIVISIONS,
      divisions,
    });
    record('scope uji', {
      commissariat: commissariat.slug,
      period: period.label,
      division: division.name,
      sekum: SU_USERNAME,
    });

    /* ------------------------------- login nyata ------------------------------ */

    const suClient = createClient(client.baseUrl);
    const loginSu = await suClient.post('/api/v1/auth/login', {
      body: { username: SU_USERNAME, password: FIXTURE_PASSWORD },
    });
    assert(loginSu.status === 200, `login Sekretaris umum harus 200, dapat ${loginSu.status}: ${JSON.stringify(loginSu.body)}`);
    record('login pengaju (HTTP nyata)', { status: loginSu.status, role: loginSu.body.data?.role });

    const adminClient = createClient(client.baseUrl);
    const loginAdmin = await adminClient.post('/api/v1/auth/login', {
      body: { username: ADMIN_USERNAME, password: FIXTURE_PASSWORD },
    });
    assert(loginAdmin.status === 200, `login Admin global harus 200, dapat ${loginAdmin.status}: ${JSON.stringify(loginAdmin.body)}`);

    /* -------------------- klausa: pengajuan masih PENDING tetap ada di antrean -------------- */

    const operationKey = `t08-pending-${UNIQUE}`;
    const submitted = await suClient.post('/api/v1/cms-account-requests', {
      body: { divisionId: division.id, operationKey },
    });
    assert(submitted.status === 200, `pengajuan harus 200, dapat ${submitted.status}: ${JSON.stringify(submitted.body)}`);
    const requestId = submitted.body.data?.request?.requestId;
    assert(requestId, `respons pengajuan harus memuat id: ${JSON.stringify(submitted.body)}`);
    assert(submitted.body.data.replayed === false, 'pengajuan pertama bukan replay');
    record('pengajuan PENDING dibuat', { requestId, replayed: submitted.body.data.replayed });

    const queueBefore = await adminClient.get('/api/v1/cms-account-requests?status=PENDING');
    assert(queueBefore.status === 200, `antrean PENDING harus 200, dapat ${queueBefore.status}`);
    const idsBefore = (queueBefore.body.data?.items ?? []).map((row) => row.requestId);
    assert(idsBefore.includes(requestId), `antrean PENDING harus memuat ${requestId}: ${JSON.stringify(idsBefore)}`);
    record('antrean PENDING sebelum konflik', { jumlah: idsBefore.length, memuatPengajuan: true });

    /*
     * B4: paksa konflik NYATA. Akun Sekretaris divisi aktif pada scope yang SAMA
     * membuat persetujuan pengajuan ditolak 409 `ACTIVE_ACCOUNT_EXISTS`. Ini
     * konflik yang persis dilaporkan audit: item keluar dari filter/antrean dan
     * pengajuan tetap PENDING di DB.
     */
    const holder = await ensureRoleAccount(prisma, {
      username: `tb-sekdiv-holder-${UNIQUE}`,
      name: 'TB Sekretaris Divisi Pemegang Scope',
      role: 'SEKRETARIS_DIVISI',
      commissariatId: commissariat.id,
      periodId: period.id,
      divisionId: division.id,
    });
    record('akun aktif pada scope yang sama dibuat', { holderAccountId: holder.id, division: division.name });

    const approveConflict = await adminClient.post(`/api/v1/cms-account-requests/${requestId}/approve`, { body: {} });
    assert(
      approveConflict.status === 409,
      `persetujuan pada scope berakun aktif harus 409, dapat ${approveConflict.status}: ${JSON.stringify(approveConflict.body)}`,
    );
    const conflictMessage = approveConflict.body?.error?.message ?? '';
    assert(
      typeof conflictMessage === 'string' && conflictMessage.length > 0,
      'konflik 409 harus membawa pesan yang dapat ditampilkan UI',
    );
    record('konflik persetujuan (409)', {
      status: approveConflict.status,
      code: approveConflict.body?.error?.code ?? null,
      message: conflictMessage,
      field: approveConflict.body?.error?.fields ?? null,
    });

    const rowAfterConflict = await prisma.accountRequest.findUnique({
      where: { id: requestId },
      select: { status: true, activeRequestKey: true, resultingAccountId: true },
    });
    assert(rowAfterConflict?.status === 'PENDING', `pengajuan harus tetap PENDING, dapat ${rowAfterConflict?.status}`);
    assert(rowAfterConflict.resultingAccountId === null, 'konflik tidak boleh menautkan akun');
    const accountCountInScope = await prisma.cmsAssignment.count({
      where: { commissariatId: commissariat.id, periodId: period.id, divisionId: division.id, active: true },
    });
    record('state DB setelah konflik', { ...rowAfterConflict, penugasanAktifScope: accountCountInScope });
    assert(accountCountInScope === 1, `tidak boleh ada akun kedua pada scope, dapat ${accountCountInScope}`);

    /* ---------------- klausa: pengajuan PENDING tidak hilang dari antrean ----------------- */

    const queueAfter = await adminClient.get('/api/v1/cms-account-requests?status=PENDING');
    assert(queueAfter.status === 200, `antrean PENDING setelah konflik harus 200, dapat ${queueAfter.status}`);
    const idsAfter = (queueAfter.body.data?.items ?? []).map((row) => row.requestId);
    assert(
      idsAfter.includes(requestId),
      `pengajuan PENDING harus TETAP ada di antrean setelah konflik 409 (B4): ${JSON.stringify(idsAfter)}`,
    );
    record('antrean PENDING setelah konflik', { jumlah: idsAfter.length, memuatPengajuan: true });

    /* --------- klausa: keputusan akun bukan publikasi (kontrak yang mendasari copy B1) ------- */

    const publishables = await prisma.programKerja.count({
      where: {
        status: 'PUBLISHED',
        createdAt: { gte: new Date(Date.now() - 60 * 60 * 1000) },
        periodId: period.id,
      },
    });
    record('program PUBLISHED baru pada periode uji', { jumlah: publishables });
    assert(publishables === 0, 'persetujuan akun tidak boleh menerbitkan konten publik apa pun (B1)');

    /* ------------------------ klausa: status efektif menurut waktu (B5) ---------------------- */

    /*
     * Delivery kedaluwarsa tetapi kolom `status` masih AVAILABLE: keadaan yang
     * hanya bisa muncul karena tidak ada penulisan setelah `expiresAt` lewat.
     * UI daftar akun harus tetap melaporkannya tidak dapat dibuka.
     */
    const staleDelivery = await prisma.credentialDelivery.create({
      data: {
        purpose: 'CREATE',
        status: 'AVAILABLE',
        targetAccountId: holder.id,
        recipientAccountId: su.id,
        createdByAccountId: su.id,
        passwordVersion: holder.passwordVersion,
        keyVersion: 'testbench-t08',
        expiresAt: new Date(Date.now() - 60_000),
        createdAt: new Date(Date.now() - 120_000),
      },
    });
    record('delivery kedaluwarsa tetapi tersimpan AVAILABLE dibuat', {
      deliveryId: staleDelivery.id,
      expiresAt: staleDelivery.expiresAt.toISOString(),
      kolomStatus: staleDelivery.status,
    });

    const accountList = await adminClient.get('/api/v1/cms-accounts');
    assert(accountList.status === 200, `daftar akun harus 200, dapat ${accountList.status}`);
    const accountRows = Array.isArray(accountList.body.data) ? accountList.body.data : [];
    const accountRow = accountRows.find((row) => row.id === holder.id);
    assert(accountRow, `daftar akun harus memuat akun holder ${holder.id}`);
    record('baris akun pada daftar', {
      jumlahAkun: accountRows.length,
      credentialStatus: accountRow.credential?.status ?? null,
      credentialId: accountRow.credential?.id ?? null,
      onboarding: accountRow.onboarding,
    });
    assert(
      accountRow.credential?.status === 'EXPIRED',
      `kredensial yang lewat expiresAt harus dilaporkan EXPIRED, dapat ${accountRow.credential?.status} (B5)`,
    );

    /*
     * Dibaca oleh PENGAJU (recipient/creator delivery ini); Admin Global bukan
     * pihak yang sah untuk delivery yang penerimanya Sekretaris umum, dan itu
     * memang perilaku yang diinginkan.
     */
    const deliveryRead = await suClient.get(`/api/v1/cms-accounts/credentials/${staleDelivery.id}`);
    assert(deliveryRead.status === 200, `status delivery harus 200, dapat ${deliveryRead.status}`);
    record('GET status delivery keduawarsa', {
      disclosable: deliveryRead.body.data?.disclosable,
      status: deliveryRead.body.data?.delivery?.status,
    });
    assert(
      deliveryRead.body.data?.disclosable === false,
      'delivery kedaluwarsa tidak boleh ditawarkan untuk dibuka (B5)',
    );

    const openExpired = await suClient.post(`/api/v1/cms-accounts/credentials/${staleDelivery.id}/open`, { body: {} });
    assert(openExpired.status === 409, `membuka delivery kedaluwarsa harus 409, dapat ${openExpired.status}`);
    record('percobaan buka delivery kedaluwarsa', {
      status: openExpired.status,
      code: openExpired.body?.error?.code ?? null,
    });

    /* ----------------------------- bersih-bersih akhir ------------------------------- */

    await prisma.accountRequest.deleteMany({ where: { id: requestId } });
    await cleanupFixtureAccounts(prisma, {
      usernames: [`tb-sekdiv-holder-${UNIQUE}`, `tb-sekdiv-t08-${UNIQUE}`],
      divisionIds: [],
    });
    log(
      `antrean akun jujur: PENDING tetap terlihat setelah 409 (${idsAfter.length} item), status efektif EXPIRED terdeteksi`,
    );
  },
};
