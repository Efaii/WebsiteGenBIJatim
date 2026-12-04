/*
 * Pengelolaan akun operator CMS dan pengiriman kredensialnya. Hanya Admin Global.
 *
 * Aturan yang mengikat di berkas ini:
 *  - Kredensial TIDAK PERNAH dikembalikan sebagai nilai; yang keluar hanya
 *    tautan sekali pakai dan metadata (`setPrivateNoStore` dipanggil eksplisit).
 *  - Pembuatan akun gagal-tertutup bila konfigurasi pengiriman kredensial tidak
 *    sah (`credentialDeliveryConfigStatus`), alih-alih membuat akun yang
 *    kredensialnya tidak dapat diserahkan.
 *  - Penonaktifan assignment dan reset password menaikkan `passwordVersion`,
 *    sehingga sesi dan pengiriman kredensial generasi lama tidak dapat dipakai.
 */import { Response } from "express";
import { CmsRole } from "@prisma/client";
import { prisma } from "../lib/prisma";
import { ApiError } from "../lib/api-error";
import { CmsRequest } from "../middlewares/cms-session.middleware";
import { sendSuccess } from "../middlewares/request-context.middleware";
import { setPrivateNoStore } from "../middlewares/private-no-store.middleware";
import {
  credentialDeliveryConfigStatus,
  loadCredentialDeliveryConfig,
} from "../lib/credential-delivery-config";
import {
  MAX_SAME_SESSION_DISCLOSURES,
  effectiveDeliveryMetadata,
  finishCredentialDisclosure,
  latestDeliveryStatusByTarget,
  openCredentialDisclosure,
  readDisclosedCredential,
  throwDisclosureDenial,
  toDeliveryMetadata,
  type CredentialDeliveryMetadata,
} from "../services/credential-delivery.service";
import {
  provisionSecretaryAccount,
  resetAccountCredential,
  setAccountStatus,
} from "../services/cms-account-provisioning.service";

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
const trustedLoginUrl = (): string | null => {
  try {
    return loadCredentialDeliveryConfig().loginUrl;
  } catch {
    return null;
  }
};

type AccountListRow = {
  id: string;
  username: string;
  name: string;
  role: CmsRole;
  status: "ACTIVE" | "DISABLED";
  mustChangePassword: boolean;
  passwordChangedAt: Date | null;
  createdAt: Date;
  assignment: {
    commissariatId: string | null;
    periodId: string | null;
    divisionId: string | null;
    commissariat: string | null;
    period: string | null;
    periodLifecycleStatus: "OPEN" | "CLOSED" | null;
    division: string | null;
    activeScopeKey: string | null;
  } | null;
  /** Ketersediaan kredensial sementara; metadata saja, tanpa isi. */
  credential: CredentialDeliveryMetadata | null;
  /** Fakta terpisah: delivery selesai ≠ pemilik akun sudah login/ganti. */
  onboarding: {
    credentialDelivery: "NONE" | "AVAILABLE" | "DISCLOSING" | "COMPLETED" | "EXPIRED" | "REVOKED";
    mustChangePassword: boolean;
    passwordChangedAt: string | null;
  };
};

