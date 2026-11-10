"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const strict_1 = __importDefault(require("node:assert/strict"));
const node_fs_1 = require("node:fs");
const node_path_1 = require("node:path");
const node_crypto_1 = require("node:crypto");
const master_data_1 = require("../domain/master-data");
const open_period_1 = require("../scripts/open_period");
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
        if ((0, node_fs_1.existsSync)((0, node_path_1.join)(current, 'prisma', 'schema.prisma')))
            return current;
        const parent = (0, node_path_1.dirname)(current);
        if (parent === current)
            break;
        current = parent;
    }
    throw new Error('paket apps/api tidak ditemukan dari ' + __dirname);
})();
const scriptPath = (0, node_path_1.resolve)(packageRoot, 'src', 'scripts', 'open_period.ts');
strict_1.default.ok((0, node_fs_1.existsSync)(scriptPath), 'skrip open_period.ts harus ada');
const source = (0, node_fs_1.readFileSync)(scriptPath, 'utf8');
// --- Hanya database produksi awal yang boleh disentuh ---------------------
{
    strict_1.default.match(source, /const ALLOWED_DATABASES = \['genbi_jatim_initial_production'\]/);
    strict_1.default.match(source, /if \(!ALLOWED_DATABASES\.includes\(database\)\)/);
    strict_1.default.match(source, /tidak diizinkan/);
}
// --- Mode kering adalah bawaan; menulis menuntut --apply + approval -------
{
    strict_1.default.match(source, /const apply = process\.argv\.includes\('--apply'\)/);
    strict_1.default.match(source, /if \(!apply\) \{/);
    strict_1.default.match(source, /if \(process\.env\.PRODUCTION_PERIOD_APPROVAL !== approval\)/);
    strict_1.default.match(source, /PRODUCTION_PERIOD_APPROVAL tidak cocok/);
    // Penulisan tidak boleh berjalan bila rencana masih bermasalah.
    strict_1.default.match(source, /if \(problems\.length > 0\)/);
    strict_1.default.match(source, /tidak ada yang ditulis/);
    // Approval bergantung pada label tujuan, label sumber, dan database.
    strict_1.default.match(source, /open-period:\$\{label\}:\$\{fromLabel\}:\$\{database\}/);
}
// --- Label wajib disebut eksplisit, tidak ada nilai bawaan ----------------
{
    strict_1.default.match(source, /if \(!label \|\| !fromLabel\)/);
    strict_1.default.match(source, /argument\('--label'\)/);
    strict_1.default.match(source, /argument\('--from'\)/);
}
// --- Aturan salin memakai fungsi domain, bukan salinan logika -------------
{
    strict_1.default.match(source, /planDivisionCopy\(/);
    strict_1.default.match(source, /validatePeriodCopy\(/);
    strict_1.default.match(source, /parsePeriodLabel\(/);
}
// --- Hanya NAMA Divisi yang disalin; tidak ada penghapusan atau penimpaan -
{
    strict_1.default.equal(/division\.delete/.test(source), false, 'skrip tidak boleh menghapus Divisi');
    strict_1.default.equal(/division\.deleteMany/.test(source), false);
    strict_1.default.equal(/period\.delete/.test(source), false, 'skrip tidak boleh menghapus Periode');
    strict_1.default.equal(/division\.update\(/.test(source), false, 'nama Divisi yang ada tidak pernah diubah');
    strict_1.default.equal(/membership/.test(source), false, 'Membership tidak ikut tersalin');
    strict_1.default.equal(/programKerja|program_kerja/.test(source), false, 'Program Kerja tidak ikut tersalin');
    strict_1.default.match(source, /copied: 'NAMES_ONLY'/);
}
// --- Jejak audit ditulis, dan pelakunya akun nyata ------------------------
{
    strict_1.default.match(source, /action: 'PERIOD_CREATED'/);
    strict_1.default.match(source, /action: 'PERIOD_DIVISIONS_COPIED'/);
    strict_1.default.match(source, /cmsAccountId: actor\.id/);
    strict_1.default.match(source, /role: CmsRole\.ADMIN_GLOBAL/);
    strict_1.default.match(source, /Tidak ada akun ADMIN_GLOBAL aktif/);
    // Seluruh penulisan dalam satu transaksi: gagal di tengah = tidak ada sisa.
    strict_1.default.match(source, /await prisma\.\$transaction\(async \(tx\) => \{/);
}
// --- Approval: deterministik, mengikat tiga masukan -----------------------
{
    const base = (0, open_period_1.approvalFor)('2026/2027', '2025/2026', 'genbi_jatim_initial_production');
    strict_1.default.match(base, /^[0-9a-f]{64}$/);
    strict_1.default.equal(base, (0, open_period_1.approvalFor)('2026/2027', '2025/2026', 'genbi_jatim_initial_production'));
    strict_1.default.notEqual(base, (0, open_period_1.approvalFor)('2027/2028', '2025/2026', 'genbi_jatim_initial_production'));
    strict_1.default.notEqual(base, (0, open_period_1.approvalFor)('2026/2027', '2024/2025', 'genbi_jatim_initial_production'));
    strict_1.default.notEqual(base, (0, open_period_1.approvalFor)('2026/2027', '2025/2026', 'genbi_jatim'));
    strict_1.default.equal(base, (0, node_crypto_1.createHash)('sha256')
        .update('open-period:2026/2027:2025/2026:genbi_jatim_initial_production')
        .digest('hex'));
}
// --- Rencana salin: idempoten dan tidak mengarang nama --------------------
{
    const first = (0, master_data_1.planDivisionCopy)(['Media Komunikasi', 'Pendidikan'], []);
    strict_1.default.deepEqual(first.toCreate, ['Media Komunikasi', 'Pendidikan']);
    // Dijalankan lagi di atas hasilnya sendiri: tidak ada yang dibuat ulang.
    const second = (0, master_data_1.planDivisionCopy)(['Media Komunikasi', 'Pendidikan'], first.toCreate);
    strict_1.default.deepEqual(second.toCreate, []);
    strict_1.default.deepEqual(second.skipped, ['Media Komunikasi', 'Pendidikan']);
}
// --- Rencana salin: nama kembar pada Periode tujuan dilewati --------------
{
    const plan = (0, master_data_1.planDivisionCopy)(['media komunikasi', 'Pendidikan'], ['Media Komunikasi']);
    strict_1.default.deepEqual(plan.toCreate, ['Pendidikan'], 'hanya nama yang benar-benar baru');
    strict_1.default.deepEqual(plan.skipped, ['media komunikasi']);
    strict_1.default.equal(plan.ignoredInvalid, 0);
}
// --- Rencana salin: nama yang tidak valid dihitung, bukan ditulis apa adanya
{
    const plan = (0, master_data_1.planDivisionCopy)(['   ', 'x'.repeat(192), 'Sosial'], []);
    strict_1.default.deepEqual(plan.toCreate, ['Sosial']);
    strict_1.default.equal(plan.ignoredInvalid, 2);
}
// --- Salin hanya sah di dalam Komisariat yang sama ------------------------
{
    strict_1.default.equal((0, master_data_1.validatePeriodCopy)({
        targetPeriodId: 'p-2',
        sourcePeriodId: 'p-1',
        targetCommissariatId: 'k-1',
        sourceCommissariatId: 'k-1',
    }), null);
    strict_1.default.equal((0, master_data_1.validatePeriodCopy)({
        targetPeriodId: 'p-1',
        sourcePeriodId: 'p-1',
        targetCommissariatId: 'k-1',
        sourceCommissariatId: 'k-1',
    }), 'SAME_PERIOD');
    strict_1.default.equal((0, master_data_1.validatePeriodCopy)({
        targetPeriodId: 'p-2',
        sourcePeriodId: 'p-1',
        targetCommissariatId: 'k-1',
        sourceCommissariatId: 'k-2',
    }), 'DIFFERENT_COMMISSARIAT');
    strict_1.default.match(master_data_1.PERIOD_COPY_REJECTION_MESSAGES.SAME_PERIOD, /periode lain/);
}
console.log('open-period: seluruh pemeriksaan lulus');
