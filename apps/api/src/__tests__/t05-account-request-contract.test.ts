import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import path from 'node:path';

/*
 * Audit sumber untuk irisan pengajuan akun (T05 / issue #119).
 *
 * Ini BUKAN bukti runtime. Pengujian ini membaca berkas sumber dan menegaskan
 * bahwa aturan yang mudah hilang saat refactor tetap ada:
 *  - rahasia tidak pernah dibuat/dibaca ulang di modul pengajuan;
 *  - primitif T04 dipakai, bukan digandakan;
 *  - migration aditif dengan constraint arbitrase yang sesungguhnya;
 *  - hook penutupan Periode dan kesiapan Divisi benar-benar terdaftar;
 *  - mount route tidak mengandalkan prefix yang tidak dijaga guard.
 *
 * Perilaku transaksi/balapan sesungguhnya tetap milik verifikasi terintegrasi.
 */

const apiRoot = path.resolve(__dirname, '..', '..');

const read = (relative: string): string => readFileSync(path.join(apiRoot, relative), 'utf8');

const SERVICE = 'src/services/account-request.service.ts';
const DOMAIN = 'src/domain/account-request.ts';
const ROUTE = 'src/routes/account-request.route.ts';
const CONTROLLER = 'src/controllers/account-request.controller.ts';
const MIGRATION =
  'prisma/migrations/20261015120000_account_request_workflow/migration.sql';

/** Buang komentar supaya dokumentasi tidak dihitung sebagai perilaku. */
const code = (source: string): string =>
  source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/.*$/gm, '')
    .replace(/--[^\n]*/g, '');

