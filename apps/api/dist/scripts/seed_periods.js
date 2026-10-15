"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
/**
 * Menyediakan scope Periode yang dipakai pemilih impor Awardee.
 *
 * Alat pemeliharaan opsional: memperluas label database yang sudah terdaftar
 * ke komisariat lain. Setup tahunan normal memakai website, bukan skrip ini.
 * Tidak ada daftar label manual atau registrasi label baru di dalam skrip.
 *
 * Sifat operasi: aditif dan idempoten. Skrip TIDAK menghapus atau mengubah
 * baris yang sudah ada, dan TIDAK membuat Divisi: nama divisi adalah milik
 * scope komisariat-periode dan tidak boleh ditebak.
 *
 * Dry-run secara default. Tulis hanya dengan `--apply`:
 *   npx ts-node --transpile-only src/scripts/seed_periods.ts
 *   npx ts-node --transpile-only src/scripts/seed_periods.ts --apply
 */
const prisma_1 = require("../lib/prisma");
const public_periods_service_1 = require("../services/public-periods.service");
const apply = process.argv.includes("--apply");
const main = async () => {
    const periods = await (0, public_periods_service_1.listRegisteredPeriodLabels)();
    const commissariats = await prisma_1.prisma.commissariat.findMany({
        select: { id: true, slug: true, name: true },
        orderBy: { slug: "asc" },
    });
    const existing = await prisma_1.prisma.period.findMany({
        select: { commissariatId: true, label: true },
    });
    const existingKeys = new Set(existing.map((row) => `${row.commissariatId}::${row.label}`));
    const missing = [];
    for (const commissariat of commissariats) {
        for (const label of periods) {
            if (!existingKeys.has(`${commissariat.id}::${label}`)) {
                missing.push({ commissariatId: commissariat.id, label });
            }
        }
    }
    console.log(`Komisariat: ${commissariats.length}; periode canonical: ${periods.join(", ")}`);
    console.log(`Periode hilang: ${missing.length}`);
    for (const commissariat of commissariats) {
        const labels = periods.map((label) => existingKeys.has(`${commissariat.id}::${label}`) ? `${label} (ada)` : `${label} (buat)`);
        console.log(`- ${commissariat.slug}: ${labels.join(", ")}`);
    }
    if (missing.length === 0) {
        console.log("Tidak ada yang perlu dibuat. Selesai (idempoten).");
        return;
    }
    if (!apply) {
        console.log("DRY-RUN: tidak ada yang ditulis. Jalankan ulang dengan --apply untuk membuat baris Period.");
        return;
    }
    // createMany + skipDuplicates: tahan terhadap balapan dengan proses lain.
    const created = await prisma_1.prisma.period.createMany({
        data: missing,
        skipDuplicates: true,
    });
    console.log(`Dibuat: ${created.count} baris Period.`);
    const verify = await prisma_1.prisma.period.findMany({
        select: { label: true, commissariat: { select: { slug: true } } },
        orderBy: [{ label: "asc" }, { commissariat: { slug: "asc" } }],
    });
    const byLabel = new Map();
    for (const row of verify) {
        byLabel.set(row.label, (byLabel.get(row.label) ?? 0) + 1);
    }
    console.log("Total setelah apply: " +
        [...byLabel.entries()].map(([label, count]) => `${label}=${count}`).join(", "));
};
main()
    .catch((error) => {
    console.error("SEED_PERIODS_FAILED: " + error.message);
    process.exitCode = 1;
})
    .finally(() => prisma_1.prisma.$disconnect());
