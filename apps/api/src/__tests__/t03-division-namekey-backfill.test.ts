import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import {
  DIVISION_NAME_PROBLEM_MESSAGES,
  planDivisionKeyBackfill,
} from '../domain/master-data';

/*
 * Backfill `Division.nameKey` (tiket #117 / T03): sifat aman yang dijanjikan
 * skrip migrasi. Skripnya sendiri TIDAK dijalankan di sini — tidak ada
 * database yang disentuh; yang diperiksa adalah rencana deterministik yang
 * dipakai skrip tersebut beserta janji "tidak otomatis" pada sumbernya.
 */

/*
 * Uji ini memeriksa SUMBER TypeScript, bukan hasil kompilasi. Saat dijalankan
 * dari `dist/__tests__`, `__dirname` mengarah ke dist sehingga `../scripts/x.ts`
 * tidak pernah ada. Paket root dicari dari lokasi berkas ini supaya jalur
 * sumbernya benar di kedua tata letak.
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
const sourcePath = (...segments: string[]) => resolve(packageRoot, 'src', ...segments);
const readSource = (relativePath: string): string => {
  const path = sourcePath(relativePath);
  assert.ok(existsSync(path), `sumber yang diperiksa harus ada: ${relativePath}`);
  return readFileSync(path, 'utf8');
};

const scriptSource = readSource(join('scripts', 'backfill_division_name_keys.ts'));

// --- Backfill tidak pernah berjalan otomatis ------------------------------
{
  // Skrip hanya boleh dijalankan manual: tidak ada pemanggilan dari modul lain.
  const callers = [
    join('scripts', 'import.ts'),
    join('scripts', 'import_membership_initial_production.ts'),
    join('scripts', 'bootstrap_initial_production.ts'),
    join('scripts', 'seed_periods.ts'),
    'index.ts',
  ];
  for (const caller of callers) {
    const source = readSource(caller);
    assert.equal(
      source.includes('backfill_division_name_keys'),
      false,
      `${caller} tidak boleh memanggil backfill secara otomatis`,
    );
  }
  // Dry-run adalah default; penulisan hanya dengan --apply.
  assert.match(scriptSource, /const apply = process\.argv\.includes\('--apply'\)/);
  assert.match(scriptSource, /if \(!apply\)/);
  assert.match(scriptSource, /DRY-RUN: tidak ada yang ditulis/);
}

// --- Backfill tidak pernah menghapus, menggabung, atau mengganti nama -----
{
  assert.equal(scriptSource.includes('division.delete'), false, 'tidak ada penghapusan');
  assert.equal(scriptSource.includes('division.deleteMany'), false);
  assert.equal(scriptSource.includes('division.update('), false, 'nama tampilan tidak pernah ditulis');
  // Satu-satunya penulisan adalah mengisi kunci pada baris yang masih NULL.
  assert.match(scriptSource, /division\.updateMany\(\{/);
  assert.match(scriptSource, /where: \{ id: item\.id, nameKey: null \}/);
  assert.match(scriptSource, /data: \{ nameKey: item\.nameKey \}/);
}

// --- Backfill berhenti nyaring saat ada bentrok ---------------------------
{
  assert.match(scriptSource, /BERHENTI: bentrok kunci nama Divisi/);
  assert.match(scriptSource, /Tidak ada satu baris pun yang ditulis/);
  assert.match(scriptSource, /process\.exitCode = 1/);
}

// --- Rencana: scope berbeda tidak pernah saling memengaruhi ---------------
{
  // Dua Komisariat memakai nama Divisi yang sama; itu sah dan tidak boleh
  // dianggap bentrok karena kunci dibandingkan per Komisariat–Periode.
  const plan = planDivisionKeyBackfill([
    { id: 'a', commissariatId: 'k-1', periodId: 'p-1', name: 'Media Komunikasi', nameKey: null },
    { id: 'b', commissariatId: 'k-2', periodId: 'p-1', name: 'Media Komunikasi', nameKey: null },
  ]);
  assert.deepEqual(plan.collisions, []);
  assert.equal(plan.toFill.length, 2, 'nama yang sama di Komisariat berbeda tetap diisi');
}

// --- Rencana: periode berbeda pada Komisariat sama juga tidak bentrok -----
{
  const plan = planDivisionKeyBackfill([
    { id: 'a', commissariatId: 'k-1', periodId: 'p-1', name: 'Pendidikan', nameKey: null },
    { id: 'b', commissariatId: 'k-1', periodId: 'p-2', name: 'Pendidikan', nameKey: null },
  ]);
  assert.deepEqual(plan.collisions, []);
  assert.equal(plan.toFill.length, 2);
}

// --- Rencana: kapitalisasi/spasi berbeda pada scope sama = bentrok --------
{
  const plan = planDivisionKeyBackfill([
    { id: 'a', commissariatId: 'k-1', periodId: 'p-1', name: 'Pendidikan', nameKey: null },
    { id: 'b', commissariatId: 'k-1', periodId: 'p-1', name: 'PENDIDIKAN', nameKey: null },
  ]);
  assert.equal(plan.collisions.length, 1);
  assert.equal(plan.collisions[0].nameKey, 'pendidikan');
  assert.deepEqual(
    plan.collisions[0].rows.map((row) => row.name),
    ['Pendidikan', 'PENDIDIKAN'],
  );
}

// --- Rencana: urutan masukan tidak mengubah hasil -------------------------
{
  const rows = [
    { id: 'c', commissariatId: 'k-1', periodId: 'p-1', name: 'Sosial', nameKey: null },
    { id: 'a', commissariatId: 'k-1', periodId: 'p-1', name: 'Media', nameKey: null },
    { id: 'b', commissariatId: 'k-1', periodId: 'p-1', name: 'Pendidikan', nameKey: null },
  ];
  const forward = planDivisionKeyBackfill(rows);
  const backward = planDivisionKeyBackfill([...rows].reverse());
  assert.deepEqual(forward.toFill, backward.toFill);
  assert.deepEqual(
    forward.toFill.map((row) => row.name),
    ['Media', 'Pendidikan', 'Sosial'],
    'urut nama lalu id: hasilnya sama di setiap eksekusi',
  );
}

// --- Rencana: pesan masalah nama tersedia untuk laporan skrip -------------
{
  assert.equal(DIVISION_NAME_PROBLEM_MESSAGES.EMPTY, 'Nama Divisi wajib diisi.');
  assert.match(DIVISION_NAME_PROBLEM_MESSAGES.TOO_LONG, /191/);
}

console.log('t03 backfill nameKey assertions passed successfully!');
