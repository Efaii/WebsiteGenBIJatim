"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const strict_1 = __importDefault(require("node:assert/strict"));
const node_fs_1 = require("node:fs");
const node_path_1 = require("node:path");
const master_data_1 = require("../domain/master-data");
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
        if ((0, node_fs_1.existsSync)((0, node_path_1.join)(current, 'prisma', 'schema.prisma')))
            return current;
        const parent = (0, node_path_1.dirname)(current);
        if (parent === current)
            break;
        current = parent;
    }
    throw new Error('paket apps/api tidak ditemukan dari ' + __dirname);
})();
const sourcePath = (...segments) => (0, node_path_1.resolve)(packageRoot, 'src', ...segments);
const readSource = (relativePath) => {
    const path = sourcePath(relativePath);
    strict_1.default.ok((0, node_fs_1.existsSync)(path), `sumber yang diperiksa harus ada: ${relativePath}`);
    return (0, node_fs_1.readFileSync)(path, 'utf8');
};
const scriptSource = readSource((0, node_path_1.join)('scripts', 'backfill_division_name_keys.ts'));
// --- Backfill tidak pernah berjalan otomatis ------------------------------
{
    // Skrip hanya boleh dijalankan manual: tidak ada pemanggilan dari modul lain.
    const callers = [
        (0, node_path_1.join)('scripts', 'import.ts'),
        (0, node_path_1.join)('scripts', 'import_membership_initial_production.ts'),
        (0, node_path_1.join)('scripts', 'bootstrap_initial_production.ts'),
        (0, node_path_1.join)('scripts', 'seed_periods.ts'),
        'index.ts',
    ];
    for (const caller of callers) {
        const source = readSource(caller);
        strict_1.default.equal(source.includes('backfill_division_name_keys'), false, `${caller} tidak boleh memanggil backfill secara otomatis`);
    }
    // Dry-run adalah default; penulisan hanya dengan --apply.
    strict_1.default.match(scriptSource, /const apply = process\.argv\.includes\('--apply'\)/);
    strict_1.default.match(scriptSource, /if \(!apply\)/);
    strict_1.default.match(scriptSource, /DRY-RUN: tidak ada yang ditulis/);
}
// --- Backfill tidak pernah menghapus, menggabung, atau mengganti nama -----
{
    strict_1.default.equal(scriptSource.includes('division.delete'), false, 'tidak ada penghapusan');
    strict_1.default.equal(scriptSource.includes('division.deleteMany'), false);
    strict_1.default.equal(scriptSource.includes('division.update('), false, 'nama tampilan tidak pernah ditulis');
    // Satu-satunya penulisan adalah mengisi kunci pada baris yang masih NULL.
    strict_1.default.match(scriptSource, /division\.updateMany\(\{/);
    strict_1.default.match(scriptSource, /where: \{ id: item\.id, nameKey: null \}/);
    strict_1.default.match(scriptSource, /data: \{ nameKey: item\.nameKey \}/);
}
// --- Backfill berhenti nyaring saat ada bentrok ---------------------------
{
    strict_1.default.match(scriptSource, /BERHENTI: bentrok kunci nama Divisi/);
    strict_1.default.match(scriptSource, /Tidak ada satu baris pun yang ditulis/);
    strict_1.default.match(scriptSource, /process\.exitCode = 1/);
}
// --- Rencana: scope berbeda tidak pernah saling memengaruhi ---------------
{
    // Dua Komisariat memakai nama Divisi yang sama; itu sah dan tidak boleh
    // dianggap bentrok karena kunci dibandingkan per Komisariat–Periode.
    const plan = (0, master_data_1.planDivisionKeyBackfill)([
        { id: 'a', commissariatId: 'k-1', periodId: 'p-1', name: 'Media Komunikasi', nameKey: null },
        { id: 'b', commissariatId: 'k-2', periodId: 'p-1', name: 'Media Komunikasi', nameKey: null },
    ]);
    strict_1.default.deepEqual(plan.collisions, []);
    strict_1.default.equal(plan.toFill.length, 2, 'nama yang sama di Komisariat berbeda tetap diisi');
}
// --- Rencana: periode berbeda pada Komisariat sama juga tidak bentrok -----
{
    const plan = (0, master_data_1.planDivisionKeyBackfill)([
        { id: 'a', commissariatId: 'k-1', periodId: 'p-1', name: 'Pendidikan', nameKey: null },
        { id: 'b', commissariatId: 'k-1', periodId: 'p-2', name: 'Pendidikan', nameKey: null },
    ]);
    strict_1.default.deepEqual(plan.collisions, []);
    strict_1.default.equal(plan.toFill.length, 2);
}
// --- Rencana: kapitalisasi/spasi berbeda pada scope sama = bentrok --------
{
    const plan = (0, master_data_1.planDivisionKeyBackfill)([
        { id: 'a', commissariatId: 'k-1', periodId: 'p-1', name: 'Pendidikan', nameKey: null },
        { id: 'b', commissariatId: 'k-1', periodId: 'p-1', name: 'PENDIDIKAN', nameKey: null },
    ]);
    strict_1.default.equal(plan.collisions.length, 1);
    strict_1.default.equal(plan.collisions[0].nameKey, 'pendidikan');
    strict_1.default.deepEqual(plan.collisions[0].rows.map((row) => row.name), ['Pendidikan', 'PENDIDIKAN']);
}
// --- Rencana: urutan masukan tidak mengubah hasil -------------------------
{
    const rows = [
        { id: 'c', commissariatId: 'k-1', periodId: 'p-1', name: 'Sosial', nameKey: null },
        { id: 'a', commissariatId: 'k-1', periodId: 'p-1', name: 'Media', nameKey: null },
        { id: 'b', commissariatId: 'k-1', periodId: 'p-1', name: 'Pendidikan', nameKey: null },
    ];
    const forward = (0, master_data_1.planDivisionKeyBackfill)(rows);
    const backward = (0, master_data_1.planDivisionKeyBackfill)([...rows].reverse());
    strict_1.default.deepEqual(forward.toFill, backward.toFill);
    strict_1.default.deepEqual(forward.toFill.map((row) => row.name), ['Media', 'Pendidikan', 'Sosial'], 'urut nama lalu id: hasilnya sama di setiap eksekusi');
}
// --- Rencana: pesan masalah nama tersedia untuk laporan skrip -------------
{
    strict_1.default.equal(master_data_1.DIVISION_NAME_PROBLEM_MESSAGES.EMPTY, 'Nama Divisi wajib diisi.');
    strict_1.default.match(master_data_1.DIVISION_NAME_PROBLEM_MESSAGES.TOO_LONG, /191/);
}
console.log('t03 backfill nameKey assertions passed successfully!');
