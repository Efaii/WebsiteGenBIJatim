"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.getCmsCredentialDelivery = exports.finishCmsCredentialDisclosure = exports.openCmsCredentialDisclosure = exports.updateCmsAccountStatus = exports.resetCmsAccountPassword = exports.createCmsAccount = exports.listCmsAccounts = void 0;
const prisma_1 = require("../lib/prisma");
const api_error_1 = require("../lib/api-error");
const request_context_middleware_1 = require("../middlewares/request-context.middleware");
const private_no_store_middleware_1 = require("../middlewares/private-no-store.middleware");
const credential_delivery_config_1 = require("../lib/credential-delivery-config");
const credential_delivery_service_1 = require("../services/credential-delivery.service");
const cms_account_provisioning_service_1 = require("../services/cms-account-provisioning.service");
/*
 * Pengelolaan akun operator CMS (khusus admin global).
 *
 * Akun operator adalah akun bersama berbasis scope: satu peran dengan satu
 * penugasan aktif (komisariat dan periode, plus divisi untuk sekretaris
 * divisi). Alur di sini hanya membuat akun Sekretaris umum/Sekretaris divisi;
 * akun Admin Global yang ada dipertahankan apa adanya dan tidak pernah
 * di-rollover, dibuat ulang, dinonaktifkan diam-diam, atau dihapus.
 *
 * Password sementara dibuat server (acak kriptografis), disimpan sebagai hash
 * bcrypt, dan diserahkan lewat satu sesi penampilan terenkripsi berbatas waktu.
 * Tidak ada endpoint yang membaca password biasa; daftar akun dan log tidak
 * pernah memuat rahasia.
 */
/** Delivery yang status EFEKTIF-nya masih dapat ditampilkan admin. */
const DISCLOSABLE_STATUSES = new Set(["AVAILABLE", "DISCLOSING"]);
/**
 * URL login tepercaya dari konfigurasi. Tidak pernah gagal keras di sini:
 * kekurangan konfigurasi sudah menolak pembuatan akun lebih dulu, dan
 * penampilan hanya mengembalikan `null` agar UI memakai tampilan cadangan.
 */
const trustedLoginUrl = () => {
    try {
        return (0, credential_delivery_config_1.loadCredentialDeliveryConfig)().loginUrl;
    }
    catch {
        return null;
    }
};
const mapAccount = (account, delivery) => {
    const active = account.assignments[0] ?? null;
    return {
        id: account.id,
        username: account.user.username,
        name: account.user.name,
        role: account.role,
        status: account.status,
        mustChangePassword: account.mustChangePassword,
        passwordChangedAt: account.passwordChangedAt,
        createdAt: account.createdAt,
        assignment: active
            ? {
                commissariatId: active.commissariatId,
                periodId: active.periodId,
                divisionId: active.divisionId,
                commissariat: active.commissariat?.name ?? null,
                period: active.period?.label ?? null,
                periodLifecycleStatus: active.period?.lifecycleStatus ?? null,
                division: active.division?.name ?? null,
                activeScopeKey: active.activeScopeKey,
            }
            : null,
        credential: delivery,
        onboarding: {
            credentialDelivery: delivery?.status ?? "NONE",
            mustChangePassword: account.mustChangePassword,
            passwordChangedAt: account.passwordChangedAt?.toISOString() ?? null,
        },
    };
};
const listCmsAccounts = async (_req, res) => {
    (0, private_no_store_middleware_1.setPrivateNoStore)(res);
    const accounts = await prisma_1.prisma.cmsAccount.findMany({
        include: {
            user: { select: { username: true, name: true } },
            assignments: {
                orderBy: { createdAt: "asc" },
                include: {
                    commissariat: { select: { name: true } },
                    period: { select: { label: true, lifecycleStatus: true } },
                    division: { select: { name: true } },
                },
            },
        },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    });
    const deliveries = await (0, credential_delivery_service_1.latestDeliveryStatusByTarget)(prisma_1.prisma, accounts.map((account) => account.id));
    return (0, request_context_middleware_1.sendSuccess)(res, accounts.map((account) => mapAccount(account, deliveries.get(account.id) ?? null)), {
        // Kesiapan deployment, bukan rahasia: UI memakai ini untuk menjelaskan
        // mengapa tombol buat akun dinonaktifkan saat konfigurasi belum lengkap.
        credentialDeliveryReady: (0, credential_delivery_config_1.credentialDeliveryConfigStatus)().ready,
        disclosureLimits: { maxSameSessionDisclosures: credential_delivery_service_1.MAX_SAME_SESSION_DISCLOSURES },
        /** URL login tepercaya untuk berkas serah-terima; bukan rahasia. */
        loginUrl: trustedLoginUrl(),
    });
};
exports.listCmsAccounts = listCmsAccounts;
/**
 * Buat akun Sekretaris umum/divisi langsung dengan scope tervalidasi.
 *
 * Body: { role, username, name, commissariatId, periodId, divisionId?, operationKey }
 * Password tidak diterima dari client; server membuat password sementara acak
 * dan mengembalikan METADATA delivery saja — isi kredensial hanya keluar lewat
 * endpoint penampilan yang terikat sesi.
 */
