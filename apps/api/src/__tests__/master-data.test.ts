import assert from 'node:assert/strict';
import {
  describeDivisionUsage,
  describePeriodUsage,
  isPeriodReadyForImport,
  normalizeDivisionName,
  planDivisionCopy,
  validatePeriodCopy,
} from '../domain/master-data';

/*
 * Domain murni pengelolaan master data: perencanaan salin Divisi, penolakan
 * salin antar-scope, kesiapan periode, dan alasan data masih dipakai.
 */

// --- Salin Divisi: dedup nama di sumber -----------------------------------
{
  const plan = planDivisionCopy(
    ['Pendidikan', 'pendidikan', 'Ekonomi Kreatif', 'Ekonomi Kreatif', 'Media'],
    [],
  );
  assert.deepEqual(
    plan.toCreate,
    ['Pendidikan', 'Ekonomi Kreatif', 'Media'],
    'nama ganda di sumber hanya dibuat sekali, kapitalisasi pertama dipertahankan',
  );
  assert.equal(plan.toCreate.length, 3);
  assert.deepEqual(plan.skipped, ['pendidikan', 'Ekonomi Kreatif']);
}

// --- Salin Divisi: yang sudah ada vs yang perlu dibuat ---------------------
{
  const plan = planDivisionCopy(
    ['Pendidikan', 'Ekonomi Kreatif', 'Media Komunikasi'],
    ['ekonomi kreatif', 'Media Komunikasi'],
  );
  assert.deepEqual(
    plan.toCreate,
    ['Pendidikan'],
    'hanya nama yang belum ada di tujuan yang perlu dibuat',
  );
  assert.deepEqual(
    plan.skipped,
    ['Ekonomi Kreatif', 'Media Komunikasi'],
    'nama yang sudah ada dilewati tanpa ditimpa',
  );
}

// --- Salin Divisi: idempoten ----------------------------------------------
{
  const source = ['Pendidikan', 'Media'];
  const first = planDivisionCopy(source, []);
  const second = planDivisionCopy(source, first.toCreate);
  assert.deepEqual(second.toCreate, [], 'salin kedua kali tidak membuat apa pun');
  assert.deepEqual(second.skipped, source);
}

// --- Salin Divisi: nama kosong diabaikan, keluaran tidak mengarang nama ----
{
  const plan = planDivisionCopy(['  ', '\t', 'Pendidikan'], []);
  assert.deepEqual(plan.toCreate, ['Pendidikan']);
  assert.deepEqual(plan.skipped, []);
}

// --- Tolak salin ke diri sendiri ------------------------------------------
{
  assert.equal(
    validatePeriodCopy({
      targetPeriodId: 'period-a',
      sourcePeriodId: 'period-a',
      targetCommissariatId: 'com-1',
      sourceCommissariatId: 'com-1',
    }),
    'SAME_PERIOD',
  );
}

// --- Tolak salin dari periode beda komisariat -----------------------------
{
  assert.equal(
    validatePeriodCopy({
      targetPeriodId: 'period-b',
      sourcePeriodId: 'period-a',
      targetCommissariatId: 'com-2',
      sourceCommissariatId: 'com-1',
    }),
    'DIFFERENT_COMMISSARIAT',
  );
}

// --- Salin sah: periode berbeda, komisariat sama --------------------------
{
  assert.equal(
    validatePeriodCopy({
      targetPeriodId: 'period-2026',
      sourcePeriodId: 'period-2025',
      targetCommissariatId: 'com-1',
      sourceCommissariatId: 'com-1',
    }),
    null,
  );
}

// --- Kesiapan periode untuk impor -----------------------------------------
{
  assert.equal(isPeriodReadyForImport(0), false, 'tanpa Divisi belum siap impor');
  assert.equal(isPeriodReadyForImport(1), true);
  assert.equal(isPeriodReadyForImport(7), true);
}

// --- Alasan Periode masih dipakai -----------------------------------------
{
  assert.equal(
    describePeriodUsage({
      divisions: 0,
      memberships: 0,
      programs: 0,
      importPreviews: 0,
      assignments: 0,
      importAliases: 0,
    }),
    null,
    'periode tanpa pemakai boleh dihapus',
  );

  const reason = describePeriodUsage({
    divisions: 4,
    memberships: 120,
    programs: 3,
    importPreviews: 2,
    assignments: 1,
    importAliases: 5,
  });
  assert.equal(
    reason,
    '4 Divisi, 120 Awardee/Membership, 3 Program Kerja, 2 pratinjau impor, 1 penugasan akun CMS, 5 alias pemetaan impor',
  );

  assert.equal(
    describePeriodUsage({
      divisions: 1,
      memberships: 0,
      programs: 0,
      importPreviews: 0,
      assignments: 0,
      importAliases: 0,
    }),
    '1 Divisi',
  );
}

// --- Alasan Divisi masih dipakai ------------------------------------------
{
  assert.equal(
    describeDivisionUsage({
      memberships: 0,
      programs: 0,
      assignments: 0,
      importAliases: 0,
    }),
    null,
  );
  assert.equal(
    describeDivisionUsage({
      memberships: 2,
      programs: 0,
      assignments: 1,
      importAliases: 0,
    }),
    '2 Awardee/Membership, 1 penugasan akun CMS',
  );
}

// --- Normalisasi nama -----------------------------------------------------
{
  assert.equal(normalizeDivisionName('  Media Komunikasi '), 'media komunikasi');
}

console.log('All master-data assertions passed successfully!');
