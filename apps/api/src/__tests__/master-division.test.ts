import assert from 'node:assert/strict';
import {
  DIVISION_NAME_MAX_LENGTH,
  DIVISION_RELOCATION_MESSAGE,
  DIVISION_STALE_WRITE_MESSAGE,
  describeDivisionUsage,
  effectiveDivisionNameKey,
  findDivisionNameConflict,
  inspectDivisionName,
  normalizeDivisionDisplayName,
  planDivisionKeyBackfill,
  planDivisionCopy,
  summarizeAccountReadiness,
} from '../domain/master-data';

/*
 * Domain murni identitas Divisi (tiket #117 / T03).
 *
 * Semua pemeriksaan di sini bebas I/O: aturan nama, deteksi duplikat, dan
 * rencana backfill `nameKey`. Bukti runtime (unique index MySQL, transaksi
 * pemegang row lock) TIDAK diklaim oleh berkas ini.
 */

// --- Nama tampilan: spasi dirapikan, kapitalisasi dipertahankan -----------
{
  assert.equal(normalizeDivisionDisplayName('  Media   Komunikasi '), 'Media Komunikasi');
  assert.equal(normalizeDivisionDisplayName('Media\tKomunikasi'), 'Media Komunikasi');
  assert.equal(normalizeDivisionDisplayName('Media\n\nKomunikasi'), 'Media Komunikasi');
  // Nama resmi setempat tidak boleh diubah hanya karena beda kapitalisasi.
  assert.equal(normalizeDivisionDisplayName('MEDKOM'), 'MEDKOM');
}

// --- Kunci perbandingan: case-insensitive, dalam satu scope --------------
{
  const a = inspectDivisionName('  Media   Komunikasi ');
  const b = inspectDivisionName('media komunikasi');
  assert.equal(a.problem, null);
  assert.equal(a.name, 'Media Komunikasi', 'nama tampilan memakai bentuk asli pemiliknya');
  assert.equal(a.nameKey, 'media komunikasi');
  assert.equal(b.nameKey, a.nameKey, 'nama yang hanya beda case/spasi memakai kunci yang sama');
}

// --- Validasi nama --------------------------------------------------------
{
  assert.equal(inspectDivisionName('   ').problem, 'EMPTY');
  assert.equal(inspectDivisionName('').problem, 'EMPTY');
  assert.equal(inspectDivisionName('a'.repeat(DIVISION_NAME_MAX_LENGTH)).problem, null);
  assert.equal(inspectDivisionName('a'.repeat(DIVISION_NAME_MAX_LENGTH + 1)).problem, 'TOO_LONG');
  assert.equal(inspectDivisionName('Media\u0000Komunikasi').problem, 'INVALID_CHARACTERS');
}

// --- Duplikat: nama tampilan berbeda pada kunci sama ditolak -------------
{
  const candidates = [
    { id: 'div-1', name: 'Media Komunikasi', nameKey: 'media komunikasi' },
    { id: 'div-2', name: 'Pendidikan', nameKey: 'pendidikan' },
  ];
  const conflict = findDivisionNameConflict({
    name: 'MEDKOM',
    nameKey: 'media komunikasi',
    candidates,
  });
  assert.equal(conflict?.kind, 'MISMATCH');
  assert.equal(conflict?.kind === 'MISMATCH' ? conflict.matched.id : null, 'div-1');
}

// --- Duplikat: baris warisan tanpa kunci yang namanya sama ---------------
{
  // Backfill belum dijalankan: baris lama masih `nameKey = null`. Request yang
  // sama persis dikenali sebagai LEGACY_KEY supaya perbaikan kunci tidak
  // diblokir validasi aplikasi; unique index tetap penjaga terakhir.
  const conflict = findDivisionNameConflict({
    name: 'Media Komunikasi',
    nameKey: 'media komunikasi',
    candidates: [{ id: 'div-1', name: 'Media   Komunikasi', nameKey: null }],
  });
  assert.equal(conflict?.kind, 'LEGACY_KEY');
}

// --- Duplikat: baris yang sudah berkunci dan namanya sama -----------------
{
  const conflict = findDivisionNameConflict({
    name: 'Media Komunikasi',
    nameKey: 'media komunikasi',
    candidates: [{ id: 'div-1', name: 'Media Komunikasi', nameKey: 'media komunikasi' }],
  });
  assert.equal(
    conflict?.kind,
    'MISMATCH',
    'baris yang sudah berkunci tidak dianggap warisan: permintaan ditolak',
  );
}