const createCmsAccount = async (req, res) => {
    (0, private_no_store_middleware_1.setPrivateNoStore)(res);
    const body = (req.body ?? {});
    const result = await (0, cms_account_provisioning_service_1.provisionSecretaryAccount)(req.cmsSession, body);
    return (0, request_context_middleware_1.sendSuccess)(res, result);
};
exports.createCmsAccount = createCmsAccount;
const resetCmsAccountPassword = async (req, res) => {
    (0, private_no_store_middleware_1.setPrivateNoStore)(res);
    const body = (req.body ?? {});
    if (body.newPassword !== undefined || body.password !== undefined)
        throw new api_error_1.ApiError("VALIDATION_ERROR", "Password tidak boleh dikirim dari client; sistem membuat password sementara acak.", 400, { newPassword: ["NOT_ALLOWED"] });
    const result = await (0, cms_account_provisioning_service_1.resetAccountCredential)(req.cmsSession, req.params.id, body.operationKey);
    return (0, request_context_middleware_1.sendSuccess)(res, result);
};
exports.resetCmsAccountPassword = resetCmsAccountPassword;
const updateCmsAccountStatus = async (req, res) => {
    (0, private_no_store_middleware_1.setPrivateNoStore)(res);
    const status = req.body?.status;
    if (status !== "ACTIVE" && status !== "DISABLED")
        throw new api_error_1.ApiError("VALIDATION_ERROR", "Status akun tidak valid.", 400, {
            status: ["INVALID_STATUS"],
        });
    const result = await (0, cms_account_provisioning_service_1.setAccountStatus)(req.cmsSession, req.params.id, status);
    return (0, request_context_middleware_1.sendSuccess)(res, result);
};
exports.updateCmsAccountStatus = updateCmsAccountStatus;
/* ------------------------------------------------------------------ *
 * Penampilan kredensial sekali-tampil
 * ------------------------------------------------------------------ */
const privateDisclosureResponse = (res, payload) => {
    (0, private_no_store_middleware_1.setPrivateNoStore)(res);
    res.setHeader("Pragma", "no-cache");
    res.setHeader("Expires", "0");
    return (0, request_context_middleware_1.sendSuccess)(res, payload);
};
/**
 * Buka sesi penampilan. Peringatan ditampilkan UI sebelum memanggil ini;
 * membuka daftar/halaman akun tidak pernah mengonsumsi penampilan.
 *
 * Klaim dan dekripsi terjadi di dalam SATU transaksi: reset/disable yang
 * berjalan bersamaan tidak dapat menyelipkan diri di antara keduanya, sehingga
 * kredensial yang keluar selalu milik generasi password yang masih berlaku.
 *
 * Id sesi tidak pernah dikirim client; sesi diambil dari cookie.
 */
