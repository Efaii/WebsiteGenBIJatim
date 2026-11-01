'use strict';

/**
 * Fixture bersama skenario akun 09/10 (T08 #138, T09 #139).
 *
 * Berkas ini BUKAN skenario: ia hidup di subdirektori `support/` supaya runner
 * (`readdirSync` non-rekursif) tidak mencoba menjalankannya. Yang disediakan
 * hanya penyiapan/penbersihan data pada KLON testbench, dengan prefix unik
 * `tb-` supaya tetap aman dijalankan berulang dan tidak menabrak fixture
 * skenario lain.
 *
 * Login dan seluruh klaim runtime TIDAK pernah dijalankan lewat helper ini:
 * fixture hanya menyediakan data awal, sedangkan bukti password/sesi selalu
 * lewat percobaan login HTTP nyata pada skenario.
 */

const bcrypt = require('bcrypt');
const { FIXTURE_PASSWORD } = require('../../clone.cjs');

const SU_USERNAME = 'tb-su-alfa';

const scopeKeyFor = (role, scope) =>
  role === 'SEKRETARIS_UMUM'
    ? `SU:${scope.commissariatId}:${scope.periodId}`
    : `SD:${scope.commissariatId}:${scope.periodId}:${scope.divisionId}`;

/** Alamat scope Komisariat Alfa periode terbaru + daftar Divisi-nya. */
async function resolveAlfaScope(prisma) {
  const commissariat = await prisma.commissariat.findFirst({ where: { slug: 'tb-alfa' } });
  if (!commissariat) throw new Error('fixture komisariat tb-alfa tidak ada; jalankan testbench:clone lebih dulu');
  const periods = await prisma.period.findMany({
    where: { commissariatId: commissariat.id },
    orderBy: { label: 'asc' },
  });
  const period = periods[periods.length - 1];
  const divisions = await prisma.division.findMany({
    where: { periodId: period.id },
    orderBy: [{ name: 'asc' }, { id: 'asc' }],
  });
  return { commissariat, period, divisions };
}

/**
 * Memilih (dan bila perlu MEMBUAT) Divisi sintetis khusus grup akun pada scope
 * uji.
 *
 * Divisi bebas pada fixture bersama cepat habis karena setiap skenario
 * peran memerlukan `activeScopeKey` yang unik dan skenario lain (mis. T04/T05)
 * juga memakai Divisi yang sama. Divisi ini memakai prefix `TB T08`/`TB T09` dan
 * sengaja dibuat sebagai fixture tersendiri supaya pemilihan scope tidak lagi
 * bergantung pada sisa state skenario lain.
 */
async function ensureFixtureDivision(prisma, { commissariatId, periodId, name, nameKey }) {
  const existing = await prisma.division.findFirst({
    where: { commissariatId, periodId, name },
  });
  if (existing) return existing;
  return prisma.division.create({
    data: { name, nameKey, commissariatId, periodId },
  });
}

/**
 * Membuat `count` Divisi fixture berurutan untuk satu skenario. Nama memuat
 * penanda skenario agar tidak bertabrakan dengan Divisi lain pada klon.
 */
async function ensureFixtureDivisions(prisma, { commissariatId, periodId, tag, count }) {
  const created = [];
  for (let index = 1; index <= count; index += 1) {
    const name = `TB ${tag} Divisi ${index}`;
    created.push(
      await ensureFixtureDivision(prisma, {
        commissariatId,
        periodId,
        name,
        nameKey: name.toLowerCase(),
      }),
    );
  }
  return created;
}

/**
 * Akun Sekretaris umum fixture. Memakai username yang sama dengan skenario 02
 * (`tb-su-alfa`) dan penugasan yang sama persis, sehingga kedua skenario
 * bertemu pada SATU baris, bukan membuat dua akun dengan scope identik.
 */
