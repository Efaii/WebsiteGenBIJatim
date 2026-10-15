"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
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
const node_crypto_1 = require("node:crypto");
const client_1 = require("@prisma/client");
const bcrypt_1 = __importDefault(require("bcrypt"));
const ALLOWED_DATABASES = ["genbi_jatim_initial_production"];
const DEV_ACCOUNTS = [
    "admin-dev",
    "sekdiv-dev",
    "sekdiv-its",
    "sekretaris-dev",
    "disabled-dev",
];
const prisma = new client_1.PrismaClient();
function databaseName() {
    const url = process.env.DATABASE_URL ?? "";
    try {
        return decodeURIComponent(new URL(url).pathname.replace(/^\//, ""));
    }
    catch {
        throw new Error("DATABASE_URL tidak valid.");
    }
}
function approvalFor(username, database) {
    return (0, node_crypto_1.createHash)("sha256")
        .update(`provision-production-admin:${username}:${database}`)
        .digest("hex");
}
async function main() {
    const apply = process.argv.includes("--apply");
    const username = (process.env.ADMIN_USERNAME ?? "").trim();
    const password = process.env.ADMIN_PASSWORD ?? "";
    const database = databaseName();
    if (!ALLOWED_DATABASES.includes(database)) {
        throw new Error(`Database "${database}" tidak diizinkan. Skrip ini hanya untuk: ${ALLOWED_DATABASES.join(", ")}.`);
    }
    if (!username)
        throw new Error("ADMIN_USERNAME wajib diisi (username admin produksi).");
    if (DEV_ACCOUNTS.includes(username.toLowerCase()))
        throw new Error("ADMIN_USERNAME tidak boleh memakai nama akun pengembangan.");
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
            willDisable: Boolean(account.cmsAccount && account.cmsAccount.status !== "DISABLED"),
        })),
    };
    if (!apply) {
        console.log(JSON.stringify(plan, null, 2));
        return;
    }
    if (process.env.PRODUCTION_ADMIN_APPROVAL !== approval) {
        throw new Error("PRODUCTION_ADMIN_APPROVAL tidak cocok; jalankan tanpa --apply untuk melihat nilai yang diperlukan.");
    }
    const passwordHash = await bcrypt_1.default.hash(password, 10);
    const existing = await prisma.user.findUnique({ where: { username } });
    const existingCmsAccount = existing
        ? await prisma.cmsAccount.findUnique({
            where: { userId: existing.id },
            include: {
                assignments: {
                    where: { active: true },
                    select: { id: true, commissariatId: true, periodId: true, divisionId: true },
                },
            },
        })
        : null;
    /*
     * Guard role conversion: skrip ini hanya boleh mempromosikan akun global atau
     * membuatnya dari nol. Akun berscope (sekretaris) tidak pernah diubah menjadi
     * ADMIN_GLOBAL di sini — itu akan melewati pemeriksaan scope/uniqueness dan
     * meninggalkan `activeScopeKey` yang basi.
     */
    if (existingCmsAccount &&
        (existingCmsAccount.role !== "ADMIN_GLOBAL" || existingCmsAccount.assignments.length > 0)) {
        throw new Error(`Akun "${username}" sudah dipakai sebagai akun berscope (role=${existingCmsAccount.role}, penugasan aktif=${existingCmsAccount.assignments.length}). Skrip ini menolak mengubahnya menjadi ADMIN_GLOBAL; pilih username admin global lain.`);
    }
    /*
     * Seluruh perubahan akun admin dan penonaktifan akun pengembangan terjadi
     * dalam satu transaksi: status, rilis `activeScopeKey`, pencabutan sesi, dan
     * pencabutan material kredensial yang menyasar/milik akun tersebut. Akun
     * berscope milik akun yang dinonaktifkan tidak dihapus — hanya dilepas
     * kuncinya supaya riwayat dan kepemilikan konten tetap utuh.
     */
    const result = await prisma.$transaction(async (tx) => {
        const admin = existing
            ? await tx.user.update({
                where: { id: existing.id },
                data: {
                    password: passwordHash,
                    name: "Super Admin",
                    role: "ADMIN_GLOBAL",
                },
            })
            : await tx.user.create({
                data: {
                    username,
                    password: passwordHash,
                    name: "Super Admin",
                    role: "ADMIN_GLOBAL",
                },
            });
        const previousVersion = existingCmsAccount?.passwordVersion ?? 0;
        await tx.cmsAccount.upsert({
            where: { userId: admin.id },
            update: {
                role: "ADMIN_GLOBAL",
                status: "ACTIVE",
                mustChangePassword: true,
                passwordVersion: previousVersion + 1,
                passwordChangedAt: new Date(),
            },
            create: {
                userId: admin.id,
                role: "ADMIN_GLOBAL",
                status: "ACTIVE",
                mustChangePassword: true,
                passwordVersion: 1,
                passwordChangedAt: new Date(),
            },
        });
        const adminAccount = await tx.cmsAccount.findUniqueOrThrow({
            where: { userId: admin.id },
            select: { id: true },
        });
        // Password admin berubah: sesi lama dan kredensial sementara yang terkait
        // tidak boleh tetap berlaku.
        const revokedSessions = await tx.cmsSession.updateMany({
            where: { cmsAccountId: adminAccount.id, revokedAt: null },
            data: { revokedAt: new Date() },
        });
        const revokedDeliveries = await tx.credentialDelivery.updateMany({
            where: {
                status: { in: ["AVAILABLE", "DISCLOSING"] },
                OR: [
                    { targetAccountId: adminAccount.id },
                    { recipientAccountId: adminAccount.id },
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
        const disabledAccounts = [];
        for (const account of devAccounts) {
            if (account.username === username || !account.cmsAccount)
                continue;
            if (account.cmsAccount.status !== "DISABLED") {
                await tx.cmsAssignment.updateMany({
                    where: { cmsAccountId: account.cmsAccount.id, activeScopeKey: { not: null } },
                    data: { activeScopeKey: null },
                });
                await tx.cmsAccount.update({
                    where: { id: account.cmsAccount.id },
                    data: { status: "DISABLED" },
                });
                await tx.cmsSession.updateMany({
                    where: { cmsAccountId: account.cmsAccount.id, revokedAt: null },
                    data: { revokedAt: new Date() },
                });
                await tx.credentialDelivery.updateMany({
                    where: {
                        status: { in: ["AVAILABLE", "DISCLOSING"] },
                        OR: [
                            { targetAccountId: account.cmsAccount.id },
                            { recipientAccountId: account.cmsAccount.id },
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
                disabledAccounts.push(account.username);
            }
        }
        const activeGlobalAdmins = await tx.cmsAccount.count({
            where: { role: "ADMIN_GLOBAL", status: "ACTIVE" },
        });
        if (activeGlobalAdmins < 1) {
            throw new Error("Tidak ada ADMIN_GLOBAL aktif setelah provisioning; periksa database secara manual.");
        }
        return {
            adminCreated: !existing,
            disabledAccounts,
            activeGlobalAdmins,
            revokedSessions: revokedSessions.count,
            revokedDeliveries: revokedDeliveries.count,
        };
    });
    console.log(JSON.stringify({
        ...plan,
        applied: true,
        ...result,
        note: "Sesi lama tidak dihapus: SESSION_COOKIE_SECRET produksi berbeda sehingga cookie dev tidak dapat diverifikasi.",
    }, null, 2));
}
main()
    .then(() => prisma.$disconnect())
    .catch(async (error) => {
    console.error(JSON.stringify({
        status: "failed",
        reason: error instanceof Error ? error.message : String(error),
    }, null, 2));
    await prisma.$disconnect();
    process.exit(1);
});
