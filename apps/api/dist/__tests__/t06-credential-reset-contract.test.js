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
 * Audit sumber untuk irisan permintaan reset kredensial (T06 / issue #120).
 *
 * Ini BUKAN bukti runtime. Pengujian ini membaca berkas sumber dan menegaskan
 * bahwa aturan yang paling mudah hilang saat refactor tetap ada:
 *  - reset tidak pernah membuat akun, penugasan, user, atau username baru;
 *  - kredensial dibuat server dari primitif T04, bukan digandakan;
 *  - keputusan berada dalam SATU transaksi bersama penggantian kredensial;
 *  - rahasia tidak pernah dibuat/dibaca di controller dan tidak pernah masuk
 *    audit;
 *  - tidak ada migration baru (irisan ini sengaja nol perubahan schema);
 *  - route memasang guard Origin/JSON dan `no-store` sendiri;
 *  - UI memakai dialog penampilan T04 dan tidak menyimpan rahasia di browser.
 *
 * Perilaku transaksi/balapan sesungguhnya tetap milik verifikasi terintegrasi.
 */
const apiRoot = node_path_1.default.resolve(__dirname, '..', '..');
const read = (relative) => (0, node_fs_1.readFileSync)(node_path_1.default.join(apiRoot, relative), 'utf8');
const DOMAIN = 'src/domain/credential-reset.ts';
const SERVICE = 'src/services/credential-reset.service.ts';
const ROUTE = 'src/routes/credential-reset.route.ts';
const CONTROLLER = 'src/controllers/credential-reset.controller.ts';
const T05_SERVICE = 'src/services/account-request.service.ts';
/** Buang komentar supaya dokumentasi tidak dihitung sebagai perilaku. */
const code = (source) => source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/.*$/gm, '')
    .replace(/--[^\n]*/g, '');
