"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const express_1 = require("express");
const prisma_1 = require("../lib/prisma");
const request_context_middleware_1 = require("../middlewares/request-context.middleware");
const runtime_config_1 = require("../lib/runtime-config");
const storage_1 = require("../lib/storage");
const router = (0, express_1.Router)();
router.get('/health', (_req, res) => (0, request_context_middleware_1.sendSuccess)(res, { status: 'ok' }));
/*
 * Kesiapan melaporkan status pengiriman kredensial sebagai kode masalah saja
 * (tanpa nilai konfigurasi). Di staging/produksi konfigurasi yang hilang
 * membuat `/ready` gagal (fail closed); di lingkungan lain hanya dilaporkan
 * supaya pengembangan lokal tidak terkunci — jalur provisioning tetap 503.
 */
router.get('/ready', async (_req, res) => {
    const credentialDelivery = (0, runtime_config_1.credentialDeliveryReadiness)();
    const production = ['staging', 'production'].includes(process.env.NODE_ENV ?? '');
    try {
        await prisma_1.prisma.$queryRaw `SELECT 1`;
        (0, runtime_config_1.assertRuntimeConfig)();
        await (0, storage_1.ensureStorageRoots)();
        if (!credentialDelivery.ready && production)
            throw new Error(`Credential delivery is not configured (${credentialDelivery.issue}).`);
        return (0, request_context_middleware_1.sendSuccess)(res, {
            status: 'ready',
            credentialDelivery: { ready: credentialDelivery.ready, issue: credentialDelivery.issue ?? null },
        });
    }
    catch {
        res.status(503).json({ error: { code: 'INTERNAL_ERROR', message: 'Service is not ready.' }, meta: { requestId: res.locals.requestId } });
    }
});
exports.default = router;