test('modul pengajuan tidak pernah membuat atau membaca password', () => {
  for (const file of [SERVICE, DOMAIN, CONTROLLER]) {
    const source = code(read(file));
    // Tidak ada pembuatan kredensial sendiri.
    assert.ok(!/randomBytes|randomUUID\s*\(/.test(source), `${file} tidak boleh membuat rahasia`);
    assert.ok(!/createCipheriv|createDecipheriv|bcrypt/.test(source), `${file} tidak boleh menyentuh kripto T04`);
    assert.ok(!/generateTemporaryPassword\s*\(/.test(source), `${file} tidak boleh membuat password sementara`);
    // Tidak ada kolom ciphertext yang dibaca.
    assert.ok(
      !/encryptedPayload|encryptionNonce|encryptionTag/.test(source),
      `${file} tidak boleh membaca material terenkripsi`,
    );
    // Tidak ada endpoint/penyimpanan password di body.
    assert.ok(!/password\s*:\s*(body|input|payload)\./.test(source), `${file} tidak boleh meneruskan password client`);
  }
});

test('primitif provisioning T04 dipakai, bukan digandakan', () => {
  const source = read(SERVICE);
  assert.match(source, /from '\.\/cms-account-provisioning\.service'/);
  /*
   * Bentuk komposisi transaksi T04 dipakai supaya keputusan dan pembuatan akun
   * tidak dapat terpisah. `provisionSecretaryAccount` (yang membuka transaksinya
   * sendiri) sengaja TIDAK dipakai di sini.
   */
  assert.match(source, /provisionSecretaryAccountTx\(tx,/);
  assert.ok(
    !/\bprovisionSecretaryAccount\(/.test(code(source)),
    'persetujuan harus memakai bentuk transaksi, bukan yang membuka transaksi sendiri',
  );
  // Penulisan akun/penugasan langsung dilarang: itu milik layanan T04.
  const noComments = code(source);
  assert.ok(!/cmsAccount\.create/.test(noComments), 'akun harus dibuat primitif T04');
  assert.ok(!/cmsAssignment\.create/.test(noComments), 'penugasan harus dibuat primitif T04');
  assert.ok(!/credentialDelivery\.create/.test(noComments), 'delivery harus dibuat primitif T04');
  // Kunci scope TIDAK ditulis di sini; T04 adalah penulis tunggalnya.
  // Membacanya sebagai filter (`where: { activeScopeKey }`) justru diwajibkan.
  assert.ok(
    !/activeScopeKey:\s*(scopeKey\s*$|[a-z]+,)/m.test(noComments.replace(/where:\s*\{[^}]*\}/g, '')),
    'activeScopeKey hanya ditulis T04; modul ini hanya membacanya sebagai filter',
  );
  // Scope key dihitung dengan kebijakan bersama, bukan string literal baru.
  assert.match(source, /computeActiveScopeKey/);
});

test('keputusan memakai row lock, membaca ulang fakta, dan berada dalam satu transaksi', () => {
  const source = read(SERVICE);
  assert.match(source, /SELECT id FROM account_request WHERE id = \$\{requestId\} FOR UPDATE/);
  // Periode dibaca di dalam transaksi keputusan (bukan dari payload client).
  assert.match(source, /periodLifecycleStatus/);
  assert.match(source, /requesterAssignmentMatches/);
  assert.match(source, /divisionExistsInScope/);
  assert.match(source, /decideAccountRequestReview\(/);

  /*
   * Seluruh keputusan harus berada di dalam SATU `prisma.$transaction`: kunci
   * baris, provisioning T04, penulisan keputusan, dan audit. Bila seseorang
   * memecahnya kembali menjadi dua fase, jumlah `$transaction` di berkas ini
   * bertambah dan uji ini gagal.
   */
  const decision = source.slice(source.indexOf('export const decideAccountRequest'));
  assert.equal(
    (decision.match(/\$transaction\(/g) ?? []).length,
    1,
    'keputusan harus memakai tepat satu transaksi',
  );
  // Primitif T04 dipanggil di dalam transaksi itu, bukan setelahnya.
  const transactionStart = decision.indexOf('$transaction(');
  const provisionAt = decision.indexOf('provisionSecretaryAccountTx(');
  assert.ok(provisionAt > transactionStart, 'provisioning harus dipanggil di dalam transaksi');
  // Row lock Periode diambil sebelum provisioning.
  assert.ok(
    decision.indexOf('assertPeriodOpen(row.periodId, tx)') < provisionAt,
    'row lock Periode harus diambil sebelum akun dibuat',
  );
  // Keputusan dan akun ditulis dalam transaksi yang sama.
  assert.ok(decision.indexOf('resultingAccountId: provisioned.id') > transactionStart);
});

test('pengajuan dan keputusan selalu menulis audit tanpa rahasia', () => {
  const source = code(read(SERVICE));
  for (const action of [
    'ACCOUNT_REQUEST_SUBMITTED',
    'ACCOUNT_REQUEST_APPROVED',
    'ACCOUNT_REQUEST_REJECTED',
  ])
    assert.ok(source.includes(action), `audit ${action} harus ditulis`);
  assert.ok(/auditEvent\.create/.test(source));

  /*
   * Metadata audit hanya boleh memuat HASH kunci operasi dan metadata turunan
   * (mis. `passwordVersion`, sebuah angka generasi — bukan rahasia). Setiap blok
   * `metadata: { … }` diperiksa satu per satu, sehingga kunci/password mentah
   * tidak dapat masuk lewat blok baru yang ditambahkan kemudian.
   */
  const metadataBlocks = read(SERVICE).match(/metadata:\s*\{[\s\S]*?\n\s*\},/g) ?? [];
  assert.ok(metadataBlocks.length >= 3, 'tiga audit keputusan harus punya metadata');
  for (const block of metadataBlocks) {
    assert.ok(
      !/\boperationKey\s*:/.test(block),
      'kunci operasi mentah tidak boleh masuk metadata audit',
    );
    assert.ok(
      !/\b(password|temporaryPassword|newPassword|initialPassword)\s*:/.test(block),
      'password tidak boleh masuk metadata audit',
    );
    assert.ok(
      !/encryptedPayload|encryptionNonce|encryptionTag/.test(block),
      'material terenkripsi tidak boleh masuk metadata audit',
    );
  }
  // Jalur pengajuan memang mengaudit hash-nya, bukan kuncinya.
  assert.match(read(SERVICE), /operationKeyHash:\s*requestKey/);
  // `passwordVersion` yang tercatat hanyalah nomor generasi, bukan rahasia.
  assert.match(read(SERVICE), /passwordVersion:\s*provisioned\.delivery\.passwordVersion/);
});

test('migration bersifat aditif dengan constraint arbitrase yang sesungguhnya', () => {
  const migration = read(MIGRATION);
  const statements = code(migration);
  assert.ok(!/DROP\s+(TABLE|COLUMN|INDEX|TRIGGER)/i.test(statements), 'migration harus aditif');
  assert.ok(!/DELETE\s+FROM|TRUNCATE/i.test(statements), 'migration tidak boleh menghapus data');
  assert.ok(!/ALTER\s+TABLE\s+\S+\s+MODIFY/i.test(statements), 'migration tidak boleh mengubah kolom lain');
  assert.match(migration, /CREATE TABLE `account_request`/);

  // Penengah balapan yang sebenarnya harus berupa index unik database.
  assert.match(migration, /UNIQUE INDEX `account_request_activeRequestKey_key` \(`activeRequestKey`\)/);
  assert.match(migration, /UNIQUE INDEX `account_request_resultingAccountId_key` \(`resultingAccountId`\)/);
  assert.match(migration, /UNIQUE INDEX `account_request_requestKey_key` \(`requestKey`\)/);

  // Kolom milik tiket lain tidak boleh disentuh dari sini.
  for (const foreign of [
    'activeScopeKey',
    'passwordVersion',
    'nameKey',
    'contentVersion',
    'scheduleMode',
    'lifecycleStatus',
  ])
    assert.ok(
      !new RegExp(`ADD\\s+COLUMN\\s+\`${foreign}\``, 'i').test(statements),
      `migration T05 tidak boleh menambah kolom ${foreign}`,
    );
});

test('scheme pengajuan memisahkan keputusan dari fakta kredensial', () => {
  const schema = read('prisma/schema.prisma');
  assert.match(schema, /model AccountRequest \{/);
  assert.match(schema, /enum AccountRequestStatus \{/);
  // Empat keadaan status, termasuk pembatalan yang terpisah dari penolakan.
  for (const state of ['PENDING', 'APPROVED', 'REJECTED', 'CANCELLED'])
    assert.ok(
      new RegExp(`enum AccountRequestStatus \\{[^}]*${state}`, 's').test(schema),
      `status ${state} harus ada`,
    );
  // Fakta delivery/first-login BUKAN kolom pengajuan: ia dibaca dari T04.
  assert.ok(
    !/credentialStatus|deliveryStatus|firstLogin/.test(
      schema.slice(schema.indexOf('model AccountRequest'), schema.indexOf('@@map("account_request")')),
    ),
    'model pengajuan tidak boleh menyimpan fakta delivery/first-login',
  );
});

test('hook penutupan periode dan kesiapan Divisi terdaftar', () => {
  const source = read(SERVICE);
  assert.match(source, /registerPeriodInventoryProvider\(/);
  assert.match(source, /registerPeriodWorkResolver\(/);
  assert.match(source, /registerDivisionAccountRequestProvider\(/);
  // Pendaftaran dilakukan saat modul dimuat supaya urutan impor route tidak
  // dapat membuat pengajuan akun tak terlihat oleh inventaris penutupan.
  assert.match(source, /^registerAccountRequestHooks\(\);/m);
  // Resolver hanya mengizinkan PENDING dan memakai kind yang dideklarasikan.
  assert.match(source, /ACCOUNT_REQUEST_CANCELLABLE_STATUSES/);
  assert.match(source, /entity: 'ACCOUNT_REQUEST'/);
  // Inventaris memakai SATU pembacaan, sehingga count selalu = records.length.
  assert.match(source, /count: rows\.length/);
});

test('inventaris penutupan tidak menyentuh pengajuan yang sudah diputuskan', () => {
  const source = read(SERVICE);
  const inventory = source.slice(
    source.indexOf('export const accountRequestClosureInventory'),
    source.indexOf('export const resolveAccountRequestWork'),
  );
  assert.match(inventory, /PENDING_ACCOUNT_REQUEST_STATUSES/);
  // Hanya pengajuan BARU: pemulihan kredensial tidak boleh memblokir penutupan.
  assert.match(inventory, /ACCOUNT_REQUEST_KIND\.newAccount/);
  const resolver = source.slice(source.indexOf('export const resolveAccountRequestWork'));
  assert.match(resolver, /status: \{ in: \[\.\.\.ACCOUNT_REQUEST_CANCELLABLE_STATUSES\] \}/);
});

test('route pengajuan dipasang pada prefix yang dijaga eksplisit', () => {
  const index = read('src/index.ts');
  assert.match(index, /app\.use\("\/api\/v1\/cms-account-requests", accountRequestRoutes\)/);

  /*
   * `requiresSensitiveMutationGuard` mencocokkan prefix akun secara literal,
   * sehingga mount baru TIDAK otomatis terlindungi. Guard harus dipasang di
   * router itu sendiri; kalau tidak, penulisan pengajuan kehilangan proteksi
   * Origin/JSON yang dimiliki sisa irisan akun.
   */
  const route = read(ROUTE);
  assert.match(route, /router\.use\(cmsSensitiveMutationGuard\)/);
  assert.match(route, /setPrivateNoStore\(res\)/);
  // Peran ditegakkan per rute, bukan hanya di UI.
  assert.match(route, /requireCmsRole\(CmsRole\.SEKRETARIS_UMUM\)/);
  assert.match(route, /requireCmsRole\(CmsRole\.ADMIN_GLOBAL\)/);
  assert.match(route, /requireCmsSession/);
});

test('tidak ada endpoint pembaca password baru di irisan ini', () => {
  const controller = read(CONTROLLER);
  /*
   * Controller memang MENYEBUT `temporaryPassword`/`newPassword` — untuk
   * MENOLAKNYA lewat `rejectClientSecrets`. Yang dibuktikan adalah tidak ada
   * jalur yang MEMBACA kredensial: tidak ada pembukaan sesi penampilan, tidak
   * ada pembacaan plaintext, dan tidak ada endpoint password.
   */
  const noComments = code(controller);
  assert.ok(
    !/openCredentialDisclosure|readDisclosedCredential|decryptCredential|generateTemporaryPassword/.test(noComments),
    'controller pengajuan tidak boleh membuka/membaca/membuat kredensial',
  );
  // Penyebutan nama field rahasia hanya boleh berada di daftar tolak.
  const secretMentions = controller
    .split('\n')
    .filter((line) => /(temporaryPassword|newPassword|initialPassword)/.test(line));
  assert.ok(secretMentions.length > 0, 'field rahasia harus ditolak eksplisit');
  for (const line of secretMentions)
    assert.match(
      line,
      /rejectClientSecrets|NOT_ALLOWED|const fields|"password"/,
      'penyebutan field rahasia harus berupa penolakan, bukan pemakaian',
    );
  assert.match(controller, /rejectClientSecrets/);
});

test('UI memakai dialog penampilan T04 dan tidak menyalin logika rahasia', () => {
  const panel = readFileSync(
    path.resolve(apiRoot, '..', 'web', 'app', 'admin', '(protected)', 'kepengurusan', 'AccountRequestPanel.tsx'),
    'utf8',
  );
  const queue = readFileSync(
    path.resolve(
      apiRoot,
      '..',
      'web',
      'app',
      'admin',
      '(protected)',
      'sistem',
      'akun',
      'pengajuan',
      'AccountRequestQueue.tsx',
    ),
    'utf8',
  );
  for (const [name, source] of [
    ['AccountRequestPanel', panel],
    ['AccountRequestQueue', queue],
  ] as const) {
    assert.match(source, /CredentialDisclosureDialog/, `${name} harus memakai dialog T04`);
    // Tidak ada kripto/hashing di UI.
    assert.ok(!/createHash|bcrypt|subtle\.digest/.test(source), `${name} tidak boleh menghitung hash`);
    // Tidak menyimpan rahasia di storage browser.
    assert.ok(
      !/localStorage|sessionStorage/.test(source),
      `${name} tidak boleh menyimpan kredensial di storage browser`,
    );
  }
  // Peringatan satu sesi tetap berasal dari dialog/server, bukan disalin ulang.
  assert.ok(!/hanya ditampilkan satu sesi/.test(panel));
  assert.match(panel, /peringatan/i);
});

/* -------------------------------------------------------------------------- */
/* Penyerahan kredensial hasil persetujuan (D3)                               */
/* -------------------------------------------------------------------------- */

const ACCOUNT_ROUTE = 'src/routes/cms-account.route.ts';
const DELIVERY_DOMAIN = 'src/domain/credential-delivery.ts';

test('penampilan kredensial TIDAK boleh berada di belakang penjaga Admin Global', () => {
  /*
   * Cacat D3: seluruh prefix `/cms-accounts` dijaga ADMIN_GLOBAL, sedangkan
   * kontraknya kredensial hasil persetujuan diserahkan oleh Sekretaris umum
   * PENGAJU. Akibatnya pengaju yang justru ditawari dialog selalu ditolak 403
   * oleh penjaga peran, sebelum logika penerima sempat berjalan.
   */
  const source = code(read(ACCOUNT_ROUTE));
  const adminGuardIndex = source.indexOf('requireCmsRole(CmsRole.ADMIN_GLOBAL))');
  assert.ok(adminGuardIndex > 0, 'penjaga Admin Global harus tetap ada untuk pengelolaan akun');

  for (const route of [
    '/credentials/:id',
    '/credentials/:id/open',
    '/credentials/:id/finish',
  ]) {
    const index = source.indexOf(`"${route}"`);
    assert.ok(index >= 0, `route ${route} harus terdaftar`);
    assert.ok(
      index < adminGuardIndex,
      `route ${route} harus terdaftar SEBELUM penjaga Admin Global, supaya pengaju dapat memakainya`,
    );
  }

  /* Peran penerima memang hanya dua: Admin Global dan Sekretaris umum. */
  assert.match(
    source,
    /requireCmsRole\(CmsRole\.ADMIN_GLOBAL,\s*CmsRole\.SEKRETARIS_UMUM\)/,
    'penampilan kredensial harus dibuka untuk Admin Global dan Sekretaris umum',
  );
  assert.ok(
    !/SEKRETARIS_DIVISI/.test(source),
    'Sekretaris divisi tidak pernah menjadi penerima kredensial',
  );
});

test('pengelolaan akun tetap wewenang Admin Global saja', () => {
  const source = code(read(ACCOUNT_ROUTE));
  const adminGuardIndex = source.indexOf('requireCmsRole(CmsRole.ADMIN_GLOBAL))');
  assert.ok(adminGuardIndex > 0, 'harus ada penjaga Admin Global');

  for (const route of ['"/"', '"/:id/reset-password"', '"/:id/status"']) {
    const index = source.indexOf(route);
    assert.ok(index >= 0, `route ${route} harus terdaftar`);
    assert.ok(
      index > adminGuardIndex,
      `route ${route} harus berada SETELAH penjaga Admin Global`,
    );
  }
});

test('persetujuan pengajuan menamai PENGAJU sebagai penerima kredensial', () => {
  const source = code(read(SERVICE));
  /*
   * Inilah cacat D3: jalur persetujuan hanya meneruskan aktor (Admin penyetuju),
   * sehingga baris delivery menamai Admin — bertentangan dengan metadata audit di
   * transaksi yang sama, yang mencatat pengaju.
   */
  assert.match(
    source,
    /recipientAccountId:\s*row\.requesterAccountId/,
    'penerima kredensial harus pengaju, bukan aktor penyetuju',
  );

  const provisioning = code(read('src/services/cms-account-provisioning.service.ts'));
  assert.match(
    provisioning,
    /recipientAccountId:\s*input\.recipientAccountId\s*\?\?\s*input\.actorAccountId/,
    'pembuatan langsung tanpa pengaju tetap memakai aktor',
  );
  /* Fingerprint operasi tidak boleh ikut berubah, agar pemutaran ulang setara. */
  const inputFor = /const provisionInputFor[\s\S]*?\n};/.exec(source)?.[0] ?? '';
  assert.match(
    inputFor,
    /fingerprintParts:\s*createFingerprintParts\(fields\)/,
    'fingerprint harus dibangun dari `fields` yang tidak memuat recipientAccountId',
  );
});

test('kebijakan penampilan menerima penerima ATAU pembuat, dan menolak sisanya', () => {
  const source = code(read(DELIVERY_DOMAIN));
  assert.match(source, /createdByAccountId/, 'fakta pembuat harus ikut dibaca');
  assert.match(
    source,
    /if \(!isRecipient && !isCreator\)/,
    'hanya penerima atau pembuat yang boleh menampilkan',
  );
  /* Pembuat yang kosong tidak boleh dianggap cocok. */
  assert.match(
    source,
    /createdByAccountId !== null/,
    'pembuat `null` tidak boleh membuat siapa pun lolos',
  );
});

test('pemutaran ulang operasi akun menandai dirinya sebagai pemutaran ulang', () => {
  /*
   * Cacat AC-5: snapshot idempoten dibangun saat operasi benar-benar berjalan,
   * jadi selalu memuat `replayed: false`. Mengembalikannya apa adanya membuat
   * pemutaran ulang mengaku sebagai pembuatan baru — UI memberi tahu admin
   * bahwa akun "dibuat" padahal tidak ada baris yang ditulis.
   */
  const source = code(read('src/services/cms-account-provisioning.service.ts'));
  const replays = source.match(/asReplay</g) ?? [];
  assert.ok(
    replays.length >= 4,
    `keempat jalur pemutaran ulang harus memakai asReplay, ditemukan ${replays.length}`,
  );
  for (const stale of ['as unknown as ProvisionedAccount', 'as unknown as ResetCredentialResult']) {
    assert.ok(
      !source.includes(stale),
      `snapshot tidak boleh dikembalikan mentah (${stale}): flag replayed ikut salah`,
    );
  }
  /* Snapshot yang disimpan memang selalu `replayed: false`. */
  assert.match(source, /replayed: false,/);
});
