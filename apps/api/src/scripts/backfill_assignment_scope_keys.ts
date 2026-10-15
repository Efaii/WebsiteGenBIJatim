/**
 * Backfill `CmsAssignment.activeScopeKey` (T04 / issue #118).
 *
 * Konteks: kolom dan index uniknya sudah dibuat oleh migrasi
 * `20261015090000_account_credential_delivery`. Kolom dibiarkan kosong pada
 * migrasi supaya migrasi itu aman diterapkan pada database warisan; skrip ini
 * mengisinya untuk baris yang sudah ada — hanya setelah inventaris tabrakan
 * bersih.
 *
 * Sifat skrip:
 *   - idempoten: baris yang sudah memegang kunci yang benar dilewati;
 *   - gagal-tertutup: menolak berjalan bila inventaris masih melaporkan
 *     tabrakan (kecuali `--allow-collisions` diberikan secara eksplisit);
 *   - tidak pernah memilih pemenang diam-diam: tabrakan tetap gagal, bukan
 *     "yang pertama menang";
 *   - tidak menonaktifkan, menghapus, menggabungkan, memindahkan akun, atau
 *     mereset password hash akun pasif;
 *   - default mode kering; `--apply` yang menulis.
 *
 * Pakai:
 *   npx ts-node --transpile-only src/scripts/backfill_assignment_scope_keys.ts
 *   npx ts-node --transpile-only src/scripts/backfill_assignment_scope_keys.ts --apply
 */
import "dotenv/config";
import { PrismaClient, Prisma } from "@prisma/client";
import {
  AssignmentScopeFacts,
  analyzeScopeAssignments,
  planScopeKeyBackfill,
  ScopeKeyBackfillPlan,
} from "../domain/account-scope";

const prisma = new PrismaClient();

/** Kode keluar: 0 = sukses, 2 = tabrakan menghalangi (gagal-tertutup). */
export const EXIT_COLLISIONS_FOUND = 2;

export type BackfillPlan = ScopeKeyBackfillPlan;

/** Rencana backfill murni (tanpa database); kebijakannya di `domain/account-scope`. */
export const planBackfill = planScopeKeyBackfill;

const loadRows = async (): Promise<AssignmentScopeFacts[]> => {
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
  return assignments.map((row) => ({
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
};

const main = async (): Promise<void> => {
  const apply = process.argv.includes("--apply");
  const allowCollisions = process.argv.includes("--allow-collisions");

  const rows = await loadRows();
  const { collisions, findings } = analyzeScopeAssignments(rows);
  const blockers = findings.filter((finding) => finding.severity === "blocker");

  const plan = planBackfill(rows);
  const summary = {
    mode: apply ? "apply" : "dry-run",
    scannedAssignments: rows.length,
    toAssign: plan.toAssign.length,
    alreadyCorrect: plan.alreadyCorrect,
    toRelease: plan.toRelease.length,
    collisions: collisions.length,
    blockers: blockers.length,
  };

  if (collisions.length > 0 && !allowCollisions) {
    console.log(JSON.stringify({ ...summary, refused: "COLLISIONS_PRESENT" }, null, 2));
    for (const collision of collisions)
      console.log(`  tabrakan ${collision.scopeKey}: ${collision.usernames.join(", ")}`);
    console.log(
      "\nInventaris masih melaporkan tabrakan; backfill dihentikan. Selesaikan dulu lewat keputusan admin (nonaktifkan/pakai akun yang ada), lalu jalankan ulang inventaris.",
    );
    process.exitCode = EXIT_COLLISIONS_FOUND;
    return;
  }

  if (!apply) {
    console.log(JSON.stringify({ ...summary, precedenceNote: "Kolom dibiarkan kosong bila tidak ada kunci sah." }, null, 2));
    return;
  }

  /*
   * Satu transaksi, urutan rilis sebelum isi: kunci basi dilepas lebih dulu
   * supaya tidak pernah ada saat dua baris memegang kunci yang sama. Kegagalan
   * unik membatalkan seluruh backfill (gagal-tertutup), bukan memilih pemenang.
   */
  const result = await prisma.$transaction(
    async (tx) => {
      let released = 0;
      for (const item of plan.toRelease) {
        const updated = await tx.cmsAssignment.updateMany({
          where: { id: item.assignmentId, activeScopeKey: item.scopeKey },
          data: { activeScopeKey: null },
        });
        released += updated.count;
      }
      let assigned = 0;
      for (const item of plan.toAssign) {
        const updated = await tx.cmsAssignment.updateMany({
          where: { id: item.assignmentId },
          data: { activeScopeKey: item.scopeKey },
        });
        assigned += updated.count;
      }
      return { released, assigned };
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, timeout: 60_000 },
  );

  console.log(
    JSON.stringify(
      { ...summary, mode: "applied", ...result, mutationScope: "CmsAssignment.activeScopeKey only" },
      null,
      2,
    ),
  );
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
