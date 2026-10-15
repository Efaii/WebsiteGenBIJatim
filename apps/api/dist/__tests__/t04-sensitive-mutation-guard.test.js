"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const strict_1 = __importDefault(require("node:assert/strict"));
const node_test_1 = __importDefault(require("node:test"));
const cms_sensitive_mutation_middleware_1 = require("../middlewares/cms-sensitive-mutation.middleware");
/*
 * Guard sempit Origin/JSON untuk penulisan sensitif (T04 / issue #118).
 *
 * CORS saja bukan proteksi CSRF. Guard ini menolak Origin asing, tetapi
 * membiarkan Origin yang tidak ada supaya klien API non-browser yang sah
 * (curl, skrip internal, server-to-server) tetap bekerja. Tidak ada klaim
 * bahwa lapisan CSRF lain sudah ada — memang belum ada sebelumnya.
 */
(0, node_test_1.default)('a foreign origin is rejected while an absent origin is allowed', () => {
    const allowed = ['http://localhost:3000', 'https://cms.genbijatim.id'];
    strict_1.default.equal((0, cms_sensitive_mutation_middleware_1.isAllowedMutationOrigin)(undefined, allowed), true, 'non-browser clients have no Origin');
    strict_1.default.equal((0, cms_sensitive_mutation_middleware_1.isAllowedMutationOrigin)('', allowed), true);
    strict_1.default.equal((0, cms_sensitive_mutation_middleware_1.isAllowedMutationOrigin)('http://localhost:3000', allowed), true);
    strict_1.default.equal((0, cms_sensitive_mutation_middleware_1.isAllowedMutationOrigin)('https://cms.genbijatim.id', allowed), true);
    // Trailing slash tidak membuat origin cocok secara tidak sengaja.
    strict_1.default.equal((0, cms_sensitive_mutation_middleware_1.isAllowedMutationOrigin)('https://cms.genbijatim.id/', allowed), true);
    strict_1.default.equal((0, cms_sensitive_mutation_middleware_1.isAllowedMutationOrigin)('https://evil.example', allowed), false);
    // Subdomain dan skema berbeda adalah origin berbeda.
    strict_1.default.equal((0, cms_sensitive_mutation_middleware_1.isAllowedMutationOrigin)('https://evil.genbijatim.id', allowed), false);
    strict_1.default.equal((0, cms_sensitive_mutation_middleware_1.isAllowedMutationOrigin)('http://cms.genbijatim.id', allowed), false);
    // "null" (mis. iframe sandbox/data URL) tidak pernah diizinkan.
    strict_1.default.equal((0, cms_sensitive_mutation_middleware_1.isAllowedMutationOrigin)('null', allowed), false);
});
(0, node_test_1.default)('the guard covers exactly the sensitive write surfaces', () => {
    // Aman: metode baca tidak pernah dijaga.
    strict_1.default.equal((0, cms_sensitive_mutation_middleware_1.requiresSensitiveMutationGuard)('GET', '/api/v1/cms-accounts'), false);
    strict_1.default.equal((0, cms_sensitive_mutation_middleware_1.requiresSensitiveMutationGuard)('HEAD', '/api/v1/cms-accounts/credentials/x'), false);
    strict_1.default.equal((0, cms_sensitive_mutation_middleware_1.requiresSensitiveMutationGuard)('OPTIONS', '/api/v1/cms-accounts'), false);
    // Sensitif: akun, kredensial, dan perubahan kredensial sendiri.
    strict_1.default.equal((0, cms_sensitive_mutation_middleware_1.requiresSensitiveMutationGuard)('POST', '/api/v1/cms-accounts'), true);
    strict_1.default.equal((0, cms_sensitive_mutation_middleware_1.requiresSensitiveMutationGuard)('POST', '/api/v1/cms-accounts/abc/reset-password'), true);
    strict_1.default.equal((0, cms_sensitive_mutation_middleware_1.requiresSensitiveMutationGuard)('POST', '/api/v1/cms-accounts/abc/status'), true);
    strict_1.default.equal((0, cms_sensitive_mutation_middleware_1.requiresSensitiveMutationGuard)('POST', '/api/v1/cms-accounts/credentials/abc/open'), true);
    strict_1.default.equal((0, cms_sensitive_mutation_middleware_1.requiresSensitiveMutationGuard)('POST', '/api/v1/cms-accounts/credentials/abc/finish'), true);
    strict_1.default.equal((0, cms_sensitive_mutation_middleware_1.requiresSensitiveMutationGuard)('POST', '/api/v1/auth/change-password'), true);
    strict_1.default.equal((0, cms_sensitive_mutation_middleware_1.requiresSensitiveMutationGuard)('POST', '/api/v1/auth/login'), true);
    // Bukan permukaan tiket ini: tidak dijaga di sini.
    strict_1.default.equal((0, cms_sensitive_mutation_middleware_1.requiresSensitiveMutationGuard)('POST', '/api/v1/news'), false);
    strict_1.default.equal((0, cms_sensitive_mutation_middleware_1.requiresSensitiveMutationGuard)('DELETE', '/api/v1/masters/periods/x'), false);
    strict_1.default.equal((0, cms_sensitive_mutation_middleware_1.requiresSensitiveMutationGuard)('POST', '/api/v1/memberships'), false);
    // Query string tidak mengubah keputusan; trailing slash dinormalkan.
    strict_1.default.equal((0, cms_sensitive_mutation_middleware_1.requiresSensitiveMutationGuard)('POST', '/api/v1/cms-accounts/?debug=1'), true);
    strict_1.default.equal((0, cms_sensitive_mutation_middleware_1.requiresSensitiveMutationGuard)('POST', '/api/v1/cms-accounts/'), true);
});
/*
 * SETIAP router yang memasang guard ini harus tercakup oleh daftar prefix-nya.
 *
 * Ini bukan kelengkapan kosmetik: guard keluar lebih awal ketika path tidak
 * cocok, jadi memasangnya di router yang tidak ada di daftar membuatnya menjadi
 * NO-OP — router tampak terlindungi padahal tidak memeriksa apa pun. Persis itu
 * yang terjadi pada tiga prefix baru (pengajuan akun T05, reset kredensial T06,
 * koreksi Admin T14): ketiganya memasang `cmsSensitiveMutationGuard` di level
 * router, tetapi daftarnya masih literal rute lama, dan verifikasi HTTP
 * menemukan POST lintas-origin dijawab handler (404) alih-alih ditolak (403).
 */