async function ensureSuAccount(prisma, commissariatId, periodId) {
  const passwordHash = await bcrypt.hash(FIXTURE_PASSWORD, 10);
  const user = await prisma.user.upsert({
    where: { username: SU_USERNAME },
    update: { password: passwordHash, name: 'TB Sekretaris Umum Alfa' },
    create: { username: SU_USERNAME, password: passwordHash, name: 'TB Sekretaris Umum Alfa', role: 'ADMIN' },
  });
  const existing = await prisma.cmsAccount.findUnique({ where: { userId: user.id } });
  const account = existing
    ? await prisma.cmsAccount.update({
        where: { id: existing.id },
        data: { role: 'SEKRETARIS_UMUM', status: 'ACTIVE', mustChangePassword: false },
      })
    : await prisma.cmsAccount.create({
        data: { userId: user.id, role: 'SEKRETARIS_UMUM', mustChangePassword: false, status: 'ACTIVE' },
      });
  const scopeKey = scopeKeyFor('SEKRETARIS_UMUM', { commissariatId, periodId });
  const activeAccountKey = `TB-SU-${account.id}`;

  /*
   * Klaim scope dijaga index unik `activeScopeKey`. Bila AKUN LAIN ternyata
   * memegang scope Sekretaris umum pada klon bersama, fixture ini TIDAK boleh
   * merebutnya diam-diam: itu pemindahan akun shared `tb-su-alfa`, bukan
   * perbaikan fixture. Lebih baik gagal dengan pesan yang menunjuk pemegangnya.
   */
  const foreignHolder = await prisma.cmsAssignment.findFirst({
    where: { activeScopeKey: scopeKey, cmsAccountId: { not: account.id } },
    select: { id: true, cmsAccount: { select: { user: { select: { username: true } } } } },
  });
  if (foreignHolder) {
    throw new Error(
      `fixture tabrakan: scope Sekretaris umum ${scopeKey} dipegang akun lain ` +
        `(${foreignHolder.cmsAccount.user.username}, assignment ${foreignHolder.id}); ` +
        'fixture tidak memindahkan akun shared tb-su-alfa',
    );
  }

  /*
   * Idempoten pada AKUN, BUKAN pada label `activeAccountKey`.
   *
   * Run lain pada klon bersama dapat menulis label berbeda (mis.
   * `TB-BROWSER-…`) pada baris penugasan aktif milik akun yang sama. Upsert
   * berbasis label lalu gagal menemukan baris itu, mencoba CREATE, dan
   * melanggar unique `activeScopeKey` — pemilik sebenarnya sudah memegangnya.
   * Karena itu baris ditentukan lewat `cmsAccountId`, lalu distandarkan.
   */
  const ownRows = await prisma.cmsAssignment.findMany({
    where: { cmsAccountId: account.id },
    orderBy: [{ active: 'desc' }, { createdAt: 'asc' }],
    select: { id: true },
  });
  const [target, ...stale] = ownRows;

  // Baris sisa milik akun yang sama tidak boleh menyisakan klaim aktif/duplikat.
  if (stale.length > 0) {
    await prisma.cmsAssignment.updateMany({
      where: { id: { in: stale.map((row) => row.id) } },
      data: { active: false, activeAccountKey: null, activeScopeKey: null },
    });
  }

  if (target) {
    await prisma.cmsAssignment.update({
      where: { id: target.id },
      data: {
        commissariatId,
        periodId,
        divisionId: null,
        active: true,
        activeAccountKey,
        activeScopeKey: scopeKey,
      },
    });
  } else {
    await prisma.cmsAssignment.create({
      data: {
        cmsAccountId: account.id,
        commissariatId,
        periodId,
        divisionId: null,
        active: true,
        activeAccountKey,
        activeScopeKey: scopeKey,
      },
    });
  }
  return account;
}

/** Akun dengan peran apa pun pada satu scope, dengan password fixture yang diketahui. */
async function ensureRoleAccount(prisma, input) {
  const passwordHash = await bcrypt.hash(FIXTURE_PASSWORD, 10);
  const user = await prisma.user.upsert({
    where: { username: input.username },
    update: { password: passwordHash, name: input.name },
    create: { username: input.username, password: passwordHash, name: input.name, role: 'ADMIN' },
  });
  const existing = await prisma.cmsAccount.findUnique({ where: { userId: user.id } });
  const account = existing
    ? await prisma.cmsAccount.update({
        where: { id: existing.id },
        data: { role: input.role, status: 'ACTIVE', mustChangePassword: false },
      })
    : await prisma.cmsAccount.create({
        data: { userId: user.id, role: input.role, status: 'ACTIVE', mustChangePassword: false },
      });
  await prisma.cmsAssignment.deleteMany({ where: { cmsAccountId: account.id } });
  /*
   * `inactive: true` membuat akun yang dapat LOGIN tetapi TIDAK memegang klaim
   * scope. Dipakai untuk peran yang hanya perlu membuktikan penolakan otorisasi
   * (mis. Sekretaris divisi lain yang tidak boleh membuka kredensial), sehingga
   * ia tidak menghabiskan satu Divisi yang scope-nya unik.
   */
  const active = input.inactive !== true;
  await prisma.cmsAssignment.create({
    data: {
      cmsAccountId: account.id,
      commissariatId: input.commissariatId,
      periodId: input.periodId,
      divisionId: input.divisionId ?? null,
      active,
      activeAccountKey: active ? `TB-A-${input.username}` : null,
      activeScopeKey: active ? scopeKeyFor(input.role, input) : null,
    },
  });
  return account;
}

/**
 * Divisi yang saat ini TIDAK dipegang akun Sekretaris divisi aktif, dipilih dari
 * daftar preferensi. Mencegah skenario ini menabrak akun scope milik skenario
 * lain yang sedang berjalan pada klon yang sama.
 */
