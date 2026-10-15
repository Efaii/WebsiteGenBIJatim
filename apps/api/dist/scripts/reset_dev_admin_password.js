"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.resolveDevPassword = exports.assertDevAccount = exports.assertDevEnvironment = exports.MIN_DEV_PASSWORD_LENGTH = exports.DEV_ACCOUNTS = void 0;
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
require("dotenv/config");
const client_1 = require("@prisma/client");
const bcrypt_1 = __importDefault(require("bcrypt"));
/** Akun pengembangan bawaan dump deployment; sengaja sama dengan daftar di provision_production_admin.ts. */
exports.DEV_ACCOUNTS = [
    "admin-dev",
    "sekdiv-dev",
    "sekdiv-its",
    "sekretaris-dev",
    "disabled-dev",
];
exports.MIN_DEV_PASSWORD_LENGTH = 8;
const assertDevEnvironment = (nodeEnv) => {
    if (["staging", "production"].includes(nodeEnv ?? ""))
        throw new Error(`Skrip ini hanya untuk pengembangan; NODE_ENV=${nodeEnv}. Gunakan provision_production_admin.ts untuk akun produksi.`);
};
exports.assertDevEnvironment = assertDevEnvironment;
const assertDevAccount = (username) => {
    if (!exports.DEV_ACCOUNTS.includes(username.toLowerCase()))
        throw new Error(`Akun "${username}" bukan akun pengembangan (${exports.DEV_ACCOUNTS.join(", ")}). Skrip ini tidak mengubah akun lain.`);
};
exports.assertDevAccount = assertDevAccount;
const resolveDevPassword = (env) => {
    const password = env.DEV_ADMIN_PASSWORD ?? "";
    if (!password)
        throw new Error("DEV_ADMIN_PASSWORD belum diisi di apps/api/.env; tidak ada yang bisa direset.");
    return password;
};
exports.resolveDevPassword = resolveDevPassword;
const main = async () => {
    const apply = process.argv.includes("--apply");
    (0, exports.assertDevEnvironment)(process.env.NODE_ENV);
    const username = (process.env.DEV_ADMIN_USERNAME ?? "admin-dev").trim();
    (0, exports.assertDevAccount)(username);
    const password = (0, exports.resolveDevPassword)(process.env);
    const passwordLength = password.length;
    const prisma = new client_1.PrismaClient();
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
        const alreadyMatches = await bcrypt_1.default.compare(password, user.password);
        const plan = {
            mode: apply ? "apply" : "dry-run",
            username: user.username,
            role: user.cmsAccount.role,
            status: user.cmsAccount.status,
            mustChangePassword: user.cmsAccount.mustChangePassword,
            passwordLength,
            passwordAlreadyMatches: alreadyMatches,
            activeSessionsToRevoke: user.cmsAccount.sessions.length,
            shortPasswordWarning: passwordLength < exports.MIN_DEV_PASSWORD_LENGTH
                ? `Password pengembangan lebih pendek dari ${exports.MIN_DEV_PASSWORD_LENGTH} karakter; ini hanya dapat diterima di database lokal.`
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
                data: { password: await bcrypt_1.default.hash(password, 10) },
            });
            /*
             * Password berubah: naikkan `passwordVersion` supaya kredensial sementara
             * yang masih beredar (dan login yang berjalan bersamaan) tidak lagi sah,
             * lalu cabut sesi lama dan hapus material delivery terkait. Ini juga
             * menutup delivery yang menyasar akun ini maupun yang berhak
             * menampilkannya. Plaintext tidak pernah ditulis atau dicetak.
             */
            await tx.cmsAccount.update({
                where: { id: user.cmsAccount.id },
                data: {
                    passwordVersion: { increment: 1 },
                    passwordChangedAt: new Date(),
                },
            });
            await tx.cmsSession.updateMany({
                where: { cmsAccountId: user.cmsAccount.id, revokedAt: null },
                data: { revokedAt: new Date() },
            });
            await tx.credentialDelivery.updateMany({
                where: {
                    status: { in: ["AVAILABLE", "DISCLOSING"] },
                    OR: [
                        { targetAccountId: user.cmsAccount.id },
                        { recipientAccountId: user.cmsAccount.id },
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
        console.log(JSON.stringify({ ...plan, mode: "applied", passwordAlreadyMatches: true, activeSessionsToRevoke: 0 }, null, 2));
        console.log(`Selesai: password "${username}" kini sama dengan DEV_ADMIN_PASSWORD pada .env.`);
    }
    finally {
        await prisma.$disconnect();
    }
};
if (require.main === module)
    main().catch((error) => {
        console.error(error instanceof Error ? error.message : error);
        process.exitCode = 1;
    });
