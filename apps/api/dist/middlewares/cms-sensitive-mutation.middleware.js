"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.cmsSensitiveMutationGuard = exports.requiresSensitiveMutationGuard = exports.isAllowedMutationOrigin = void 0;
const api_error_1 = require("../lib/api-error");
const private_no_store_middleware_1 = require("./private-no-store.middleware");
/*
 * Guard sempit untuk penulisan sensitif (akun, penampilan kredensial, dan
 * perubahan kredensial sendiri).
 *
 * CORS saja bukan proteksi CSRF: browser tetap dapat mengirim permintaan
 * lintas-origin sederhana dengan cookie. Guard ini menolak `Origin` asing pada
 * metode yang mengubah keadaan, sementara `Origin` yang tidak ada tetap
 * diterima untuk klien API non-browser yang sah (curl, skrip internal,
 * server-to-server). Ini bukan klaim adanya lapisan CSRF yang sudah ada —
 * memang belum ada sebelumnya.
 *
 * Respons — termasuk kesalahan — selalu `private, no-store` supaya kredensial
 * tidak pernah tersimpan di cache perantara maupun cache kembali.
 */
const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);
/** Buang garis miring di akhir tanpa mengubah skema/host origin. */
const stripTrailingSlashes = (value) => value.replace(/\/+$/, "");
/** Origin tambahan yang diizinkan selain CORS_ORIGIN; dipisah koma. */
const configuredOrigins = () => (process.env.SENSITIVE_MUTATION_ALLOWED_ORIGINS ??
    process.env.CORS_ORIGIN ??
    "http://localhost:3000,http://127.0.0.1:3000")
    .split(",")
    .map((origin) => stripTrailingSlashes(origin.trim()))
    .filter(Boolean);
const isAllowedMutationOrigin = (origin, allowed = configuredOrigins()) => {
    // Tidak ada Origin = klien non-browser tepercaya; bukan permintaan CSRF
    // browser, karena browser selalu mengirim Origin pada permintaan tulis
    // lintas-origin.
    if (!origin)
        return true;
    return allowed.includes(stripTrailingSlashes(origin));
};
exports.isAllowedMutationOrigin = isAllowedMutationOrigin;
/**
 * Prefix yang penulisannya WAJIB melewati guard ini.
 *
 * Daftar ini adalah satu-satunya sumber kebenaran: `cmsSensitiveMutationGuard`
 * keluar lebih awal bila path tidak cocok, lalu memeriksa Origin/JSON bila
 * cocok. Sebelumnya daftarnya hanya memuat rute akun/kredensial/auth lama,
 * sedangkan tiga prefix baru (pengajuan akun T05, reset kredensial T06, koreksi
 * Admin T14) sudah memasang guard ini di level router — dan karena
 * pencocokannya LITERAL, pemasangan itu tidak pernah berefek: guard langsung
 * `next()` tanpa memeriksa apa pun.
 *
 * Itu terbukti saat verifikasi HTTP: POST lintas-origin ke
 * `/api/v1/cms-admin-corrections` mengembalikan 404 dari handler, bukan 403 dari
 * guard. Daftar ini karena itu harus memuat SETIAP prefix yang bersifat
 * sensitif; menambah router sensitif baru tanpa menambahnya di sini akan
 * mengulang kesalahan yang sama, dan `t04-sensitive-mutation-guard` menguji
 * hal itu.
 */
const SENSITIVE_MUTATION_PREFIXES = [
    "/api/v1/cms-accounts",
    "/api/v1/cms-credentials",
    "/api/v1/cms-account-requests",
    "/api/v1/cms-credential-resets",
    "/api/v1/cms-admin-corrections",
    "/api/v1/auth/change-password",
    "/api/v1/auth/login",
];
const requiresSensitiveMutationGuard = (method, requestPath) => {
    if (SAFE_METHODS.has(method.toUpperCase()))
        return false;
    const path = stripTrailingSlashes(requestPath.split("?")[0]) || "/";
    return SENSITIVE_MUTATION_PREFIXES.some((prefix) => path.startsWith(prefix));
};
exports.requiresSensitiveMutationGuard = requiresSensitiveMutationGuard;
/**
 * Menolak Origin asing dan body non-JSON pada penulisan sensitif. Dipasang
 * sebelum router akun/kredensial/auth sehingga kesalahannya pun `no-store`.
 */
const cmsSensitiveMutationGuard = (req, res, next) => {
    (0, private_no_store_middleware_1.setPrivateNoStore)(res);
    const requestPath = `${req.baseUrl}${req.path}`;
    if (!(0, exports.requiresSensitiveMutationGuard)(req.method, requestPath))
        return next();
    if (!(0, exports.isAllowedMutationOrigin)(req.headers.origin)) {
        return next(new api_error_1.ApiError("FORBIDDEN", "Permintaan dari origin yang tidak dikenal ditolak.", 403));
    }
    // Hanya JSON yang diterima supaya formulir lintas-situs tidak dapat memicu
    // mutasi lewat content-type yang ramah preflight sederhana.
    const contentType = (req.headers["content-type"] ?? "").toString().toLowerCase();
    const hasBody = req.headers["content-length"] !== undefined &&
        Number(req.headers["content-length"]) > 0;
    if (hasBody && !contentType.includes("application/json"))
        return next(new api_error_1.ApiError("UNSUPPORTED_MEDIA_TYPE", "Permintaan perubahan akun harus memakai JSON.", 415));
    next();
};
exports.cmsSensitiveMutationGuard = cmsSensitiveMutationGuard;
