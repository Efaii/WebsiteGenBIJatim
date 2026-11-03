import rateLimit, { ipKeyGenerator } from "express-rate-limit";
import type { Request, Response } from "express";
import { isIP } from "node:net";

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
  const raw =
    process.env.TRUST_PROXY_HOPS ??
    (process.env.NODE_ENV === "production" || process.env.NODE_ENV === "test" ? "1" : "0");
  const hops = Number(raw);
  return Number.isInteger(hops) && hops > 0 ? hops : 0;
})();

/**
 * Kunci pembatas laju: IP pengunjung asli bila tersedia, jika tidak IP hop.
 * Nilai header divalidasi sebagai alamat IP supaya nilai sampah tidak pernah
 * menjadi kunci (dan tidak mengambil alih kuota pengunjung lain).
 */
export const clientIpForRateLimit = (req: Request): string => {
  if (trustProxyHops > 0) {
    const forwarded = req.get?.("cf-connecting-ip")?.trim();
    if (forwarded && isIP(forwarded) !== 0) return forwarded;
  }
  return req.ip ?? req.socket.remoteAddress ?? "unknown";
};

const keyGenerator = (req: Request) => ipKeyGenerator(clientIpForRateLimit(req));

const rateLimited = (_req: Request, res: Response) => {
  res.status(429).json({
    error: { code: "RATE_LIMITED", message: "Too many requests. Please try again later." },
    meta: { requestId: res.locals.requestId },
  });
};

export const loginRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  keyGenerator,
  standardHeaders: true,
  legacyHeaders: false,
  handler: rateLimited,
  skipSuccessfulRequests: false,
});

export const contactRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 5,
  keyGenerator,
  standardHeaders: true,
  legacyHeaders: false,
  handler: rateLimited,
  skipSuccessfulRequests: false,
});
