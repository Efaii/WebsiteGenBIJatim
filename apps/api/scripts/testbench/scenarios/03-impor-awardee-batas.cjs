'use strict';

/**
 * Skenario 03 — batas impor Awardee (T02 / #132).
 *
 * Tiga klaim data-integritas yang tidak dibuktikan skenario 02:
 *   1. batch dengan baris yang benar-benar tidak dapat diperbaiki TIDAK PERNAH
 *      tersimpan sebagian;
 *   2. pemetaan yang menunjuk Divisi di luar Komisariat–Periode pratinjau ditolak,
 *      bukan disimpan lalu gagal saat commit;
 *   3. commit kedua atas pratinjau yang sama bersifat idempoten — tidak menggandakan
 *      anggota dan tidak menimpa data.
 */

const XLSX = require('@e965/xlsx');
const bcrypt = require('bcrypt');

const HEADERS = ['komisariat', 'nama', 'jabatan', 'divisi', 'prodi'];
const SU_USERNAME = 'tb-su-alfa';
const SU_PASSWORD = 'testbench-only-password';
const XLSX_MIME =
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const MEMBERS = ['TB Batas Tanpa Nama', 'TB Batas Bersih'];

function workbookBuffer(rows) {
  const sheet = XLSX.utils.aoa_to_sheet([HEADERS, ...rows]);
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, sheet, 'Anggota');
  return XLSX.write(book, { type: 'buffer', bookType: 'xlsx' });
}

async function ensureSuAccount(prisma, commissariatId, periodId) {
  const passwordHash = await bcrypt.hash(SU_PASSWORD, 10);
  const user = await prisma.user.upsert({
    where: { username: SU_USERNAME },
    update: { password: passwordHash, name: 'TB Sekretaris Umum Alfa' },
    create: {
      username: SU_USERNAME,
      password: passwordHash,
      name: 'TB Sekretaris Umum Alfa',
      role: 'ADMIN',
    },
  });
  const existing = await prisma.cmsAccount.findUnique({ where: { userId: user.id } });
  const account = existing
    ? await prisma.cmsAccount.update({
        where: { id: existing.id },
        data: { role: 'SEKRETARIS_UMUM', status: 'ACTIVE', mustChangePassword: false },
      })
    : await prisma.cmsAccount.create({
        data: {
          userId: user.id,
          role: 'SEKRETARIS_UMUM',
          mustChangePassword: false,
          status: 'ACTIVE',
        },
      });
  await prisma.cmsAssignment.upsert({
    where: { activeAccountKey: `TB-SU-${account.id}` },
    update: { commissariatId, periodId, active: true, activeScopeKey: `SU:${commissariatId}:${periodId}` },
    create: {
      cmsAccountId: account.id,
      commissariatId,
      periodId,
      active: true,
      activeAccountKey: `TB-SU-${account.id}`,
      activeScopeKey: `SU:${commissariatId}:${periodId}`,
    },
  });
  return account;
}

