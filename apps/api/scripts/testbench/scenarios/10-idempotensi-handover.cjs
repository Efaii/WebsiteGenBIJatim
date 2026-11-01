'use strict';

/**
 * Skenario 10 — idempotensi & handover akun (T09 / #139).
 *
 * Semua klaim dijalankan lewat HTTP nyata pada endpoint yang benar, dan
 * diverifikasi terhadap DB klon:
 *
 *   1. `POST /api/v1/cms-accounts` dengan kunci idempoten yang sama →
 *      `replayed: true` dengan id yang sama (D6: endpoint provisioning, BUKAN
 *      `/cms-account-requests`).
 *   2. Tiga submit reset bersamaan dengan `operationKey` identik →
 *      `200,200,200` dengan id yang sama; DB tepat satu baris (AC-4).
 *   3. Payload berbeda dengan `operationKey` sama → `409`.
 *   4. Approval pengajuan akun `CREATE`: `recipientAccountId` adalah PENGAJU,
 *      pengaju dapat membuka sekali, Divisi lain ditolak.
 *   5. Password dan sesi lama tidak berlaku setelah reset — dibuktikan dengan
 *      **percobaan login nyata**, bukan pembacaan kolom.
 */

const bcrypt = require('bcrypt');
const {
  resolveAlfaScope,
  ensureSuAccount,
  ensureRoleAccount,
  ensureFixtureDivisions,
  cleanupFixtureAccounts,
  cleanupFixtureAccountsByPrefix,
  FIXTURE_PASSWORD,
} = require('./support/accounts-fixture.cjs');
const { createClient } = require('../harness.cjs');

const ADMIN_USERNAME = 'tb-admin';
const SU_USERNAME = 'tb-su-alfa';
const PREFERRED_DIVISIONS = [
  'TB Divisi Media Komunikasi',
  'TB Divisi Kesehatan',
  'TB Divisi Sosial',
  'TB Divisi Kewirausahaan',
  'TB Divisi Lingkungan',
  'TB Divisi Pendidikan',
];
const UNIQUE = Date.now().toString(36).slice(-6);

/** Client baru + login, supaya cookie antar-peran tidak tercampur. */
async function loginAs(baseUrl, username, password) {
  const client = createClient(baseUrl);
  const response = await client.post('/api/v1/auth/login', { body: { username, password } });
  return { client, status: response.status, body: response.body };
}