// --- Rename tidak dianggap bentrok dengan dirinya sendiri ----------------
{
  const candidates = [{ id: 'div-1', name: 'Media Komunikasi', nameKey: 'media komunikasi' }];
  assert.equal(
    findDivisionNameConflict({
      name: 'Media Komunikasi',
      nameKey: 'media komunikasi',
      candidates,
      ignoreId: 'div-1',
    }),
    null,
    'rename Divisi yang sama ke nama yang sama bukan duplikat',
  );
  assert.equal(
    findDivisionNameConflict({
      name: 'Media Komunikasi',
      nameKey: 'media komunikasi',
      candidates,
    })?.kind,
    'MISMATCH',
    'create dengan nama yang sudah ada tetap ditolak',
  );
}

// --- Nama yang benar-benar berbeda tidak dianggap duplikat ---------------
{
  assert.equal(
    findDivisionNameConflict({
      name: 'Media',
      nameKey: 'media',
      candidates: [{ id: 'div-1', name: 'Media Komunikasi', nameKey: 'media komunikasi' }],
    }),
    null,
  );
}

// --- Kunci efektif menutup baris warisan ---------------------------------
{
  assert.equal(
    effectiveDivisionNameKey({ name: '  Media  Komunikasi ', nameKey: null }),
    'media komunikasi',
  );
  assert.equal(
    effectiveDivisionNameKey({ name: 'Diabaikan', nameKey: 'media komunikasi' }),
    'media komunikasi',
    'kunci tersimpan menang atas turunan',
  );
}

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
  assert.deepEqual(plan.toCreate, ['Pendidikan']);
  assert.deepEqual(plan.skipped, ['Ekonomi Kreatif', 'Media Komunikasi']);
}

// --- Salin Divisi: idempoten + kunci selalu disertakan --------------------
{
  const first = planDivisionCopy(['Pendidikan', '  Media   Sosial '], []);
  assert.deepEqual(first.create, [
    { name: 'Pendidikan', nameKey: 'pendidikan' },
    { name: 'Media Sosial', nameKey: 'media sosial' },
  ], 'setiap nama baru membawa kunci normalisasinya');
  const second = planDivisionCopy(['Pendidikan', 'Media Sosial'], first.toCreate);
  assert.deepEqual(second.toCreate, []);
  assert.deepEqual(second.skipped, ['Pendidikan', 'Media Sosial']);
}

// --- Salin Divisi: nama invalid dilewati, bukan ditulis apa adanya --------
{
  const plan = planDivisionCopy(['  ', '\t', 'Pendidikan', 'x'.repeat(200)], []);
  assert.deepEqual(plan.toCreate, ['Pendidikan']);
  // Tiga baris sumber invalid: dua kosong (spasi dan tab) plus satu terlalu
  // panjang. Hitungan mengikuti jumlah BARIS yang dilewati, bukan jumlah jenis
  // masalah, supaya operator tahu berapa baris yang tidak disalin.
  assert.equal(plan.ignoredInvalid, 3, 'nama kosong dan kepanjangan tidak pernah dibuat');
}

// --- Pemakaian Divisi: ringkasan menyebut setiap pemakai -----------------
{
  assert.equal(
    describeDivisionUsage({
      memberships: 0,
      programs: 0,
      assignments: 0,
      importAliases: 0,
      importRows: 0,
      membershipChanges: 0,
    }),
    null,
  );
  assert.equal(
    describeDivisionUsage({
      memberships: 2,
      programs: 1,
      assignments: 1,
      importAliases: 3,
      importRows: 4,
      membershipChanges: 5,
    }),
    '2 Awardee/Membership, 1 Program Kerja, 1 penugasan akun CMS, 3 alias pemetaan impor, 4 baris pratinjau impor, 5 histori keputusan Awardee',
    'pratinjau impor dan histori keputusan ikut dihitung agar pemetaan tidak menggantung',
  );
  // Pemanggil lama yang belum mengirim kolom baru tetap berperilaku sama.
  assert.equal(
    describeDivisionUsage({ memberships: 2, programs: 0, assignments: 1, importAliases: 0 }),
    '2 Awardee/Membership, 1 penugasan akun CMS',
  );
}

