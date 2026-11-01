'use strict';

/**
 * Skenario 05 — thumbnail aset staging dapat dimuat di permukaan admin
 * (T04 / issue #134, D18).
 *
 * Yang dibuktikan di seam ini:
 *   1. URL yang dirender panel admin untuk berkas yang masih ditahan adalah URL
 *      yang dapat dimuat pada origin yang merendernya. Sebelum perbaikan, URL
 *      itu root-relative ke origin API sementara panel dirender di origin WEB
 *      (Next tidak melayani `/api/v1/*`), sehingga thumbnail-nya 404.
 *   2. Berkas privat tetap TIDAK dapat diakses pengguna tanpa sesi.
 *
 * Origin WEB diuji bila `TESTBENCH_WEB_BASE` diberikan (mis.
 * `http://127.0.0.1:3301`). Tanpa variabel itu, skenario tetap memeriksa
 * invarian di origin API dan mencatat bahwa bukti origin WEB belum diambil —
 * bukan mengklaim lulus.
 */

const sharp = require('sharp');
const { FIXTURE_PASSWORD } = require('../clone.cjs');

const ADMIN_USERNAME = 'tb-admin';
const PROGRAM_TITLE = 'TB Proker Thumbnail Staging T04';
const JPEG_MIME = 'image/jpeg';

async function jpegBuffer(seed) {
  return sharp({
    create: {
      width: 16,
      height: 16,
      channels: 3,
      background: { r: 30 * seed, g: 120, b: 255 - 20 * seed },
    },
  })
    .jpeg()
    .toBuffer();
}

