'use strict';

/**
 * Skenario 12 — loop onboarding 2026/2027 penuh (T02 / #132).
 *
 * Menelusuri SATU urutan baku dari nol sampai permukaan publik, seluruhnya di
 * seam HTTP nyata + pembacaan DB klon:
 *
 *   1. Periode `2026/2027` dibuat untuk SEMUA komisariat di klon, nama Divisi
 *      disalin dari periode sebelumnya, dan penyalinan diulang untuk
 *      membuktikan idempotensi.
 *   2. Akun Sekretaris umum dibuat; kredensialnya hanya dapat ditampilkan
 *      SEKALI dan responsnya memuat username, password sementara, URL login.
 *   3. Tiap Sekretaris umum login dengan password sementara, dipaksa berganti,
 *      dan password lama terbukti TIDAK berlaku lagi.
 *   4. Sekretaris umum mengajukan akun Sekretaris divisi; Admin Global melihat
 *      antrean dan menyetujui; PENERIMA kredensial adalah pengaju, bukan
 *      penyetuju.
 *   5. Penolakan yang benar: pengajuan ganda → konflik TANPA menghapus
 *      pengajuan asli; akun Sekretaris divisi duplikat ditolak.
 *   6. Sekretaris divisi membuat program → DRAFT → dokumentasi sampai batas
 *      enam → cover ditetapkan tanpa terhitung gambar ketujuh → Proposal
 *      diunggah → diajukan.
 *   7. LPJ ditolak selama DRAFT (7a) dan diterima setelah disetujui (7b).
 *   8. Admin menolak dengan catatan → Sekretaris divisi memperbaiki program
 *      yang SAMA → diajukan ulang → disetujui → diterbitkan.
 *   9. Permukaan publik: program muncul, foto termuat dari origin publik, dan
 *      Proposal/LPJ tidak pernah muncul pada respons publik mana pun.
 *
 * CATATAN FIXTUR (bukan kompromi, tetapi fakta klon):
 *   - Klon testbench berisi DUA komisariat (`tb-alfa`, `tb-beta`), bukan
 *     sembilan seperti produksi. Skenario mengiterasi SELURUH komisariat yang
 *     ADA (`findMany`) sehingga asersinya tetap sah bila fixture berubah.
 *   - `tb-beta` tidak punya Divisi pada periode mana pun, jadi penyalinan nama
 *     untuk komisariat itu menghasilkan nol baris. Fakta itu diasersi secara
 *     EKSPLISIT di langkah 1 supaya terbaca sebagai keterbatasan fixture, bukan
 *     sebagai bug yang lolos. Alur Divisi penuh (langkah 4–9) karena itu
 *     dijalankan pada komisariat yang benar-benar punya Divisi.
 */

const sharp = require('sharp');
const {
  cleanupFixtureAccounts,
  cleanupFixtureAccountsByPrefix,
  FIXTURE_PASSWORD,
} = require('./support/accounts-fixture.cjs');
const { createClient } = require('../harness.cjs');

const ADMIN_USERNAME = 'tb-admin';
const PERIOD_LABEL = '2026/2027';
const PROGRAM_TITLE = 'TB Proker Onboarding 2026/2027 T02';
const CMS_LOGIN_URL = 'http://localhost:3201/admin/login';
const JPEG_MIME = 'image/jpeg';
const PDF_MIME = 'application/pdf';
const UNIQUE = Date.now().toString(36).slice(-6);

/** Akun bersama fixture yang TIDAK PERNAH boleh dihapus skenario ini. */
const KEEP_USERNAMES = ['tb-admin', 'tb-su-alfa'];

/** Username akun Sekretaris umum yang dibuat skenario ini (satu per komisariat). */
const suUsernameFor = (slug) => `tb-t02-su-${slug.replace(/^tb-/, '')}-${UNIQUE}`;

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

/** PDF minimal yang lolos validasi magic bytes `%PDF-`. */
const pdfBuffer = () =>
  Buffer.from('%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n');

const mediaForm = async (seed, name) => {
  const form = new FormData();
  form.append('file', new Blob([await jpegBuffer(seed)], { type: JPEG_MIME }), name);
  return form;
};

const artifactForm = (kind, name) => {
  const form = new FormData();
  form.append('kind', kind);
  form.append('file', new Blob([pdfBuffer()], { type: PDF_MIME }), name);
  return form;
};

/**
 * Bersihkan SELURUH jejak skenario ini pada klon: program, pengajuan akun,
 * akun, Divisi, dan Periode `2026/2027`.
 *
 * Dipanggil SEBELUM membuat apa pun (supaya run yang gagal di tengah tidak
 * mewariskan state) dan SESUDAH selesai (supaya run berikutnya bersih).
 * Urutannya mengikuti FK `Restrict`: pengajuan → akun → program → Divisi →
 * Periode.
 */
async function cleanupOnboardingFixture(prisma, label) {
  const periods = await prisma.period.findMany({
    where: { label },
    select: { id: true, commissariatId: true },
  });
  if (periods.length === 0) {
    // Tidak ada periode target; tetap bersihkan akun sisa berdasarkan prefix.
    await cleanupFixtureAccountsByPrefix(prisma, ['tb-t02-'], {
      keepUsernames: KEEP_USERNAMES,
    });
    return { periods: 0, divisions: 0, accounts: 0, programs: 0 };
  }
  const periodIds = periods.map((period) => period.id);
  const divisions = await prisma.division.findMany({
    where: { periodId: { in: periodIds } },
    select: { id: true },
  });
  const divisionIds = divisions.map((division) => division.id);

  /*
   * Akun yang menempel pada Periode/Divisi ini ditemukan dari PENUGASAN, bukan
   * dari nama: username akun Sekretaris divisi diturunkan server dari nama
   * Divisi sehingga tidak dapat diprediksi skenario.
   */
  const accounts = await prisma.cmsAccount.findMany({
    where: {
      assignments: {
        some: {
          OR: [{ periodId: { in: periodIds } }, { divisionId: { in: divisionIds } }],
        },
      },
    },
    select: { user: { select: { username: true } } },
  });
  const usernames = accounts
    .map((account) => account.user.username)
    .filter((username) => !KEEP_USERNAMES.includes(username));

  const removedAccounts = await cleanupFixtureAccounts(prisma, { usernames, divisionIds });
  await prisma.accountRequest.deleteMany({ where: { periodId: { in: periodIds } } });
  const removedPrograms = await prisma.programKerja.deleteMany({
    where: { periodId: { in: periodIds } },
  });
  await prisma.division.deleteMany({ where: { id: { in: divisionIds } } });
  await prisma.period.deleteMany({ where: { id: { in: periodIds } } });

  // Sisa akun ber-prefix dari run yang gagal sebelum Periode sempat dihapus.
  await cleanupFixtureAccountsByPrefix(prisma, ['tb-t02-'], { keepUsernames: KEEP_USERNAMES });

  return {
    periods: periodIds.length,
    divisions: divisionIds.length,
    accounts: removedAccounts.length,
    programs: removedPrograms.count,
  };
}

