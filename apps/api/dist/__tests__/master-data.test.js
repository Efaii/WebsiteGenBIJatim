"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const strict_1 = __importDefault(require("node:assert/strict"));
const master_data_1 = require("../domain/master-data");
/*
 * Domain murni pengelolaan master data: perencanaan salin Divisi, penolakan
 * salin antar-scope, kesiapan periode, dan alasan data masih dipakai.
 */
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
    strict_1.default.deepEqual(plan.toCreate, ['Pendidikan'], 'hanya nama yang belum ada di tujuan yang perlu dibuat');
    strict_1.default.deepEqual(plan.skipped, ['Ekonomi Kreatif', 'Media Komunikasi'], 'nama yang sudah ada dilewati tanpa ditimpa');
}
// --- Salin Divisi: idempoten ----------------------------------------------
{
    const source = ['Pendidikan', 'Media'];
    const first = (0, master_data_1.planDivisionCopy)(source, []);
    const second = (0, master_data_1.planDivisionCopy)(source, first.toCreate);
    strict_1.default.deepEqual(second.toCreate, [], 'salin kedua kali tidak membuat apa pun');
    strict_1.default.deepEqual(second.skipped, source);
}
// --- Salin Divisi: nama kosong diabaikan, keluaran tidak mengarang nama ----
{
    const plan = (0, master_data_1.planDivisionCopy)(['  ', '\t', 'Pendidikan'], []);
    strict_1.default.deepEqual(plan.toCreate, ['Pendidikan']);
    strict_1.default.deepEqual(plan.skipped, []);
}
// --- Tolak salin ke diri sendiri ------------------------------------------
{
    strict_1.default.equal((0, master_data_1.validatePeriodCopy)({
        targetPeriodId: 'period-a',
        sourcePeriodId: 'period-a',
        targetCommissariatId: 'com-1',
        sourceCommissariatId: 'com-1',
    }), 'SAME_PERIOD');
}
// --- Tolak salin dari periode beda komisariat -----------------------------
{
    strict_1.default.equal((0, master_data_1.validatePeriodCopy)({
        targetPeriodId: 'period-b',
        sourcePeriodId: 'period-a',
        targetCommissariatId: 'com-2',
        sourceCommissariatId: 'com-1',
    }), 'DIFFERENT_COMMISSARIAT');
}
// --- Salin sah: periode berbeda, komisariat sama --------------------------
{
    strict_1.default.equal((0, master_data_1.validatePeriodCopy)({
        targetPeriodId: 'period-2026',
        sourcePeriodId: 'period-2025',
        targetCommissariatId: 'com-1',
        sourceCommissariatId: 'com-1',
    }), null);
}
// --- Kesiapan periode untuk impor -----------------------------------------
{
    strict_1.default.equal((0, master_data_1.isPeriodReadyForImport)(0), false, 'tanpa Divisi belum siap impor');
    strict_1.default.equal((0, master_data_1.isPeriodReadyForImport)(1), true);
    strict_1.default.equal((0, master_data_1.isPeriodReadyForImport)(7), true);
}
// --- Alasan Periode masih dipakai -----------------------------------------
{
    strict_1.default.equal((0, master_data_1.describePeriodUsage)({
        divisions: 0,
        memberships: 0,
        programs: 0,
        importPreviews: 0,
        assignments: 0,
        importAliases: 0,
    }), null, 'periode tanpa pemakai boleh dihapus');
    const reason = (0, master_data_1.describePeriodUsage)({
        divisions: 4,
        memberships: 120,
        programs: 3,
        importPreviews: 2,
        assignments: 1,
        importAliases: 5,
    });
    strict_1.default.equal(reason, '4 Divisi, 120 Awardee/Membership, 3 Program Kerja, 2 pratinjau impor, 1 penugasan akun CMS, 5 alias pemetaan impor');
    strict_1.default.equal((0, master_data_1.describePeriodUsage)({
        divisions: 1,
        memberships: 0,
        programs: 0,
        importPreviews: 0,
        assignments: 0,
        importAliases: 0,
    }), '1 Divisi');
}
// --- Alasan Divisi masih dipakai ------------------------------------------
{
    strict_1.default.equal((0, master_data_1.describeDivisionUsage)({
        memberships: 0,
        programs: 0,
        assignments: 0,
        importAliases: 0,
    }), null);
    strict_1.default.equal((0, master_data_1.describeDivisionUsage)({
        memberships: 2,
        programs: 0,
        assignments: 1,
        importAliases: 0,
    }), '2 Awardee/Membership, 1 penugasan akun CMS');
}
// --- Normalisasi nama -----------------------------------------------------
{
    strict_1.default.equal((0, master_data_1.normalizeDivisionName)('  Media Komunikasi '), 'media komunikasi');
}
console.log('All master-data assertions passed successfully!');