const mapAccount = (
  account: {
    id: string;
    role: CmsRole;
    status: "ACTIVE" | "DISABLED";
    mustChangePassword: boolean;
    passwordChangedAt: Date | null;
    createdAt: Date;
    user: { username: string; name: string };
    assignments: Array<{
      commissariatId: string | null;
      periodId: string | null;
      divisionId: string | null;
      activeScopeKey: string | null;
      commissariat: { name: string } | null;
      period: { label: string; lifecycleStatus: "OPEN" | "CLOSED" } | null;
      division: { name: string } | null;
    }>;
  },
  delivery: CredentialDeliveryMetadata | null,
): AccountListRow => {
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

export const listCmsAccounts = async (_req: CmsRequest, res: Response) => {
  setPrivateNoStore(res);
  const accounts = await prisma.cmsAccount.findMany({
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

  const deliveries = await latestDeliveryStatusByTarget(
    prisma,
    accounts.map((account) => account.id),
  );

  return sendSuccess(
    res,
    accounts.map((account) => mapAccount(account, deliveries.get(account.id) ?? null)),
    {
      // Kesiapan deployment, bukan rahasia: UI memakai ini untuk menjelaskan
      // mengapa tombol buat akun dinonaktifkan saat konfigurasi belum lengkap.
      credentialDeliveryReady: credentialDeliveryConfigStatus().ready,
      disclosureLimits: { maxSameSessionDisclosures: MAX_SAME_SESSION_DISCLOSURES },
      /** URL login tepercaya untuk berkas serah-terima; bukan rahasia. */
      loginUrl: trustedLoginUrl(),
    },
  );
};

/**
 * Buat akun Sekretaris umum/divisi langsung dengan scope tervalidasi.
 *
 * Body: { role, username, name, commissariatId, periodId, divisionId?, operationKey }
 * Password tidak diterima dari client; server membuat password sementara acak
 * dan mengembalikan METADATA delivery saja — isi kredensial hanya keluar lewat
 * endpoint penampilan yang terikat sesi.
 */
export const createCmsAccount = async (req: CmsRequest, res: Response) => {
  setPrivateNoStore(res);
  const body = (req.body ?? {}) as Record<string, unknown>;
  const result = await provisionSecretaryAccount(req.cmsSession!, body);
  return sendSuccess(res, result);
};

export const resetCmsAccountPassword = async (req: CmsRequest, res: Response) => {
  setPrivateNoStore(res);
  const body = (req.body ?? {}) as Record<string, unknown>;
  if (body.newPassword !== undefined || body.password !== undefined)
    throw new ApiError(
      "VALIDATION_ERROR",
      "Password tidak boleh dikirim dari client; sistem membuat password sementara acak.",
      400,
      { newPassword: ["NOT_ALLOWED"] },
    );
  const result = await resetAccountCredential(
    req.cmsSession!,
    req.params.id,
    body.operationKey,
  );
  return sendSuccess(res, result);
};

export const updateCmsAccountStatus = async (req: CmsRequest, res: Response) => {
  setPrivateNoStore(res);
  const status = req.body?.status;
  if (status !== "ACTIVE" && status !== "DISABLED")
    throw new ApiError("VALIDATION_ERROR", "Status akun tidak valid.", 400, {
      status: ["INVALID_STATUS"],
    });
  const result = await setAccountStatus(req.cmsSession!, req.params.id, status);
  return sendSuccess(res, result);
};

/* ------------------------------------------------------------------ *
 * Penampilan kredensial sekali-tampil
 * ------------------------------------------------------------------ */

const privateDisclosureResponse = (
  res: Response,
  payload: Record<string, unknown>,
) => {
  setPrivateNoStore(res);
  res.setHeader("Pragma", "no-cache");
  res.setHeader("Expires", "0");
  return sendSuccess(res, payload);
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
export const openCmsCredentialDisclosure = async (req: CmsRequest, res: Response) => {
  const session = req.cmsSession!;
  /*
   * Penolakan dikembalikan dari dalam transaksi, lalu dilempar SETELAH transaksi
   * commit. Melempar dari dalam akan membatalkan transaksi — termasuk
   * penghapusan material pada penolakan terminal, sehingga delivery yang sudah
   * kedaluwarsa/dicabut tetap tersimpan lengkap dengan ciphertext-nya.
   */
  const outcome = await prisma.$transaction(async (tx) => {
    const opened = await openCredentialDisclosure(tx, {
      deliveryId: req.params.id,
      recipientAccountId: session.cmsAccount.id,
      sessionId: session.id,
    });
    if (opened.kind === "denied") return opened;
    const credential = await readDisclosedCredential(tx, opened.delivery);
    if (credential.kind === "denied") return credential;
    return { ...opened, temporaryPassword: credential.temporaryPassword };
  });
  if (outcome.kind === "denied")
    throwDisclosureDenial(outcome.reason, outcome.status, outcome.message);
  const delivery = outcome.delivery;

  const target = await prisma.cmsAccount.findUniqueOrThrow({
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
    delivery: toDeliveryMetadata(delivery),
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
    warning:
      "Password ini hanya ditampilkan pada sesi ini. Salin atau unduh sekarang, lalu tutup sesi. Bila hilang, buat kredensial baru lewat reset.",
  });
};

/** Tutup sesi penampilan secara eksplisit; material terenkripsi dihapus. */
export const finishCmsCredentialDisclosure = async (req: CmsRequest, res: Response) => {
  const session = req.cmsSession!;
  const finished = await prisma.$transaction((tx) =>
    finishCredentialDisclosure(tx, {
      deliveryId: req.params.id,
      recipientAccountId: session.cmsAccount.id,
      sessionId: session.id,
    }),
  );
  return privateDisclosureResponse(res, { delivery: finished });
};

/**
 * Status satu delivery untuk penerimanya. Tidak pernah mengembalikan isi
 * kredensial dan tidak pernah mengonsumsi penampilan.
 */
export const getCmsCredentialDelivery = async (req: CmsRequest, res: Response) => {
  const session = req.cmsSession!;
  /*
   * Dua pihak sah: penerima delivery (Sekretaris umum pengaju) dan pembuatnya
   * (Admin penyetuju). Menyaring hanya dengan `recipientAccountId` membuat
   * Admin penyetuju menerima 404 untuk delivery yang justru ia setujui.
   */
  const delivery = await prisma.credentialDelivery.findFirst({
    where: {
      id: req.params.id,
      OR: [
        { recipientAccountId: session.cmsAccount.id },
        { createdByAccountId: session.cmsAccount.id },
      ],
    },
  });
  if (!delivery) throw new ApiError("NOT_FOUND", "Kredensial tidak ditemukan.", 404);
  /*
   * Status efektif menurut waktu, bukan kolom tersimpan: baris yang sudah lewat
   * batas tidak boleh dilaporkan `disclosable: true` hanya karena belum ada
   * penulisan yang menandainya EXPIRED (B5).
   */
  const metadata = effectiveDeliveryMetadata(delivery);
  return privateDisclosureResponse(res, {
    delivery: metadata,
    disclosable: DISCLOSABLE_STATUSES.has(metadata.status),
  });
};