/** Semua string di dalam struktur bersarang, dipakai untuk pemeriksaan kebocoran. */
function collectStrings(value, out = []) {
  if (typeof value === 'string') out.push(value);
  else if (Array.isArray(value)) for (const item of value) collectStrings(item, out);
  else if (value && typeof value === 'object') {
    for (const [key, item] of Object.entries(value)) {
      out.push(key);
      collectStrings(item, out);
    }
  }
  return out;
}

module.exports = {
  name: '12-onboarding-2026-2027-penuh',
  async run({ client, prisma, record, assert, log }) {
    /* ====================================================================== */
    /* 0. Bersihkan LEBIH DULU, baru buat fixture                            */
    /* ====================================================================== */

    const startCleanup = await cleanupOnboardingFixture(prisma, PERIOD_LABEL);
    record('langkah-0 pembersihan awal', startCleanup);

    const adminA = createClient(client.baseUrl);
    const adminB = createClient(client.baseUrl);
    const loginAdminA = await adminA.post('/api/v1/auth/login', {
      body: { username: ADMIN_USERNAME, password: FIXTURE_PASSWORD },
    });
    assert(
      loginAdminA.status === 200,
      `login Admin global (sesi A) harus 200, dapat ${loginAdminA.status}: ${JSON.stringify(loginAdminA.body)}`,
    );
    const loginAdminB = await adminB.post('/api/v1/auth/login', {
      body: { username: ADMIN_USERNAME, password: FIXTURE_PASSWORD },
    });
    assert(
      loginAdminB.status === 200,
      `login Admin global (sesi B, untuk membuktikan klaim sesi) harus 200, dapat ${loginAdminB.status}`,
    );

    const commissariats = await prisma.commissariat.findMany({
      orderBy: [{ slug: 'asc' }, { id: 'asc' }],
      select: { id: true, slug: true, name: true },
    });
    assert(
      commissariats.length > 0,
      'klon harus berisi setidaknya satu komisariat; jalankan testbench:clone lebih dulu',
    );
    record('komisariat pada klon', {
      jumlah: commissariats.length,
      slug: commissariats.map((c) => c.slug),
    });

    /* ====================================================================== */
    /* LANGKAH 1 — periode 2026/2027 untuk SEMUA komisariat + salin Divisi    */
    /* ====================================================================== */

    const step1 = [];
    for (const commissariat of commissariats) {
      const existingPeriods = await prisma.period.findMany({
        where: { commissariatId: commissariat.id },
        orderBy: { label: 'asc' },
        select: { id: true, label: true },
      });
      const source = existingPeriods[existingPeriods.length - 1] ?? null;
      const sourceDivisionCount = source
        ? await prisma.division.count({ where: { periodId: source.id } })
        : 0;

      const created = await adminA.post('/api/v1/masters/periods', {
        body: { commissariatId: commissariat.id, label: PERIOD_LABEL },
      });
      assert(
        created.status === 200,
        `buat periode ${PERIOD_LABEL} untuk ${commissariat.slug} harus 200, dapat ${created.status}: ${JSON.stringify(created.body)}`,
      );
      const newPeriodId = created.body.data?.id;
      assert(
        typeof newPeriodId === 'string' && newPeriodId.length > 0,
        `respons pembuatan periode harus memuat id: ${JSON.stringify(created.body)}`,
      );
      assert(
        created.body.data?.label === PERIOD_LABEL,
        `label periode baru harus ${PERIOD_LABEL}, dapat ${created.body.data?.label}`,
      );

      const copyBody = { fromPeriodId: source?.id };
      const copied = await adminA.post(
        `/api/v1/masters/periods/${newPeriodId}/copy-divisions`,
        { body: copyBody },
      );
      assert(
        copied.status === 200,
        `salin Divisi untuk ${commissariat.slug} harus 200, dapat ${copied.status}: ${JSON.stringify(copied.body)}`,
      );
      const copyData = copied.body.data ?? {};
      assert(
        copyData.created === sourceDivisionCount,
        `salinan pertama harus membuat ${sourceDivisionCount} Divisi (jumlah sumber ${commissariat.slug}), dapat ${copyData.created}`,
      );

      const copiedAgain = await adminA.post(
        `/api/v1/masters/periods/${newPeriodId}/copy-divisions`,
        { body: copyBody },
      );
      assert(
        copiedAgain.status === 200,
        `salinan ulang untuk ${commissariat.slug} harus 200, dapat ${copiedAgain.status}: ${JSON.stringify(copiedAgain.body)}`,
      );
      assert(
        copiedAgain.body.data?.created === 0,
        `salinan ulang harus idempoten (created 0), dapat ${copiedAgain.body.data?.created}`,
      );
      assert(
        copiedAgain.body.data?.skipped === sourceDivisionCount,
        `salinan ulang harus melewati ${sourceDivisionCount} nama yang sudah ada, dapat ${copiedAgain.body.data?.skipped}`,
      );

      const finalDivisionCount = await prisma.division.count({ where: { periodId: newPeriodId } });
      assert(
        finalDivisionCount === sourceDivisionCount,
        `jumlah Divisi tidak boleh bertambah setelah salinan ulang: diharapkan ${sourceDivisionCount}, dapat ${finalDivisionCount}`,
      );

      /*
       * FAKTA FIXTUR yang diasersi eksplisit: `tb-beta` tidak punya Divisi pada
       * periode mana pun, jadi salinan untuknya memang nol. Ditulis sebagai
       * asersi supaya pembaca bukti tahu ini keterbatasan klon, bukan bug.
       */
      if (sourceDivisionCount === 0) {
        assert(
          finalDivisionCount === 0,
          `komisariat tanpa Divisi sumber (${commissariat.slug}) harus tetap tanpa Divisi`,
        );
      }

      step1.push({
        commissariat: commissariat.slug,
        sourcePeriod: source?.label ?? null,
        newPeriodId,
        sourceDivisionCount,
        created: copyData.created,
        recreated: copiedAgain.body.data?.created,
        skipped: copiedAgain.body.data?.skipped,
        finalDivisionCount,
      });
    }

    const totalPeriodsCreated = step1.length;
    assert(
      totalPeriodsCreated === commissariats.length,
      `SETIAP komisariat di klon harus mendapat periode ${PERIOD_LABEL}: diharapkan ${commissariats.length}, dapat ${totalPeriodsCreated}`,
    );
    const betaFact = step1.find((row) => row.commissariat === 'tb-beta');
    if (betaFact) {
      assert(
        betaFact.sourceDivisionCount === 0 && betaFact.created === 0,
        `tb-beta tidak punya Divisi sumber, jadi salinannya nol (fakta fixture): ${JSON.stringify(betaFact)}`,
      );
    }
    record('langkah-1 periode + salin Divisi (idempoten)', {
      komisariat: totalPeriodsCreated,
      detail: step1,
    });

    /* ====================================================================== */
    /* LANGKAH 2 — akun Sekretaris umum + kredensial hanya sekali            */
    /* ====================================================================== */

    const suAccounts = [];
    for (const row of step1) {
      const commissariat = commissariats.find((c) => c.slug === row.commissariat);
      const username = suUsernameFor(row.commissariat);
      const provisioned = await adminA.post('/api/v1/cms-accounts', {
        body: {
          role: 'SEKRETARIS_UMUM',
          username,
          name: `TB Sekretaris Umum ${row.commissariat} ${UNIQUE}`,
          commissariatId: commissariat.id,
          periodId: row.newPeriodId,
          operationKey: `t02-su-${row.commissariat}-${UNIQUE}`,
        },
      });
      assert(
        provisioned.status === 200,
        `buat akun Sekretaris umum ${username} harus 200, dapat ${provisioned.status}: ${JSON.stringify(provisioned.body)}`,
      );
      const account = provisioned.body.data ?? {};
      assert(
        account.role === 'SEKRETARIS_UMUM',
        `peran akun harus SEKRETARIS_UMUM, dapat ${account.role}`,
      );
      assert(
        account.mustChangePassword === true,
        'akun baru harus wajib mengganti password (mustChangePassword true)',
      );
      const deliveryId = account.delivery?.id;
      assert(deliveryId, `respons pembuatan harus memuat delivery.id: ${JSON.stringify(account.delivery)}`);
      assert(
        account.delivery?.status === 'AVAILABLE',
        `delivery baru harus AVAILABLE, dapat ${account.delivery?.status}`,
      );

      /* Penampilan pertama: memuat username + password sementara + URL login. */
      const opened = await adminA.post(`/api/v1/cms-accounts/credentials/${deliveryId}/open`, {
        body: {},
      });
      assert(
        opened.status === 200,
        `buka kredensial ${username} harus 200, dapat ${opened.status}: ${JSON.stringify(opened.body)}`,
      );
      const credential = opened.body.data?.credential ?? {};
      assert(
        credential.username === username,
        `kredensial harus memuat username ${username}, dapat ${credential.username}`,
      );
      assert(
        typeof credential.temporaryPassword === 'string' && credential.temporaryPassword.length >= 8,
        `kredensial harus memuat password sementara, dapat ${JSON.stringify(credential.temporaryPassword)}`,
      );
      assert(
        credential.loginUrl === CMS_LOGIN_URL,
        `kredensial harus memuat URL login tepercaya ${CMS_LOGIN_URL}, dapat ${credential.loginUrl}`,
      );

      /*
       * SEKALI: sesi lain tidak dapat mengklaim penampilan yang sama.
       */
      const stolenByOtherSession = await adminB.post(
        `/api/v1/cms-accounts/credentials/${deliveryId}/open`,
        { body: {} },
      );
      assert(
        stolenByOtherSession.status === 409,
        `sesi lain membuka kredensial yang sedang ditampilkan harus 409, dapat ${stolenByOtherSession.status}: ${JSON.stringify(stolenByOtherSession.body)}`,
      );

      const finished = await adminA.post(
        `/api/v1/cms-accounts/credentials/${deliveryId}/finish`,
        { body: {} },
      );
      assert(
        finished.status === 200,
        `menutup sesi penampilan harus 200, dapat ${finished.status}: ${JSON.stringify(finished.body)}`,
      );
      assert(
        finished.body.data?.delivery?.status === 'COMPLETED',
        `delivery harus COMPLETED setelah ditutup, dapat ${finished.body.data?.delivery?.status}`,
      );

      const reopened = await adminA.post(`/api/v1/cms-accounts/credentials/${deliveryId}/open`, {
        body: {},
      });
      assert(
        reopened.status === 409,
        `kredensial yang sudah ditutup TIDAK boleh dibuka lagi (409), dapat ${reopened.status}: ${JSON.stringify(reopened.body)}`,
      );

      suAccounts.push({
        commissariat: row.commissariat,
        username,
        accountId: account.id,
        deliveryId,
        temporaryPassword: credential.temporaryPassword,
        periodId: row.newPeriodId,
      });
    }

    const listMeta = await adminA.get('/api/v1/cms-accounts');
    assert(listMeta.status === 200, `daftar akun harus 200, dapat ${listMeta.status}`);
    assert(
      listMeta.body.meta?.loginUrl === CMS_LOGIN_URL,
      `meta.loginUrl daftar akun harus ${CMS_LOGIN_URL}, dapat ${listMeta.body.meta?.loginUrl}`,
    );
    record('langkah-2 akun Sekretaris umum + kredensial sekali buka', {
      jumlahAkun: suAccounts.length,
      loginUrlMeta: listMeta.body.meta?.loginUrl,
      akun: suAccounts.map((row) => ({
        username: row.username,
        deliveryId: row.deliveryId,
        passwordSementaraPanjang: row.temporaryPassword.length,
      })),
    });

    /* ====================================================================== */
    /* LANGKAH 3 — login, ganti password, password lama tidak berlaku        */
    /* ====================================================================== */

    const suClients = new Map();
    for (const su of suAccounts) {
      const suClient = createClient(client.baseUrl);
      const loginTemp = await suClient.post('/api/v1/auth/login', {
        body: { username: su.username, password: su.temporaryPassword },
      });
      assert(
        loginTemp.status === 200,
        `login ${su.username} dengan password sementara harus 200, dapat ${loginTemp.status}: ${JSON.stringify(loginTemp.body)}`,
      );
      assert(
        loginTemp.body.data?.mustChangePassword === true,
        `login pertama harus melaporkan mustChangePassword true, dapat ${loginTemp.body.data?.mustChangePassword}`,
      );

      /*
       * Gerbang wajib-ganti: rute CMS non-exempt harus 403 selama password
       * belum diganti.
       */
      const blocked = await suClient.get('/api/v1/cms-account-requests/mine');
      assert(
        blocked.status === 403,
        `rute CMS harus 403 sebelum ganti password, dapat ${blocked.status}: ${JSON.stringify(blocked.body)}`,
      );

      const newPassword = `T02-onboarding-${UNIQUE}-${su.commissariat}`;
      const changed = await suClient.post('/api/v1/auth/change-password', {
        body: { currentPassword: su.temporaryPassword, newPassword },
      });
      assert(
        changed.status === 200,
        `ganti password ${su.username} harus 200, dapat ${changed.status}: ${JSON.stringify(changed.body)}`,
      );
      assert(
        changed.body.data?.mustChangePassword === false,
        'setelah ganti password, mustChangePassword harus false',
      );

      /* Sesi yang sama tetap sah dan sekarang boleh memakai rute CMS. */
      const allowedAfterChange = await suClient.get('/api/v1/cms-account-requests/mine');
      assert(
        allowedAfterChange.status === 200,
        `rute CMS harus 200 setelah ganti password, dapat ${allowedAfterChange.status}: ${JSON.stringify(allowedAfterChange.body)}`,
      );

      /* Password LAMA harus ditolak oleh login baru. */
      const staleClient = createClient(client.baseUrl);
      const oldLogin = await staleClient.post('/api/v1/auth/login', {
        body: { username: su.username, password: su.temporaryPassword },
      });
      assert(
        oldLogin.status === 401,
        `login dengan password LAMA harus 401, dapat ${oldLogin.status}: ${JSON.stringify(oldLogin.body)}`,
      );

      su.password = newPassword;
      suClients.set(su.commissariat, suClient);
    }

    record('langkah-3 login + paksa ganti password', {
      akun: suAccounts.map((row) => ({ username: row.username, passwordLamaDitolak: true })),
    });

    /* ====================================================================== */
    /* LANGKAH 4 — pengajuan SD oleh SU, persetujuan Admin, penerima = SU     */
    /* ====================================================================== */

    const withDivisions = step1.find((row) => row.finalDivisionCount > 0);
    assert(
      withDivisions,
      'butuh setidaknya satu komisariat dengan Divisi pada periode baru untuk alur Sekretaris divisi',
    );
    const alfa = commissariats.find((c) => c.slug === withDivisions.commissariat);
    const alfaSu = suAccounts.find((row) => row.commissariat === withDivisions.commissariat);
    const alfaSuClient = suClients.get(withDivisions.commissariat);
    const newDivisions = await prisma.division.findMany({
      where: { periodId: withDivisions.newPeriodId },
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
    });
    assert(
      newDivisions.length >= 2,
      `butuh minimal dua Divisi pada periode baru, dapat ${newDivisions.length}`,
    );
    const divisionA = newDivisions[0];
    const divisionB = newDivisions[1];
    record('scope uji alur Divisi', {
      komisariat: alfa.slug,
      periode: PERIOD_LABEL,
      divisiA: divisionA.name,
      divisiB: divisionB.name,
    });

    const requestA = await alfaSuClient.post('/api/v1/cms-account-requests', {
      body: { divisionId: divisionA.id, operationKey: `t02-req-a-${UNIQUE}` },
    });
    assert(
      requestA.status === 200,
      `pengajuan akun Divisi ${divisionA.name} harus 200, dapat ${requestA.status}: ${JSON.stringify(requestA.body)}`,
    );
    const requestAId = requestA.body.data?.request?.requestId;
    assert(requestAId, `respons pengajuan harus memuat requestId: ${JSON.stringify(requestA.body)}`);
    assert(requestA.body.data?.replayed === false, 'pengajuan pertama bukan replay');
    assert(
      requestA.body.data?.request?.requester?.accountId === alfaSu.accountId,
      `pengaju harus akun Sekretaris umum ${alfaSu.accountId}, dapat ${requestA.body.data?.request?.requester?.accountId}`,
    );

    const queue = await adminA.get(
      `/api/v1/cms-account-requests?status=PENDING&commissariatId=${alfa.id}&periodId=${withDivisions.newPeriodId}`,
    );
    assert(queue.status === 200, `antrean PENDING harus 200, dapat ${queue.status}`);
    const queueIds = (queue.body.data?.items ?? []).map((item) => item.requestId);
    assert(
      queueIds.includes(requestAId),
      `antrean Admin harus memuat pengajuan ${requestAId}: ${JSON.stringify(queueIds)}`,
    );

    const approved = await adminA.post(
      `/api/v1/cms-account-requests/${requestAId}/approve`,
      { body: {} },
    );
    assert(
      approved.status === 200,
      `persetujuan harus 200, dapat ${approved.status}: ${JSON.stringify(approved.body)}`,
    );
    assert(
      approved.body.data?.request?.status === 'APPROVED',
      `pengajuan harus APPROVED, dapat ${approved.body.data?.request?.status}`,
    );
    const sdAccount = approved.body.data?.account ?? {};
    const sdDeliveryId = sdAccount.delivery?.id;
    assert(sdAccount.id, `persetujuan harus memuat akun hasil: ${JSON.stringify(sdAccount)}`);
    assert(sdDeliveryId, `akun hasil harus memuat delivery: ${JSON.stringify(sdAccount.delivery)}`);

    /*
     * INTI LANGKAH 4: penerima kredensial adalah SU PENGAJU, bukan Admin
     * penyetuju. Dibuktikan dua kali — lewat kolom DB dan lewat HTTP.
     */
    const sdDeliveryRow = await prisma.credentialDelivery.findUnique({
      where: { id: sdDeliveryId },
      select: { recipientAccountId: true, createdByAccountId: true, targetAccountId: true },
    });
    assert(
      sdDeliveryRow?.recipientAccountId === alfaSu.accountId,
      `penerima kredensial harus SU pengaju ${alfaSu.accountId}, dapat ${sdDeliveryRow?.recipientAccountId}`,
    );
    assert(
      sdDeliveryRow?.createdByAccountId !== alfaSu.accountId,
      'pembuat delivery adalah Admin penyetuju, bukan pengaju',
    );
    assert(
      sdDeliveryRow?.targetAccountId === sdAccount.id,
      `target delivery harus akun SD hasil persetujuan, dapat ${sdDeliveryRow?.targetAccountId}`,
    );

    const otherSu = suAccounts.find((row) => row.commissariat !== withDivisions.commissariat);
    if (otherSu) {
      const otherSuClient = suClients.get(otherSu.commissariat);
      const foreignOpen = await otherSuClient.post(
        `/api/v1/cms-accounts/credentials/${sdDeliveryId}/open`,
        { body: {} },
      );
      assert(
        foreignOpen.status === 403,
        `Sekretaris umum komisariat lain harus 403 saat membuka kredensial ini, dapat ${foreignOpen.status}: ${JSON.stringify(foreignOpen.body)}`,
      );
    }

    const sdOpened = await alfaSuClient.post(
      `/api/v1/cms-accounts/credentials/${sdDeliveryId}/open`,
      { body: {} },
    );
    assert(
      sdOpened.status === 200,
      `SU pengaju harus dapat membuka kredensial akun Divisi, dapat ${sdOpened.status}: ${JSON.stringify(sdOpened.body)}`,
    );
    const sdCredential = sdOpened.body.data?.credential ?? {};
    assert(
      sdCredential.username === sdAccount.username,
      `kredensial harus milik akun SD ${sdAccount.username}, dapat ${sdCredential.username}`,
    );
    assert(
      typeof sdCredential.temporaryPassword === 'string' && sdCredential.temporaryPassword.length >= 8,
      'kredensial akun Divisi harus memuat password sementara',
    );
    record('langkah-4 pengajuan → antrean → persetujuan (penerima = pengaju)', {
      requestId: requestAId,
      akunSd: sdAccount.username,
      akunSdId: sdAccount.id,
      penerimaDelivery: sdDeliveryRow?.recipientAccountId,
      pengaju: alfaSu.accountId,
      pembuatDelivery: sdDeliveryRow?.createdByAccountId,
      dibukaOlehSuPengaju: sdOpened.status,
      komisariatLainDitolak: otherSu ? 403 : 'tidak ada SU kedua',
    });

    /* ====================================================================== */
    /* LANGKAH 5 — penolakan yang benar                                       */
    /* ====================================================================== */

    /* 5a. Pengajuan GANDA untuk Divisi yang sama → 409 tanpa menghapus asli. */
    const pendingB = await alfaSuClient.post('/api/v1/cms-account-requests', {
      body: { divisionId: divisionB.id, operationKey: `t02-req-b1-${UNIQUE}` },
    });
    assert(
      pendingB.status === 200,
      `pengajuan pertama untuk ${divisionB.name} harus 200, dapat ${pendingB.status}: ${JSON.stringify(pendingB.body)}`,
    );
    const requestBId = pendingB.body.data?.request?.requestId;
    assert(requestBId, `respons harus memuat requestId: ${JSON.stringify(pendingB.body)}`);

    const duplicateB = await alfaSuClient.post('/api/v1/cms-account-requests', {
      body: { divisionId: divisionB.id, operationKey: `t02-req-b2-${UNIQUE}` },
    });
    assert(
      duplicateB.status === 409,
      `pengajuan ganda untuk Divisi yang sama harus 409, dapat ${duplicateB.status}: ${JSON.stringify(duplicateB.body)}`,
    );
    assert(
      duplicateB.body?.error?.fields?.divisionId?.[0] === 'REQUEST_ALREADY_PENDING',
      `konflik ganda harus menandai REQUEST_ALREADY_PENDING, dapat ${JSON.stringify(duplicateB.body?.error?.fields)}`,
    );
    const rowB = await prisma.accountRequest.findUnique({
      where: { id: requestBId },
      select: { status: true, activeRequestKey: true, resultingAccountId: true },
    });
    assert(
      rowB?.status === 'PENDING',
      `pengajuan ASLI harus tetap PENDING setelah konflik, dapat ${rowB?.status}`,
    );
    assert(
      rowB?.activeRequestKey !== null,
      'pengajuan asli harus tetap memegang kunci pengajuan menunggu',
    );
    const queueAfterDuplicate = await adminA.get(
      `/api/v1/cms-account-requests?status=PENDING&commissariatId=${alfa.id}&periodId=${withDivisions.newPeriodId}`,
    );
    const queueAfterIds = (queueAfterDuplicate.body.data?.items ?? []).map((item) => item.requestId);
    assert(
      queueAfterIds.includes(requestBId),
      `pengajuan asli harus tetap terlihat di antrean setelah konflik: ${JSON.stringify(queueAfterIds)}`,
    );
    const pendingCountForB = await prisma.accountRequest.count({
      where: { divisionId: divisionB.id, status: 'PENDING' },
    });
    assert(
      pendingCountForB === 1,
      `konflik tidak boleh membuat pengajuan kedua, dapat ${pendingCountForB}`,
    );

    /* 5b. Akun Sekretaris divisi DUPLIKAT ditolak saat disetujui. */
    const duplicateAccountRequest = await alfaSuClient.post('/api/v1/cms-account-requests', {
      body: { divisionId: divisionA.id, operationKey: `t02-req-a2-${UNIQUE}` },
    });
    assert(
      duplicateAccountRequest.status === 200,
      `pengajuan kedua untuk Divisi berakun (${divisionA.name}) tercatat PENDING, dapat ${duplicateAccountRequest.status}: ${JSON.stringify(duplicateAccountRequest.body)}`,
    );
    const duplicateRequestId = duplicateAccountRequest.body.data?.request?.requestId;
    assert(duplicateRequestId, 'respons harus memuat requestId pengajuan kedua');

    const approveDuplicate = await adminA.post(
      `/api/v1/cms-account-requests/${duplicateRequestId}/approve`,
      { body: {} },
    );
    assert(
      approveDuplicate.status === 409,
      `persetujuan akun duplikat harus 409, dapat ${approveDuplicate.status}: ${JSON.stringify(approveDuplicate.body)}`,
    );
    assert(
      approveDuplicate.body?.error?.fields?.divisionId?.[0] === 'ACCOUNT_ALREADY_ACTIVE',
      `konflik harus menandai ACCOUNT_ALREADY_ACTIVE, dapat ${JSON.stringify(approveDuplicate.body?.error?.fields)}`,
    );
    const activeAssignmentsInDivisionA = await prisma.cmsAssignment.count({
      where: {
        commissariatId: alfa.id,
        periodId: withDivisions.newPeriodId,
        divisionId: divisionA.id,
        active: true,
      },
    });
    assert(
      activeAssignmentsInDivisionA === 1,
      `tidak boleh ada akun kedua pada Divisi ${divisionA.name}, dapat ${activeAssignmentsInDivisionA}`,
    );
    const duplicateRowAfter = await prisma.accountRequest.findUnique({
      where: { id: duplicateRequestId },
      select: { status: true, resultingAccountId: true },
    });
    assert(
      duplicateRowAfter?.status === 'PENDING' && duplicateRowAfter.resultingAccountId === null,
      `pengajuan duplikat harus tetap PENDING tanpa akun setelah 409, dapat ${JSON.stringify(duplicateRowAfter)}`,
    );

    /* Tutup pengajuan duplikat lewat jalur penolakan yang sah. */
    const rejectedDuplicate = await adminA.post(
      `/api/v1/cms-account-requests/${duplicateRequestId}/reject`,
      { body: { reason: 'Divisi sudah memiliki akun Sekretaris divisi aktif.' } },
    );
    assert(
      rejectedDuplicate.status === 200,
      `penolakan pengajuan duplikat harus 200, dapat ${rejectedDuplicate.status}: ${JSON.stringify(rejectedDuplicate.body)}`,
    );
    assert(
      rejectedDuplicate.body.data?.request?.status === 'REJECTED',
      `pengajuan duplikat harus REJECTED, dapat ${rejectedDuplicate.body.data?.request?.status}`,
    );

    record('langkah-5 konflik ganda + akun duplikat', {
      pengajuanAsliTetapPending: rowB?.status,
      pengajuanAsliTetapDiAntrean: queueAfterIds.includes(requestBId),
      jumlahPendingDivisiB: pendingCountForB,
      konflikAkunDuplikat: approveDuplicate.body?.error?.fields,
      penugasanAktifDivisiA: activeAssignmentsInDivisionA,
    });

    /* ====================================================================== */
    /* LANGKAH 6 — program DRAFT, galeri 6, cover, Proposal, ajukan           */
    /* ====================================================================== */

    const sdClient = createClient(client.baseUrl);
    const sdLoginTemp = await sdClient.post('/api/v1/auth/login', {
      body: { username: sdAccount.username, password: sdCredential.temporaryPassword },
    });
    assert(
      sdLoginTemp.status === 200,
      `login akun Sekretaris divisi harus 200, dapat ${sdLoginTemp.status}: ${JSON.stringify(sdLoginTemp.body)}`,
    );
    const sdNewPassword = `T02-sekdiv-${UNIQUE}`;
    const sdChanged = await sdClient.post('/api/v1/auth/change-password', {
      body: { currentPassword: sdCredential.temporaryPassword, newPassword: sdNewPassword },
    });
    assert(
      sdChanged.status === 200,
      `ganti password Sekretaris divisi harus 200, dapat ${sdChanged.status}: ${JSON.stringify(sdChanged.body)}`,
    );
    const sdStaleLogin = await createClient(client.baseUrl).post('/api/v1/auth/login', {
      body: { username: sdAccount.username, password: sdCredential.temporaryPassword },
    });
    assert(
      sdStaleLogin.status === 401,
      `password sementara Sekretaris divisi harus tidak berlaku lagi, dapat ${sdStaleLogin.status}`,
    );

    const createdProgram = await sdClient.post('/api/v1/programs', {
      body: {
        title: PROGRAM_TITLE,
        description: 'Program kerja uji onboarding 2026/2027 (draft awal).',
        format: 'Offline',
        kpiTukTarget: '<p>Enam gambar dokumentasi</p>',
        scheduleMode: 'TEXT',
        dateLabel: 'Setiap hari Senin',
      },
    });
    assert(
      createdProgram.status === 200 || createdProgram.status === 201,
      `buat program harus 200/201, dapat ${createdProgram.status}: ${JSON.stringify(createdProgram.body)}`,
    );
    const programId = createdProgram.body.data?.id ?? createdProgram.body.data?.program?.id;
    assert(programId, `respons pembuatan harus memuat id program: ${JSON.stringify(createdProgram.body)}`);
    const draftRow = await prisma.programKerja.findUnique({
      where: { id: programId },
      select: { publicationStatus: true, divisionId: true, authorAccountId: true },
    });
    assert(
      draftRow?.publicationStatus === 'DRAFT',
      `program baru harus DRAFT, dapat ${draftRow?.publicationStatus}`,
    );
    assert(
      draftRow?.divisionId === divisionA.id,
      `scope program harus diturunkan dari penugasan Sekretaris divisi (${divisionA.id}), dapat ${draftRow?.divisionId}`,
    );
    assert(
      draftRow?.authorAccountId === sdAccount.id,
      `pengarang program harus akun Sekretaris divisi, dapat ${draftRow?.authorAccountId}`,
    );

    const emptyGallery = await sdClient.get(`/api/v1/programs/${programId}/media`);
    assert(emptyGallery.status === 200, `panel galeri harus 200, dapat ${emptyGallery.status}`);
    assert(
      emptyGallery.body.data?.limits?.maxImages === 6,
      `batas galeri harus 6, dapat ${emptyGallery.body.data?.limits?.maxImages}`,
    );
    assert(
      (emptyGallery.body.data?.images ?? []).length === 0,
      'galeri program baru harus kosong',
    );

    const uploadIds = [];
    for (let seed = 1; seed <= 6; seed += 1) {
      const response = await sdClient.post(`/api/v1/programs/${programId}/media`, {
        body: await mediaForm(seed, `tb-t02-${seed}.jpg`),
      });
      assert(
        response.status === 200,
        `unggahan ke-${seed} harus 200, dapat ${response.status}: ${JSON.stringify(response.body)}`,
      );
      const uploadedId = response.body.data?.uploadedId;
      assert(uploadedId, `respons unggahan ke-${seed} harus memuat uploadedId`);
      uploadIds.push(uploadedId);
      assert(
        (response.body.data?.images ?? []).length === seed,
        `galeri harus memuat ${seed} gambar setelah unggahan ke-${seed}, dapat ${(response.body.data?.images ?? []).length}`,
      );
    }
    assert(
      new Set(uploadIds).size === 6,
      `enam unggahan harus menghasilkan enam aset berbeda: ${JSON.stringify(uploadIds)}`,
    );

    const coverId = uploadIds[2];
    const savedGallery = await sdClient.patch(`/api/v1/programs/${programId}/media`, {
      body: { order: uploadIds, cover: coverId, complete: true },
    });
    assert(
      savedGallery.status === 200,
      `menyimpan urutan + cover harus 200, dapat ${savedGallery.status}: ${JSON.stringify(savedGallery.body)}`,
    );
    assert(
      savedGallery.body.data?.coverAssetId === coverId,
      `cover tersimpan harus ${coverId}, dapat ${savedGallery.body.data?.coverAssetId}`,
    );
    const coverImage = (savedGallery.body.data?.images ?? []).find((image) => image.id === coverId);
    assert(coverImage?.isCover === true, 'gambar yang dipilih harus ditandai sebagai cover');

    /* Cover BUKAN gambar ketujuh: baris galeri tetap enam. */
    const galleryCountAfterCover = await prisma.programMediaAsset.count({
      where: { programKerjaId: programId, revisionId: null },
    });
    assert(
      galleryCountAfterCover === 6,
      `menetapkan cover tidak boleh menambah gambar, dapat ${galleryCountAfterCover}`,
    );

    const seventh = await sdClient.post(`/api/v1/programs/${programId}/media`, {
      body: await mediaForm(7, 'tb-t02-7.jpg'),
    });
    assert(
      seventh.status === 400,
      `unggahan ke-7 harus ditolak 400, dapat ${seventh.status}: ${JSON.stringify(seventh.body)}`,
    );
    const galleryCountAfterSeventh = await prisma.programMediaAsset.count({
      where: { programKerjaId: programId, revisionId: null },
    });
    assert(
      galleryCountAfterSeventh === 6,
      `galeri harus tetap enam setelah unggahan ke-7 ditolak, dapat ${galleryCountAfterSeventh}`,
    );

    const proposalUpload = await sdClient.post(`/api/v1/programs/${programId}/artifacts`, {
      body: artifactForm('proposal', 'tb-t02-proposal.pdf'),
    });
    assert(
      proposalUpload.status === 200 || proposalUpload.status === 201,
      `unggah Proposal saat DRAFT harus 200/201, dapat ${proposalUpload.status}: ${JSON.stringify(proposalUpload.body)}`,
    );
    assert(
      proposalUpload.body.data?.artifact?.kind === 'proposal',
      `artefak harus berjenis proposal, dapat ${proposalUpload.body.data?.artifact?.kind}`,
    );
    assert(
      proposalUpload.body.data?.staged === false,
      'Proposal pada DRAFT harus langsung berlaku (bukan staged)',
    );

    /* LANGKAH 7a — LPJ DITOLAK selama program masih DRAFT. */
    const lpjWhileDraft = await sdClient.post(`/api/v1/programs/${programId}/artifacts`, {
      body: artifactForm('lpj', 'tb-t02-lpj-draft.pdf'),
    });
    assert(
      lpjWhileDraft.status === 403,
      `unggah LPJ saat DRAFT harus 403, dapat ${lpjWhileDraft.status}: ${JSON.stringify(lpjWhileDraft.body)}`,
    );
    assert(
      typeof lpjWhileDraft.body?.error?.message === 'string' &&
        lpjWhileDraft.body.error.message.includes('LPJ'),
      `pesan penolakan LPJ harus menyebut LPJ, dapat ${lpjWhileDraft.body?.error?.message}`,
    );
    const lpjRowsWhileDraft = await prisma.programArtifact.count({
      where: { programKerjaId: programId, kind: 'lpj' },
    });
    assert(
      lpjRowsWhileDraft === 0,
      `LPJ yang ditolak tidak boleh menyisakan baris, dapat ${lpjRowsWhileDraft}`,
    );
    record('langkah-7a LPJ ditolak selama DRAFT', {
      status: lpjWhileDraft.status,
      pesan: lpjWhileDraft.body?.error?.message,
      barisLpj: lpjRowsWhileDraft,
    });

    const submitted = await sdClient.post(`/api/v1/programs/${programId}/transition`, {
      body: { status: 'SUBMITTED' },
    });
    assert(
      submitted.status === 200,
      `pengajuan program harus 200, dapat ${submitted.status}: ${JSON.stringify(submitted.body)}`,
    );
    const submittedRow = await prisma.programKerja.findUnique({
      where: { id: programId },
      select: { publicationStatus: true },
    });
    assert(
      submittedRow?.publicationStatus === 'SUBMITTED',
      `program harus SUBMITTED, dapat ${submittedRow?.publicationStatus}`,
    );

    record('langkah-6 program DRAFT → galeri 6 → cover → Proposal → diajukan', {
      programId,
      jumlahGambar: galleryCountAfterCover,
      coverId,
      unggahanKetujuh: seventh.status,
      proposal: proposalUpload.body.data?.artifact?.id,
      statusSetelahDiajukan: submittedRow?.publicationStatus,
    });

    /* ====================================================================== */
    /* LANGKAH 8 — tolak bercatatan → perbaiki → ajukan ulang → setujui → terbit */
    /* ====================================================================== */

    const rejectWithoutReason = await adminA.post(
      `/api/v1/programs/${programId}/transition`,
      { body: { status: 'REJECTED' } },
    );
    assert(
      rejectWithoutReason.status === 400,
      `penolakan tanpa catatan harus 400, dapat ${rejectWithoutReason.status}: ${JSON.stringify(rejectWithoutReason.body)}`,
    );

    const rejected = await adminA.post(`/api/v1/programs/${programId}/transition`, {
      body: { status: 'REJECTED', rejectionReason: 'Lengkapi indikator capaian dan jadwal.' },
    });
    assert(
      rejected.status === 200,
      `penolakan bercatatan harus 200, dapat ${rejected.status}: ${JSON.stringify(rejected.body)}`,
    );
    const rejectedRow = await prisma.programKerja.findUnique({
      where: { id: programId },
      select: { publicationStatus: true, rejectionReason: true },
    });
    assert(
      rejectedRow?.publicationStatus === 'REJECTED',
      `program harus REJECTED, dapat ${rejectedRow?.publicationStatus}`,
    );
    assert(
      typeof rejectedRow?.rejectionReason === 'string' && rejectedRow.rejectionReason.length > 0,
      'catatan penolakan harus tersimpan',
    );

    const fixed = await sdClient.patch(`/api/v1/programs/${programId}`, {
      body: { description: 'Program kerja uji onboarding 2026/2027 (setelah perbaikan).' },
    });
    assert(
      fixed.status === 200,
      `memperbaiki program yang ditolak harus 200, dapat ${fixed.status}: ${JSON.stringify(fixed.body)}`,
    );
    const fixedRow = await prisma.programKerja.findUnique({
      where: { id: programId },
      select: { publicationStatus: true, rejectionReason: true, deskripsiProker: true },
    });
    assert(
      fixedRow?.publicationStatus === 'DRAFT',
      `perbaikan harus mengembalikan program ke DRAFT, dapat ${fixedRow?.publicationStatus}`,
    );
    assert(
      fixedRow?.rejectionReason === null,
      'catatan penolakan harus dibersihkan setelah perbaikan',
    );

    const resubmitted = await sdClient.post(`/api/v1/programs/${programId}/transition`, {
      body: { status: 'SUBMITTED' },
    });
    assert(
      resubmitted.status === 200,
      `pengajuan ulang harus 200, dapat ${resubmitted.status}: ${JSON.stringify(resubmitted.body)}`,
    );

    const approvedProgram = await adminA.post(`/api/v1/programs/${programId}/transition`, {
      body: { status: 'APPROVED' },
    });
    assert(
      approvedProgram.status === 200,
      `persetujuan program harus 200, dapat ${approvedProgram.status}: ${JSON.stringify(approvedProgram.body)}`,
    );

    /* LANGKAH 7b — LPJ DITERIMA setelah disetujui. */
    const lpjAfterApproval = await sdClient.post(`/api/v1/programs/${programId}/artifacts`, {
      body: artifactForm('lpj', 'tb-t02-lpj-terbit.pdf'),
    });
    assert(
      lpjAfterApproval.status === 200 || lpjAfterApproval.status === 201,
      `unggah LPJ setelah disetujui harus 200/201, dapat ${lpjAfterApproval.status}: ${JSON.stringify(lpjAfterApproval.body)}`,
    );
    assert(
      lpjAfterApproval.body.data?.artifact?.kind === 'lpj',
      `artefak harus berjenis lpj, dapat ${lpjAfterApproval.body.data?.artifact?.kind}`,
    );
    assert(
      lpjAfterApproval.body.data?.staged === false,
      'LPJ pertama setelah persetujuan harus langsung berlaku',
    );
    const lpjRowsAfterApproval = await prisma.programArtifact.count({
      where: { programKerjaId: programId, kind: 'lpj' },
    });
    assert(
      lpjRowsAfterApproval === 1,
      `harus ada tepat satu baris LPJ, dapat ${lpjRowsAfterApproval}`,
    );
    record('langkah-7b LPJ diterima setelah disetujui', {
      status: lpjAfterApproval.status,
      artefak: lpjAfterApproval.body.data?.artifact?.id,
      visibility: lpjAfterApproval.body.data?.artifact?.visibility,
      barisLpj: lpjRowsAfterApproval,
    });

    const published = await adminA.post(`/api/v1/programs/${programId}/publish`, { body: {} });
    assert(
      published.status === 200,
      `penerbitan harus 200, dapat ${published.status}: ${JSON.stringify(published.body)}`,
    );
    const publishedRow = await prisma.programKerja.findUnique({
      where: { id: programId },
      select: { publicationStatus: true },
    });
    assert(
      publishedRow?.publicationStatus === 'PUBLISHED',
      `program harus PUBLISHED, dapat ${publishedRow?.publicationStatus}`,
    );
    const stillStaged = await prisma.programMediaAsset.count({
      where: { programKerjaId: programId, revisionId: null, status: { not: 'PUBLIC' } },
    });
    assert(
      stillStaged === 0,
      `penerbitan harus mempromosikan seluruh dokumentasi ke PUBLIC, sisa non-PUBLIC ${stillStaged}`,
    );

    record('langkah-8 tolak bercatatan → perbaiki → ajukan ulang → setujui → terbit', {
      tanpaCatatan: rejectWithoutReason.status,
      bercatatan: rejected.status,
      catatan: rejectedRow?.rejectionReason,
      statusSetelahPerbaikan: fixedRow?.publicationStatus,
      statusAkhir: publishedRow?.publicationStatus,
      mediaNonPublik: stillStaged,
    });

    /* ====================================================================== */
    /* LANGKAH 9 — permukaan publik                                          */
    /* ====================================================================== */

    const publicBodies = [];
    const publicDetail = await client.get(`/api/commissariats/proker/${programId}`, {
      headers: { cookie: '' },
    });
    assert(
      publicDetail.status === 200,
      `detail publik harus 200, dapat ${publicDetail.status}: ${JSON.stringify(publicDetail.body)}`,
    );
    publicBodies.push(publicDetail.body);
    assert(
      publicDetail.body?.title === PROGRAM_TITLE,
      `judul publik harus ${PROGRAM_TITLE}, dapat ${publicDetail.body?.title}`,
    );
    const publicGallery = publicDetail.body?.gallery ?? [];
    const publicCover = publicDetail.body?.cover ?? null;
    assert(
      publicGallery.length === 6,
      `galeri publik harus memuat enam gambar, dapat ${publicGallery.length}`,
    );
    assert(
      publicGallery.every((entry) => typeof entry === 'string' && entry.startsWith('/uploads/program/')),
      `setiap gambar publik harus menunjuk storage publik: ${JSON.stringify(publicGallery)}`,
    );
    assert(
      typeof publicCover === 'string' && publicCover.startsWith('/uploads/program/'),
      `cover publik harus menunjuk storage publik, dapat ${publicCover}`,
    );

    /* Foto benar-benar termuat dari origin publik tanpa sesi. */
    const served = [];
    for (const entry of publicGallery) {
      const response = await client.get(entry, { headers: { cookie: '' } });
      served.push({ url: entry, status: response.status });
      assert(
        response.status === 200,
        `gambar publik ${entry} harus dapat dimuat tanpa sesi, dapat ${response.status}`,
      );
    }

    const publicList = await client.get('/api/commissariats/proker', { headers: { cookie: '' } });
    assert(publicList.status === 200, `daftar proker publik harus 200, dapat ${publicList.status}`);
    publicBodies.push(publicList.body);
    const listedIds = (Array.isArray(publicList.body) ? publicList.body : []).map((row) => row.id);
    assert(
      listedIds.includes(programId),
      `program terbit harus muncul di daftar proker publik: ${JSON.stringify(listedIds)}`,
    );

    const publicCommissariat = await client.get(`/api/commissariats/${alfa.slug}`, {
      headers: { cookie: '' },
    });
    assert(
      publicCommissariat.status === 200,
      `detail komisariat publik harus 200, dapat ${publicCommissariat.status}`,
    );
    publicBodies.push(publicCommissariat.body);
    const commissariatProkerIds = (publicCommissariat.body?.proker ?? []).map((row) => row.id);
    assert(
      commissariatProkerIds.includes(programId),
      `program terbit harus muncul pada detail komisariat publik: ${JSON.stringify(commissariatProkerIds)}`,
    );

    /*
     * Proposal/LPJ TIDAK PERNAH muncul di respons publik mana pun. Diperiksa
     * pada KUNCI maupun NILAI, karena kebocoran dapat berbentuk keduanya.
     */
    const forbidden = [
      'proposal',
      'lpj',
      'artifact',
      'artefak',
      'private/',
      'tb-t02-proposal.pdf',
      'tb-t02-lpj-terbit.pdf',
    ];
    const leaked = [];
    for (const body of publicBodies) {
      for (const token of collectStrings(body)) {
        const lower = token.toLowerCase();
        for (const needle of forbidden) {
          if (lower.includes(needle)) leaked.push({ needle, token });
        }
      }
    }
    assert(
      leaked.length === 0,
      `permukaan publik tidak boleh memuat jejak Proposal/LPJ: ${JSON.stringify(leaked.slice(0, 5))}`,
    );

    /* Unduhan dokumen privat tetap tertutup bagi anonim. */
    const artifactRow = await prisma.programArtifact.findFirst({
      where: { programKerjaId: programId, kind: 'proposal' },
      orderBy: { createdAt: 'desc' },
      select: { id: true },
    });
    assert(artifactRow?.id, 'baris Proposal harus ada di DB untuk uji unduhan privat');
    const anonymousDownload = await client.get(
      `/api/v1/programs/${programId}/artifacts/${artifactRow.id}`,
      { headers: { cookie: '' } },
    );
    assert(
      anonymousDownload.status === 401,
      `unduhan Proposal tanpa sesi harus 401, dapat ${anonymousDownload.status}`,
    );

    record('langkah-9 permukaan publik', {
      judul: publicDetail.body?.title,
      jumlahGambar: publicGallery.length,
      cover: publicCover,
      fotoTermuat: served,
      munculDiDaftar: listedIds.includes(programId),
      munculDiKomisariat: commissariatProkerIds.includes(programId),
      jejakProposalLpj: leaked.length,
      unduhanAnonim: anonymousDownload.status,
    });

    /* ====================================================================== */
    /* Pembersihan akhir                                                      */
    /* ====================================================================== */

    const endCleanup = await cleanupOnboardingFixture(prisma, PERIOD_LABEL);
    const leftoverPeriods = await prisma.period.count({ where: { label: PERIOD_LABEL } });
    assert(
      leftoverPeriods === 0,
      `periode ${PERIOD_LABEL} harus bersih setelah skenario, sisa ${leftoverPeriods}`,
    );
    record('langkah-10 pembersihan akhir', { ...endCleanup, sisaPeriode: leftoverPeriods });

    log(
      `onboarding 2026/2027: ${totalPeriodsCreated} komisariat, ${suAccounts.length} akun Sekretaris umum, ` +
        `1 akun Sekretaris divisi, ${publicGallery.length} foto publik, jejak Proposal/LPJ pada respons publik: ${leaked.length}`,
    );
  },
};
