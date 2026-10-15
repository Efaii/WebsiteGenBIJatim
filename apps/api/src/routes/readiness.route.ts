import { Router } from 'express';
import { prisma } from '../lib/prisma';
import { sendSuccess } from '../middlewares/request-context.middleware';
import { assertRuntimeConfig, credentialDeliveryReadiness } from '../lib/runtime-config';
import { ensureStorageRoots } from '../lib/storage';

const router = Router();

router.get('/health', (_req, res) => sendSuccess(res, { status: 'ok' }));

/*
 * Kesiapan melaporkan status pengiriman kredensial sebagai kode masalah saja
 * (tanpa nilai konfigurasi). Di staging/produksi konfigurasi yang hilang
 * membuat `/ready` gagal (fail closed); di lingkungan lain hanya dilaporkan
 * supaya pengembangan lokal tidak terkunci — jalur provisioning tetap 503.
 */
router.get('/ready', async (_req, res) => {
  const credentialDelivery = credentialDeliveryReadiness();
  const production = ['staging', 'production'].includes(process.env.NODE_ENV ?? '');
  try {
    await prisma.$queryRaw`SELECT 1`;
    assertRuntimeConfig();
    await ensureStorageRoots();
    if (!credentialDelivery.ready && production)
      throw new Error(`Credential delivery is not configured (${credentialDelivery.issue}).`);
    return sendSuccess(res, {
      status: 'ready',
      credentialDelivery: { ready: credentialDelivery.ready, issue: credentialDelivery.issue ?? null },
    });
  } catch {
    res.status(503).json({ error: { code: 'INTERNAL_ERROR', message: 'Service is not ready.' }, meta: { requestId: res.locals.requestId } });
  }
});

export default router;
