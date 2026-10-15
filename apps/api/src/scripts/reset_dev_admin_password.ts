/**
 * Reset password akun CMS pengembangan ke nilai `DEV_ADMIN_PASSWORD`.
 *
 * Kenapa skrip ini ada:
 * Login CMS membandingkan bcrypt hash pada tabel `user`. Mengubah
 * `DEV_ADMIN_PASSWORD` (atau `ADMIN_PASSWORD`) pada `.env` tidak mengubah hash
 * itu, jadi password yang salah ubah di UI admin hanya bisa dipulihkan dengan
 * menulis ulang hash-nya.
 *
 * Aman & bergate:
 *  - hanya untuk lingkungan pengembangan (menolak `staging`/`production`);
 *  - hanya untuk akun pengembangan bawaan dump (`*-dev`), tidak pernah
 *    menyentuh akun admin produksi;
 *  - default mode kering; `--apply` yang menulis;
 *  - sumber password hanya `DEV_ADMIN_PASSWORD`, tidak pernah dicetak;
 *  - tidak membuat akun baru dan tidak menghapus apa pun;
 *  - sesi lama akun tersebut dicabut agar cookie lama tidak ikut berlaku.
 *
 * Pakai:
 *   npm run reset:dev-admin --workspace=apps/api
 *   npm run reset:dev-admin --workspace=apps/api -- --apply
 */
import "dotenv/config";
import { PrismaClient } from "@prisma/client";
import bcrypt from "bcrypt";

/** Akun pengembangan bawaan dump deployment; sengaja sama dengan daftar di provision_production_admin.ts. */
export const DEV_ACCOUNTS = [
  "admin-dev",
  "sekdiv-dev",
  "sekdiv-its",
  "sekretaris-dev",
  "disabled-dev",
];
export const MIN_DEV_PASSWORD_LENGTH = 8;

export const assertDevEnvironment = (nodeEnv: string | undefined): void => {
  if (["staging", "production"].includes(nodeEnv ?? ""))
    throw new Error(
      `Skrip ini hanya untuk pengembangan; NODE_ENV=${nodeEnv}. Gunakan provision_production_admin.ts untuk akun produksi.`,
    );
};

export const assertDevAccount = (username: string): void => {
  if (!DEV_ACCOUNTS.includes(username.toLowerCase()))
    throw new Error(
      `Akun "${username}" bukan akun pengembangan (${DEV_ACCOUNTS.join(", ")}). Skrip ini tidak mengubah akun lain.`,
    );
};

export const resolveDevPassword = (env: NodeJS.ProcessEnv): string => {
  const password = env.DEV_ADMIN_PASSWORD ?? "";
  if (!password)
    throw new Error(
      "DEV_ADMIN_PASSWORD belum diisi di apps/api/.env; tidak ada yang bisa direset.",
    );
  return password;
};

const main = async (): Promise<void> => {
  const apply = process.argv.includes("--apply");
  assertDevEnvironment(process.env.NODE_ENV);
  const username = (process.env.DEV_ADMIN_USERNAME ?? "admin-dev").trim();
  assertDevAccount(username);
  const password = resolveDevPassword(process.env);
  const passwordLength = password.length;

  const prisma = new PrismaClient();
  try {
    const user = await prisma.user.findUnique({
      where: { username },
      include: {
        cmsAccount: {
          include: {
            sessions: { where: { revokedAt: null, expiresAt: { gt: new Date() } } },
          },
        },
      },
    });
    if (!user?.cmsAccount)
      throw new Error(`Akun pengembangan "${username}" tidak ditemukan.`);

    const alreadyMatches = await bcrypt.compare(password, user.password);
    const plan = {
      mode: apply ? "apply" : "dry-run",
      username: user.username,
      role: user.cmsAccount.role,
      status: user.cmsAccount.status,
      mustChangePassword: user.cmsAccount.mustChangePassword,
      passwordLength,
      passwordAlreadyMatches: alreadyMatches,
      activeSessionsToRevoke: user.cmsAccount.sessions.length,
      shortPasswordWarning:
        passwordLength < MIN_DEV_PASSWORD_LENGTH
          ? `Password pengembangan lebih pendek dari ${MIN_DEV_PASSWORD_LENGTH} karakter; ini hanya dapat diterima di database lokal.`
          : null,
    };

    if (!apply) {
      console.log(JSON.stringify(plan, null, 2));
      if (alreadyMatches)
        console.log("Tidak ada yang perlu diubah: password sudah cocok.");
      return;
    }

    await prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: user.id },
        data: { password: await bcrypt.hash(password, 10) },
      });
      /*
       * Password berubah: naikkan `passwordVersion` supaya kredensial sementara
       * yang masih beredar (dan login yang berjalan bersamaan) tidak lagi sah,
       * lalu cabut sesi lama dan hapus material delivery terkait. Ini juga
       * menutup delivery yang menyasar akun ini maupun yang berhak
       * menampilkannya. Plaintext tidak pernah ditulis atau dicetak.
       */
      await tx.cmsAccount.update({
        where: { id: user.cmsAccount!.id },
        data: {
          passwordVersion: { increment: 1 },
          passwordChangedAt: new Date(),
        },
      });
      await tx.cmsSession.updateMany({
        where: { cmsAccountId: user.cmsAccount!.id, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      await tx.credentialDelivery.updateMany({
        where: {
          status: { in: ["AVAILABLE", "DISCLOSING"] },
          OR: [
            { targetAccountId: user.cmsAccount!.id },
            { recipientAccountId: user.cmsAccount!.id },
          ],
        },
        data: {
          status: "REVOKED",
          encryptedPayload: null,
          encryptionNonce: null,
          encryptionTag: null,
          claimedSessionId: null,
          disclosureExpiresAt: null,
          revokedAt: new Date(),
        },
      });
    });
    console.log(
      JSON.stringify(
        { ...plan, mode: "applied", passwordAlreadyMatches: true, activeSessionsToRevoke: 0 },
        null,
        2,
      ),
    );
    console.log(
      `Selesai: password "${username}" kini sama dengan DEV_ADMIN_PASSWORD pada .env.`,
    );
  } finally {
    await prisma.$disconnect();
  }
};

if (require.main === module)
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
