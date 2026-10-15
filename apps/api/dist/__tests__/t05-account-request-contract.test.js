"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const strict_1 = __importDefault(require("node:assert/strict"));
const node_test_1 = __importDefault(require("node:test"));
const node_fs_1 = require("node:fs");
const node_path_1 = __importDefault(require("node:path"));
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
const apiRoot = node_path_1.default.resolve(__dirname, '..', '..');
const read = (relative) => (0, node_fs_1.readFileSync)(node_path_1.default.join(apiRoot, relative), 'utf8');
const SERVICE = 'src/services/account-request.service.ts';
const DOMAIN = 'src/domain/account-request.ts';
const ROUTE = 'src/routes/account-request.route.ts';
const CONTROLLER = 'src/controllers/account-request.controller.ts';
const MIGRATION = 'prisma/migrations/20261015120000_account_request_workflow/migration.sql';
/** Buang komentar supaya dokumentasi tidak dihitung sebagai perilaku. */
const code = (source) => source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/.*$/gm, '')
    .replace(/--[^\n]*/g, '');
(0, node_test_1.default)('modul pengajuan tidak pernah membuat atau membaca password', () => {
    for (const file of [SERVICE, DOMAIN, CONTROLLER]) {
        const source = code(read(file));
        // Tidak ada pembuatan kredensial sendiri.
        strict_1.default.ok(!/randomBytes|randomUUID\s*\(/.test(source), `${file} tidak boleh membuat rahasia`);
        strict_1.default.ok(!/createCipheriv|createDecipheriv|bcrypt/.test(source), `${file} tidak boleh menyentuh kripto T04`);
        strict_1.default.ok(!/generateTemporaryPassword\s*\(/.test(source), `${file} tidak boleh membuat password sementara`);
        // Tidak ada kolom ciphertext yang dibaca.
        strict_1.default.ok(!/encryptedPayload|encryptionNonce|encryptionTag/.test(source), `${file} tidak boleh membaca material terenkripsi`);
        // Tidak ada endpoint/penyimpanan password di body.
        strict_1.default.ok(!/password\s*:\s*(body|input|payload)\./.test(source), `${file} tidak boleh meneruskan password client`);
    }
});
(0, node_test_1.default)('primitif provisioning T04 dipakai, bukan digandakan', () => {
    const source = read(SERVICE);
    strict_1.default.match(source, /from '\.\/cms-account-provisioning\.service'/);
    /*
     * Bentuk komposisi transaksi T04 dipakai supaya keputusan dan pembuatan akun
     * tidak dapat terpisah. `provisionSecretaryAccount` (yang membuka transaksinya
     * sendiri) sengaja TIDAK dipakai di sini.
     */
    strict_1.default.match(source, /provisionSecretaryAccountTx\(tx,/);
    strict_1.default.ok(!/\bprovisionSecretaryAccount\(/.test(code(source)), 'persetujuan harus memakai bentuk transaksi, bukan yang membuka transaksi sendiri');
    // Penulisan akun/penugasan langsung dilarang: itu milik layanan T04.
    const noComments = code(source);
    strict_1.default.ok(!/cmsAccount\.create/.test(noComments), 'akun harus dibuat primitif T04');
    strict_1.default.ok(!/cmsAssignment\.create/.test(noComments), 'penugasan harus dibuat primitif T04');
    strict_1.default.ok(!/credentialDelivery\.create/.test(noComments), 'delivery harus dibuat primitif T04');
    // Kunci scope TIDAK ditulis di sini; T04 adalah penulis tunggalnya.
    // Membacanya sebagai filter (`where: { activeScopeKey }`) justru diwajibkan.
    strict_1.default.ok(!/activeScopeKey:\s*(scopeKey\s*$|[a-z]+,)/m.test(noComments.replace(/where:\s*\{[^}]*\}/g, '')), 'activeScopeKey hanya ditulis T04; modul ini hanya membacanya sebagai filter');
    // Scope key dihitung dengan kebijakan bersama, bukan string literal baru.
    strict_1.default.match(source, /computeActiveScopeKey/);
});
(0, node_test_1.default)('keputusan memakai row lock, membaca ulang fakta, dan berada dalam satu transaksi', () => {
    const source = read(SERVICE);
    strict_1.default.match(source, /SELECT id FROM account_request WHERE id = \$\{requestId\} FOR UPDATE/);
    // Periode dibaca di dalam transaksi keputusan (bukan dari payload client).
    strict_1.default.match(source, /periodLifecycleStatus/);
    strict_1.default.match(source, /requesterAssignmentMatches/);
    strict_1.default.match(source, /divisionExistsInScope/);
    strict_1.default.match(source, /decideAccountRequestReview\(/);
    /*
     * Seluruh keputusan harus berada di dalam SATU `prisma.$transaction`: kunci
     * baris, provisioning T04, penulisan keputusan, dan audit. Bila seseorang
     * memecahnya kembali menjadi dua fase, jumlah `$transaction` di berkas ini
     * bertambah dan uji ini gagal.
     */
    const decision = source.slice(source.indexOf('export const decideAccountRequest'));
    strict_1.default.equal((decision.match(/\$transaction\(/g) ?? []).length, 1, 'keputusan harus memakai tepat satu transaksi');
    // Primitif T04 dipanggil di dalam transaksi itu, bukan setelahnya.
    const transactionStart = decision.indexOf('$transaction(');
    const provisionAt = decision.indexOf('provisionSecretaryAccountTx(');
    strict_1.default.ok(provisionAt > transactionStart, 'provisioning harus dipanggil di dalam transaksi');
    // Row lock Periode diambil sebelum provisioning.
    strict_1.default.ok(decision.indexOf('assertPeriodOpen(row.periodId, tx)') < provisionAt, 'row lock Periode harus diambil sebelum akun dibuat');
    // Keputusan dan akun ditulis dalam transaksi yang sama.
    strict_1.default.ok(decision.indexOf('resultingAccountId: provisioned.id') > transactionStart);
});
(0, node_test_1.default)('pengajuan dan keputusan selalu menulis audit tanpa rahasia', () => {
    const source = code(read(SERVICE));
    for (const action of [
        'ACCOUNT_REQUEST_SUBMITTED',
        'ACCOUNT_REQUEST_APPROVED',
        'ACCOUNT_REQUEST_REJECTED',
    ])
        strict_1.default.ok(source.includes(action), `audit ${action} harus ditulis`);
    strict_1.default.ok(/auditEvent\.create/.test(source));
    /*
     * Metadata audit hanya boleh memuat HASH kunci operasi dan metadata turunan
     * (mis. `passwordVersion`, sebuah angka generasi — bukan rahasia). Setiap blok
     * `metadata: { … }` diperiksa satu per satu, sehingga kunci/password mentah
     * tidak dapat masuk lewat blok baru yang ditambahkan kemudian.
     */
    const metadataBlocks = read(SERVICE).match(/metadata:\s*\{[\s\S]*?\n\s*\},/g) ?? [];
    strict_1.default.ok(metadataBlocks.length >= 3, 'tiga audit keputusan harus punya metadata');
    for (const block of metadataBlocks) {
        strict_1.default.ok(!/\boperationKey\s*:/.test(block), 'kunci operasi mentah tidak boleh masuk metadata audit');
        strict_1.default.ok(!/\b(password|temporaryPassword|newPassword|initialPassword)\s*:/.test(block), 'password tidak boleh masuk metadata audit');
        strict_1.default.ok(!/encryptedPayload|encryptionNonce|encryptionTag/.test(block), 'material terenkripsi tidak boleh masuk metadata audit');
    }
    // Jalur pengajuan memang mengaudit hash-nya, bukan kuncinya.
    strict_1.default.match(read(SERVICE), /operationKeyHash:\s*requestKey/);
    // `passwordVersion` yang tercatat hanyalah nomor generasi, bukan rahasia.
    strict_1.default.match(read(SERVICE), /passwordVersion:\s*provisioned\.delivery\.passwordVersion/);
});
(0, node_test_1.default)('migration bersifat aditif dengan constraint arbitrase yang sesungguhnya', () => {
    const migration = read(MIGRATION);
    const statements = code(migration);
    strict_1.default.ok(!/DROP\s+(TABLE|COLUMN|INDEX|TRIGGER)/i.test(statements), 'migration harus aditif');
    strict_1.default.ok(!/DELETE\s+FROM|TRUNCATE/i.test(statements), 'migration tidak boleh menghapus data');
    strict_1.default.ok(!/ALTER\s+TABLE\s+\S+\s+MODIFY/i.test(statements), 'migration tidak boleh mengubah kolom lain');
    strict_1.default.match(migration, /CREATE TABLE `account_request`/);
    // Penengah balapan yang sebenarnya harus berupa index unik database.
    strict_1.default.match(migration, /UNIQUE INDEX `account_request_activeRequestKey_key` \(`activeRequestKey`\)/);
    strict_1.default.match(migration, /UNIQUE INDEX `account_request_resultingAccountId_key` \(`resultingAccountId`\)/);
    strict_1.default.match(migration, /UNIQUE INDEX `account_request_requestKey_key` \(`requestKey`\)/);
    // Kolom milik tiket lain tidak boleh disentuh dari sini.
    for (const foreign of [
        'activeScopeKey',
        'passwordVersion',
        'nameKey',
        'contentVersion',
        'scheduleMode',
        'lifecycleStatus',
    ])
        strict_1.default.ok(!new RegExp(`ADD\\s+COLUMN\\s+\`${foreign}\``, 'i').test(statements), `migration T05 tidak boleh menambah kolom ${foreign}`);
});
(0, node_test_1.default)('scheme pengajuan memisahkan keputusan dari fakta kredensial', () => {
    const schema = read('prisma/schema.prisma');
    strict_1.default.match(schema, /model AccountRequest \{/);
    strict_1.default.match(schema, /enum AccountRequestStatus \{/);
    // Empat keadaan status, termasuk pembatalan yang terpisah dari penolakan.
    for (const state of ['PENDING', 'APPROVED', 'REJECTED', 'CANCELLED'])
        strict_1.default.ok(new RegExp(`enum AccountRequestStatus \\{[^}]*${state}`, 's').test(schema), `status ${state} harus ada`);
    // Fakta delivery/first-login BUKAN kolom pengajuan: ia dibaca dari T04.
    strict_1.default.ok(!/credentialStatus|deliveryStatus|firstLogin/.test(schema.slice(schema.indexOf('model AccountRequest'), schema.indexOf('@@map("account_request")'))), 'model pengajuan tidak boleh menyimpan fakta delivery/first-login');
});
(0, node_test_1.default)('hook penutupan periode dan kesiapan Divisi terdaftar', () => {
    const source = read(SERVICE);
    strict_1.default.match(source, /registerPeriodInventoryProvider\(/);
    strict_1.default.match(source, /registerPeriodWorkResolver\(/);
    strict_1.default.match(source, /registerDivisionAccountRequestProvider\(/);
    // Pendaftaran dilakukan saat modul dimuat supaya urutan impor route tidak
    // dapat membuat pengajuan akun tak terlihat oleh inventaris penutupan.
    strict_1.default.match(source, /^registerAccountRequestHooks\(\);/m);
    // Resolver hanya mengizinkan PENDING dan memakai kind yang dideklarasikan.
    strict_1.default.match(source, /ACCOUNT_REQUEST_CANCELLABLE_STATUSES/);
    strict_1.default.match(source, /entity: 'ACCOUNT_REQUEST'/);
    // Inventaris memakai SATU pembacaan, sehingga count selalu = records.length.
    strict_1.default.match(source, /count: rows\.length/);
});
(0, node_test_1.default)('inventaris penutupan tidak menyentuh pengajuan yang sudah diputuskan', () => {
    const source = read(SERVICE);
    const inventory = source.slice(source.indexOf('export const accountRequestClosureInventory'), source.indexOf('export const resolveAccountRequestWork'));
    strict_1.default.match(inventory, /PENDING_ACCOUNT_REQUEST_STATUSES/);
    // Hanya pengajuan BARU: pemulihan kredensial tidak boleh memblokir penutupan.
    strict_1.default.match(inventory, /ACCOUNT_REQUEST_KIND\.newAccount/);
    const resolver = source.slice(source.indexOf('export const resolveAccountRequestWork'));
    strict_1.default.match(resolver, /status: \{ in: \[\.\.\.ACCOUNT_REQUEST_CANCELLABLE_STATUSES\] \}/);
});
(0, node_test_1.default)('route pengajuan dipasang pada prefix yang dijaga eksplisit', () => {
    const index = read('src/index.ts');
    strict_1.default.match(index, /app\.use\("\/api\/v1\/cms-account-requests", accountRequestRoutes\)/);
    /*
     * `requiresSensitiveMutationGuard` mencocokkan prefix akun secara literal,
     * sehingga mount baru TIDAK otomatis terlindungi. Guard harus dipasang di
     * router itu sendiri; kalau tidak, penulisan pengajuan kehilangan proteksi
     * Origin/JSON yang dimiliki sisa irisan akun.
     */
    const route = read(ROUTE);
    strict_1.default.match(route, /router\.use\(cmsSensitiveMutationGuard\)/);
    strict_1.default.match(route, /setPrivateNoStore\(res\)/);
    // Peran ditegakkan per rute, bukan hanya di UI.
    strict_1.default.match(route, /requireCmsRole\(CmsRole\.SEKRETARIS_UMUM\)/);
    strict_1.default.match(route, /requireCmsRole\(CmsRole\.ADMIN_GLOBAL\)/);
    strict_1.default.match(route, /requireCmsSession/);
});
(0, node_test_1.default)('tidak ada endpoint pembaca password baru di irisan ini', () => {
    const controller = read(CONTROLLER);
    /*
     * Controller memang MENYEBUT `temporaryPassword`/`newPassword` — untuk
     * MENOLAKNYA lewat `rejectClientSecrets`. Yang dibuktikan adalah tidak ada
     * jalur yang MEMBACA kredensial: tidak ada pembukaan sesi penampilan, tidak
     * ada pembacaan plaintext, dan tidak ada endpoint password.
     */
    const noComments = code(controller);
    strict_1.default.ok(!/openCredentialDisclosure|readDisclosedCredential|decryptCredential|generateTemporaryPassword/.test(noComments), 'controller pengajuan tidak boleh membuka/membaca/membuat kredensial');
    // Penyebutan nama field rahasia hanya boleh berada di daftar tolak.
    const secretMentions = controller
        .split('\n')
        .filter((line) => /(temporaryPassword|newPassword|initialPassword)/.test(line));
    strict_1.default.ok(secretMentions.length > 0, 'field rahasia harus ditolak eksplisit');
    for (const line of secretMentions)
        strict_1.default.match(line, /rejectClientSecrets|NOT_ALLOWED|const fields|"password"/, 'penyebutan field rahasia harus berupa penolakan, bukan pemakaian');
    strict_1.default.match(controller, /rejectClientSecrets/);
});
(0, node_test_1.default)('UI memakai dialog penampilan T04 dan tidak menyalin logika rahasia', () => {
    const panel = (0, node_fs_1.readFileSync)(node_path_1.default.resolve(apiRoot, '..', 'web', 'app', 'admin', '(protected)', 'kepengurusan', 'AccountRequestPanel.tsx'), 'utf8');
    const queue = (0, node_fs_1.readFileSync)(node_path_1.default.resolve(apiRoot, '..', 'web', 'app', 'admin', '(protected)', 'sistem', 'akun', 'pengajuan', 'AccountRequestQueue.tsx'), 'utf8');
    for (const [name, source] of [
        ['AccountRequestPanel', panel],
        ['AccountRequestQueue', queue],
    ]) {
        strict_1.default.match(source, /CredentialDisclosureDialog/, `${name} harus memakai dialog T04`);
        // Tidak ada kripto/hashing di UI.
        strict_1.default.ok(!/createHash|bcrypt|subtle\.digest/.test(source), `${name} tidak boleh menghitung hash`);
        // Tidak menyimpan rahasia di storage browser.
        strict_1.default.ok(!/localStorage|sessionStorage/.test(source), `${name} tidak boleh menyimpan kredensial di storage browser`);
    }
    // Peringatan satu sesi tetap berasal dari dialog/server, bukan disalin ulang.
    strict_1.default.ok(!/hanya ditampilkan satu sesi/.test(panel));
    strict_1.default.match(panel, /peringatan/i);
});
/* -------------------------------------------------------------------------- */
/* Penyerahan kredensial hasil persetujuan (D3)                               */
/* -------------------------------------------------------------------------- */
const ACCOUNT_ROUTE = 'src/routes/cms-account.route.ts';
const DELIVERY_DOMAIN = 'src/domain/credential-delivery.ts';
(0, node_test_1.default)('penampilan kredensial TIDAK boleh berada di belakang penjaga Admin Global', () => {
    /*
     * Cacat D3: seluruh prefix `/cms-accounts` dijaga ADMIN_GLOBAL, sedangkan
     * kontraknya kredensial hasil persetujuan diserahkan oleh Sekretaris umum
     * PENGAJU. Akibatnya pengaju yang justru ditawari dialog selalu ditolak 403
     * oleh penjaga peran, sebelum logika penerima sempat berjalan.
     */
    const source = code(read(ACCOUNT_ROUTE));
    const adminGuardIndex = source.indexOf('requireCmsRole(CmsRole.ADMIN_GLOBAL))');
    strict_1.default.ok(adminGuardIndex > 0, 'penjaga Admin Global harus tetap ada untuk pengelolaan akun');
    for (const route of [
        '/credentials/:id',
        '/credentials/:id/open',
        '/credentials/:id/finish',
    ]) {
        const index = source.indexOf(`"${route}"`);
        strict_1.default.ok(index >= 0, `route ${route} harus terdaftar`);
        strict_1.default.ok(index < adminGuardIndex, `route ${route} harus terdaftar SEBELUM penjaga Admin Global, supaya pengaju dapat memakainya`);
    }
    /* Peran penerima memang hanya dua: Admin Global dan Sekretaris umum. */
    strict_1.default.match(source, /requireCmsRole\(CmsRole\.ADMIN_GLOBAL,\s*CmsRole\.SEKRETARIS_UMUM\)/, 'penampilan kredensial harus dibuka untuk Admin Global dan Sekretaris umum');
    strict_1.default.ok(!/SEKRETARIS_DIVISI/.test(source), 'Sekretaris divisi tidak pernah menjadi penerima kredensial');
});
(0, node_test_1.default)('pengelolaan akun tetap wewenang Admin Global saja', () => {
    const source = code(read(ACCOUNT_ROUTE));
    const adminGuardIndex = source.indexOf('requireCmsRole(CmsRole.ADMIN_GLOBAL))');
    strict_1.default.ok(adminGuardIndex > 0, 'harus ada penjaga Admin Global');
    for (const route of ['"/"', '"/:id/reset-password"', '"/:id/status"']) {
        const index = source.indexOf(route);
        strict_1.default.ok(index >= 0, `route ${route} harus terdaftar`);
        strict_1.default.ok(index > adminGuardIndex, `route ${route} harus berada SETELAH penjaga Admin Global`);
    }
});
(0, node_test_1.default)('persetujuan pengajuan menamai PENGAJU sebagai penerima kredensial', () => {
    const source = code(read(SERVICE));
    /*
     * Inilah cacat D3: jalur persetujuan hanya meneruskan aktor (Admin penyetuju),
     * sehingga baris delivery menamai Admin — bertentangan dengan metadata audit di
     * transaksi yang sama, yang mencatat pengaju.
     */
    strict_1.default.match(source, /recipientAccountId:\s*row\.requesterAccountId/, 'penerima kredensial harus pengaju, bukan aktor penyetuju');
    const provisioning = code(read('src/services/cms-account-provisioning.service.ts'));
    strict_1.default.match(provisioning, /recipientAccountId:\s*input\.recipientAccountId\s*\?\?\s*input\.actorAccountId/, 'pembuatan langsung tanpa pengaju tetap memakai aktor');
    /* Fingerprint operasi tidak boleh ikut berubah, agar pemutaran ulang setara. */
    const inputFor = /const provisionInputFor[\s\S]*?\n};/.exec(source)?.[0] ?? '';
    strict_1.default.match(inputFor, /fingerprintParts:\s*createFingerprintParts\(fields\)/, 'fingerprint harus dibangun dari `fields` yang tidak memuat recipientAccountId');
});
(0, node_test_1.default)('kebijakan penampilan menerima penerima ATAU pembuat, dan menolak sisanya', () => {
    const source = code(read(DELIVERY_DOMAIN));
    strict_1.default.match(source, /createdByAccountId/, 'fakta pembuat harus ikut dibaca');
    strict_1.default.match(source, /if \(!isRecipient && !isCreator\)/, 'hanya penerima atau pembuat yang boleh menampilkan');
    /* Pembuat yang kosong tidak boleh dianggap cocok. */
    strict_1.default.match(source, /createdByAccountId !== null/, 'pembuat `null` tidak boleh membuat siapa pun lolos');
});
(0, node_test_1.default)('pemutaran ulang operasi akun menandai dirinya sebagai pemutaran ulang', () => {
    /*
     * Cacat AC-5: snapshot idempoten dibangun saat operasi benar-benar berjalan,
     * jadi selalu memuat `replayed: false`. Mengembalikannya apa adanya membuat
     * pemutaran ulang mengaku sebagai pembuatan baru — UI memberi tahu admin
     * bahwa akun "dibuat" padahal tidak ada baris yang ditulis.
     */
    const source = code(read('src/services/cms-account-provisioning.service.ts'));
    const replays = source.match(/asReplay</g) ?? [];
    strict_1.default.ok(replays.length >= 4, `keempat jalur pemutaran ulang harus memakai asReplay, ditemukan ${replays.length}`);
    for (const stale of ['as unknown as ProvisionedAccount', 'as unknown as ResetCredentialResult']) {
        strict_1.default.ok(!source.includes(stale), `snapshot tidak boleh dikembalikan mentah (${stale}): flag replayed ikut salah`);
    }
    /* Snapshot yang disimpan memang selalu `replayed: false`. */
    strict_1.default.match(source, /replayed: false,/);
});