module.exports = {
  name: '03-impor-awardee-batas-integritas',
  async run({ client, prisma, record, assert, log }) {
    const alfa = await prisma.commissariat.findFirst({ where: { slug: 'tb-alfa' } });
    const beta = await prisma.commissariat.findFirst({ where: { slug: 'tb-beta' } });
    assert(alfa && beta, 'fixture tb-alfa dan tb-beta harus ada');

    const periods = await prisma.period.findMany({
      where: { commissariatId: alfa.id },
      orderBy: { label: 'asc' },
    });
    const period = periods[periods.length - 1];
    const divisions = await prisma.division.findMany({
      where: { periodId: period.id },
      orderBy: { name: 'asc' },
    });
    const betaPeriods = await prisma.period.findMany({ where: { commissariatId: beta.id } });
    const betaPeriod = betaPeriods[0];
    const betaDivision = await prisma.division.upsert({
      where: {
        commissariatId_periodId_name: {
          commissariatId: beta.id,
          periodId: betaPeriod.id,
          name: 'TB Divisi Beta',
        },
      },
      update: {},
      create: {
        name: 'TB Divisi Beta',
        nameKey: 'tb divisi beta',
        commissariatId: beta.id,
        periodId: betaPeriod.id,
      },
    });

    await prisma.membership.deleteMany({
      where: {
        commissariatId: alfa.id,
        periodId: period.id,
        name: { in: MEMBERS },
      },
    });
    await ensureSuAccount(prisma, alfa.id, period.id);

    const login = await client.post('/api/v1/auth/login', {
      body: { username: SU_USERNAME, password: SU_PASSWORD },
    });
    assert(login.status === 200, `login harus 200, dapat ${login.status}`);

    const count = () =>
      prisma.membership.count({ where: { commissariatId: alfa.id, periodId: period.id } });

    const upload = async (rows, filename) => {
      const form = new FormData();
      form.append('commissariatId', alfa.id);
      form.append('periodId', period.id);
      form.append('file', new Blob([workbookBuffer(rows)], { type: XLSX_MIME }), filename);
      return client.post('/api/v1/membership-imports/preview', { body: form });
    };

    /* --- 1. Tidak ada commit sebagian ------------------------------------- */
    const before = await count();
    const blockedUpload = await upload(
      [
        [alfa.slug, '', 'Anggota', divisions[0].name, 'Informatika'],
        [alfa.slug, 'TB Batas Bersih', 'Anggota', divisions[0].name, 'Sistem Informasi'],
      ],
      'tb-batas-blokir.xlsx',
    );
    assert(blockedUpload.status === 200 || blockedUpload.status === 201, `unggah harus 200/201, dapat ${blockedUpload.status}`);
    const blockedId = blockedUpload.body.data.previewId;
    record('pratinjau dengan baris tak dapat diperbaiki', blockedUpload.body.data.counts);

    const blockedCommit = await client.post('/api/v1/membership-imports/commit', {
      body: { previewId: blockedId },
    });
    const afterBlocked = await count();
    record('commit batch terblokir', { status: blockedCommit.status, anggotaSebelum: before, anggotaSesudah: afterBlocked });
    assert(blockedCommit.status === 400, `batch terblokir harus ditolak 400, dapat ${blockedCommit.status}`);
    assert(afterBlocked === before, `tidak boleh ada commit sebagian: ${before} → ${afterBlocked}`);

    /* --- 2. Pemetaan lintas scope ditolak -------------------------------- */
    const crossUpload = await upload(
      [[alfa.slug, 'TB Batas Tanpa Nama', 'Anggota', 'Divisi Tak Dikenal', 'Informatika']],
      'tb-batas-lintas-scope.xlsx',
    );
    const crossId = crossUpload.body.data.previewId;
    const crossMapping = await client.patch(`/api/v1/membership-imports/${crossId}/mappings`, {
      body: { mappings: [{ rawValue: 'Divisi Tak Dikenal', divisionId: betaDivision.id }] },
    });
    record('pemetaan ke Divisi komisariat lain', {
      status: crossMapping.status,
      body: crossMapping.body,
      divisiLain: { komisariat: beta.slug, nama: betaDivision.name },
    });
    assert(
      crossMapping.status === 400,
      `pemetaan lintas Komisariat–Periode harus ditolak 400, dapat ${crossMapping.status}`,
    );
    assert(
      JSON.stringify(crossMapping.body).includes('INVALID_SCOPE'),
      'penolakan harus menyebut INVALID_SCOPE agar dapat ditindaklanjuti',
    );

    // Same commissariat but different period is a separate scope boundary.
    const otherPeriod = periods.find((candidate) => candidate.id !== period.id);
    assert(otherPeriod, 'fixture membutuhkan periode lain pada komisariat yang sama');
    const otherPeriodDivision = await prisma.division.upsert({
      where: { commissariatId_periodId_name: {
        commissariatId: alfa.id, periodId: otherPeriod.id, name: 'TB Batas Periode Lain',
      } },
      update: {},
      create: { commissariatId: alfa.id, periodId: otherPeriod.id,
        name: 'TB Batas Periode Lain', nameKey: 'tb batas periode lain' },
    });
    const crossPeriodMapping = await client.patch(`/api/v1/membership-imports/${crossId}/mappings`, {
      body: { mappings: [{ rawValue: 'Divisi Tak Dikenal', divisionId: otherPeriodDivision.id }] },
    });
    record('pemetaan ke Divisi periode lain dalam komisariat sama', {
      status: crossPeriodMapping.status, body: crossPeriodMapping.body,
      sourcePeriod: period.label, targetPeriod: otherPeriod.label,
    });
    assert(crossPeriodMapping.status === 400 && JSON.stringify(crossPeriodMapping.body).includes('INVALID_SCOPE'),
      `pemetaan lintas Periode harus ditolak INVALID_SCOPE: ${JSON.stringify(crossPeriodMapping.body)}`);
    assert(await prisma.membershipImportMapping.count({ where: { previewId: crossId } }) === 0,
      'pemetaan lintas scope yang ditolak tidak boleh meninggalkan mapping tersimpan');

    /* --- 3. Commit kedua idempoten --------------------------------------- */
    const cleanUpload = await upload(
      [[alfa.slug, 'TB Batas Bersih', 'Anggota', divisions[0].name, 'Sistem Informasi']],
      'tb-batas-bersih.xlsx',
    );
    assert(cleanUpload.status === 200 || cleanUpload.status === 201, `unggah bersih harus 200/201, dapat ${cleanUpload.status}`);
    const cleanId = cleanUpload.body.data.previewId;

    const first = await client.post('/api/v1/membership-imports/commit', { body: { previewId: cleanId } });
    const afterFirst = await count();
    record('commit pertama', { status: first.status, body: first.body, anggota: afterFirst });
    assert(first.status === 200, `commit bersih harus 200, dapat ${first.status}: ${JSON.stringify(first.body)}`);

    const second = await client.post('/api/v1/membership-imports/commit', { body: { previewId: cleanId } });
    const afterSecond = await count();
    record('commit kedua (idempoten)', { status: second.status, body: second.body, anggota: afterSecond });
    assert(second.status === 200, `commit kedua harus 200, dapat ${second.status}`);
    assert(
      afterSecond === afterFirst,
      `commit kedua tidak boleh menggandakan anggota: ${afterFirst} → ${afterSecond}`,
    );

    log(`batas impor: tanpa commit sebagian, lintas scope ditolak, commit ulang idempoten (${afterSecond} anggota)`);
  },
};
