"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
exports.contactRateLimiter = exports.loginRateLimiter = exports.clientIpForRateLimit = void 0;
const express_rate_limit_1 = __importStar(require("express-rate-limit"));
const node_net_1 = require("node:net");
/**
 * Jalur produksi: pengunjung -> Cloudflare (edge) -> cloudflared -> Caddy -> API.
 *
 * `req.ip` diturunkan dari X-Forwarded-For sebanyak `TRUST_PROXY_HOPS` hop, jadi
 * nilainya adalah alamat hop proxy terdekat (IP cloudflared) untuk SEMUA
 * pengunjung. Akibatnya satu ember limit dipakai bersama: sepuluh login dari
 * pengunjung berbeda dalam 15 menit mengunci semua orang. Itu terbukti saat
 * rehearsal onboarding (16 kejadian 429 pada 2026-11-01).
 *
 * Cloudflare menulis ulang `CF-Connecting-IP` di edge dengan IP pengunjung dan
 * membuang nilai kiriman klien, jadi header itu hanya bisa dipercaya selama API
 * tidak dapat dijangkau selain lewat Cloudflare. Itu memang sifat deployment ini:
 * API tidak mempublish port apa pun (dijaga `scripts/deployment-config.test.mjs`)
 * dan ingress hanya lewat tunnel; 80/443 tetap tertutup di firewall.
 */
const trustProxyHops = (() => {
    const raw = process.env.TRUST_PROXY_HOPS ??
        (process.env.NODE_ENV === "production" || process.env.NODE_ENV === "test" ? "1" : "0");
    const hops = Number(raw);
    return Number.isInteger(hops) && hops > 0 ? hops : 0;
})();
/**
 * Kunci pembatas laju: IP pengunjung asli bila tersedia, jika tidak IP hop.
 * Nilai header divalidasi sebagai alamat IP supaya nilai sampah tidak pernah
 * menjadi kunci (dan tidak mengambil alih kuota pengunjung lain).
 */
const clientIpForRateLimit = (req) => {
    if (trustProxyHops > 0) {
        const forwarded = req.get?.("cf-connecting-ip")?.trim();
        if (forwarded && (0, node_net_1.isIP)(forwarded) !== 0)
            return forwarded;
    }
    return req.ip ?? req.socket.remoteAddress ?? "unknown";
};
exports.clientIpForRateLimit = clientIpForRateLimit;
const keyGenerator = (req) => (0, express_rate_limit_1.ipKeyGenerator)((0, exports.clientIpForRateLimit)(req));
const rateLimited = (_req, res) => {
    res.status(429).json({
        error: { code: "RATE_LIMITED", message: "Too many requests. Please try again later." },
        meta: { requestId: res.locals.requestId },
    });
};
exports.loginRateLimiter = (0, express_rate_limit_1.default)({
    windowMs: 15 * 60 * 1000,
    limit: 10,
    keyGenerator,
    standardHeaders: true,
    legacyHeaders: false,
    handler: rateLimited,
    skipSuccessfulRequests: false,
});
exports.contactRateLimiter = (0, express_rate_limit_1.default)({
    windowMs: 15 * 60 * 1000,
    limit: 5,
    keyGenerator,
    standardHeaders: true,
    legacyHeaders: false,
    handler: rateLimited,
    skipSuccessfulRequests: false,
});