(0, node_test_1.default)('every router that mounts the guard is covered by the guarded path list', () => {
    for (const path of [
        '/api/v1/cms-account-requests',
        '/api/v1/cms-account-requests/abc/decision',
        '/api/v1/cms-credential-resets',
        '/api/v1/cms-credential-resets/abc/approve',
        '/api/v1/cms-admin-corrections',
        '/api/v1/cms-admin-corrections/abc/commit',
        '/api/v1/cms-admin-corrections/abc/cancel',
    ])
        strict_1.default.equal((0, cms_sensitive_mutation_middleware_1.requiresSensitiveMutationGuard)('POST', path), true, `${path} memasang guard, jadi harus tercakup daftar prefix`);
    /*
     * Pencocokannya `startsWith`, jadi path bersaudara yang BERBAGI awalan ikut
     * terjaga. Itu arah yang aman (lebih ketat, bukan lebih longgar) dan
     * disengaja: guard yang menolak terlalu banyak hanya membuat klien sah
     * menerima 403, sedangkan guard yang meloloskan satu prefix sensitif membuka
     * CSRF. Yang diuji di sini adalah sifat itu dinyatakan, bukan dianggap
     * kebetulan.
     */
    strict_1.default.equal((0, cms_sensitive_mutation_middleware_1.requiresSensitiveMutationGuard)('POST', '/api/v1/cms-account-requests-public'), true, 'awalan yang sama ikut terjaga; arahnya aman dan disengaja');
    // Yang penting: prefix sensitif TIDAK melonggarkan permukaan non-sensitif.
    strict_1.default.equal((0, cms_sensitive_mutation_middleware_1.requiresSensitiveMutationGuard)('POST', '/api/v1/cmsX-admin-corrections'), false);
});
(0, node_test_1.default)('mounting under a base path still resolves the guarded path', () => {
    // `req.baseUrl + req.path` dipakai pemanggil; gabungan itu harus tetap dikenali.
    const joined = '/api/v1/cms-accounts' + '/credentials/abc/open';
    strict_1.default.equal((0, cms_sensitive_mutation_middleware_1.requiresSensitiveMutationGuard)('POST', joined), true);
});
