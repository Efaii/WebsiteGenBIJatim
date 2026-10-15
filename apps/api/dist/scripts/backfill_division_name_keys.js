"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
/**
 * Backfill `Division.nameKey` — langkah migrasi terakhir tiket #117 (T03).
 *
 * Kolom `Division.nameKey` (trim, spasi dalam dirapatkan, lowercase) beserta
 * unique `[commissariatId, periodId, nameKey]` sudah ada di schema, tetapi
 * baris warisan masih `NULL`. Selama masih `NULL`, unique index belum menjaga
 * duplikat nama Divisi pada baris lama.
 *
 * Sifat operasi:
 * - **Tidak otomatis.** Skrip ini tidak dipanggil dari import, seed, atau
 *   startup aplikasi mana pun. Ia dijalankan manual sebagai langkah migrasi
 *   terakhir setelah migration additive diterapkan.
 * - **Idempoten.** Hanya baris `nameKey IS NULL` (atau kunci yang menyalahi
 *   namanya) yang ditulis; eksekusi ulang tidak mengubah apa pun.
 * - **Deterministik.** Urutan baris adalah nama tampilan lalu `id`, sehingga
 *   rencana yang sama dihasilkan pada setiap eksekusi.
 * - **Gagal nyaring.** Bila dua baris pada satu Komisariat–Periode akan
 *   menerima kunci yang sama, atau ada nama kosong/tidak valid, skrip berhenti
 *   sebelum menulis satu baris pun dan melaporkan seluruh bentrok. Tidak ada
 *   pemenang diam-diam, tidak ada penggabungan, tidak ada penghapusan, dan
 *   tidak ada perubahan nama tampilan.
 *
 * Dry-run adalah default. Penulisan hanya dengan `--apply`:
 *   npx ts-node --transpile-only src/scripts/backfill_division_name_keys.ts
 *   npx ts-node --transpile-only src/scripts/backfill_division_name_keys.ts --apply
 *
 * Cakupan opsional (tetap satu scope per eksekusi):
 *   --commissariat <id|slug> --period <id|label>
 */
const prisma_1 = require("../lib/prisma");
const master_data_1 = require("../domain/master-data");
const apply = process.argv.includes('--apply');
const argValue = (flag) => {
    const index = process.argv.indexOf(flag);
    return index >= 0 && process.argv[index + 1] ? process.argv[index + 1] : null;
};
const commissariatArg = argValue('--commissariat');
const periodArg = argValue('--period');
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const formatCollisions = (plan, scopeLabel) => plan.collisions.map((collision) => `  - ${scopeLabel} nameKey="${collision.nameKey}" [${collision.rows[0]?.reason ?? 'DUPLICATE'}]: ` +
    collision.rows
        .map((row) => `"${row.name}" (id=${row.id}, nameKey=${row.existingKey === null ? 'NULL' : `"${row.existingKey}"`})`)
        .join(' | '));
