import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { createHash } from 'node:crypto';
import {
  PERIOD_COPY_REJECTION_MESSAGES,
  planDivisionCopy,
  validatePeriodCopy,
} from '../domain/master-data';
import { approvalFor } from '../scripts/open_period';

/*
 * Uji penjaga untuk `apps/api/src/scripts/open_period.ts` — skrip yang membuka
 * Periode baru di SEMUA Komisariat lalu menyalin NAMA Divisi dari Periode
 * sebelumnya. Skripnya TIDAK dijalankan di sini: tidak ada database yang
 * disentuh. Yang diperiksa adalah janji-janji yang membahayakan bila berubah,
 * dan rencana deterministik yang dipakai skrip tersebut.
 */

/*
 * Seperti uji backfill T03: sumber TypeScript dibaca langsung, karena saat
 * dijalankan dari `dist/__tests__` jalur relatif `../scripts/*.ts` tidak ada.
 */
const packageRoot = (() => {
  let current = __dirname;
  for (let depth = 0; depth < 6; depth += 1) {
    if (existsSync(join(current, 'prisma', 'schema.prisma'))) return current;
    const parent = dirname(current);
    if (parent === current) break;
    current = parent;
  }
  throw new Error('paket apps/api tidak ditemukan dari ' + __dirname);
})();
const scriptPath = resolve(packageRoot, 'src', 'scripts', 'open_period.ts');
assert.ok(existsSync(scriptPath), 'skrip open_period.ts harus ada');
const source = readFileSync(scriptPath, 'utf8');

// --- Hanya database produksi awal yang boleh disentuh ---------------------
{
  assert.match(source, /const ALLOWED_DATABASES = \['genbi_jatim_initial_production'\]/);
  assert.match(source, /if \(!ALLOWED_DATABASES\.includes\(database\)\)/);
  assert.match(source, /tidak diizinkan/);
}

