"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const strict_1 = __importDefault(require("node:assert/strict"));
const node_test_1 = __importDefault(require("node:test"));
const node_http_1 = __importDefault(require("node:http"));
const node_path_1 = __importDefault(require("node:path"));
const node_child_process_1 = require("node:child_process");
const express_1 = __importDefault(require("express"));
const rate_limit_middleware_1 = require("../middlewares/rate-limit.middleware");
/**
 * Regresi "satu ember bersama": di produksi API hanya dapat dijangkau lewat
 * Cloudflare -> cloudflared -> Caddy, sehingga `req.ip` (dihitung dari
 * `TRUST_PROXY_HOPS=1`) adalah IP hop internal yang SAMA untuk semua pengunjung.
 * Tanpa perbaikan, sepuluh login dari orang berbeda dalam 15 menit mengunci
 * seluruh situs. Tes ini mengunci perilaku yang benar pada tingkat middleware:
 * kunci limit harus mengikuti `CF-Connecting-IP`, bukan IP hop.
 */
const HOP_IP = '10.0.0.7';
const ATTEMPTS = 12;
async function startHarness() {
    const app = (0, express_1.default)();
    // Meniru produksi: satu hop proxy tepercaya di depan API.
    app.set('trust proxy', 1);
    app.post('/login', rate_limit_middleware_1.loginRateLimiter, (_req, res) => {
        res.status(200).json({ ok: true });
    });
    const server = node_http_1.default.createServer(app);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    strict_1.default.ok(address && typeof address === 'object');
    return { url: `http://127.0.0.1:${address.port}/login`, server };
}
function attempt(url, headers) {
    return new Promise((resolve, reject) => {
        const request = node_http_1.default.request(url, { method: 'POST', headers: { 'content-type': 'application/json', ...headers } }, (response) => {
            response.resume();
            response.on('end', () => resolve(response.statusCode ?? 0));
        });
        request.on('error', reject);
        request.end('{}');
    });
}
/** Semua request datang dari satu soket lokal dengan XFF yang sama, jadi
 *  `req.ip` identik; hanya `cf-connecting-ip` yang membedakan pengunjung. */
function headersFor(visitorIp) {
    return {
        'x-forwarded-for': `${visitorIp}, ${HOP_IP}`,
        'cf-connecting-ip': visitorIp,
    };
}
(0, node_test_1.default)('pengunjung berbeda tidak berbagi kuota login walau IP hop sama', async () => {
    const harness = await startHarness();
    try {
        const statuses = [];
        for (let index = 1; index <= ATTEMPTS; index += 1) {
            statuses.push(await attempt(harness.url, headersFor(`198.51.100.${index}`)));
        }
        strict_1.default.deepEqual(statuses, Array.from({ length: ATTEMPTS }, () => 200), `setiap pengunjung harus punya kuota sendiri; dapat ${statuses.join(',')}`);
    }
    finally {
        harness.server.close();
    }
});
(0, node_test_1.default)('satu pengunjung tetap dibatasi setelah 10 percobaan', async () => {
    const harness = await startHarness();
    try {
        const statuses = [];
        for (let index = 0; index < ATTEMPTS; index += 1) {
            statuses.push(await attempt(harness.url, headersFor('203.0.113.9')));
        }
        strict_1.default.deepEqual(statuses.slice(0, 10), Array.from({ length: 10 }, () => 200), 'sepuluh percobaan pertama masih diterima');
        strict_1.default.deepEqual(statuses.slice(10), Array.from({ length: ATTEMPTS - 10 }, () => 429), 'percobaan ke-11 dan seterusnya harus ditolak');
    }
    finally {
        harness.server.close();
    }
});
(0, node_test_1.default)('nilai header sampah tidak boleh mengambil alih kuota', async () => {
    const harness = await startHarness();
    try {
        const statuses = [];
        for (let index = 0; index < ATTEMPTS; index += 1) {
            statuses.push(await attempt(harness.url, {
                'x-forwarded-for': `203.0.113.9, ${HOP_IP}`,
                'cf-connecting-ip': `bukan-ip-${index}`,
            }));
        }
        // Semua jatuh ke kunci hop yang sama, jadi tetap dibatasi seperti sebelumnya.
        strict_1.default.equal(statuses[0], 200);
        strict_1.default.equal(statuses[ATTEMPTS - 1], 429);
    }
    finally {
        harness.server.close();
    }
});
(0, node_test_1.default)('clientIpForRateLimit memakai header hanya bila bentuknya IP sah', () => {
    const withHeader = (value) => (0, rate_limit_middleware_1.clientIpForRateLimit)({
        get: (name) => (name === 'cf-connecting-ip' ? value : undefined),
        ip: HOP_IP,
        socket: { remoteAddress: HOP_IP },
    });
    strict_1.default.equal(withHeader('203.0.113.9'), '203.0.113.9');
    strict_1.default.equal(withHeader('  203.0.113.9  '), '203.0.113.9');
    strict_1.default.equal(withHeader('2001:db8::1'), '2001:db8::1');
    strict_1.default.equal(withHeader('bukan-ip'), HOP_IP);
    strict_1.default.equal(withHeader('203.0.113.9, 198.51.100.1'), HOP_IP);
    strict_1.default.equal(withHeader(''), HOP_IP);
    strict_1.default.equal(withHeader(undefined), HOP_IP);
});
(0, node_test_1.default)('TRUST_PROXY_HOPS=0 mematikan kepercayaan pada header', () => {
    const modulePath = node_path_1.default.join(__dirname, '..', 'middlewares', 'rate-limit.middleware.js');
    const script = `
    const { clientIpForRateLimit } = require(${JSON.stringify(modulePath)});
    const req = {
      get: (name) => (name === 'cf-connecting-ip' ? '203.0.113.9' : undefined),
      ip: '${HOP_IP}',
      socket: { remoteAddress: '${HOP_IP}' },
    };
    process.stdout.write(clientIpForRateLimit(req));
  `;
    const result = (0, node_child_process_1.spawnSync)(process.execPath, ['-e', script], {
        encoding: 'utf8',
        env: { ...process.env, TRUST_PROXY_HOPS: '0' },
    });
    strict_1.default.ifError(result.error);
    strict_1.default.equal(result.status, 0, result.stderr);
    strict_1.default.equal(result.stdout.trim(), HOP_IP);
});
