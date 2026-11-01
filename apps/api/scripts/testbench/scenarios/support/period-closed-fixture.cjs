'use strict';

/**
 * Fixture terisolasi skenario 11 — batas Periode tertutup (#140).
 *
 * Berkas ini BUKAN skenario: ia hidup di subdirektori `support/` supaya runner
 * (`readdirSync` non-rekursif) tidak menjalankannya sebagai skenario.
 *
 * ISOLASI. Seluruh baris yang disediakan di sini milik SATU Komisariat sintetis
 * (`tb-batas-periode`) beserta Periode dan Divisi-nya sendiri. Skenario TIDAK
 * memakai — dan TIDAK memindahkan — fixture bersama seperti `tb-alfa`,
 * `tb-su-alfa`, atau Divisi skenario lain. Itulah sebabnya prefix di sini
 * `tb-t11-` / `TB T11`, bukan prefix umum.
 *
 * Pembersihan hanya menyentuh Periode milik Komisariat ini, sehingga run ulang
 * aman pada klon bersama tanpa menghapus pekerjaan pekerja lain.
 */

const bcrypt = require('bcrypt');
const { FIXTURE_PASSWORD } = require('../../clone.cjs');

const COMMISSARIAT_SLUG = 'tb-batas-periode';
const COMMISSARIAT_NAME = 'TB Komisariat Batas Periode';
const PERIOD_OPEN_LABEL = 'TB-T11 TERBUKA';
const PERIOD_CLOSED_LABEL = 'TB-T11 TERTUTUP';

const DIVISION_NAMES = [
  'TB T11 Divisi 1',
  'TB T11 Divisi 2',
  'TB T11 Divisi 3',
  'TB T11 Divisi 4',
  'TB T11 Divisi 5',
  'TB T11 Divisi 6',
];

const SU_OPEN = { username: 'tb-t11-su-open', name: 'TB T11 Sekretaris Umum Terbuka' };
const SU_CLOSED = { username: 'tb-t11-su-closed', name: 'TB T11 Sekretaris Umum Tertutup' };

const nameKeyOf = (value) => value.trim().toLowerCase().replace(/\s+/g, ' ');

async function ensureCommissariat(prisma) {
  const existing = await prisma.commissariat.findUnique({
    where: { slug: COMMISSARIAT_SLUG },
  });
  if (existing) return existing;
  return prisma.commissariat.create({
    data: {
      slug: COMMISSARIAT_SLUG,
      name: COMMISSARIAT_NAME,
      university: 'Universitas Testbench Batas Periode',
      logo: '/assets/logos/genbi.svg',
      description: 'Fixture testbench skenario 11 — aman untuk dihapus.',
    },
  });
}

/**
 * Periode skenario selalu distandarkan ke lifecycle yang diminta, supaya run
 * ulang tidak mewarisi keadaan akhir run sebelumnya (mis. Periode TERBUKA yang
 * sengaja ditutup di langkah terakhir uji commit usang).
 */
async function ensurePeriod(prisma, { commissariatId, label, lifecycleStatus }) {
  const existing = await prisma.period.findFirst({
    where: { commissariatId, label },
  });
  const period =
    existing ??
    (await prisma.period.create({ data: { label, commissariatId } }));

  if (period.lifecycleStatus !== lifecycleStatus) {
    return prisma.period.update({
      where: { id: period.id },
      data:
        lifecycleStatus === 'CLOSED'
          ? {
              lifecycleStatus: 'CLOSED',
              closedAt: new Date(),
              closureReason:
                'Fixture skenario 11: Periode ditutup untuk menguji penolakan tulis HTTP.',
            }
          : {
              lifecycleStatus: 'OPEN',
              closedAt: null,
              closedByAccountId: null,
              closureReason: null,
            },
    });
  }
  return period;
}

async function ensureDivisions(prisma, { commissariatId, periodId }) {
  const divisions = [];
  for (const name of DIVISION_NAMES) {
    const existing = await prisma.division.findFirst({
      where: { commissariatId, periodId, name },
    });
    divisions.push(
      existing ??
        (await prisma.division.create({
          data: { name, nameKey: nameKeyOf(name), commissariatId, periodId },
        })),
    );
  }
  return divisions;
}

/**
 * Akun Sekretaris umum fixture pada SATU scope Komisariat–Periode.
 *
 * Idempoten pada AKUN (bukan pada label penugasan): baris penugasan dicari
 * lewat `cmsAccountId`, lalu distandarkan. Pola ini sama dengan
 * `accounts-fixture.cjs` dan mencegah pelanggaran unique `activeScopeKey` saat
 * label penugasan run sebelumnya berbeda.
 */
async function ensureSuAccount(prisma, { username, name, commissariatId, periodId }) {
  const passwordHash = await bcrypt.hash(FIXTURE_PASSWORD, 10);
  const user = await prisma.user.upsert({
    where: { username },
    update: { password: passwordHash, name },
    create: { username, password: passwordHash, name, role: 'ADMIN' },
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
          status: 'ACTIVE',
          mustChangePassword: false,
        },
      });

  const activeScopeKey = `SU:${commissariatId}:${periodId}`;
  const activeAccountKey = `TB-T11-${account.id}`;
  const ownRows = await prisma.cmsAssignment.findMany({
    where: { cmsAccountId: account.id },
    orderBy: [{ active: 'desc' }, { createdAt: 'asc' }],
    select: { id: true },
  });
  const [target, ...stale] = ownRows;
  if (stale.length > 0) {
    await prisma.cmsAssignment.updateMany({
      where: { id: { in: stale.map((row) => row.id) } },
      data: { active: false, activeAccountKey: null, activeScopeKey: null },
    });
  }
  if (target) {
    await prisma.cmsAssignment.update({
      where: { id: target.id },
      data: {
        commissariatId,
        periodId,
        divisionId: null,
        active: true,
        activeAccountKey,
        activeScopeKey,
      },
    });
  } else {
    await prisma.cmsAssignment.create({
      data: {
        cmsAccountId: account.id,
        commissariatId,
        periodId,
        divisionId: null,
        active: true,
        activeAccountKey,
        activeScopeKey,
      },
    });
  }
  return account;
}