(0, node_test_1.default)('reset tidak pernah membuat akun, penugasan, atau user baru', () => {
    for (const file of [SERVICE, DOMAIN, CONTROLLER]) {
        const source = code(read(file));
        strict_1.default.ok(!/cmsAccount\.create/.test(source), `${file} tidak boleh membuat akun`);
        strict_1.default.ok(!/cmsAssignment\.create/.test(source), `${file} tidak boleh membuat penugasan`);
        strict_1.default.ok(!/user\.create/.test(source), `${file} tidak boleh membuat user`);
        strict_1.default.ok(!/provisionSecretaryAccount(Tx)?\s*\(/.test(source), `${file} tidak boleh memakai jalur provisioning akun baru`);
        strict_1.default.ok(!/activeScopeKey\s*:/.test(source.replace(/where:\s*\{[^}]*\}/g, '')), `${file} tidak boleh menulis kunci scope (T04 penulis tunggalnya)`);
        /*
         * `username:` muncul SAH sebagai proyeksi baca (`select: { username: true }`)
         * dan sebagai nilai yang dilaporkan ke pengguna. Yang dilarang adalah
         * MENULISNYA. Karena itu yang diperiksa adalah isi setiap pemanggilan
         * `user.update`: satu-satunya kolom yang boleh ditulis di sana adalah
         * `password`. Memeriksa seluruh berkas akan menuduh proyeksi baca sebagai
         * pelanggaran.
         */
        for (const call of source.match(/user\.update\(\{[\s\S]*?\n\s*\}\)/g) ?? [])
            strict_1.default.ok(!/username\s*:/.test(call), `${file} tidak boleh mengganti username akun target (ditemukan di user.update)`);
        strict_1.default.ok(!/data:\s*\{[^}]*username\s*:/.test(source), `${file} tidak boleh menulis username lewat data Prisma`);
    }
});
(0, node_test_1.default)('kredensial dibuat dari primitif T04, bukan digandakan', () => {
    const source = read(SERVICE);
    strict_1.default.match(source, /from '\.\/credential-delivery\.service'/);
    // Pembuatan password & segel ciphertext tetap milik T04.
    strict_1.default.match(source, /generateTemporaryPassword/);
    strict_1.default.match(source, /createCredentialDelivery\(/);
    strict_1.default.match(source, /revokeDeliveriesForTarget/);
    strict_1.default.match(source, /expireStaleDeliveries/);
    strict_1.default.match(source, /from '\.\/cms-account-provisioning\.service'/);
    strict_1.default.match(source, /hashPassword/);
    strict_1.default.match(source, /revokeCmsSessionsForAccount/);
    const noComments = code(source);
    // Tidak ada kripto yang ditulis ulang di sini.
    strict_1.default.ok(!/createCipheriv|createDecipheriv/.test(noComments), 'AES tetap milik T04');
    strict_1.default.ok(!/bcrypt/.test(noComments), 'bcrypt tetap dipanggil lewat T04');
    strict_1.default.ok(!/randomBytes/.test(noComments), 'sumber acak tetap milik T04');
    strict_1.default.ok(!/createHash/.test(noComments), 'hashing tetap memakai helper T04');
    // Tidak ada endpoint/pembacaan plaintext.
    strict_1.default.ok(!/openCredentialDisclosure|readDisclosedCredential|finishCredentialDisclosure/.test(noComments), 'penampilan kredensial tidak dibuka dari modul ini');
    strict_1.default.ok(!/encryptedPayload|encryptionNonce|encryptionTag/.test(noComments), 'material terenkripsi tidak boleh dibaca modul ini');
});
(0, node_test_1.default)('keputusan memakai row lock, membaca ulang fakta, dan berada dalam satu transaksi', () => {
    const source = read(SERVICE);
    strict_1.default.match(source, /FROM account_request[\s\S]{0,200}FOR UPDATE/);
    // Fakta dibaca ULANG di dalam transaksi, bukan dari payload client.
    for (const marker of [
        'targetAccountExists',
        'targetAssignmentMatches',
        'targetAccountActive',
        'targetRoleResettable',
        'requesterAccountActive',
        'requesterAssignmentMatches',
        'periodLifecycleStatus',
    ])
        strict_1.default.ok(source.includes(marker), `fakta ${marker} harus dibaca ulang di dalam transaksi`);
    strict_1.default.match(source, /decideResetRequest\(/);
    /*
     * Seluruh keputusan harus berada di dalam SATU `prisma.$transaction`. Bila
     * seseorang memecahnya kembali menjadi dua fase (keputusan dulu, kredensial
     * kemudian), jumlah `$transaction` di berkas ini bertambah dan uji ini gagal.
     */
    const decision = source.slice(source.indexOf('export const decideCredentialReset'));
    strict_1.default.equal((decision.match(/\$transaction\(/g) ?? []).length, 1, 'keputusan reset harus memakai tepat satu transaksi');
    const transactionStart = decision.indexOf('$transaction(');
    const resetAt = decision.indexOf('applyCredentialResetTx(');
    strict_1.default.ok(resetAt > transactionStart, 'penggantian kredensial harus di dalam transaksi');
    // Penulisan keputusan terjadi setelah kredensial diganti, di transaksi yang sama.
    const decisionWrite = decision.indexOf('status: ACCOUNT_REQUEST_STATUS.approved');
    strict_1.default.ok(decisionWrite > resetAt, 'keputusan ditulis setelah kredensial diganti');
    // Row lock akun diambil sebelum password diganti.
    strict_1.default.ok(source.indexOf('lockCredentialAccount(db, input.targetAccountId)') <
        source.indexOf('await hashPassword('), 'baris akun harus dikunci sebelum password diganti');
});
(0, node_test_1.default)('reset mengganti kredensial lengkap: hash, mandatory change, versi, sesi, material lama', () => {
    const reset = read(SERVICE).slice(read(SERVICE).indexOf('const applyCredentialResetTx'), read(SERVICE).indexOf('export const decideCredentialReset'));
    strict_1.default.match(reset, /db\.user\.update\(/);
    strict_1.default.match(reset, /mustChangePassword: true/);
    strict_1.default.match(reset, /passwordVersion: nextVersion/);
    strict_1.default.match(reset, /passwordChangedAt: now/);
    strict_1.default.match(reset, /revokeCmsSessionsForAccount\(account\.id, db\)/);
    strict_1.default.match(reset, /revokeDeliveriesForTarget\(db, account\.id\)/);
    strict_1.default.match(reset, /purpose: 'RESET'/);
    // Kredensial baru hanya untuk pengaju.
    strict_1.default.match(reset, /recipientAccountId: input\.recipientAccountId/);
    // Akun nonaktif tidak diaktifkan oleh reset.
    strict_1.default.match(reset, /account\.status !== 'ACTIVE'/);
});
(0, node_test_1.default)('pengajuan dan keputusan selalu menulis audit tanpa rahasia', () => {
    const source = code(read(SERVICE));
    for (const action of [
        'CREDENTIAL_RESET_REQUESTED',
        'CREDENTIAL_RESET_APPROVED',
        'CREDENTIAL_RESET_REJECTED',
    ])
        strict_1.default.ok(source.includes(action), `audit ${action} harus ditulis`);
    strict_1.default.ok(/auditEvent\.create/.test(source));
    /*
     * Setiap blok `metadata: { … }` diperiksa satu per satu, sehingga password,
     * kunci operasi mentah, atau material terenkripsi tidak dapat masuk lewat blok
     * baru yang ditambahkan kemudian. Komentar dibuang lebih dulu: dokumentasi
     * yang menyebut nama field rahasia justru untuk menyatakan field itu TIDAK
     * dipakai bukanlah perilaku.
     */
    const metadataBlocks = code(read(SERVICE)).match(/metadata:\s*\{[\s\S]*?\n\s*\},/g) ?? [];
    strict_1.default.ok(metadataBlocks.length >= 3, 'tiga audit keputusan harus punya metadata');
    for (const block of metadataBlocks) {
        strict_1.default.ok(!/\boperationKey\s*:/.test(block), 'kunci operasi mentah tidak boleh masuk metadata audit');
        strict_1.default.ok(!/\b(password|temporaryPassword|newPassword|initialPassword|temporaryCredential)\s*:/.test(block), 'password tidak boleh masuk metadata audit');
        strict_1.default.ok(!/encryptedPayload|encryptionNonce|encryptionTag|passwordHash|ciphertext/i.test(block), 'material terenkripsi/hash tidak boleh masuk metadata audit');
    }
    // Yang dicatat hanyalah hash kunci operasi dan nomor generasi password.
    strict_1.default.match(read(SERVICE), /operationKeyHash: requestKey/);
    strict_1.default.match(read(SERVICE), /passwordVersion: reset\.passwordVersion/);
    // Reset dinyatakan eksplisit tidak membuat akun di audit.
    strict_1.default.match(read(SERVICE), /accountRecreated: false/);
});
(0, node_test_1.default)('tidak ada migration baru: irisan ini nol perubahan schema', () => {
    /*
     * Model `AccountRequest` T05 sudah menyediakan `kind = CREDENTIAL_RESET` dan
     * `targetAccountId` justru untuk irisan ini, sehingga tidak ada kolom baru.
     * Bila kelak seseorang menambah migration T06, uji ini gagal dan memaksa
     * pembahasan schema dengan koordinator lebih dulu.
     */
    const migrationRoot = node_path_1.default.resolve(apiRoot, 'prisma', 'migrations');
    const directories = (0, node_fs_1.readdirSync)(migrationRoot, { withFileTypes: true })
        .filter((entry) => entry.isDirectory())
        .map((entry) => entry.name);
    // Tidak ada direktori migrasi milik tiket ini.
    strict_1.default.deepEqual(directories.filter((name) => /t06|credential_reset/i.test(name)), [], 'irisan ini tidak boleh menambah migrasi');
    /*
     * `CREDENTIAL_RESET` memang ada di SQL — tetapi HANYA pada migrasi milik T05,
     * yang menyediakan nilai enum itu untuk T06. Bila nilai itu muncul di migrasi
     * lain (atau di migrasi baru), itu tanda schema disentuh tanpa koordinasi.
     */
    const owners = directories.filter((name) => {
        const file = node_path_1.default.join(migrationRoot, name, 'migration.sql');
        return (0, node_fs_1.existsSync)(file) && /CREDENTIAL_RESET/.test((0, node_fs_1.readFileSync)(file, 'utf8'));
    });
    strict_1.default.deepEqual(owners, ['20261015120000_account_request_workflow']);
    const schema = read('prisma/schema.prisma');
    const model = schema.slice(schema.indexOf('model AccountRequest'), schema.indexOf('@@map("account_request")'));
    // Kolom T06 sudah ada di model T05 dan tidak diduplikasi.
    strict_1.default.match(model, /kind\s+AccountRequestKind/);
    strict_1.default.match(model, /targetAccountId\s+String\?/);
    strict_1.default.match(schema, /enum AccountRequestKind \{[\s\S]*CREDENTIAL_RESET/);
    // Fakta kredensial BUKAN kolom pengajuan: selalu dibaca dari T04.
    strict_1.default.ok(!/credentialStatus|deliveryStatus|firstLogin|passwordHash/.test(model), 'model pengajuan tidak boleh menyimpan fakta kredensial');
});
(0, node_test_1.default)('T05 tidak difork: tabel dan state machine-nya dipakai ulang', () => {
    const source = read(SERVICE);
    strict_1.default.match(source, /from '\.\/account-request\.service'/);
    strict_1.default.match(source, /from '\.\.\/domain\/account-request'/);
    // Kind, status, dan normalisasi alasan memakai konstanta bersama.
    strict_1.default.match(source, /ACCOUNT_REQUEST_KIND\.credentialReset/);
    strict_1.default.match(source, /ACCOUNT_REQUEST_STATUS\.pending/);
    strict_1.default.match(source, /normalizeAccountRequestReason/);
    // Delegate dan bentuk select bersama, bukan salinan.
    strict_1.default.match(source, /requestDb\(/);
    strict_1.default.match(source, /REQUEST_SELECT/);
    strict_1.default.match(source, /REQUEST_VIEW_INCLUDE/);
    // `resultingAccountId` TIDAK pernah ditulis jalur reset.
    const noComments = code(source);
    strict_1.default.ok(!/\bresultingAccountId\s*:/.test(noComments), 'reset tidak boleh menautkan akun hasil (tidak ada akun yang lahir)');
});
(0, node_test_1.default)('hook penutupan memakai kunci dan kind SENDIRI, bukan milik T05', () => {
    const source = read(SERVICE);
    strict_1.default.match(source, /registerPeriodInventoryProvider\(/);
    strict_1.default.match(source, /registerPeriodWorkResolver\(/);
    strict_1.default.match(source, /CREDENTIAL_RESET_INVENTORY_KEY/);
    strict_1.default.match(source, /CREDENTIAL_RESET_WORK_KIND/);
    strict_1.default.match(source, /'credential-resets'/);
    strict_1.default.match(source, /'credentialReset'/);
    // Pendaftaran saat modul dimuat supaya urutan impor route tidak menghilangkannya.
    strict_1.default.match(source, /^registerCredentialResetHooks\(\);/m);
    // Inventaris memakai SATU pembacaan sehingga count = records.length.
    strict_1.default.match(source, /count: rows\.length/);
    // Resolver hanya boleh melepas PENDING dan tidak menyentuh kind lain.
    strict_1.default.match(source, /status: ACCOUNT_REQUEST_STATUS\.pending/);
    strict_1.default.match(source, /kind: ACCOUNT_REQUEST_KIND\.credentialReset/);
    // Kunci T05 tidak boleh didaftarkan ulang (registri T02 menolak kunci ganda).
    strict_1.default.ok(!/registerPeriodInventoryProvider\(\s*'account-requests'/.test(source), 'kunci inventaris T05 tidak boleh didaftarkan ulang');
    strict_1.default.ok(!/registerPeriodWorkResolver\(\s*'accountRequest'/.test(source), 'kind resolver T05 tidak boleh didaftarkan ulang');
});
(0, node_test_1.default)('inventaris penutupan T05 tidak diubah oleh irisan ini', () => {
    const t05 = read(T05_SERVICE);
    const inventory = t05.slice(t05.indexOf('export const accountRequestClosureInventory'), t05.indexOf('export const resolveAccountRequestWork'));
    // T05 tetap hanya menghitung pengajuan akun BARU.
    strict_1.default.match(inventory, /ACCOUNT_REQUEST_KIND\.newAccount/);
    // Dan masih memakai satu pembacaan untuk count + records.
    strict_1.default.match(inventory, /count: rows\.length/);
});
(0, node_test_1.default)('route reset dipasang pada prefix yang dijaga eksplisit', () => {
    const index = read('src/index.ts');
    strict_1.default.match(index, /app\.use\("\/api\/v1\/cms-credential-resets", credentialResetRoutes\)/);
    /*
     * `requiresSensitiveMutationGuard` mencocokkan prefix akun secara literal,
     * sehingga mount baru TIDAK otomatis terlindungi. Guard harus dipasang di
     * router itu sendiri.
     */
    const route = read(ROUTE);
    strict_1.default.match(route, /router\.use\(cmsSensitiveMutationGuard\)/);
    strict_1.default.match(route, /setPrivateNoStore\(res\)/);
    strict_1.default.match(route, /requireCmsRole\(CmsRole\.SEKRETARIS_UMUM\)/);
    strict_1.default.match(route, /requireCmsRole\(CmsRole\.ADMIN_GLOBAL\)/);
    strict_1.default.match(route, /requireCmsSession/);
    // Field rahasia ditolak di transport, bukan hanya di UI.
    strict_1.default.match(route, /rejectClientSecrets/);
});
(0, node_test_1.default)('controller reset tidak pernah membaca atau membuat kredensial', () => {
    const controller = read(CONTROLLER);
    const noComments = code(controller);
    strict_1.default.ok(!/openCredentialDisclosure|readDisclosedCredential|decryptCredential|generateTemporaryPassword|hashPassword/.test(noComments), 'controller reset tidak boleh membuka/membaca/membuat kredensial');
    // Penyebutan nama field rahasia hanya boleh berada di daftar tolak.
    const secretMentions = controller
        .split('\n')
        .filter((line) => /(temporaryPassword|newPassword|initialPassword)/.test(line));
    strict_1.default.ok(secretMentions.length > 0, 'field rahasia harus ditolak eksplisit');
    for (const line of secretMentions)
        strict_1.default.match(line, /rejectClientSecrets|NOT_ALLOWED|const fields|"password"/, 'penyebutan field rahasia harus berupa penolakan, bukan pemakaian');
    strict_1.default.match(controller, /rejectClientSecrets/);
});
(0, node_test_1.default)('UI reset memakai dialog penampilan T04 dan tidak menyimpan rahasia di browser', () => {
    const queue = (0, node_fs_1.readFileSync)(node_path_1.default.resolve(apiRoot, '..', 'web', 'app', 'admin', '(protected)', 'sistem', 'akun', 'reset', 'CredentialResetQueue.tsx'), 'utf8');
    const panel = (0, node_fs_1.readFileSync)(node_path_1.default.resolve(apiRoot, '..', 'web', 'app', 'admin', '(protected)', 'kepengurusan', 'CredentialResetPanel.tsx'), 'utf8');
    const page = (0, node_fs_1.readFileSync)(node_path_1.default.resolve(apiRoot, '..', 'web', 'app', 'admin', '(protected)', 'sistem', 'akun', 'reset', 'page.tsx'), 'utf8');
    /*
     * Penyerahan kredensial hasil reset adalah hak PENGAJU (Sekretaris umum),
     * sehingga panel pengaju memakai dialog T04 dan antrean Admin TIDAK
     * menawarkannya: T04 akan menolak Admin dengan `WRONG_RECIPIENT`, dan
     * menawarkan tombol yang pasti gagal adalah janji palsu ke operator.
     */
    strict_1.default.match(panel, /CredentialDisclosureDialog/, 'panel pengaju harus memakai dialog T04');
    strict_1.default.ok(!/CredentialDisclosureDialog/.test(code(queue)), 'antrean Admin tidak boleh menawarkan penampilan yang bukan haknya');
    for (const [name, source] of [
        ['CredentialResetQueue', queue],
        ['CredentialResetPanel', panel],
    ]) {
        // Tidak ada kripto/hashing di UI.
        strict_1.default.ok(!/createHash|bcrypt|subtle\.digest/.test(source), `${name} tidak boleh menghitung hash`);
        // Tidak menyimpan rahasia di storage browser.
        strict_1.default.ok(!/localStorage|sessionStorage/.test(source), `${name} tidak boleh menyimpan kredensial di storage browser`);
        // Peringatan satu sesi berasal dari dialog/server, bukan disalin ulang.
        // (Komentar dibuang lebih dulu: dokumentasi bukan perilaku.)
        strict_1.default.ok(!/hanya ditampilkan satu sesi/i.test(code(source)), `${name} tidak menyalin teks peringatan`);
    }
    // Klien hanya memanggil endpoint reset; tidak ada pembaca password baru.
    const service = (0, node_fs_1.readFileSync)(node_path_1.default.resolve(apiRoot, '..', 'web', 'lib', 'services', 'cms-account.service.ts'), 'utf8');
    strict_1.default.match(service, /"\/v1\/cms-credential-resets"/);
    strict_1.default.match(service, /\/v1\/cms-credential-resets\/mine/);
    strict_1.default.ok(!/cms-credential-resets[^\n]*password/i.test(service), 'tidak boleh ada endpoint password di klien reset');
    strict_1.default.match(service, /accountRecreated: false/);
    // Halaman Admin menegaskan reset bukan pembuatan akun dan password lama tidak
    // dapat ditampilkan kembali.
    strict_1.default.match(page, /password lama/i);
    strict_1.default.match(page, /tidak ada akun baru/i);
    strict_1.default.match(queue, /password lama/i);
    strict_1.default.match(panel, /tidak dapat ditampilkan kembali/i);
});
(0, node_test_1.default)('UI reset memakai primitif desain admin yang disepakati', () => {
    const panel = (0, node_fs_1.readFileSync)(node_path_1.default.resolve(apiRoot, '..', 'web', 'app', 'admin', '(protected)', 'kepengurusan', 'CredentialResetPanel.tsx'), 'utf8');
    const queue = (0, node_fs_1.readFileSync)(node_path_1.default.resolve(apiRoot, '..', 'web', 'app', 'admin', '(protected)', 'sistem', 'akun', 'reset', 'CredentialResetQueue.tsx'), 'utf8');
    for (const [name, source] of [
        ['CredentialResetPanel', panel],
        ['CredentialResetQueue', queue],
    ]) {
        strict_1.default.match(source, /BTN_CLEAN_/, `${name} harus memakai tombol clean`);
        strict_1.default.match(source, /SURFACE/, `${name} harus memakai permukaan clean`);
        strict_1.default.match(source, /ADMIN_BADGE/, `${name} harus memakai badge clean`);
        // Tidak ada bulk approve.
        strict_1.default.ok(!/bulk|setujui semua|approve all|setujuiSemua/i.test(code(source)), `${name} tidak boleh punya bulk approve`);
    }
    /*
     * Mobile satu kolom dicapai DUA cara yang keduanya sah:
     *  - panel pengaju merender tabel desktop + daftar mobile eksplisit;
     *  - antrean Admin memakai `ReviewWorkspace`, yang memisahkan antrean dan
     *    detail pada `lg` dan menampilkan satu panel penuh di mobile.
     */
    strict_1.default.match(panel, /md:hidden/, 'panel pengaju butuh daftar mobile satu kolom');
    // Antrean Admin memakai permukaan review bersama (kontrak beku).
    strict_1.default.match(queue, /from "\.\.\/\.\.\/\.\.\/persetujuan\/ReviewWorkspace"/);
});
/* -------------------------------------------------------------------------- */
/* Cacat terverifikasi di browser (D4 dan AC-3)                               */
/* -------------------------------------------------------------------------- */
const T04_SERVICE = 'src/services/credential-delivery.service.ts';
const T04_CONTROLLER = 'src/controllers/cms-account.controller.ts';
(0, node_test_1.default)('bentuk seleksi bersama T05 benar-benar memuat targetAccountId', () => {
    /*
     * Cacat D4: `listOwnResetTargets` mengelompokkan riwayat per akun target lewat
     * `row.targetAccountId` dan MELEWATI baris yang kosong. Kolomnya tidak pernah
     * diseleksi, sehingga setiap baris dilewati: panel pengaju selalu
     * "Belum pernah diminta", `history` selalu kosong, dan kontrol penyerahan
     * kredensial tidak pernah dirender walau barisnya sudah disetujui Admin.
     */
    const source = read(T05_SERVICE);
    const select = /export const REQUEST_SELECT = \{[\s\S]*?\n\} as const;/.exec(source)?.[0] ?? '';
    strict_1.default.ok(select.length > 0, 'REQUEST_SELECT harus ada');
    strict_1.default.match(select, /targetAccountId:\s*true/, 'REQUEST_SELECT harus memilih targetAccountId, kalau tidak riwayat reset selalu kosong');
    /* Konsumennya masih bergantung pada kolom itu dan masih melewati baris kosong. */
    const reset = code(read(SERVICE));
    strict_1.default.match(reset, /if \(!row\.targetAccountId\) continue/);
    strict_1.default.match(reset, /historyByTarget\.set\(row\.targetAccountId/);
});
(0, node_test_1.default)('penolakan penampilan tidak dilempar dari dalam transaksi', () => {
    /*
     * Cacat AC-3: jalur penolakan menghapus material lalu MELEMPAR dari dalam
     * transaksi pemanggil. Lemparan itu membatalkan transaksi, termasuk
     * penghapusan tadi — delivery terminal tetap AVAILABLE lengkap dengan
     * ciphertext-nya. Penolakan harus DIKEMBALIKAN, dan dilempar setelah commit.
     */
    const service = code(read(T04_SERVICE));
    const open = /export const openCredentialDisclosure = async \([\s\S]*?\n\};/.exec(service)?.[0] ?? '';
    strict_1.default.ok(open.length > 0, 'openCredentialDisclosure harus ada');
    strict_1.default.ok(!/throw\b|denyDelivery/.test(open), 'openCredentialDisclosure tidak boleh melempar: penghapusan material akan ikut ter-rollback');
    strict_1.default.match(open, /return \{ kind: "denied", reason: decision\.reason/);
    const readCredential = /export const readDisclosedCredential = async \([\s\S]*?\n\};/.exec(service)?.[0] ?? '';
    strict_1.default.ok(readCredential.length > 0, 'readDisclosedCredential harus ada');
    strict_1.default.ok(!/throw\b/.test(readCredential), 'readDisclosedCredential tidak boleh melempar sebelum penghapusan material tersimpan');
    strict_1.default.match(readCredential, /kind: "denied"/);
    /* Pelemparan terjadi di controller, SETELAH transaksi selesai. */
    const controller = code(read(T04_CONTROLLER));
    const transactionIndex = controller.indexOf('$transaction(');
    const throwIndex = controller.indexOf('throwDisclosureDenial(');
    strict_1.default.ok(transactionIndex > 0, 'controller harus memakai transaksi');
    strict_1.default.ok(throwIndex > transactionIndex, 'penolakan harus dilempar setelah transaksi commit');
});
(0, node_test_1.default)('penutupan sesi penampilan mengenali penerima DAN pembuat', () => {
    /*
     * Delivery hasil persetujuan pengajuan berpindah ke pengaju, sementara Admin
     * penyetuju tetap dapat membukanya sebagai pembuat. Kalau penutupan hanya
     * memeriksa penerima, Admin yang membuka sesi tidak dapat menutupnya kembali.
     */
    const service = code(read(T04_SERVICE));
    const finish = /export const finishCredentialDisclosure = async \([\s\S]*?\n\};/.exec(service)?.[0] ?? '';
    strict_1.default.ok(finish.length > 0, 'finishCredentialDisclosure harus ada');
    strict_1.default.match(finish, /locked\.recipientAccountId !== input\.recipientAccountId/);
    strict_1.default.match(finish, /locked\.createdByAccountId !== input\.recipientAccountId/);
});
