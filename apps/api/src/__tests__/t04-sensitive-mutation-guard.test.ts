import assert from 'node:assert/strict';
import test from 'node:test';
import {
  isAllowedMutationOrigin,
  requiresSensitiveMutationGuard,
} from '../middlewares/cms-sensitive-mutation.middleware';

/*
 * Guard sempit Origin/JSON untuk penulisan sensitif (T04 / issue #118).
 *
 * CORS saja bukan proteksi CSRF. Guard ini menolak Origin asing, tetapi
 * membiarkan Origin yang tidak ada supaya klien API non-browser yang sah
 * (curl, skrip internal, server-to-server) tetap bekerja. Tidak ada klaim
 * bahwa lapisan CSRF lain sudah ada — memang belum ada sebelumnya.
 */

test('a foreign origin is rejected while an absent origin is allowed', () => {
  const allowed = ['http://localhost:3000', 'https://cms.genbijatim.id'];

  assert.equal(isAllowedMutationOrigin(undefined, allowed), true, 'non-browser clients have no Origin');
  assert.equal(isAllowedMutationOrigin('', allowed), true);
  assert.equal(isAllowedMutationOrigin('http://localhost:3000', allowed), true);
  assert.equal(isAllowedMutationOrigin('https://cms.genbijatim.id', allowed), true);
  // Trailing slash tidak membuat origin cocok secara tidak sengaja.
  assert.equal(isAllowedMutationOrigin('https://cms.genbijatim.id/', allowed), true);

  assert.equal(isAllowedMutationOrigin('https://evil.example', allowed), false);
  // Subdomain dan skema berbeda adalah origin berbeda.
  assert.equal(isAllowedMutationOrigin('https://evil.genbijatim.id', allowed), false);
  assert.equal(isAllowedMutationOrigin('http://cms.genbijatim.id', allowed), false);
  // "null" (mis. iframe sandbox/data URL) tidak pernah diizinkan.
  assert.equal(isAllowedMutationOrigin('null', allowed), false);
});

test('the guard covers exactly the sensitive write surfaces', () => {
  // Aman: metode baca tidak pernah dijaga.
  assert.equal(requiresSensitiveMutationGuard('GET', '/api/v1/cms-accounts'), false);
  assert.equal(requiresSensitiveMutationGuard('HEAD', '/api/v1/cms-accounts/credentials/x'), false);
  assert.equal(requiresSensitiveMutationGuard('OPTIONS', '/api/v1/cms-accounts'), false);

  // Sensitif: akun, kredensial, dan perubahan kredensial sendiri.
  assert.equal(requiresSensitiveMutationGuard('POST', '/api/v1/cms-accounts'), true);
  assert.equal(requiresSensitiveMutationGuard('POST', '/api/v1/cms-accounts/abc/reset-password'), true);
  assert.equal(requiresSensitiveMutationGuard('POST', '/api/v1/cms-accounts/abc/status'), true);
  assert.equal(requiresSensitiveMutationGuard('POST', '/api/v1/cms-accounts/credentials/abc/open'), true);
  assert.equal(requiresSensitiveMutationGuard('POST', '/api/v1/cms-accounts/credentials/abc/finish'), true);
  assert.equal(requiresSensitiveMutationGuard('POST', '/api/v1/auth/change-password'), true);
  assert.equal(requiresSensitiveMutationGuard('POST', '/api/v1/auth/login'), true);

  // Bukan permukaan tiket ini: tidak dijaga di sini.
  assert.equal(requiresSensitiveMutationGuard('POST', '/api/v1/news'), false);
  assert.equal(requiresSensitiveMutationGuard('DELETE', '/api/v1/masters/periods/x'), false);
  assert.equal(requiresSensitiveMutationGuard('POST', '/api/v1/memberships'), false);

  // Query string tidak mengubah keputusan; trailing slash dinormalkan.
  assert.equal(requiresSensitiveMutationGuard('POST', '/api/v1/cms-accounts/?debug=1'), true);
  assert.equal(requiresSensitiveMutationGuard('POST', '/api/v1/cms-accounts/'), true);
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
test('every router that mounts the guard is covered by the guarded path list', () => {
  for (const path of [
    '/api/v1/cms-account-requests',
    '/api/v1/cms-account-requests/abc/decision',
    '/api/v1/cms-credential-resets',
    '/api/v1/cms-credential-resets/abc/approve',
    '/api/v1/cms-admin-corrections',
    '/api/v1/cms-admin-corrections/abc/commit',
    '/api/v1/cms-admin-corrections/abc/cancel',
  ])
    assert.equal(
      requiresSensitiveMutationGuard('POST', path),
      true,
      `${path} memasang guard, jadi harus tercakup daftar prefix`,
    );

  /*
   * Pencocokannya `startsWith`, jadi path bersaudara yang BERBAGI awalan ikut
   * terjaga. Itu arah yang aman (lebih ketat, bukan lebih longgar) dan
   * disengaja: guard yang menolak terlalu banyak hanya membuat klien sah
   * menerima 403, sedangkan guard yang meloloskan satu prefix sensitif membuka
   * CSRF. Yang diuji di sini adalah sifat itu dinyatakan, bukan dianggap
   * kebetulan.
   */
  assert.equal(
    requiresSensitiveMutationGuard('POST', '/api/v1/cms-account-requests-public'),
    true,
    'awalan yang sama ikut terjaga; arahnya aman dan disengaja',
  );
  // Yang penting: prefix sensitif TIDAK melonggarkan permukaan non-sensitif.
  assert.equal(requiresSensitiveMutationGuard('POST', '/api/v1/cmsX-admin-corrections'), false);
});

test('mounting under a base path still resolves the guarded path', () => {
  // `req.baseUrl + req.path` dipakai pemanggil; gabungan itu harus tetap dikenali.
  const joined = '/api/v1/cms-accounts' + '/credentials/abc/open';
  assert.equal(requiresSensitiveMutationGuard('POST', joined), true);
});
