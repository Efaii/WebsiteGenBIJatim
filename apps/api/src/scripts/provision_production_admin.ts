/**
 * Provisioning akun admin CMS produksi dan menonaktifkan akun pengembangan yang
 * ikut terbawa dump deployment.
 *
 * Latar belakang: dump `genbi_jatim_initial_production` membawa 5 akun dev
 * (`admin-dev`, `sekdiv-dev`, `sekdiv-its`, `sekretaris-dev`, `disabled-dev`)
 * tanpa paksaan ganti password, dan tidak membawa akun admin produksi.
 *
 * Aman & bergate:
 *  - hanya berjalan untuk database pada ALLOWED_DATABASES;
 *  - default = mode kering (hanya melaporkan rencana + nilai approval);
 *  - `--apply` menuntut PRODUCTION_ADMIN_APPROVAL sama dengan hash yang dicetak;
 *  - tidak menghapus akun (hanya menonaktifkan) agar riwayat audit tetap utuh;
 *  - menjamin minimal satu ADMIN_GLOBAL aktif setelah dijalankan;
 *  - tidak pernah mencetak password.
 *
 * Pakai di dalam container API:
 *   docker compose --env-file .env.production exec -T api node dist/scripts/provision_production_admin.js
 *   docker compose --env-file .env.production exec -T \
 *     -e PRODUCTION_ADMIN_APPROVAL=<hash> api node dist/scripts/provision_production_admin.js --apply
 */
import { createHash } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import bcrypt from "bcrypt";

const ALLOWED_DATABASES = ["genbi_jatim_initial_production"];
const DEV_ACCOUNTS = [
  "admin-dev",
  "sekdiv-dev",
  "sekdiv-its",
  "sekretaris-dev",
  "disabled-dev",
];

const prisma = new PrismaClient();

function databaseName(): string {
  const url = process.env.DATABASE_URL ?? "";
  try {
    return decodeURIComponent(new URL(url).pathname.replace(/^\//, ""));
  } catch {
    throw new Error("DATABASE_URL tidak valid.");
  }
}

function approvalFor(username: string, database: string): string {
  return createHash("sha256")
    .update(`provision-production-admin:${username}:${database}`)
    .digest("hex");
}

async function main(): Promise<void> {
  const apply = process.argv.includes("--apply");
  const username = (process.env.ADMIN_USERNAME ?? "").trim();
  const password = process.env.ADMIN_PASSWORD ?? "";
  const database = databaseName();

  if (!ALLOWED_DATABASES.includes(database)) {
    throw new Error(
      `Database "${database}" tidak diizinkan. Skrip ini hanya untuk: ${ALLOWED_DATABASES.join(", ")}.`,
    );
  }
  if (!username)
    throw new Error("ADMIN_USERNAME wajib diisi (username admin produksi).");
  if (DEV_ACCOUNTS.includes(username.toLowerCase()))
    throw new Error(
      "ADMIN_USERNAME tidak boleh memakai nama akun pengembangan.",
    );
  if (password.startsWith("replace-with"))
    throw new Error("ADMIN_PASSWORD masih placeholder template.");
  if (password.length < 16)
    throw new Error("ADMIN_PASSWORD minimal 16 karakter untuk produksi.");

  const approval = approvalFor(username, database);
  const devAccounts = await prisma.user.findMany({
    where: { username: { in: DEV_ACCOUNTS } },
    include: { cmsAccount: true },
  });
  const plan = {
    mode: apply ? "apply" : "dry-run",
    database,
    adminUsername: username,
    mustChangePassword: true,
    approvalRequired: approval,
    approvalProvided: process.env.PRODUCTION_ADMIN_APPROVAL === approval,
    devAccountsFound: devAccounts.map((account) => ({
      username: account.username,
      status: account.cmsAccount?.status ?? null,
      willDisable: Boolean(
        account.cmsAccount && account.cmsAccount.status !== "DISABLED",
      ),
    })),
  };

  if (!apply) {
    console.log(JSON.stringify(plan, null, 2));
    return;
  }
  if (process.env.PRODUCTION_ADMIN_APPROVAL !== approval) {
    throw new Error(
      "PRODUCTION_ADMIN_APPROVAL tidak cocok; jalankan tanpa --apply untuk melihat nilai yang diperlukan.",
    );
  }

  const passwordHash = await bcrypt.hash(password, 10);
  const existing = await prisma.user.findUnique({ where: { username } });
  const admin = existing
    ? await prisma.user.update({
        where: { id: existing.id },
        data: {
          password: passwordHash,
          name: "Super Admin",
          role: "ADMIN_GLOBAL",
        },
      })
    : await prisma.user.create({
        data: {
          username,
          password: passwordHash,
          name: "Super Admin",
          role: "ADMIN_GLOBAL",
        },
      });
  await prisma.cmsAccount.upsert({
    where: { userId: admin.id },
    update: {
      role: "ADMIN_GLOBAL",
      status: "ACTIVE",
      mustChangePassword: true,
    },
    create: {
      userId: admin.id,
      role: "ADMIN_GLOBAL",
      status: "ACTIVE",
      mustChangePassword: true,
    },
  });

  const disabledAccounts: string[] = [];
  for (const account of devAccounts) {
    if (account.username === username || !account.cmsAccount) continue;
    if (account.cmsAccount.status !== "DISABLED") {
      await prisma.cmsAccount.update({
        where: { id: account.cmsAccount.id },
        data: { status: "DISABLED" },
      });
      disabledAccounts.push(account.username);
    }
  }

  const activeGlobalAdmins = await prisma.cmsAccount.count({
    where: { role: "ADMIN_GLOBAL", status: "ACTIVE" },
  });
  if (activeGlobalAdmins < 1) {
    throw new Error(
      "Tidak ada ADMIN_GLOBAL aktif setelah provisioning; periksa database secara manual.",
    );
  }

  console.log(
    JSON.stringify(
      {
        ...plan,
        applied: true,
        adminCreated: !existing,
        disabledAccounts,
        activeGlobalAdmins,
        note: "Sesi lama tidak dihapus: SESSION_COOKIE_SECRET produksi berbeda sehingga cookie dev tidak dapat diverifikasi.",
      },
      null,
      2,
    ),
  );
}

main()
  .then(() => prisma.$disconnect())
  .catch(async (error: unknown) => {
    console.error(
      JSON.stringify(
        {
          status: "failed",
          reason: error instanceof Error ? error.message : String(error),
        },
        null,
        2,
      ),
    );
    await prisma.$disconnect();
    process.exit(1);
  });