const formatInvalid = (plan) => plan.invalid.map((row) => `  - id=${row.id} name="${row.name}" (${master_data_1.DIVISION_NAME_PROBLEM_MESSAGES[row.problem]})`);
const main = async () => {
    const commissariats = await prisma_1.prisma.commissariat.findMany({
        where: commissariatArg
            ? UUID_PATTERN.test(commissariatArg)
                ? { id: commissariatArg }
                : { slug: commissariatArg }
            : {},
        select: { id: true, slug: true, name: true },
        orderBy: { slug: 'asc' },
    });
    if (commissariats.length === 0) {
        console.log(`Tidak ada komisariat yang cocok dengan filter "${commissariatArg}".`);
        return;
    }
    let totalScanned = 0;
    let totalUnchanged = 0;
    let totalToFill = 0;
    let totalInvalid = 0;
    const allCollisionLines = [];
    const allInvalidLines = [];
    const pending = [];
    const scopeSummaries = [];
    for (const commissariat of commissariats) {
        const periods = await prisma_1.prisma.period.findMany({
            where: {
                commissariatId: commissariat.id,
                ...(periodArg
                    ? UUID_PATTERN.test(periodArg)
                        ? { id: periodArg }
                        : { label: periodArg }
                    : {}),
            },
            select: { id: true, label: true },
            orderBy: [{ label: 'asc' }, { id: 'asc' }],
        });
        for (const period of periods) {
            const rows = await prisma_1.prisma.division.findMany({
                where: { commissariatId: commissariat.id, periodId: period.id },
                select: { id: true, name: true, nameKey: true, commissariatId: true, periodId: true },
            });
            if (rows.length === 0)
                continue;
            const scopeLabel = `${commissariat.slug} · ${period.label}`;
            const plan = (0, master_data_1.planDivisionKeyBackfill)(rows);
            totalScanned += rows.length;
            totalUnchanged += plan.unchanged;
            totalToFill += plan.toFill.length;
            totalInvalid += plan.invalid.length;
            allCollisionLines.push(...formatCollisions(plan, scopeLabel));
            allInvalidLines.push(...formatInvalid(plan));
            for (const row of plan.toFill)
                pending.push({ id: row.id, name: row.name, nameKey: row.nameKey, scopeLabel });
            scopeSummaries.push(`- ${scopeLabel}: ${rows.length} Divisi, ${plan.unchanged} sudah berkunci, ${plan.toFill.length} akan diisi`);
        }
    }
    console.log('=== Backfill Division.nameKey ===');
    console.log(`Mode: ${apply ? 'APPLY (menulis)' : 'DRY-RUN (tidak menulis)'}`);
    if (commissariatArg || periodArg)
        console.log(`Filter: commissariat=${commissariatArg ?? 'semua'}, period=${periodArg ?? 'semua'}`);
    console.log(...scopeSummaries);
    console.log(`Total: ${totalScanned} Divisi dipindai, ${totalUnchanged} sudah berkunci, ${totalToFill} akan diisi, ${totalInvalid} nama tidak valid.`);
    if (allInvalidLines.length > 0) {
        console.error('\nBERHENTI: ada nama Divisi yang tidak valid.');
        console.error(...allInvalidLines);
    }
    if (allCollisionLines.length > 0) {
        console.error('\nBERHENTI: bentrok kunci nama Divisi pada satu Komisariat–Periode.');
        console.error(...allCollisionLines);
    }
    if (allInvalidLines.length > 0 || allCollisionLines.length > 0) {
        console.error('\nTidak ada satu baris pun yang ditulis. Selesaikan bentrok secara sadar' +
            ' (ganti nama resmi salah satu Divisi atau hapus yang memang tidak dipakai),' +
            ' lalu jalankan ulang skrip ini. Kunci nama tidak pernah dipaksakan, nama' +
            ' tampilan tidak pernah diubah, dan tidak ada baris yang digabung atau dihapus.');
        process.exitCode = 1;
        return;
    }
    if (pending.length === 0) {
        console.log('Tidak ada yang perlu diisi. Backfill sudah lengkap (idempoten).');
        return;
    }
    if (!apply) {
        console.log('\nRencana pengisian (urut deterministik):');
        for (const item of pending)
            console.log(`  ${item.scopeLabel} · "${item.name}" -> nameKey="${item.nameKey}" (id=${item.id})`);
        console.log('\nDRY-RUN: tidak ada yang ditulis. Jalankan ulang dengan --apply untuk mengisi kunci.');
        return;
    }
    // Satu transaksi: seluruh pengisian berhasil atau tidak ada yang berubah.
    const written = await prisma_1.prisma.$transaction(async (tx) => {
        let count = 0;
        for (const item of pending) {
            // Guard `nameKey: null` membuat penulisan tetap benar walau ada proses
            // lain yang sudah mengisi baris yang sama lebih dulu.
            const result = await tx.division.updateMany({
                where: { id: item.id, nameKey: null },
                data: { nameKey: item.nameKey },
            });
            count += result.count;
        }
        return count;
    });
    const remaining = await prisma_1.prisma.division.count({ where: { nameKey: null } });
    console.log(`\nSelesai: ${written} baris Division diperbarui.`);
    console.log(remaining === 0
        ? 'Seluruh baris Division kini memiliki nameKey; unique index aktif penuh.'
        : `PERHATIAN: masih ada ${remaining} baris tanpa nameKey di luar filter eksekusi ini.`);
    if (remaining !== 0 && !commissariatArg && !periodArg)
        throw new Error('Backfill tidak lengkap meski tanpa filter; periksa kembali sebelum mengaktifkan constraint.');
};
main()
    .catch((error) => {
    console.error('BACKFILL_DIVISION_NAME_KEYS_FAILED: ' + error.message);
    process.exitCode = 1;
})
    .finally(() => prisma_1.prisma.$disconnect());
