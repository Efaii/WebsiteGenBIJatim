"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const strict_1 = __importDefault(require("node:assert/strict"));
const master_data_1 = require("../domain/master-data");
/*
 * Domain murni identitas Divisi (tiket #117 / T03).
 *
 * Semua pemeriksaan di sini bebas I/O: aturan nama, deteksi duplikat, dan
 * rencana backfill `nameKey`. Bukti runtime (unique index MySQL, transaksi
 * pemegang row lock) TIDAK diklaim oleh berkas ini.
 */
// --- Nama tampilan: spasi dirapikan, kapitalisasi dipertahankan -----------
{
    strict_1.default.equal((0, master_data_1.normalizeDivisionDisplayName)('  Media   Komunikasi '), 'Media Komunikasi');
    strict_1.default.equal((0, master_data_1.normalizeDivisionDisplayName)('Media\tKomunikasi'), 'Media Komunikasi');
    strict_1.default.equal((0, master_data_1.normalizeDivisionDisplayName)('Media\n\nKomunikasi'), 'Media Komunikasi');
    // Nama resmi setempat tidak boleh diubah hanya karena beda kapitalisasi.
    strict_1.default.equal((0, master_data_1.normalizeDivisionDisplayName)('MEDKOM'), 'MEDKOM');
}
// --- Kunci perbandingan: case-insensitive, dalam satu scope --------------
{
    const a = (0, master_data_1.inspectDivisionName)('  Media   Komunikasi ');
    const b = (0, master_data_1.inspectDivisionName)('media komunikasi');
    strict_1.default.equal(a.problem, null);
    strict_1.default.equal(a.name, 'Media Komunikasi', 'nama tampilan memakai bentuk asli pemiliknya');
    strict_1.default.equal(a.nameKey, 'media komunikasi');
    strict_1.default.equal(b.nameKey, a.nameKey, 'nama yang hanya beda case/spasi memakai kunci yang sama');
}
// --- Validasi nama --------------------------------------------------------
{
    strict_1.default.equal((0, master_data_1.inspectDivisionName)('   ').problem, 'EMPTY');
    strict_1.default.equal((0, master_data_1.inspectDivisionName)('').problem, 'EMPTY');
    strict_1.default.equal((0, master_data_1.inspectDivisionName)('a'.repeat(master_data_1.DIVISION_NAME_MAX_LENGTH)).problem, null);
    strict_1.default.equal((0, master_data_1.inspectDivisionName)('a'.repeat(master_data_1.DIVISION_NAME_MAX_LENGTH + 1)).problem, 'TOO_LONG');
    strict_1.default.equal((0, master_data_1.inspectDivisionName)('Media\u0000Komunikasi').problem, 'INVALID_CHARACTERS');
}
// --- Duplikat: nama tampilan berbeda pada kunci sama ditolak -------------
{
    const candidates = [
        { id: 'div-1', name: 'Media Komunikasi', nameKey: 'media komunikasi' },
        { id: 'div-2', name: 'Pendidikan', nameKey: 'pendidikan' },
    ];
    const conflict = (0, master_data_1.findDivisionNameConflict)({
        name: 'MEDKOM',
        nameKey: 'media komunikasi',
        candidates,
    });
    strict_1.default.equal(conflict?.kind, 'MISMATCH');
    strict_1.default.equal(conflict?.kind === 'MISMATCH' ? conflict.matched.id : null, 'div-1');
}
// --- Duplikat: baris warisan tanpa kunci yang namanya sama ---------------
{
    // Backfill belum dijalankan: baris lama masih `nameKey = null`. Request yang
    // sama persis dikenali sebagai LEGACY_KEY supaya perbaikan kunci tidak
    // diblokir validasi aplikasi; unique index tetap penjaga terakhir.
    const conflict = (0, master_data_1.findDivisionNameConflict)({
        name: 'Media Komunikasi',
        nameKey: 'media komunikasi',
        candidates: [{ id: 'div-1', name: 'Media   Komunikasi', nameKey: null }],
    });
    strict_1.default.equal(conflict?.kind, 'LEGACY_KEY');
}
// --- Duplikat: baris yang sudah berkunci dan namanya sama -----------------
{
    const conflict = (0, master_data_1.findDivisionNameConflict)({
        name: 'Media Komunikasi',
        nameKey: 'media komunikasi',
        candidates: [{ id: 'div-1', name: 'Media Komunikasi', nameKey: 'media komunikasi' }],
    });
    strict_1.default.equal(conflict?.kind, 'MISMATCH', 'baris yang sudah berkunci tidak dianggap warisan: permintaan ditolak');
}
// --- Rename tidak dianggap bentrok dengan dirinya sendiri ----------------
{
    const candidates = [{ id: 'div-1', name: 'Media Komunikasi', nameKey: 'media komunikasi' }];
    strict_1.default.equal((0, master_data_1.findDivisionNameConflict)({
        name: 'Media Komunikasi',
        nameKey: 'media komunikasi',
        candidates,
        ignoreId: 'div-1',
    }), null, 'rename Divisi yang sama ke nama yang sama bukan duplikat');
    strict_1.default.equal((0, master_data_1.findDivisionNameConflict)({
        name: 'Media Komunikasi',
        nameKey: 'media komunikasi',
        candidates,
    })?.kind, 'MISMATCH', 'create dengan nama yang sudah ada tetap ditolak');
}
// --- Nama yang benar-benar berbeda tidak dianggap duplikat ---------------
{
    strict_1.default.equal((0, master_data_1.findDivisionNameConflict)({
        name: 'Media',
        nameKey: 'media',
        candidates: [{ id: 'div-1', name: 'Media Komunikasi', nameKey: 'media komunikasi' }],
    }), null);
}
// --- Kunci efektif menutup baris warisan ---------------------------------
{
    strict_1.default.equal((0, master_data_1.effectiveDivisionNameKey)({ name: '  Media  Komunikasi ', nameKey: null }), 'media komunikasi');
    strict_1.default.equal((0, master_data_1.effectiveDivisionNameKey)({ name: 'Diabaikan', nameKey: 'media komunikasi' }), 'media komunikasi', 'kunci tersimpan menang atas turunan');
}
// --- Salin Divisi: dedup nama di sumber -----------------------------------
{
    const plan = (0, master_data_1.planDivisionCopy)(['Pendidikan', 'pendidikan', 'Ekonomi Kreatif', 'Ekonomi Kreatif', 'Media'], []);
    strict_1.default.deepEqual(plan.toCreate, ['Pendidikan', 'Ekonomi Kreatif', 'Media'], 'nama ganda di sumber hanya dibuat sekali, kapitalisasi pertama dipertahankan');
    strict_1.default.equal(plan.toCreate.length, 3);
    strict_1.default.deepEqual(plan.skipped, ['pendidikan', 'Ekonomi Kreatif']);
}
// --- Salin Divisi: yang sudah ada vs yang perlu dibuat ---------------------
{
    const plan = (0, master_data_1.planDivisionCopy)(['Pendidikan', 'Ekonomi Kreatif', 'Media Komunikasi'], ['ekonomi kreatif', 'Media Komunikasi']);
    strict_1.default.deepEqual(plan.toCreate, ['Pendidikan']);
    strict_1.default.deepEqual(plan.skipped, ['Ekonomi Kreatif', 'Media Komunikasi']);
}
// --- Salin Divisi: idempoten + kunci selalu disertakan --------------------
{
    const first = (0, master_data_1.planDivisionCopy)(['Pendidikan', '  Media   Sosial '], []);
    strict_1.default.deepEqual(first.create, [
        { name: 'Pendidikan', nameKey: 'pendidikan' },
        { name: 'Media Sosial', nameKey: 'media sosial' },
    ], 'setiap nama baru membawa kunci normalisasinya');
    const second = (0, master_data_1.planDivisionCopy)(['Pendidikan', 'Media Sosial'], first.toCreate);
    strict_1.default.deepEqual(second.toCreate, []);
    strict_1.default.deepEqual(second.skipped, ['Pendidikan', 'Media Sosial']);
}
// --- Salin Divisi: nama invalid dilewati, bukan ditulis apa adanya --------
{
    const plan = (0, master_data_1.planDivisionCopy)(['  ', '\t', 'Pendidikan', 'x'.repeat(200)], []);
    strict_1.default.deepEqual(plan.toCreate, ['Pendidikan']);
    // Tiga baris sumber invalid: dua kosong (spasi dan tab) plus satu terlalu
    // panjang. Hitungan mengikuti jumlah BARIS yang dilewati, bukan jumlah jenis
    // masalah, supaya operator tahu berapa baris yang tidak disalin.
    strict_1.default.equal(plan.ignoredInvalid, 3, 'nama kosong dan kepanjangan tidak pernah dibuat');
}
// --- Pemakaian Divisi: ringkasan menyebut setiap pemakai -----------------
{
    strict_1.default.equal((0, master_data_1.describeDivisionUsage)({
        memberships: 0,
        programs: 0,
        assignments: 0,
        importAliases: 0,
        importRows: 0,
        membershipChanges: 0,
    }), null);
    strict_1.default.equal((0, master_data_1.describeDivisionUsage)({
        memberships: 2,
        programs: 1,
        assignments: 1,
        importAliases: 3,
        importRows: 4,
        membershipChanges: 5,
    }), '2 Awardee/Membership, 1 Program Kerja, 1 penugasan akun CMS, 3 alias pemetaan impor, 4 baris pratinjau impor, 5 histori keputusan Awardee', 'pratinjau impor dan histori keputusan ikut dihitung agar pemetaan tidak menggantung');
    // Pemanggil lama yang belum mengirim kolom baru tetap berperilaku sama.
    strict_1.default.equal((0, master_data_1.describeDivisionUsage)({ memberships: 2, programs: 0, assignments: 1, importAliases: 0 }), '2 Awardee/Membership, 1 penugasan akun CMS');
}
// --- Kesiapan akun: gagal baca bukan nol ---------------------------------
{
    const divisions = [
        { id: 'div-1', name: 'Media Komunikasi' },
        { id: 'div-2', name: 'Pendidikan' },
    ];
    const ok = (0, master_data_1.summarizeAccountReadiness)(divisions, [
        { divisionId: 'div-1', activeAccounts: 1, pendingRequests: 0, unavailable: false },
        { divisionId: 'div-2', activeAccounts: 0, pendingRequests: 0, unavailable: false },
    ], { periodAccountCount: 1, pendingRequests: 0 });
    strict_1.default.equal(ok.count, 1);
    strict_1.default.equal(ok.unavailable, false);
    strict_1.default.deepEqual(ok.divisionsWithoutAccount, ['Pendidikan']);
    const failed = (0, master_data_1.summarizeAccountReadiness)(divisions, null, {
        periodAccountCount: null,
        pendingRequests: null,
    });
    strict_1.default.equal(failed.count, null, 'pembacaan gagal bukan angka nol');
    strict_1.default.equal(failed.unavailable, true);
    strict_1.default.deepEqual(failed.divisionsWithoutAccount, []);
}
// --- Backfill: rencana deterministik --------------------------------------
{
    const rows = [
        { id: 'd-2', commissariatId: 'k-1', periodId: 'p-1', name: 'Pendidikan', nameKey: null },
        { id: 'd-1', commissariatId: 'k-1', periodId: 'p-1', name: '  Media   Komunikasi ', nameKey: null },
        { id: 'd-3', commissariatId: 'k-1', periodId: 'p-1', name: 'Sosial', nameKey: 'sosial' },
    ];
    const plan = (0, master_data_1.planDivisionKeyBackfill)(rows);
    strict_1.default.deepEqual(plan.collisions, []);
    strict_1.default.deepEqual(plan.invalid, []);
    strict_1.default.equal(plan.unchanged, 1);
    strict_1.default.deepEqual(plan.toFill.map((row) => `${row.id}:${row.nameKey}`), ['d-1:media komunikasi', 'd-2:pendidikan'], 'urut nama tampilan lalu id, nama tampilan tidak diubah');
    // Deterministik: urutan masukan yang berbeda menghasilkan rencana yang sama.
    const reordered = (0, master_data_1.planDivisionKeyBackfill)([...rows].reverse());
    strict_1.default.deepEqual(reordered.toFill, plan.toFill);
    // Idempoten: menjalankan ulang setelah terisi tidak mengubah apa pun.
    const after = (0, master_data_1.planDivisionKeyBackfill)(rows.map((row) => ({ ...row, nameKey: row.nameKey ?? (0, master_data_1.inspectDivisionName)(row.name).nameKey })));
    strict_1.default.deepEqual(after.toFill, []);
    strict_1.default.equal(after.unchanged, 3);
}
// --- Backfill: dua nama berbeda pada kunci sama berhenti ------------------
{
    const plan = (0, master_data_1.planDivisionKeyBackfill)([
        { id: 'd-1', commissariatId: 'k-1', periodId: 'p-1', name: 'Media Komunikasi', nameKey: null },
        { id: 'd-2', commissariatId: 'k-1', periodId: 'p-1', name: 'media  komunikasi', nameKey: null },
    ]);
    strict_1.default.equal(plan.collisions.length, 1);
    strict_1.default.equal(plan.collisions[0].nameKey, 'media komunikasi');
    strict_1.default.deepEqual(plan.collisions[0].rows.map((row) => row.id), ['d-1', 'd-2'], 'kedua baris dilaporkan; tidak ada pemenang diam-diam');
}
// --- Backfill: kunci terisi yang menyalahi namanya sendiri ----------------
{
    const plan = (0, master_data_1.planDivisionKeyBackfill)([
        {
            id: 'd-1',
            commissariatId: 'k-1',
            periodId: 'p-1',
            name: 'Media Komunikasi',
            nameKey: 'media',
        },
    ]);
    strict_1.default.equal(plan.collisions.length, 1);
    strict_1.default.equal(plan.collisions[0].rows[0].reason, 'STALE_KEY');
    strict_1.default.deepEqual(plan.toFill, [], 'kunci yang menyalahi nama tidak ditimpa');
}
// --- Backfill: nama kosong dilaporkan, tidak ditulis ----------------------
{
    const plan = (0, master_data_1.planDivisionKeyBackfill)([
        { id: 'd-1', commissariatId: 'k-1', periodId: 'p-1', name: '   ', nameKey: null },
    ]);
    strict_1.default.deepEqual(plan.toFill, []);
    strict_1.default.equal(plan.invalid.length, 1);
    strict_1.default.equal(plan.invalid[0].problem, 'EMPTY');
}
// --- Pesan error memuat informasi yang dapat ditindaklanjuti -------------
{
    strict_1.default.match(master_data_1.DIVISION_RELOCATION_MESSAGE, /tidak dapat dipindahkan/);
    strict_1.default.match(master_data_1.DIVISION_STALE_WRITE_MESSAGE, /Muat ulang/);
}
console.log('All master-division domain assertions passed successfully!');