module.exports = {
  name: '05-thumbnail-staging-admin',
  async run({ client, prisma, record, assert, log }) {
    const commissariat = await prisma.commissariat.findFirst({ where: { slug: 'tb-alfa' } });
    const periods = await prisma.period.findMany({
      where: { commissariatId: commissariat.id },
      orderBy: { label: 'asc' },
    });
    const period = periods[periods.length - 1];
    const divisions = await prisma.division.findMany({
      where: { periodId: period.id },
      orderBy: { name: 'asc' },
    });

    const login = await client.post('/api/v1/auth/login', {
      body: { username: ADMIN_USERNAME, password: FIXTURE_PASSWORD },
    });
    assert(login.status === 200, `login Admin global harus 200, dapat ${login.status}`);

    await prisma.programKerja.deleteMany({
      where: { periodId: period.id, namaProker: PROGRAM_TITLE },
    });

    const created = await client.post('/api/v1/programs', {
      body: {
        commissariatId: commissariat.id,
        periodId: period.id,
        divisionId: divisions[0].id,
        title: PROGRAM_TITLE,
      },
    });
    assert(
      created.status === 200 || created.status === 201,
      `buat Program kerja harus 200/201, dapat ${created.status}: ${JSON.stringify(created.body)}`,
    );
    const programId = created.body.data?.id ?? created.body.data?.program?.id;
    assert(programId, `respons pembuatan harus memuat id program: ${JSON.stringify(created.body)}`);

    const form = new FormData();
    form.append(
      'file',
      new Blob([await jpegBuffer(3)], { type: JPEG_MIME }),
      'tb-thumbnail-t04.jpg',
    );
    const uploaded = await client.post(`/api/v1/programs/${programId}/media`, { body: form });
    assert(uploaded.status === 200, `unggahan harus 200, dapat ${uploaded.status}`);
    const uploadedId = uploaded.body.data?.uploadedId;
    assert(uploadedId, `respons unggahan harus memuat uploadedId: ${JSON.stringify(uploaded.body)}`);

    const panel = await client.get(`/api/v1/programs/${programId}/media`);
    assert(panel.status === 200, `baca panel galeri harus 200, dapat ${panel.status}`);
    const images = panel.body.data?.images ?? [];
    assert(images.length === 1, `panel harus melaporkan 1 gambar, dapat ${images.length}`);
    const image = images[0];
    assert(
      image.staged === true,
      `berkas draft harus ditandai staged, dapat staged=${image.staged}`,
    );
    const renderedUrl = image.src;
    record('URL yang dirender panel admin untuk berkas staging', {
      programId,
      uploadedId,
      renderedUrl,
      staged: image.staged,
    });

    /*
     * INVARIAN. URL yang dirender harus dapat dimuat pada origin yang
     * merendernya. Panel admin dirender di origin WEB, jadi URL seperti ini
     * hanya sah bila origin WEB memang melayaninya.
     */
    assert(
      typeof renderedUrl === 'string' && renderedUrl.startsWith('/api/v1/programs/'),
      `URL staging harus bentuk endpoint privat yang dikenal, dapat ${renderedUrl}`,
    );

    const apiFile = await client.get(renderedUrl);
    record('GET URL staging di origin API dengan sesi CMS', {
      status: apiFile.status,
      contentType: apiFile.contentType ?? null,
    });
    assert(
      apiFile.status === 200,
      `origin API harus melayani berkas staging untuk sesi yang berhak, dapat ${apiFile.status}`,
    );

    /*
     * INVARIAN CORP (D-3). Panel admin merender thumbnail ini dari origin WEB,
     * sedangkan berkasnya datang dari origin API. CORP `same-origin` bawaan
     * helmet membuat peramban MENOLAK gambarnya
     * (`ERR_BLOCKED_BY_RESPONSE.NotSameOrigin`) meski statusnya 200, sehingga
     * thumbnail tampil 0x0. Karena itu endpoint ini WAJIB menyatakan
     * `cross-origin`; regresi ke nilai bawaan helmet harus menggagalkan uji ini.
     *
     * Header dibaca lewat `fetch` langsung karena jurnal klien hanya menyimpan
     * metadata permintaan, bukan seluruh header respons.
     */
    const sessionCookie = [...client.cookies.entries()]
      .map(([name, value]) => `${name}=${value}`)
      .join('; ');
    assert(sessionCookie.length > 0, 'klien harus memegang cookie sesi CMS untuk memeriksa header media');
    const headerProbe = await fetch(`${client.baseUrl}${renderedUrl}`, {
      headers: { cookie: sessionCookie },
      redirect: 'manual',
    });
    const corp = headerProbe.headers.get('cross-origin-resource-policy');
    const cacheControl = headerProbe.headers.get('cache-control');
    record('Header respons berkas media (sesi CMS)', {
      status: headerProbe.status,
      contentType: headerProbe.headers.get('content-type'),
      crossOriginResourcePolicy: corp,
      cacheControl,
    });
    assert(
      corp === 'cross-origin',
      `berkas media harus dapat disematkan lintas-origin, dapat CORP=${corp ?? '(tidak ada)'} — nilai ini yang membuat thumbnail admin 0x0`,
    );
    assert(
      cacheControl === 'private, no-store',
      `respons media harus tetap privat, dapat cache-control=${cacheControl ?? '(tidak ada)'}`,
    );

    /*
     * Pengguna TANPA sesi tidak boleh dapat membaca berkas yang ditahan.
     * Diperiksa pada origin yang benar-benar dipakai permukaan admin, karena
     * itulah invarian tiket ini.
     */
    const webBase = process.env.TESTBENCH_WEB_BASE;
    if (!webBase) {
      record('PASS SEBAGIAN — ORIGIN WEB BELUM DIUJI', {
        reason:
          'TESTBENCH_WEB_BASE tidak diberikan; invarian "URL aset admin resolve di origin admin" belum diuji runtime',
      });
      log(
        'origin API memuat berkas staging, tetapi invarian origin-web BELUM diuji (setel TESTBENCH_WEB_BASE ke web seam)',
      );
      return;
    }

    const cookieHeader = [...client.cookies.entries()]
      .map(([name, value]) => `${name}=${value}`)
      .join('; ');
    assert(cookieHeader.length > 0, 'klien harus memegang cookie sesi CMS untuk probe origin web');

    /*
     * (a) SESI VALID: thumbnail HARUS termuat di origin web. Inilah klaim
     * "thumbnail staging tampil di browser admin" pada level transport.
     */
    const webAuthed = await fetch(`${webBase}${renderedUrl}`, {
      headers: { cookie: cookieHeader },
      redirect: 'manual',
    });
    record('GET URL staging di origin WEB dengan sesi CMS', {
      webBase,
      url: `${webBase}${renderedUrl}`,
      status: webAuthed.status,
      contentType: webAuthed.headers.get('content-type'),
      cacheControl: webAuthed.headers.get('cache-control'),
    });
    assert(
      webAuthed.status === 200,
      `thumbnail staging harus termuat di origin web dengan sesi CMS, dapat ${webAuthed.status} (URL dirender admin 404 di origin yang merendernya)`,
    );

    /*
     * (b) TANPA SESI: tetap ditolak, sehingga proksi same-origin tidak membuka
     * akses ke berkas privat.
     */
    const webAnonymous = await fetch(`${webBase}${renderedUrl}`, {
      headers: { cookie: 'genbi_cms_session=invalid-probe' },
      redirect: 'manual',
    });
    record('GET URL staging TANPA sesi valid di origin WEB', {
      webBase,
      status: webAnonymous.status,
    });
    assert(
      webAnonymous.status === 401 || webAnonymous.status === 403,
      `berkas privat di origin web tanpa sesi harus ditolak 401/403, dapat ${webAnonymous.status}`,
    );

    log(
      `URL staging resolve di origin web dengan sesi (200) dan ditolak tanpa sesi (${webAnonymous.status})`,
    );
  },
};