module.exports = {
  name: '10-idempotensi-dan-handover-akun',
  async run({ api, prisma, record, assert, log }) {
    const { commissariat, period, divisions } = await resolveAlfaScope(prisma);

    const usernameCreate = `tb-idem-create-${UNIQUE}`;
    const usernameTarget = `tb-idem-target-${UNIQUE}`;
    const usernameOther = `tb-idem-other-${UNIQUE}`;

    /*
     * Bersihkan sisa run lebih dulu; pembersihan setelahnya justru akan
     * menghapus akun yang baru saja dibuat skenario ini.
     *
     * `tb-su-alfa` SENGAJA tidak ikut dihapus: akun itu milik fixture bersama
     * dan dapat sudah memiliki pratinjau impor (FK `Restrict`, kolom NOT NULL)
     * dari skenario 02. Penugasan scope-nya cukup dipulihkan lewat
     * `ensureSuAccount` yang bersifat upsert.
     */
    await prisma.accountRequest.deleteMany({
      where: { commissariatId: commissariat.id, periodId: period.id },
    });
    await cleanupFixtureAccounts(prisma, {
      usernames: [usernameCreate, usernameTarget, usernameOther],
      divisionIds: [],
    });
    /*
     * Sisa run yang gagal di tengah juga dibersihkan: akun ber-prefix `t09-`
     * atau `tb-idem-` yang tertinggal memegang `activeScopeKey` dan membuat
     * pemilihan Divisi bebas gagal pada run berikutnya.
     */
    await cleanupFixtureAccountsByPrefix(prisma, ['tb-idem-', 't09-'], {
      keepUsernames: [SU_USERNAME, 'tb-admin', 'tb-sekdiv-alfa'],
    });

    /*
     * Akun HASIL PERSETUJUAN CREATE dibuat server dengan username turunan
     * (mis. `tb-alfa-tb-t09-divisi-2-…`), jadi pembersihan ber-prefix di atas
     * tidak menjangkaunya. Sisa itu tetap memegang `activeScopeKey` Divisi
     * handover dan membuat run BERIKUTNYA gagal 409 pada langkah approval.
     * Bersihkan lewat kepemilikan Divisi fixture skenario ini.
     */
    const t09Divisions = await prisma.division.findMany({
      where: {
        commissariatId: commissariat.id,
        periodId: period.id,
        name: { startsWith: 'TB T09 Divisi ' },
      },
      select: { id: true },
    });
    if (t09Divisions.length > 0) {
      await cleanupFixtureAccounts(prisma, {
        usernames: [],
        divisionIds: t09Divisions.map((division) => division.id),
      });
    }

    const su = await ensureSuAccount(prisma, commissariat.id, period.id);
    /*
     * Divisi fixture milik skenario ini, bukan Divisi bersama: setiap akun
     * fixture memerlukan `activeScopeKey` unik, dan memakai Divisi bersama
     * membuat hasilnya bergantung pada skenario lain yang kebetulan berjalan.
     */
    const [divisionCreate, divisionHandover, divisionTarget, divisionOther] = await ensureFixtureDivisions(prisma, {
      commissariatId: commissariat.id,
      periodId: period.id,
      tag: 'T09',
      count: 4,
    });

    record('scope uji', {
      period: period.label,
      divisionCreate: divisionCreate.name,
      divisionTarget: divisionTarget.name,
      divisionOther: divisionOther.name,
      divisionHandover: divisionHandover.name,
      sekum: SU_USERNAME,
    });

    const admin = await loginAs(api.baseUrl, ADMIN_USERNAME, FIXTURE_PASSWORD);
    assert(admin.status === 200, `login Admin global harus 200, dapat ${admin.status}`);
    const suLogin = await loginAs(api.baseUrl, SU_USERNAME, FIXTURE_PASSWORD);
    assert(suLogin.status === 200, `login Sekretaris umum harus 200, dapat ${suLogin.status}`);
    const suClient = suLogin.client;
    const adminClient = admin.client;

    /* ---------------- 1. CREATE idempoten pada endpoint yang benar (D6) ---------------- */

    const createKey = `t09-create-${UNIQUE}`;
    const createPayload = {
      role: 'SEKRETARIS_DIVISI',
      username: usernameCreate,
      name: 'TB Sekretaris Divisi Idempoten',
      commissariatId: commissariat.id,
      periodId: period.id,
      divisionId: divisionCreate.id,
      operationKey: createKey,
    };
    const firstCreate = await adminClient.post('/api/v1/cms-accounts', { body: createPayload });
    assert(
      firstCreate.status === 200 || firstCreate.status === 201,
      `POST /api/v1/cms-accounts harus 200/201, dapat ${firstCreate.status}: ${JSON.stringify(firstCreate.body)}`,
    );
    const createdId = firstCreate.body.data?.id;
    assert(createdId, `respons pembuatan harus memuat id: ${JSON.stringify(firstCreate.body)}`);
    assert(firstCreate.body.data.replayed === false, 'pembuatan pertama bukan replay');

    const replayCreate = await adminClient.post('/api/v1/cms-accounts', { body: createPayload });
    record('replay POST /v1/cms-accounts', {
      status: replayCreate.status,
      replayed: replayCreate.body.data?.replayed ?? null,
      id: replayCreate.body.data?.id ?? null,
    });
    assert(
      replayCreate.status === 200 || replayCreate.status === 201,
      `replay kunci sama harus 200/201, dapat ${replayCreate.status}: ${JSON.stringify(replayCreate.body)}`,
    );
    assert(replayCreate.body.data?.replayed === true, 'kunci idempoten sama harus melaporkan `replayed: true`');
    assert(
      replayCreate.body.data?.id === createdId,
      `replay harus mengembalikan id yang sama (${createdId}), dapat ${replayCreate.body.data?.id}`,
    );
    const userRows = await prisma.user.count({ where: { username: usernameCreate } });
    assert(userRows === 1, `replay tidak boleh membuat user kedua, dapat ${userRows}`);
    record('DB setelah replay', { userDenganUsername: userRows, akunId: createdId });

    /* --------------- 2. akun target & password pembuktian login nyata --------------- */

    const target = await ensureRoleAccount(prisma, {
      username: usernameTarget,
      name: 'TB Sekretaris Divisi Target Reset',
      role: 'SEKRETARIS_DIVISI',
      commissariatId: commissariat.id,
      periodId: period.id,
      divisionId: divisionTarget.id,
    });
    /*
     * `other` harus merupakan TARGET RESET YANG SAH pada scope Sekretaris umum:
     * tanpa penugasan aktif, `inspectResetTarget` menolaknya lebih dulu dengan
     * 403 `NO_ACTIVE_ASSIGNMENT`, sehingga pemeriksaan "kunci sama, payload
     * berbeda → 409" tidak pernah tercapai dan AC-4 tidak benar-benar diuji.
     * Ia sengaja memakai Divisi fixture KEEMPAT (bukan Divisi bersama) supaya
     * klaim `activeScopeKey`-nya tidak bertabrakan dengan skenario lain.
     * Penolakan otorisasi pihak lain diuji terpisah pada langkah 5.
     */
    const other = await ensureRoleAccount(prisma, {
      username: usernameOther,
      name: 'TB Sekretaris Divisi Lain',
      role: 'SEKRETARIS_DIVISI',
      commissariatId: commissariat.id,
      periodId: period.id,
      divisionId: divisionOther.id,
    });

    /*
     * Password akun target ditetapkan ke nilai yang diketahui supaya "password
     * lama mati setelah reset" dapat dibuktikan dengan AUTENTIKASI nyata,
     * bukan dengan membaca kolom hash.
     */
    const stalePassword = `tb-lama-${UNIQUE}`;
    await prisma.user.update({
      where: { id: target.userId },
      data: { password: await bcrypt.hash(stalePassword, 10) },
    });

    const targetBefore = await loginAs(api.baseUrl, usernameTarget, stalePassword);
    assert(targetBefore.status === 200, `password lama harus berlaku sebelum reset, dapat ${targetBefore.status}`);
    record('login password lama SEBELUM reset', { status: targetBefore.status });

    /* ------------- 3. tiga submit reset bersamaan, operationKey identik (AC-4) ------------- */

    const resetKey = `t09-reset-${UNIQUE}`;
    const resetPayload = { targetAccountId: target.id, operationKey: resetKey };
    const trio = await Promise.all([
      suClient.post('/api/v1/cms-credential-resets', { body: resetPayload }),
      suClient.post('/api/v1/cms-credential-resets', { body: resetPayload }),
      suClient.post('/api/v1/cms-credential-resets', { body: resetPayload }),
    ]);
    const trioStatuses = trio.map((response) => response.status);
    const trioIds = trio.map((response) => response.body.data?.request?.requestId ?? null);
    record('tiga submit reset bersamaan', {
      statuses: trioStatuses,
      ids: trioIds,
      replayed: trio.map((response) => response.body.data?.replayed ?? null),
    });
    assert(
      trioStatuses.every((status) => status === 200),
      `tiga submit identik harus 200,200,200 (AC-4); dapat ${JSON.stringify(trioStatuses)}: ${JSON.stringify(trio.map((r) => r.body))}`,
    );
    assert(
      trioIds[0] && trioIds.every((id) => id === trioIds[0]),
      `tiga submit identik harus menghasilkan id yang sama; dapat ${JSON.stringify(trioIds)}`,
    );
    const resetRows = await prisma.accountRequest.count({
      where: { targetAccountId: target.id, kind: 'CREDENTIAL_RESET' },
    });
    assert(resetRows === 1, `DB harus memuat tepat satu permintaan reset, dapat ${resetRows}`);
    record('DB setelah tiga submit', { barisPermintaanReset: resetRows });

    /* ------------------ 4. payload berbeda dengan operationKey sama → 409 ------------------ */

    const differentPayload = await suClient.post('/api/v1/cms-credential-resets', {
      body: { targetAccountId: other.id, operationKey: resetKey },
    });
    record('kunci sama, payload berbeda', {
      status: differentPayload.status,
      code: differentPayload.body?.error?.code ?? null,
      fields: differentPayload.body?.error?.fields ?? null,
    });
    assert(
      differentPayload.status === 409,
      `payload berbeda dengan kunci operasi sama harus 409, dapat ${differentPayload.status}: ${JSON.stringify(differentPayload.body)}`,
    );
    const otherRows = await prisma.accountRequest.count({ where: { targetAccountId: other.id } });
    assert(otherRows === 0, `kunci yang dipakai ulang tidak boleh membuat permintaan kedua, dapat ${otherRows}`);

    /* --------------- 5. approval CREATE: penerima = PENGAJU, pihak lain ditolak --------------- */

    const createRequest = await suClient.post('/api/v1/cms-account-requests', {
      body: { divisionId: divisionHandover.id, operationKey: `t09-handover-${UNIQUE}` },
    });
    assert(
      createRequest.status === 200,
      `pengajuan CREATE harus 200, dapat ${createRequest.status}: ${JSON.stringify(createRequest.body)}`,
    );
    const handoverRequestId = createRequest.body.data?.request?.requestId;
    assert(handoverRequestId, `pengajuan harus memuat id: ${JSON.stringify(createRequest.body)}`);

    const approve = await adminClient.post(`/api/v1/cms-account-requests/${handoverRequestId}/approve`, { body: {} });
    assert(approve.status === 200, `approval CREATE harus 200, dapat ${approve.status}: ${JSON.stringify(approve.body)}`);
    const resultingAccountId = approve.body.data?.account?.id ?? approve.body.data?.request?.resultingAccount?.id ?? null;
    record('approval CREATE', { resultingAccountId });
    assert(resultingAccountId, `approval harus menautkan akun hasil: ${JSON.stringify(approve.body)}`);

    const delivered = await prisma.credentialDelivery.findFirst({
      where: { purpose: 'CREATE', targetAccountId: resultingAccountId },
      orderBy: { createdAt: 'desc' },
    });
    assert(delivered, 'approval CREATE harus membuat delivery kredensial');
    record('delivery pengajuan CREATE', {
      deliveryId: delivered.id,
      recipientAccountId: delivered.recipientAccountId,
      createdByAccountId: delivered.createdByAccountId,
      pengajuAccountId: su.id,
    });
    assert(
      delivered.recipientAccountId === su.id,
      `recipientAccountId harus PENGAJU (${su.id}), dapat ${delivered.recipientAccountId} (B2)`,
    );

    const openAsRequester = await suClient.post(`/api/v1/cms-accounts/credentials/${delivered.id}/open`, { body: {} });
    record('pengaju membuka kredensial', {
      status: openAsRequester.status,
      punyaPassword: typeof openAsRequester.body.data?.credential?.temporaryPassword === 'string',
    });
    assert(
      openAsRequester.status === 200,
      `pengaju harus dapat membuka kredensial, dapat ${openAsRequester.status}: ${JSON.stringify(openAsRequester.body)}`,
    );
    assert(
      typeof openAsRequester.body.data?.credential?.temporaryPassword === 'string' &&
        openAsRequester.body.data.credential.temporaryPassword.length > 0,
      'pembukaan pertama harus menampilkan password sementara',
    );

    const otherLogin = await loginAs(api.baseUrl, usernameOther, FIXTURE_PASSWORD);
    assert(otherLogin.status === 200, `login sekretaris lain harus 200, dapat ${otherLogin.status}`);
    const openAsOther = await otherLogin.client.post(`/api/v1/cms-accounts/credentials/${delivered.id}/open`, {
      body: {},
    });
    record('Divisi lain mencoba membuka kredensial yang sama', {
      status: openAsOther.status,
      code: openAsOther.body?.error?.code ?? null,
    });
    assert(openAsOther.status === 403, `sekretaris lain harus 403, dapat ${openAsOther.status} (B2)`);

    /* ---------- 6. password & sesi lama mati setelah reset — login NYATA ---------- */

    const targetSession = targetBefore.client;
    const approveReset = await adminClient.post(`/api/v1/cms-credential-resets/${trioIds[0]}/approve`, { body: {} });
    assert(
      approveReset.status === 200,
      `approval reset harus 200, dapat ${approveReset.status}: ${JSON.stringify(approveReset.body)}`,
    );
    record('approval reset', { status: approveReset.status });

    const sessionAfterReset = await targetSession.get('/api/v1/auth/me');
    record('sesi lama setelah reset', { status: sessionAfterReset.status });
    assert(sessionAfterReset.status === 401, `sesi lama harus dicabut, dapat ${sessionAfterReset.status}`);

    const targetAfter = await loginAs(api.baseUrl, usernameTarget, stalePassword);
    record('login password lama SETELAH reset', { status: targetAfter.status });
    assert(targetAfter.status === 401, `password lama harus mati setelah reset, dapat ${targetAfter.status}`);

    const resetDelivery = await prisma.credentialDelivery.findFirst({
      where: { purpose: 'RESET', targetAccountId: target.id },
      orderBy: { createdAt: 'desc' },
    });
    assert(resetDelivery, 'approval reset harus membuat delivery RESET');
    const openReset = await suClient.post(`/api/v1/cms-accounts/credentials/${resetDelivery.id}/open`, { body: {} });
    assert(openReset.status === 200, `pengaju harus dapat membuka kredensial reset, dapat ${openReset.status}`);
    const newPassword = openReset.body.data?.credential?.temporaryPassword;
    assert(typeof newPassword === 'string' && newPassword.length > 0, 'kredensial reset harus memuat password sementara');

    const targetNew = await loginAs(api.baseUrl, usernameTarget, newPassword);
    record('login password BARU setelah reset', { status: targetNew.status });
    assert(targetNew.status === 200, `password baru harus dapat login, dapat ${targetNew.status}`);

    const accountAfter = await prisma.cmsAccount.findUnique({
      where: { id: target.id },
      select: {
        id: true,
        role: true,
        status: true,
        passwordVersion: true,
        mustChangePassword: true,
        user: { select: { username: true } },
        assignments: { select: { divisionId: true } },
      },
    });
    record('akun target setelah reset (tidak dibuat ulang)', accountAfter);
    assert(accountAfter?.user.username === usernameTarget, 'reset tidak boleh mengubah username');
    assert(accountAfter.role === 'SEKRETARIS_DIVISI', 'reset tidak boleh mengubah peran');

    /* ----------------------------- bersih-bersih akhir ------------------------------- */

    await cleanupFixtureAccounts(prisma, {
      usernames: [usernameCreate, usernameTarget, usernameOther],
      /*
       * Termasuk akun hasil approval CREATE yang username-nya dibuat server:
       * ia memegang Divisi handover dan akan menggagalkan run berikutnya.
       */
      divisionIds: [divisionCreate.id, divisionHandover.id, divisionTarget.id, divisionOther.id],
    });
    log(
      `idempotensi & handover: replay CREATE id sama, 3 submit reset ${JSON.stringify(trioStatuses)} satu baris, password lama mati, penerima = pengaju`,
    );
  },
};