// --- Kesiapan akun: gagal baca bukan nol ---------------------------------
{
  const divisions = [
    { id: 'div-1', name: 'Media Komunikasi' },
    { id: 'div-2', name: 'Pendidikan' },
  ];
  const ok = summarizeAccountReadiness(
    divisions,
    [
      { divisionId: 'div-1', activeAccounts: 1, pendingRequests: 0, unavailable: false },
      { divisionId: 'div-2', activeAccounts: 0, pendingRequests: 0, unavailable: false },
    ],
    { periodAccountCount: 1, pendingRequests: 0 },
  );
  assert.equal(ok.count, 1);
  assert.equal(ok.unavailable, false);
  assert.deepEqual(ok.divisionsWithoutAccount, ['Pendidikan']);

  const failed = summarizeAccountReadiness(divisions, null, {
    periodAccountCount: null,
    pendingRequests: null,
  });
  assert.equal(failed.count, null, 'pembacaan gagal bukan angka nol');
  assert.equal(failed.unavailable, true);
  assert.deepEqual(failed.divisionsWithoutAccount, []);
}

// --- Backfill: rencana deterministik --------------------------------------
{
  const rows = [
    { id: 'd-2', commissariatId: 'k-1', periodId: 'p-1', name: 'Pendidikan', nameKey: null },
    { id: 'd-1', commissariatId: 'k-1', periodId: 'p-1', name: '  Media   Komunikasi ', nameKey: null },
    { id: 'd-3', commissariatId: 'k-1', periodId: 'p-1', name: 'Sosial', nameKey: 'sosial' },
  ];
  const plan = planDivisionKeyBackfill(rows);
  assert.deepEqual(plan.collisions, []);
  assert.deepEqual(plan.invalid, []);
  assert.equal(plan.unchanged, 1);
  assert.deepEqual(
    plan.toFill.map((row) => `${row.id}:${row.nameKey}`),
    ['d-1:media komunikasi', 'd-2:pendidikan'],
    'urut nama tampilan lalu id, nama tampilan tidak diubah',
  );
  // Deterministik: urutan masukan yang berbeda menghasilkan rencana yang sama.
  const reordered = planDivisionKeyBackfill([...rows].reverse());
  assert.deepEqual(reordered.toFill, plan.toFill);
  // Idempoten: menjalankan ulang setelah terisi tidak mengubah apa pun.
  const after = planDivisionKeyBackfill(
    rows.map((row) => ({ ...row, nameKey: row.nameKey ?? inspectDivisionName(row.name).nameKey })),
  );
  assert.deepEqual(after.toFill, []);
  assert.equal(after.unchanged, 3);
}

// --- Backfill: dua nama berbeda pada kunci sama berhenti ------------------
{
  const plan = planDivisionKeyBackfill([
    { id: 'd-1', commissariatId: 'k-1', periodId: 'p-1', name: 'Media Komunikasi', nameKey: null },
    { id: 'd-2', commissariatId: 'k-1', periodId: 'p-1', name: 'media  komunikasi', nameKey: null },
  ]);
  assert.equal(plan.collisions.length, 1);
  assert.equal(plan.collisions[0].nameKey, 'media komunikasi');
  assert.deepEqual(
    plan.collisions[0].rows.map((row) => row.id),
    ['d-1', 'd-2'],
    'kedua baris dilaporkan; tidak ada pemenang diam-diam',
  );
}

// --- Backfill: kunci terisi yang menyalahi namanya sendiri ----------------
{
  const plan = planDivisionKeyBackfill([
    {
      id: 'd-1',
      commissariatId: 'k-1',
      periodId: 'p-1',
      name: 'Media Komunikasi',
      nameKey: 'media',
    },
  ]);
  assert.equal(plan.collisions.length, 1);
  assert.equal(plan.collisions[0].rows[0].reason, 'STALE_KEY');
  assert.deepEqual(plan.toFill, [], 'kunci yang menyalahi nama tidak ditimpa');
}

// --- Backfill: nama kosong dilaporkan, tidak ditulis ----------------------
{
  const plan = planDivisionKeyBackfill([
    { id: 'd-1', commissariatId: 'k-1', periodId: 'p-1', name: '   ', nameKey: null },
  ]);
  assert.deepEqual(plan.toFill, []);
  assert.equal(plan.invalid.length, 1);
  assert.equal(plan.invalid[0].problem, 'EMPTY');
}

// --- Pesan error memuat informasi yang dapat ditindaklanjuti -------------
{
  assert.match(DIVISION_RELOCATION_MESSAGE, /tidak dapat dipindahkan/);
  assert.match(DIVISION_STALE_WRITE_MESSAGE, /Muat ulang/);
}

console.log('All master-division domain assertions passed successfully!');
