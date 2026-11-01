'use strict';

/**
 * Skenario 04 — galeri Program kerja (T03 / #133).
 *
 * Mereproduksi alur operator: buat Program kerja, unggah enam gambar dokumentasi,
 * lalu baca panel galeri yang sama dengan yang dirender UI.
 *
 * Dua klaim:
 *   1. enam unggahan yang dilaporkan "Berhasil" benar-benar terbaca panel
 *      (D10) — bukan `0 dari 6`;
 *   2. batas enam ditegakkan pada himpunan yang tersimpan (H1) — unggahan ke-6
 *      diterima, ke-7 ditolak.
 */

const sharp = require('sharp');
const { FIXTURE_PASSWORD } = require('../clone.cjs');

const ADMIN_USERNAME = 'tb-admin';
const PROGRAM_TITLE = 'TB Proker Galeri Dokumentasi';
const JPEG_MIME = 'image/jpeg';

async function jpegBuffer(seed) {
  return sharp({
    create: {
      width: 8,
      height: 8,
      channels: 3,
      background: { r: 20 * seed, g: 255 - 20 * seed, b: 100 },
    },
  })
    .jpeg()
    .toBuffer();
}

module.exports = {
  name: '04-galeri-proker-unggahan-terbaca-panel',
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
    assert(login.status === 200, `login Admin global harus 200, dapat ${login.status}: ${JSON.stringify(login.body)}`);

    // Program kerja selalu dibuat baru supaya skenario aman dijalankan berulang.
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
    record('Program kerja dibuat', { programId, title: PROGRAM_TITLE });

    const uploadImage = async (seed) => {
      const form = new FormData();
      form.append(
        'file',
        new Blob([await jpegBuffer(seed)], { type: JPEG_MIME }),
        `tb-galeri-${seed}.jpg`,
      );
      return client.post(`/api/v1/programs/${programId}/media`, { body: form });
    };

    const uploads = [];
    for (let seed = 1; seed <= 6; seed += 1) {
      const response = await uploadImage(seed);
      const payload = response.body?.data;
      const includesUploaded = Boolean(payload?.uploadedId) &&
        (payload.images ?? []).some((image) => image.id === payload.uploadedId);
      uploads.push({ seed, status: response.status, imageCount: payload?.images?.length, includesUploaded });
      assert(response.status === 200, `unggahan ke-${seed} harus 200, dapat ${response.status}: ${JSON.stringify(response.body)}`);
      record(`respons unggahan ${seed}`, uploads[uploads.length - 1]);
      assert(includesUploaded,
        `respons unggahan ke-${seed} harus memuat aset uploadedId, bukan galeri lama (images=${payload?.images?.length ?? 0})`);
    }
    record('enam unggahan', uploads);

    const panel = await client.get(`/api/v1/programs/${programId}/media`);
    assert(panel.status === 200, `baca panel galeri harus 200, dapat ${panel.status}`);
    const images = panel.body.data?.images ?? [];
    record('panel galeri setelah enam unggahan', {
      jumlahGambar: images.length,
      hasManagedGallery: panel.body.data?.hasManagedGallery ?? null,
      limits: panel.body.data?.limits ?? null,
      barisDatabase: await prisma.programMediaAsset.count({ where: { programKerjaId: programId, revisionId: null } }),
    });
    assert(
      images.length === 6,
      `panel harus melaporkan 6 gambar, dapat ${images.length} (unggahan dilaporkan berhasil tetapi tidak terbaca panel)`,
    );

    const seventh = await uploadImage(7);
    record('unggahan ke-7', { status: seventh.status, body: seventh.body });
    assert(seventh.status === 400, `unggahan ke-7 harus ditolak 400, dapat ${seventh.status}`);

    const afterSeventh = await prisma.programMediaAsset.count({
      where: { programKerjaId: programId, revisionId: null },
    });
    assert(afterSeventh === 6, `jumlah baris media harus tetap 6, dapat ${afterSeventh}`);

    const flag = await prisma.programKerja.findUnique({
      where: { id: programId },
      select: { hasManagedGallery: true },
    });
    record('flag galeri kelolaan di database', flag);

    log(`galeri: 6 gambar terbaca panel, unggahan ke-7 ditolak (${afterSeventh} baris)`);
  },
};