/**
 * Hapus HANYA konten milik Periode skenario, dengan urutan yang menghormati FK
 * `Restrict` (`MembershipImportPreview.cmsAccountId`, `AccountRequest`).
 * Akun, Divisi, dan Periode tidak dihapus supaya fixture tetap idempoten.
 *
 * Akun HASIL PERSETUJUAN pengajuan pada Periode skenario ikut dibersihkan:
 * usernamenya diturunkan deterministik dari slug Komisariat–Divisi–Periode,
 * sehingga sisa run sebelumnya akan membuat persetujuan berikutnya gagal 409
 * `ACCOUNT_ALREADY_ACTIVE`. Akun fixture (`suOpen`/`suClosed`) TIDAK pernah
 * dihapus — keduanya bisa sudah memiliki pratinjau impor (FK `Restrict`).
 */
async function resetScenarioContent(prisma, { periodIds, accountIds }) {
  const requests = await prisma.accountRequest.findMany({
    where: { periodId: { in: periodIds } },
    select: { resultingAccountId: true },
  });
  /*
   * Akun provisioning juga ditemukan lewat PENUGASAN-nya pada Periode
   * skenario. Baris pengajuan yang menghasilkannya sudah dihapus run
   * sebelumnya (justru oleh pembersihan ini), sehingga tautan
   * `resultingAccountId` tidak dapat diandalkan sendirian. Penugasan inilah
   * jejak yang bertahan, dan scope-nya unik milik periode privat ini.
   */
  const scopedAssignments = await prisma.cmsAssignment.findMany({
    where: {
      periodId: { in: periodIds },
      cmsAccountId: { notIn: accountIds },
    },
    select: { cmsAccountId: true },
  });
  const provisionedAccountIds = [
    ...new Set([
      ...requests.map((row) => row.resultingAccountId).filter(Boolean),
      ...scopedAssignments.map((row) => row.cmsAccountId),
    ]),
  ].filter((id) => !accountIds.includes(id));

  await prisma.accountRequest.deleteMany({ where: { periodId: { in: periodIds } } });
  if (accountIds.length > 0) {
    await prisma.news.deleteMany({ where: { authorAccountId: { in: accountIds } } });
  }
  await prisma.membershipImportPreview.deleteMany({
    where: { periodId: { in: periodIds } },
  });
  await prisma.programKerja.deleteMany({ where: { periodId: { in: periodIds } } });
  await prisma.membership.deleteMany({ where: { periodId: { in: periodIds } } });

  if (provisionedAccountIds.length > 0) {
    const provisionedUsers = await prisma.cmsAccount.findMany({
      where: { id: { in: provisionedAccountIds } },
      select: { userId: true },
    });
    await prisma.credentialDelivery.deleteMany({
      where: {
        OR: [
          { targetAccountId: { in: provisionedAccountIds } },
          { recipientAccountId: { in: provisionedAccountIds } },
          { createdByAccountId: { in: provisionedAccountIds } },
        ],
      },
    });
    await prisma.news.updateMany({
      where: { authorAccountId: { in: provisionedAccountIds } },
      data: { authorAccountId: null },
    });
    await prisma.programKerja.updateMany({
      where: { authorAccountId: { in: provisionedAccountIds } },
      data: { authorAccountId: null },
    });
    await prisma.cmsSession.deleteMany({ where: { cmsAccountId: { in: provisionedAccountIds } } });
    await prisma.accountOperation.deleteMany({ where: { actorAccountId: { in: provisionedAccountIds } } });
    await prisma.cmsAssignment.deleteMany({ where: { cmsAccountId: { in: provisionedAccountIds } } });
    await prisma.auditEvent.deleteMany({ where: { cmsAccountId: { in: provisionedAccountIds } } });
    await prisma.cmsAccount.deleteMany({ where: { id: { in: provisionedAccountIds } } });
    const userIds = provisionedUsers.map((row) => row.userId);
    if (userIds.length > 0) await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  }
}

/** Program Kerja fixture langsung di DB; seam yang diuji tetap lewat HTTP. */
async function createProgramFixture(prisma, input) {
  return prisma.programKerja.create({
    data: {
      programKe: 1,
      namaProker: input.title,
      divisi: input.divisi,
      deskripsiProker: input.description ?? '',
      formatPelaksanaan: input.format ?? 'Offline',
      status: 'PLANNED',
      executionStatus: 'PLANNED',
      publicationStatus: input.publicationStatus ?? 'DRAFT',
      scheduleMode: 'TEXT',
      dateLabel: input.dateLabel ?? 'Setiap hari Senin',
      kpiTukTarget: input.kpiTukTarget ?? null,
      objectives: [],
      commissariatId: input.commissariatId,
      periodId: input.periodId,
      divisionId: input.divisionId,
      authorAccountId: input.authorAccountId ?? null,
    },
  });
}

module.exports = {
  COMMISSARIAT_SLUG,
  COMMISSARIAT_NAME,
  PERIOD_OPEN_LABEL,
  PERIOD_CLOSED_LABEL,
  DIVISION_NAMES,
  SU_OPEN,
  SU_CLOSED,
  FIXTURE_PASSWORD,
  ensureCommissariat,
  ensurePeriod,
  ensureDivisions,
  ensureSuAccount,
  resetScenarioContent,
  createProgramFixture,
};
