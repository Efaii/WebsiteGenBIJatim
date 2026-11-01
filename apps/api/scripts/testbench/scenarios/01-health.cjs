'use strict';

/**
 * Skenario 01 — API hidup di atas klon, dan klon itu memang klon.
 *
 * Membuktikan tiga hal sekaligus:
 *   1. API hasil build benar-benar menyala dan melayani /health;
 *   2. koneksi database yang dipakai API adalah database klon, bukan operasional;
 *   3. fixture sintetis benar-benar ada di klon itu (≥2 Komisariat, 6 Divisi,
 *      >2 Periode), sehingga skenario lain punya pijakan yang sama.
 */

const { FIXTURE_PREFIX } = require('../clone.cjs');

module.exports = {
  name: '01-api-hidup-di-atas-klon',
  async run({ api, client, prisma, record, assert, log }) {
    record('health', { status: api.health.status, body: api.health.body });

    const health = await client.get('/health');
    assert(health.status === 200, `GET /health harus 200, dapat ${health.status}`);

    const [{ db }] = await prisma.$queryRawUnsafe('SELECT DATABASE() AS db');
    record('database yang dipakai API', { database: db });
    assert(/^genbi_jatim_/.test(db), `API harus terhubung ke klon, bukan "${db}"`);
    assert(db !== 'genbi_jatim', 'API tidak boleh terhubung ke database operasional');

    const counts = {
      commissariats: await prisma.commissariat.count({ where: { slug: { startsWith: `${FIXTURE_PREFIX}-` } } }),
      periods: await prisma.period.count({ where: { label: { startsWith: 'TB-' } } }),
      divisions: await prisma.division.count({ where: { name: { startsWith: 'TB ' } } }),
    };
    record('jumlah fixture', counts);
    assert(counts.commissariats >= 2, `fixture butuh ≥2 Komisariat, ada ${counts.commissariats}`);
    assert(counts.divisions >= 6, `fixture butuh 6 Divisi, ada ${counts.divisions}`);
    assert(counts.periods > 2, `fixture butuh >2 Periode, ada ${counts.periods}`);

    const admin = await prisma.cmsAccount.findFirst({
      where: { user: { username: `${FIXTURE_PREFIX}-admin` } },
      select: { id: true, role: true, status: true, mustChangePassword: true },
    });
    record('akun admin fixture', admin);
    assert(admin && admin.role === 'ADMIN_GLOBAL', 'fixture harus punya akun Admin global');

    log(`API hidup di ${db}; fixture: ${counts.commissariats} komisariat, ${counts.divisions} divisi, ${counts.periods} periode`);
  },
};