async function pickFreeDivision(prisma, { commissariatId, periodId, preferredNames, divisions, excludeDivisionIds = [] }) {
  const excluded = new Set(excludeDivisionIds);
  const ordered = [
    ...preferredNames
      .map((name) => divisions.find((division) => division.name === name))
      .filter(Boolean),
    ...divisions,
  ];
  for (const division of ordered) {
    if (excluded.has(division.id)) continue;
    const key = scopeKeyFor('SEKRETARIS_DIVISI', {
      commissariatId,
      periodId,
      divisionId: division.id,
    });
    const holder = await prisma.cmsAssignment.findFirst({
      where: {
        OR: [
          { activeScopeKey: key },
          {
            active: true,
            commissariatId,
            periodId,
            divisionId: division.id,
            cmsAccount: { role: 'SEKRETARIS_DIVISI', status: 'ACTIVE' },
          },
        ],
      },
      select: { cmsAccountId: true },
    });
    if (!holder) return division;
  }
  throw new Error('tidak ada Divisi bebas untuk fixture akun pada scope ini');
}

/**
 * Bersihkan seluruh jejak fixture skenario ini pada scope uji:
 * pengajuan, delivery, sesi, penugasan, operasi, akun, dan user.
 *
 * Urutannya mengikuti FK `Restrict` dari `AccountRequest`, jadi pengajuan
 * dihapus paling awal.
 */
async function cleanupFixtureAccounts(prisma, { usernames, divisionIds }) {
  const accounts = await prisma.cmsAccount.findMany({
    where: {
      OR: [
        { user: { username: { in: usernames } } },
        ...(divisionIds.length > 0 ? [{ assignments: { some: { divisionId: { in: divisionIds } } } }] : []),
      ],
    },
    select: { id: true, userId: true },
  });
  const accountIds = accounts.map((account) => account.id);
  const userIds = accounts.map((account) => account.userId);

  if (divisionIds.length > 0 || accountIds.length > 0) {
    await prisma.accountRequest.deleteMany({
      where: {
        OR: [
          ...(divisionIds.length > 0 ? [{ divisionId: { in: divisionIds } }] : []),
          ...(accountIds.length > 0
            ? [
                { requesterAccountId: { in: accountIds } },
                { resultingAccountId: { in: accountIds } },
                { targetAccountId: { in: accountIds } },
              ]
            : []),
        ],
      },
    });
  }
  if (accountIds.length > 0) {
    await prisma.credentialDelivery.deleteMany({
      where: { OR: [{ targetAccountId: { in: accountIds } }, { recipientAccountId: { in: accountIds } }] },
    });
    /*
     * FK `Restrict` lain yang menghalangi penghapusan `CmsAccount`: akun bisa
     * menjadi pengarang Berita/Program Kerja. Baris-baris itu milik skenario
     * lain pada klon bersama, jadi HANYA relasi ke akun fixture ini yang
     * dilepas (`SetNull`), bukan barisnya dihapus.
     *
     * `MembershipImportPreview.cmsAccountId` TIDAK nullable, sehingga akun yang
     * sudah pernah membuat pratinjau impor memang tidak dapat dihapus — itulah
     * sebab akun Sekretaris umum fixture TIDAK pernah dimasukkan ke daftar ini.
     */
    await prisma.news.updateMany({ where: { authorAccountId: { in: accountIds } }, data: { authorAccountId: null } });
    await prisma.programKerja.updateMany({
      where: { authorAccountId: { in: accountIds } },
      data: { authorAccountId: null },
    });
    await prisma.cmsSession.deleteMany({ where: { cmsAccountId: { in: accountIds } } });
    await prisma.accountOperation.deleteMany({ where: { actorAccountId: { in: accountIds } } });
    await prisma.cmsAssignment.deleteMany({ where: { cmsAccountId: { in: accountIds } } });
    await prisma.auditEvent.deleteMany({ where: { cmsAccountId: { in: accountIds } } });
    await prisma.cmsAccount.deleteMany({ where: { id: { in: accountIds } } });
  }
  if (userIds.length > 0) await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  return accountIds;
}

/**
 * Bersihkan akun fixture berdasarkan PREFIX username. Dipakai sebagai langkah
 * pembuka skenario: run yang gagal di tengah jalan meninggalkan akun pada scope,
 * dan sisa itu membuat `pickFreeDivision` kehabisan Divisi pada run berikutnya.
 *
 * `keepUsernames` melindungi fixture bersama (mis. `tb-su-alfa`) yang tidak
 * boleh dihapus karena dapat sudah memiliki pratinjau impor.
 */
async function cleanupFixtureAccountsByPrefix(prisma, prefixes, { keepUsernames = [] } = {}) {
  const users = await prisma.user.findMany({
    where: { OR: prefixes.map((prefix) => ({ username: { startsWith: prefix } })) },
    select: { username: true },
  });
  const usernames = users
    .map((user) => user.username)
    .filter((username) => !keepUsernames.includes(username));
  if (usernames.length === 0) return [];
  return cleanupFixtureAccounts(prisma, { usernames, divisionIds: [] });
}

module.exports = {
  SU_USERNAME,
  FIXTURE_PASSWORD,
  scopeKeyFor,
  resolveAlfaScope,
  ensureSuAccount,
  ensureRoleAccount,
  ensureFixtureDivision,
  ensureFixtureDivisions,
  pickFreeDivision,
  cleanupFixtureAccounts,
  cleanupFixtureAccountsByPrefix,
};
