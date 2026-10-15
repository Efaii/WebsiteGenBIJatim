"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.analyzeAssignments = exports.EXIT_COLLISIONS_FOUND = void 0;
/**
 * Inventaris tabrakan scope akun (T04 / issue #118) — HANYA BACA.
 *
 * Constraint baru `CmsAssignment_one_active_scope_key` menuntut satu akun
 * peran aktif per scope operasional (Sekretaris umum per Komisariat–Periode;
 * Sekretaris divisi per Divisi). Database warisan dapat melanggar aturan itu.
 *
 * Skrip ini melaporkan setiap tabrakan SEBELUM constraint diberlakukan dan
 * tidak pernah:
 *   - menonaktifkan, menghapus, menggabungkan, atau memindahkan akun;
 *   - mengubah kepemilikan konten (authorship) siapa pun;
 *   - mereset password akun pasif milik siapa pun.
 *
 * Keputusan penyelesaian tetap milik admin (tinjau laporan, lalu nonaktifkan
 * atau pakai akun yang sudah ada). Setelah laporan bersih, jalankan
 * `backfill_assignment_scope_keys.ts`.
 *
 * Skrip tidak pernah memilih `User.password`, hash token sesi, atau ciphertext
 * delivery: hanya metadata akun/penugasan.
 *
 * Pakai:
 *   npx ts-node --transpile-only src/scripts/inventory_account_scope_collisions.ts
 *   npx ts-node --transpile-only src/scripts/inventory_account_scope_collisions.ts --json
 */
require("dotenv/config");
const client_1 = require("@prisma/client");
const account_scope_1 = require("../domain/account-scope");
const prisma = new client_1.PrismaClient();
/** Kode keluar: 0 = tidak ada tabrakan, 2 = ada tabrakan (gagal-tertutup). */
exports.EXIT_COLLISIONS_FOUND = 2;
/** Analisis murni (tanpa database); kebijakannya ada di `domain/account-scope`. */
exports.analyzeAssignments = account_scope_1.analyzeScopeAssignments;
const main = async () => {
    const asJson = process.argv.includes("--json");
    const assignments = await prisma.cmsAssignment.findMany({
        select: {
            id: true,
            cmsAccountId: true,
            commissariatId: true,
            periodId: true,
            divisionId: true,
            active: true,
            activeScopeKey: true,
            cmsAccount: { select: { role: true, status: true, user: { select: { username: true } } } },
        },
    });
    const rows = assignments.map((row) => ({
        assignmentId: row.id,
        cmsAccountId: row.cmsAccountId,
        username: row.cmsAccount.user.username,
        role: row.cmsAccount.role,
        accountStatus: row.cmsAccount.status,
        active: row.active,
        activeScopeKey: row.activeScopeKey,
        commissariatId: row.commissariatId,
        periodId: row.periodId,
        divisionId: row.divisionId,
    }));
    const { collisions, findings, expectedScopeKeys } = (0, exports.analyzeAssignments)(rows);
    // Referensi scope yang menunjuk baris master yang tidak ada lagi.
    const orphanFindings = [];
    for (const row of rows) {
        if (!row.active)
            continue;
        const [commissariat, period, division] = await Promise.all([
            row.commissariatId
                ? prisma.commissariat.findUnique({ where: { id: row.commissariatId }, select: { id: true } })
                : null,
            row.periodId
                ? prisma.period.findUnique({ where: { id: row.periodId }, select: { id: true } })
                : null,
            row.divisionId
                ? prisma.division.findUnique({ where: { id: row.divisionId }, select: { id: true } })
                : null,
        ]);
        if ((row.commissariatId && !commissariat) ||
            (row.periodId && !period) ||
            (row.divisionId && !division))
            orphanFindings.push({
                code: "MALFORMED_SCOPE",
                severity: "blocker",
                message: `Penugasan akun ${row.username} menunjuk Komisariat/Periode/Divisi yang tidak ada lagi.`,
                assignmentIds: [row.assignmentId],
                accountIds: [row.cmsAccountId],
            });
    }
    const report = {
        generatedAt: new Date().toISOString(),
        scannedAssignments: rows.length,
        scopeKeyColumnPopulated: rows.filter((row) => row.activeScopeKey !== null).length,
        expectedScopeKeyCount: expectedScopeKeys.size,
        collisionCount: collisions.length,
        blockerCount: findings.filter((finding) => finding.severity === "blocker").length,
        orphanReferenceCount: orphanFindings.length,
        collisions,
        findings: [...findings, ...orphanFindings],
        remediation: [
            "Tinjau setiap tabrakan; putuskan akun mana yang tetap aktif (keputusan admin, bukan otomatis).",
            "Nonaktifkan akun lain lewat halaman Akun Operator; disable melepas kunci scope dan mencabut sesi/delivery.",
            "Jangan menonaktifkan akun pasif yang password hash-nya tidak diketahui dan jangan menggabungkan akun.",
            "Jalankan ulang inventaris ini sampai collisionCount = 0 dan blockerCount = 0, baru jalankan backfill_assignment_scope_keys.ts.",
        ],
        mutationPerformed: false,
    };
    if (asJson)
        console.log(JSON.stringify(report, null, 2));
    else {
        console.log(`Inventaris tabrakan scope akun — ${report.generatedAt}`);
        console.log(`Penugasan dipindai : ${report.scannedAssignments}`);
        console.log(`Kunci scope terisi : ${report.scopeKeyColumnPopulated}`);
        console.log(`Kunci diharapkan   : ${report.expectedScopeKeyCount}`);
        console.log(`Tabrakan scope     : ${report.collisionCount}`);
        console.log(`Temuan blocker     : ${report.blockerCount}`);
        if (collisions.length > 0) {
            console.log("\nTabrakan (satu scope, lebih dari satu akun aktif):");
            for (const collision of collisions)
                console.log(`  - ${collision.scopeKey}: ${collision.usernames.join(", ")}`);
        }
        if (findings.length > 0 || orphanFindings.length > 0) {
            console.log("\nTemuan lain:");
            for (const finding of [...findings, ...orphanFindings])
                console.log(`  - [${finding.severity}] ${finding.code}: ${finding.message}`);
        }
        console.log("\nTidak ada data yang diubah oleh skrip ini.");
    }
    if (collisions.length > 0 || report.blockerCount > 0) {
        process.exitCode = exports.EXIT_COLLISIONS_FOUND;
    }
};
if (require.main === module)
    main()
        .catch((error) => {
        console.error(error instanceof Error ? error.message : error);
        process.exitCode = 1;
    })
        .finally(async () => {
        await prisma.$disconnect();
    });