const openCmsCredentialDisclosure = async (req, res) => {
    const session = req.cmsSession;
    /*
     * Penolakan dikembalikan dari dalam transaksi, lalu dilempar SETELAH transaksi
     * commit. Melempar dari dalam akan membatalkan transaksi — termasuk
     * penghapusan material pada penolakan terminal, sehingga delivery yang sudah
     * kedaluwarsa/dicabut tetap tersimpan lengkap dengan ciphertext-nya.
     */
    const outcome = await prisma_1.prisma.$transaction(async (tx) => {
        const opened = await (0, credential_delivery_service_1.openCredentialDisclosure)(tx, {
            deliveryId: req.params.id,
            recipientAccountId: session.cmsAccount.id,
            sessionId: session.id,
        });
        if (opened.kind === "denied")
            return opened;
        const credential = await (0, credential_delivery_service_1.readDisclosedCredential)(tx, opened.delivery);
        if (credential.kind === "denied")
            return credential;
        return { ...opened, temporaryPassword: credential.temporaryPassword };
    });
    if (outcome.kind === "denied")
        (0, credential_delivery_service_1.throwDisclosureDenial)(outcome.reason, outcome.status, outcome.message);
    const delivery = outcome.delivery;
    const target = await prisma_1.prisma.cmsAccount.findUniqueOrThrow({
        where: { id: delivery.targetAccountId },
        select: {
            role: true,
            user: { select: { username: true, name: true } },
            assignments: {
                where: { active: true },
                select: {
                    commissariat: { select: { name: true } },
                    period: { select: { label: true } },
                    division: { select: { name: true } },
                },
            },
        },
    });
    const assignment = target.assignments[0] ?? null;
    return privateDisclosureResponse(res, {
        delivery: (0, credential_delivery_service_1.toDeliveryMetadata)(delivery),
        deadline: outcome.deadline,
        retriesRemaining: outcome.retriesRemaining,
        credential: {
            username: target.user.username,
            displayName: target.user.name,
            temporaryPassword: outcome.temporaryPassword,
            role: target.role,
            scope: {
                commissariat: assignment?.commissariat?.name ?? null,
                period: assignment?.period?.label ?? null,
                division: assignment?.division?.name ?? null,
            },
            /*
             * URL login tepercaya dari konfigurasi deployment, bukan nilai yang
             * dikirim client. `null` berarti konfigurasi tidak tersedia; UI memakai
             * origin halaman hanya sebagai tampilan cadangan.
             */
            loginUrl: trustedLoginUrl(),
        },
        // Tegas: aplikasi tidak dapat membuktikan manusia menyimpan berkasnya.
        humanReceiptConfirmed: false,
        warning: "Password ini hanya ditampilkan pada sesi ini. Salin atau unduh sekarang, lalu tutup sesi. Bila hilang, buat kredensial baru lewat reset.",
    });
};
exports.openCmsCredentialDisclosure = openCmsCredentialDisclosure;
/** Tutup sesi penampilan secara eksplisit; material terenkripsi dihapus. */
const finishCmsCredentialDisclosure = async (req, res) => {
    const session = req.cmsSession;
    const finished = await prisma_1.prisma.$transaction((tx) => (0, credential_delivery_service_1.finishCredentialDisclosure)(tx, {
        deliveryId: req.params.id,
        recipientAccountId: session.cmsAccount.id,
        sessionId: session.id,
    }));
    return privateDisclosureResponse(res, { delivery: finished });
};
exports.finishCmsCredentialDisclosure = finishCmsCredentialDisclosure;
/**
 * Status satu delivery untuk penerimanya. Tidak pernah mengembalikan isi
 * kredensial dan tidak pernah mengonsumsi penampilan.
 */
const getCmsCredentialDelivery = async (req, res) => {
    const session = req.cmsSession;
    /*
     * Dua pihak sah: penerima delivery (Sekretaris umum pengaju) dan pembuatnya
     * (Admin penyetuju). Menyaring hanya dengan `recipientAccountId` membuat
     * Admin penyetuju menerima 404 untuk delivery yang justru ia setujui.
     */
    const delivery = await prisma_1.prisma.credentialDelivery.findFirst({
        where: {
            id: req.params.id,
            OR: [
                { recipientAccountId: session.cmsAccount.id },
                { createdByAccountId: session.cmsAccount.id },
            ],
        },
    });
    if (!delivery)
        throw new api_error_1.ApiError("NOT_FOUND", "Kredensial tidak ditemukan.", 404);
    /*
     * Status efektif menurut waktu, bukan kolom tersimpan: baris yang sudah lewat
     * batas tidak boleh dilaporkan `disclosable: true` hanya karena belum ada
     * penulisan yang menandainya EXPIRED (B5).
     */
    const metadata = (0, credential_delivery_service_1.effectiveDeliveryMetadata)(delivery);
    return privateDisclosureResponse(res, {
        delivery: metadata,
        disclosable: DISCLOSABLE_STATUSES.has(metadata.status),
    });
};
exports.getCmsCredentialDelivery = getCmsCredentialDelivery;