// --- Mode kering adalah bawaan; menulis menuntut --apply + approval -------
{
  assert.match(source, /const apply = process\.argv\.includes\('--apply'\)/);
  assert.match(source, /if \(!apply\) \{/);
  assert.match(source, /if \(process\.env\.PRODUCTION_PERIOD_APPROVAL !== approval\)/);
  assert.match(source, /PRODUCTION_PERIOD_APPROVAL tidak cocok/);
  // Penulisan tidak boleh berjalan bila rencana masih bermasalah.
  assert.match(source, /if \(problems\.length > 0\)/);
  assert.match(source, /tidak ada yang ditulis/);
  // Approval bergantung pada label tujuan, label sumber, dan database.
  assert.match(source, /open-period:\$\{label\}:\$\{fromLabel\}:\$\{database\}/);
}

// --- Label wajib disebut eksplisit, tidak ada nilai bawaan ----------------
{
  assert.match(source, /if \(!label \|\| !fromLabel\)/);
  assert.match(source, /argument\('--label'\)/);
  assert.match(source, /argument\('--from'\)/);
}

// --- Aturan salin memakai fungsi domain, bukan salinan logika -------------
{
  assert.match(source, /planDivisionCopy\(/);
  assert.match(source, /validatePeriodCopy\(/);
  assert.match(source, /parsePeriodLabel\(/);
}

// --- Hanya NAMA Divisi yang disalin; tidak ada penghapusan atau penimpaan -
{
  assert.equal(/division\.delete/.test(source), false, 'skrip tidak boleh menghapus Divisi');
  assert.equal(/division\.deleteMany/.test(source), false);
  assert.equal(/period\.delete/.test(source), false, 'skrip tidak boleh menghapus Periode');
  assert.equal(/division\.update\(/.test(source), false, 'nama Divisi yang ada tidak pernah diubah');
  assert.equal(/membership/.test(source), false, 'Membership tidak ikut tersalin');
  assert.equal(/programKerja|program_kerja/.test(source), false, 'Program Kerja tidak ikut tersalin');
  assert.match(source, /copied: 'NAMES_ONLY'/);
}

// --- Jejak audit ditulis, dan pelakunya akun nyata ------------------------
{
  assert.match(source, /action: 'PERIOD_CREATED'/);
  assert.match(source, /action: 'PERIOD_DIVISIONS_COPIED'/);
  assert.match(source, /cmsAccountId: actor\.id/);
  assert.match(source, /role: CmsRole\.ADMIN_GLOBAL/);
  assert.match(source, /Tidak ada akun ADMIN_GLOBAL aktif/);
  // Seluruh penulisan dalam satu transaksi: gagal di tengah = tidak ada sisa.
  assert.match(source, /await prisma\.\$transaction\(async \(tx\) => \{/);
}

// --- Approval: deterministik, mengikat tiga masukan -----------------------
{
  const base = approvalFor('2026/2027', '2025/2026', 'genbi_jatim_initial_production');
  assert.match(base, /^[0-9a-f]{64}$/);
  assert.equal(base, approvalFor('2026/2027', '2025/2026', 'genbi_jatim_initial_production'));
  assert.notEqual(base, approvalFor('2027/2028', '2025/2026', 'genbi_jatim_initial_production'));
  assert.notEqual(base, approvalFor('2026/2027', '2024/2025', 'genbi_jatim_initial_production'));
  assert.notEqual(base, approvalFor('2026/2027', '2025/2026', 'genbi_jatim'));
  assert.equal(
    base,
    createHash('sha256')
      .update('open-period:2026/2027:2025/2026:genbi_jatim_initial_production')
      .digest('hex'),
  );
}

// --- Rencana salin: idempoten dan tidak mengarang nama --------------------
{
  const first = planDivisionCopy(['Media Komunikasi', 'Pendidikan'], []);
  assert.deepEqual(first.toCreate, ['Media Komunikasi', 'Pendidikan']);
  // Dijalankan lagi di atas hasilnya sendiri: tidak ada yang dibuat ulang.
  const second = planDivisionCopy(['Media Komunikasi', 'Pendidikan'], first.toCreate);
  assert.deepEqual(second.toCreate, []);
  assert.deepEqual(second.skipped, ['Media Komunikasi', 'Pendidikan']);
}

// --- Rencana salin: nama kembar pada Periode tujuan dilewati --------------
{
  const plan = planDivisionCopy(['media komunikasi', 'Pendidikan'], ['Media Komunikasi']);
  assert.deepEqual(plan.toCreate, ['Pendidikan'], 'hanya nama yang benar-benar baru');
  assert.deepEqual(plan.skipped, ['media komunikasi']);
  assert.equal(plan.ignoredInvalid, 0);
}

// --- Rencana salin: nama yang tidak valid dihitung, bukan ditulis apa adanya
{
  const plan = planDivisionCopy(['   ', 'x'.repeat(192), 'Sosial'], []);
  assert.deepEqual(plan.toCreate, ['Sosial']);
  assert.equal(plan.ignoredInvalid, 2);
}

// --- Salin hanya sah di dalam Komisariat yang sama ------------------------
{
  assert.equal(
    validatePeriodCopy({
      targetPeriodId: 'p-2',
      sourcePeriodId: 'p-1',
      targetCommissariatId: 'k-1',
      sourceCommissariatId: 'k-1',
    }),
    null,
  );
  assert.equal(
    validatePeriodCopy({
      targetPeriodId: 'p-1',
      sourcePeriodId: 'p-1',
      targetCommissariatId: 'k-1',
      sourceCommissariatId: 'k-1',
    }),
    'SAME_PERIOD',
  );
  assert.equal(
    validatePeriodCopy({
      targetPeriodId: 'p-2',
      sourcePeriodId: 'p-1',
      targetCommissariatId: 'k-1',
      sourceCommissariatId: 'k-2',
    }),
    'DIFFERENT_COMMISSARIAT',
  );
  assert.match(PERIOD_COPY_REJECTION_MESSAGES.SAME_PERIOD, /periode lain/);
}

console.log('open-period: seluruh pemeriksaan lulus');
