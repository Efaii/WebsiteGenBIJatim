/**
 * Satu sumber data domain rilis yang disetujui pemilik.
 *
 * Berkas ini sengaja menjadi satu-satunya tempat nilai domain rilis disimpan:
 * `scripts/validate-production-env.mjs` membacanya sebagai gerbang keamanan dan
 * `scripts/deployment-config.test.mjs` memakainya sebagai nilai harapan. Karena itu
 * perpindahan domain cukup satu baris data yang terlihat di review, bukan suntingan
 * di tengah berkas validator 471 baris.
 *
 * Gerbangnya tidak dilonggarkan: validator tetap menolak `SITE_DOMAIN`/`SITE_URL`
 * yang tidak sama persis dengan nilai di bawah. Hostname rilis sebelumnya sudah
 * dihentikan (tanpa pengalihan), jadi hanya ada satu domain yang disetujui.
 */
export const approvedDomain = "genbijatim.com";
export const approvedSiteUrl = `https://${approvedDomain}`;
