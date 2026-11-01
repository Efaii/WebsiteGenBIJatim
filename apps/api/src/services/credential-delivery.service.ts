import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
  randomUUID,
  timingSafeEqual,
} from "node:crypto";
import { CredentialDelivery, Prisma } from "@prisma/client";
import { ApiError } from "../lib/api-error";
import {
  CredentialDeliveryConfig,
  CredentialDeliveryConfigError,
  credentialDeliveryConfigApiError,
  loadCredentialDeliveryConfig,
} from "../lib/credential-delivery-config";
import {
  decideDisclosure,
  effectiveDeliveryStatus,
  MAX_SAME_SESSION_DISCLOSURES,
  type DeliveryDenyReason,
} from "../domain/credential-delivery";

/*
 * Pengiriman kredensial sementara sekali-tampil (T04 / issue #118).
 *
 * Satu delivery = satu sesi penampilan terbatas, bukan satu klik tombol:
 * admin dapat menyalin username, menyalin password, mengunduh Markdown, lalu
 * menutup sesi secara eksplisit. Membuka daftar akun atau halaman tidak pernah
 * mengonsumsi disclosure.
 *
 * Aturan yang dikunci di modul ini:
 *  - plaintext tidak pernah disimpan: hanya AES-256-GCM (nonce 12 byte acak,
 *    tag autentikasi) dengan AAD yang mengikat id, target, penerima, versi
 *    password, dan purpose;
 *  - kunci tidak pernah diturunkan dari secret lain; konfigurasi hilang/rusak
 *    gagal tertutup (fail closed) tanpa fallback plaintext;
 *  - deadline tidak pernah diperpanjang; retry hanya mengembalikan kredensial
 *    yang sama untuk sesi terautentikasi yang sama;
 *  - delivery ambigu/kedaluwarsa tidak pernah diklaim berhasil disimpan
 *    manusia; jalur pemulihannya adalah reset.
 */

export { MAX_SAME_SESSION_DISCLOSURES };

export type CredentialDatabase = Prisma.TransactionClient;

export type CredentialMaterial = {
  username: string;
  temporaryPassword: string;
};

const NONCE_BYTES = 12;

/** Rahasia sementara: 24 byte acak kriptografis, tanpa karakter ambigu ASCII. */
export const generateTemporaryPassword = (): string =>
  randomBytes(24).toString("base64url");

/** Satu arah untuk kunci operasi idempoten; kunci mentah tidak pernah disimpan. */
export const hashOperationKey = (operationKey: string): string =>
  createHash("sha256").update(operationKey).digest("hex");

export const hashRequestFingerprint = (parts: Array<string | null | undefined>): string =>
  createHash("sha256")
    .update(parts.map((part) => part ?? "").join("\u0000"))
    .digest("hex");

const credentialDeliveryError = (error: unknown): never => {
  if (error instanceof CredentialDeliveryConfigError) {
    const mapped = credentialDeliveryConfigApiError(error);
    throw new ApiError(mapped.code, mapped.message, mapped.status);
  }
  throw error;
};

export const requireCredentialDeliveryConfig = (
  env: NodeJS.ProcessEnv = process.env,
): CredentialDeliveryConfig => {
  try {
    return loadCredentialDeliveryConfig(env);
  } catch (error) {
    return credentialDeliveryError(error);
  }
};

/**
 * AAD mengikat ciphertext ke identitas delivery-nya, sehingga memindahkan
 * ciphertext antar baris (atau ke penerima lain) selalu gagal dekripsi.
 */
const buildAdditionalData = (input: {
  id: string;
  purpose: string;
  targetAccountId: string;
  recipientAccountId: string;
  passwordVersion: number;
  keyVersion: string;
}): Buffer =>
  Buffer.from(
    [
      "genbi-credential-delivery",
      input.keyVersion,
      input.id,
      input.purpose,
      input.targetAccountId,
      input.recipientAccountId,
      String(input.passwordVersion),
    ].join("\u0000"),
    "utf8",
  );

type SealedCredential = {
  encryptedPayload: string;
  encryptionNonce: string;
  encryptionTag: string;
};

const sealCredential = (
  config: CredentialDeliveryConfig,
  delivery: {
    id: string;
    purpose: string;
    targetAccountId: string;
    recipientAccountId: string;
    passwordVersion: number;
  },
  secret: string,
): SealedCredential => {
  const nonce = randomBytes(NONCE_BYTES);
  const cipher = createCipheriv("aes-256-gcm", config.key, nonce);
  cipher.setAAD(buildAdditionalData({ ...delivery, keyVersion: config.keyVersion }));
  const payload = Buffer.concat([
    cipher.update(secret, "utf8"),
    cipher.final(),
  ]);
  return {
    encryptedPayload: payload.toString("base64"),
    encryptionNonce: nonce.toString("base64"),
    encryptionTag: cipher.getAuthTag().toString("base64"),
  };
};

const openSealedCredential = (
  config: CredentialDeliveryConfig,
  delivery: {
    id: string;
    purpose: string;
    targetAccountId: string;
    recipientAccountId: string;
    passwordVersion: number;
    keyVersion: string;
    encryptedPayload: string;
    encryptionNonce: string;
    encryptionTag: string;
  },
): string => {
  if (delivery.keyVersion !== config.keyVersion)
    throw new Error("Credential delivery was sealed with a different key version.");
  const decipher = createDecipheriv(
    "aes-256-gcm",
    config.key,
    Buffer.from(delivery.encryptionNonce, "base64"),
  );
  decipher.setAAD(buildAdditionalData(delivery));
  decipher.setAuthTag(Buffer.from(delivery.encryptionTag, "base64"));
  return Buffer.concat([
    decipher.update(Buffer.from(delivery.encryptedPayload, "base64")),
    decipher.final(),
  ]).toString("utf8");
};

/** Metadata yang aman ditampilkan; tidak pernah memuat ciphertext atau kunci. */
export type CredentialDeliveryMetadata = {
  id: string;
  purpose: CredentialDelivery["purpose"];
  status: CredentialDelivery["status"];
  targetAccountId: string;
  recipientAccountId: string;
  /**
   * Akun pembuat delivery. Ikut dibaca layar pengajuan karena pembuat (Admin
   * penyetuju) juga berhak menampilkan kredensial, di samping penerimanya.
   */
  createdByAccountId: string;
  passwordVersion: number;
  expiresAt: Date;
  disclosureExpiresAt: Date | null;
  retryCount: number;
  claimedAt: Date | null;
  completedAt: Date | null;
  expiredAt: Date | null;
  revokedAt: Date | null;
  createdAt: Date;
  /** Selalu false sampai admin menutup sesi; bukti simpan manusia tidak diklaim. */
  humanReceiptConfirmed: false;
};

export const toDeliveryMetadata = (
  delivery: CredentialDelivery,
): CredentialDeliveryMetadata => ({
  id: delivery.id,
  purpose: delivery.purpose,
  status: delivery.status,
  targetAccountId: delivery.targetAccountId,
  recipientAccountId: delivery.recipientAccountId,
  createdByAccountId: delivery.createdByAccountId,
  passwordVersion: delivery.passwordVersion,
  expiresAt: delivery.expiresAt,
  disclosureExpiresAt: delivery.disclosureExpiresAt,
  retryCount: delivery.retryCount,
  claimedAt: delivery.claimedAt,
  completedAt: delivery.completedAt,
  expiredAt: delivery.expiredAt,
  revokedAt: delivery.revokedAt,
  createdAt: delivery.createdAt,
  humanReceiptConfirmed: false,
});

const addSeconds = (from: Date, seconds: number): Date =>
  new Date(from.getTime() + seconds * 1000);

/**
 * Status efektif baris delivery. Kebijakannya ada di
 * `domain/credential-delivery` supaya dapat diuji tanpa database.
 */
export const deliveryStatusOf = (
  delivery: Pick<CredentialDelivery, "status" | "expiresAt" | "disclosureExpiresAt">,
  now: Date = new Date(),
): CredentialDelivery["status"] =>
  effectiveDeliveryStatus(
    {
      status: delivery.status,
      expiresAt: delivery.expiresAt,
      disclosureExpiresAt: delivery.disclosureExpiresAt,
    },
    now,
  );

/**
 * Metadata kredensial dengan status EFEKTIF menurut waktu, bukan kolom
 * tersimpan.
 *
 * Kolom `status` hanya berubah ketika ada penulisan (reset, disable, penutupan
 * sesi, pembersihan oportunistik). Sebuah delivery yang sudah lewat
 * `expiresAt`/`disclosureExpiresAt` tetap terbaca `AVAILABLE`/`DISCLOSING`
 * sampai ada penulisan berikutnya — dan pembacaan itu yang membuat UI
 * menawarkan membuka kredensial yang sebenarnya sudah kedaluwarsa (defect B5).
 * Semua permukaan BACA memakai fungsi ini supaya "ditawarkan untuk dibuka"
 * selalu berarti "masih berlaku sekarang". Penulisan tetap memakai aturan
 * terkunci di `openCredentialDisclosure`/`finishCredentialDisclosure`.
 */
export const effectiveDeliveryMetadata = (
  delivery: CredentialDelivery,
  now: Date = new Date(),
): CredentialDeliveryMetadata => ({
  ...toDeliveryMetadata(delivery),
  status: deliveryStatusOf(delivery, now),
});

/**
 * Buat satu delivery terenkripsi. Wajib dipanggil di dalam transaksi kanonik
 * yang juga menulis akun/password, sehingga kegagalan enkripsi tidak pernah
 * meninggalkan akun tanpa kredensial yang bisa diserahkan.
 */
export const createCredentialDelivery = async (
  db: CredentialDatabase,
  input: {
    purpose: CredentialDelivery["purpose"];
    targetAccountId: string;
    recipientAccountId: string;
    createdByAccountId: string;
    passwordVersion: number;
    temporaryPassword: string;
  },
  env: NodeJS.ProcessEnv = process.env,
): Promise<CredentialDelivery> => {
  const config = requireCredentialDeliveryConfig(env);
  const id = randomUUID();
  const sealed = sealCredential(
    config,
    {
      id,
      purpose: input.purpose,
      targetAccountId: input.targetAccountId,
      recipientAccountId: input.recipientAccountId,
      passwordVersion: input.passwordVersion,
    },
    input.temporaryPassword,
  );
  const now = new Date();
  return db.credentialDelivery.create({
    data: {
      id,
      purpose: input.purpose,
      status: "AVAILABLE",
      targetAccountId: input.targetAccountId,
      recipientAccountId: input.recipientAccountId,
      createdByAccountId: input.createdByAccountId,
      passwordVersion: input.passwordVersion,
      keyVersion: config.keyVersion,
      expiresAt: addSeconds(now, config.availabilityTtlSeconds),
      ...sealed,
    },
  });
};

/**
 * Hapus material terenkripsi sambil mempertahankan metadata keputusan/audit.
 * Dipakai reset, ganti password, disable, expiry, dan penyelesaian sesi.
 */
export const eraseDeliveryMaterial = async (
  db: CredentialDatabase,
  where: Prisma.CredentialDeliveryWhereInput,
  terminal: "COMPLETED" | "EXPIRED" | "REVOKED",
): Promise<number> => {
  const now = new Date();
  const result = await db.credentialDelivery.updateMany({
    where: { ...where, status: { in: ["AVAILABLE", "DISCLOSING"] } },
    data: {
      status: terminal,
      encryptedPayload: null,
      encryptionNonce: null,
      encryptionTag: null,
      claimedSessionId: null,
      disclosureExpiresAt: null,
      completedAt: terminal === "COMPLETED" ? now : null,
      expiredAt: terminal === "EXPIRED" ? now : null,
      revokedAt: terminal === "REVOKED" ? now : null,
    },
  });
  return result.count;
};

/** Semua delivery target dicabut saat password target berubah atau akun mati. */
export const revokeDeliveriesForTarget = (
  db: CredentialDatabase,
  targetAccountId: string,
): Promise<number> => eraseDeliveryMaterial(db, { targetAccountId }, "REVOKED");

/** Disable juga mencabut kelayakan penerima, bukan hanya target delivery. */
export const revokeDeliveriesForRecipient = (
  db: CredentialDatabase,
  recipientAccountId: string,
): Promise<number> => eraseDeliveryMaterial(db, { recipientAccountId }, "REVOKED");

/** Pembersihan oportunistik material kedaluwarsa; tidak mengubah metadata lain. */
export const expireStaleDeliveries = async (
  db: CredentialDatabase,
  now: Date = new Date(),
): Promise<number> => {
  const result = await db.credentialDelivery.updateMany({
    where: {
      status: { in: ["AVAILABLE", "DISCLOSING"] },
      OR: [
        { expiresAt: { lte: now } },
        { status: "DISCLOSING", disclosureExpiresAt: { lte: now } },
      ],
    },
    data: {
      status: "EXPIRED",
      encryptedPayload: null,
      encryptionNonce: null,
      encryptionTag: null,
      claimedSessionId: null,
      disclosureExpiresAt: null,
      expiredAt: now,
    },
  });
  return result.count;
};

const lockDelivery = async (
  db: CredentialDatabase,
  deliveryId: string,
): Promise<CredentialDelivery> => {
  // Kunci baris FOR UPDATE: hanya satu penampilan/penutupan yang boleh menang.
  const rows = await db.$queryRaw<CredentialDelivery[]>`
    SELECT * FROM CredentialDelivery WHERE id = ${deliveryId} FOR UPDATE
  `;
  const delivery = rows[0];
  if (!delivery) throw new ApiError("NOT_FOUND", "Kredensial tidak ditemukan.", 404);
  return delivery;
};

const recoveryGuidance =
  "Gunakan tombol reset kredensial untuk membuat password sementara baru. Password lama tidak dapat ditampilkan lagi.";

export type DisclosureResult = {
  delivery: CredentialDelivery;
  status: CredentialDelivery["status"];
  deadline: Date | null;
  retriesRemaining: number;
};

/**
 * Hasil penampilan: terbuka, atau ditolak.
 *
 * Penolakan sengaja BUKAN `throw`. Jalur penolakan menghapus material pada
 * keadaan terminal; kalau galat dilempar dari dalam transaksi pemanggil,
 * penghapusan itu ikut ter-rollback dan delivery terminal tetap AVAILABLE
 * lengkap dengan ciphertext-nya. Pemanggil melempar galatnya SETELAH transaksi
 * commit — lihat `throwDisclosureDenial`.
 */
export type DisclosureOutcome =
  | ({ kind: "opened" } & DisclosureResult)
  | { kind: "denied"; reason: DeliveryDenyReason; status: number; message?: string };

/** Hasil dekripsi material kredensial. */
export type CredentialReadOutcome =
  | { kind: "opened"; temporaryPassword: string }
  | { kind: "denied"; reason: DeliveryDenyReason | "MATERIAL_UNREADABLE"; status: number; message?: string };

/**
 * Ubah penolakan menjadi galat HTTP. Dipanggil SETELAH transaksi penampilan
 * selesai, bukan di dalamnya.
 *
 * Ditulis sebagai deklarasi `function`, bukan arrow const: hanya deklarasi
 * fungsi yang membuat TypeScript menyempitkan tipe setelah pemanggilan ini,
 * sehingga pemanggil tahu cabang "ditolak" sudah berakhir.
 */
export function throwDisclosureDenial(
  reason: DeliveryDenyReason | "MATERIAL_UNREADABLE",
  status: number,
  message?: string,
): never {
  const resolved =
    message ??
    (reason === "MATERIAL_UNREADABLE"
      ? "Kredensial sementara tidak dapat dibuka kembali dengan konfigurasi kunci saat ini."
      : (DISCLOSURE_DENY_MESSAGES[reason] ?? "Kredensial ini tidak dapat ditampilkan."));
  throw new ApiError(
    reason === "WRONG_RECIPIENT" ? "FORBIDDEN" : "CONFLICT",
    `${resolved} ${recoveryGuidance}`,
    status,
  );
}

/**
 * Tolak permintaan penampilan. Dikembalikan (bukan hanya dipanggil) supaya
 * kontrol-alur TypeScript tahu cabang ini tidak pernah jatuh ke bawah.
 *
 * Hanya dipakai untuk penolakan yang TIDAK mendahului penghapusan material di
 * dalam transaksi; jalur yang menghapus material mengembalikan hasil dan
 * dilempar oleh pemanggil lewat `throwDisclosureDenial`.
 */
/**
 * Buka satu sesi penampilan. Klaim atomik AVAILABLE -> DISCLOSING yang terikat
 * ke `sessionId`; penerima yang sama pada sesi berbeda tidak dapat mengklaim
 * ulang setelah DISCLOSING.
 *
 * Keputusan izin/tolak dihitung `decideDisclosure` (domain murni); fungsi ini
 * hanya menjalankan efek sampingnya di dalam transaksi terkunci.
 */
export const openCredentialDisclosure = async (
  db: CredentialDatabase,
  input: {
    deliveryId: string;
    recipientAccountId: string;
    sessionId: string;
  },
  env: NodeJS.ProcessEnv = process.env,
): Promise<DisclosureOutcome> => {
  const config = requireCredentialDeliveryConfig(env);
  const now = new Date();
  const locked = await lockDelivery(db, input.deliveryId);

  const target = await db.cmsAccount.findUnique({
    where: { id: locked.targetAccountId },
    select: { passwordVersion: true, status: true },
  });

  const decision = decideDisclosure({
    delivery: {
      status: locked.status,
      expiresAt: locked.expiresAt,
      disclosureExpiresAt: locked.disclosureExpiresAt,
      claimedSessionId: locked.claimedSessionId,
      retryCount: locked.retryCount,
      passwordVersion: locked.passwordVersion,
      currentPasswordVersion: target?.passwordVersion ?? -1,
      recipientAccountId: locked.recipientAccountId,
      createdByAccountId: locked.createdByAccountId,
      targetAccountActive: target?.status === "ACTIVE",
    },
    requestingRecipientAccountId: input.recipientAccountId,
    requestingSessionId: input.sessionId,
    now,
    disclosureTtlSeconds: config.disclosureTtlSeconds,
  });

  if (decision.kind === "deny") {
    const terminal: "REVOKED" | "EXPIRED" | null =
      decision.reason === "EXPIRED"
        ? "EXPIRED"
        : decision.reason === "REVOKED" ||
            decision.reason === "TARGET_INACTIVE" ||
            decision.reason === "PASSWORD_ROTATED"
          ? "REVOKED"
          : null;
    if (terminal) await eraseDeliveryMaterial(db, { id: locked.id }, terminal);
    /*
     * DIKEMBALIKAN, bukan dilempar: melempar dari sini membatalkan transaksi
     * pemanggil beserta penghapusan material yang baru saja dijalankan.
     */
    return { kind: "denied", reason: decision.reason, status: decision.status };
  }

  if (decision.kind === "retry") {
    const updated = await db.credentialDelivery.update({
      where: { id: locked.id },
      data: { retryCount: { increment: 1 } },
    });
    return {
      kind: "opened",
      delivery: updated,
      status: "DISCLOSING",
      deadline: updated.disclosureExpiresAt,
      retriesRemaining: MAX_SAME_SESSION_DISCLOSURES - updated.retryCount,
    };
  }

  const claimed = await db.credentialDelivery.update({
    where: { id: locked.id },
    data: {
      status: "DISCLOSING",
      claimedSessionId: input.sessionId,
      claimedAt: now,
      disclosureExpiresAt: decision.deadline,
      retryCount: 0,
    },
  });
  return {
    kind: "opened",
    delivery: claimed,
    status: "DISCLOSING",
    deadline: decision.deadline,
    retriesRemaining: MAX_SAME_SESSION_DISCLOSURES,
  };
};

/** Pesan penolakan per alasan; semuanya mengarahkan ke jalur reset. */
const DISCLOSURE_DENY_MESSAGES: Record<string, string> = {
  WRONG_RECIPIENT: "Kredensial ini bukan milik akun Anda.",
  EXPIRED: "Kredensial sementara ini sudah kedaluwarsa.",
  REVOKED: "Kredensial sementara ini sudah dibatalkan.",
  COMPLETED: "Sesi penampilan kredensial ini sudah ditutup.",
  TARGET_INACTIVE: "Akun tujuan tidak aktif lagi.",
  PASSWORD_ROTATED: "Password akun ini sudah diganti sejak kredensial dibuat.",
  HELD_BY_OTHER_SESSION:
    "Kredensial ini sedang ditampilkan pada sesi lain. Tutup sesi itu lebih dulu.",
  RETRY_LIMIT:
    "Batas penampilan ulang pada sesi ini sudah tercapai; kredensial tidak ditampilkan lagi.",
};

/**
 * Dekripsi material untuk delivery yang sudah diklaim. Kegagalan dekripsi
 * (kunci berganti/rusak) mencabut delivery dan mengarahkan ke reset — tidak
 * pernah menebak atau membuat ulang password.
 */
export const readDisclosedCredential = async (
  db: CredentialDatabase,
  delivery: CredentialDelivery,
  env: NodeJS.ProcessEnv = process.env,
): Promise<CredentialReadOutcome> => {
  const config = requireCredentialDeliveryConfig(env);
  const { encryptedPayload, encryptionNonce, encryptionTag } = delivery;
  /*
   * Kegagalan di sini MENGEMBALIKAN penolakan, bukan melempar: penghapusan
   * material di bawah harus bertahan, dan lemparan akan membatalkan transaksi
   * pemanggil beserta penghapusan itu.
   */
  if (!encryptedPayload || !encryptionNonce || !encryptionTag) {
    await eraseDeliveryMaterial(db, { id: delivery.id }, "REVOKED");
    return {
      kind: "denied",
      reason: "MATERIAL_UNREADABLE",
      status: 409,
      message: "Material kredensial sudah dihapus.",
    };
  }
  try {
    return {
      kind: "opened",
      temporaryPassword: openSealedCredential(config, {
        id: delivery.id,
        purpose: delivery.purpose,
        targetAccountId: delivery.targetAccountId,
        recipientAccountId: delivery.recipientAccountId,
        passwordVersion: delivery.passwordVersion,
        keyVersion: delivery.keyVersion,
        encryptedPayload,
        encryptionNonce,
        encryptionTag,
      }),
    };
  } catch {
    await eraseDeliveryMaterial(db, { id: delivery.id }, "REVOKED");
    return { kind: "denied", reason: "MATERIAL_UNREADABLE", status: 409 };
  }
};

/**
 * Tutup sesi penampilan secara eksplisit: COMPLETED + hapus material.
 * Idempoten — penutupan ulang tidak mengubah apa pun dan tidak pernah
 * "memulihkan" kredensial yang sudah ditutup.
 */
export const finishCredentialDisclosure = async (
  db: CredentialDatabase,
  input: { deliveryId: string; recipientAccountId: string; sessionId: string },
): Promise<CredentialDeliveryMetadata> => {
  const now = new Date();
  const locked = await lockDelivery(db, input.deliveryId);
  /*
   * Dua pihak sah: penerima delivery (Sekretaris umum pengaju) dan pembuatnya
   * (Admin penyetuju). Memeriksa penerima saja membuat Admin yang membuka sesi
   * penampilan tidak dapat menutupnya kembali.
   */
  if (
    locked.recipientAccountId !== input.recipientAccountId &&
    locked.createdByAccountId !== input.recipientAccountId
  )
    throw new ApiError("FORBIDDEN", "Kredensial ini bukan milik akun Anda.", 403);
  if (locked.status === "COMPLETED") return toDeliveryMetadata(locked);
  if (locked.status === "DISCLOSING" && locked.claimedSessionId && locked.claimedSessionId !== input.sessionId)
    throw new ApiError(
      "CONFLICT",
      "Sesi penampilan ini dipegang sesi lain; tidak ada yang ditutup.",
      409,
    );
  const current = deliveryStatusOf(locked, now);
  if (current === "DISCLOSING") {
    // Sesi ditutup oleh admin: COMPLETED dan material dihapus.
    await eraseDeliveryMaterial(db, { id: locked.id }, "COMPLETED");
  } else {
    /*
     * Menutup delivery yang tidak sedang ditampilkan (AVAILABLE belum pernah
     * dibuka, atau sudah lewat waktu) tidak pernah menjadi COMPLETED: tidak ada
     * penampilan untuk diselesaikan. Materialnya tetap dihapus supaya tidak ada
     * sisa terenkripsi.
     */
    const terminal: "EXPIRED" | "REVOKED" = current === "EXPIRED" ? "EXPIRED" : "REVOKED";
    await eraseDeliveryMaterial(db, { id: locked.id }, terminal);
  }
  const after = await db.credentialDelivery.findUniqueOrThrow({ where: { id: locked.id } });
  return toDeliveryMetadata(after);
};

/**
 * Delivery yang boleh ditutup/dibaca oleh akun ini.
 *
 * Dua pihak sah: penerima delivery (Sekretaris umum pengaju) dan pembuatnya
 * (Admin penyetuju). Memfilter hanya dengan `recipientAccountId` membuat Admin
 * yang membuka sesi penampilan tidak dapat menutupnya kembali.
 */
export const findDeliveryForRecipient = async (
  db: CredentialDatabase,
  deliveryId: string,
  accountId: string,
): Promise<CredentialDelivery | null> =>
  db.credentialDelivery.findFirst({
    where: {
      id: deliveryId,
      OR: [{ recipientAccountId: accountId }, { createdByAccountId: accountId }],
    },
  });

/**
 * Status delivery terbaru untuk sekumpulan akun target, dipakai halaman akun
 * untuk membedakan "kredensial tersedia" dari "sudah selesai" dan "wajib ganti
 * password". Tidak pernah memuat ciphertext.
 *
 * Status yang dikembalikan adalah status EFEKTIF menurut waktu, sehingga baris
 * yang sudah lewat batas tidak pernah ditawarkan untuk dibuka (B5).
 *
 * Pemanggil dapat mengirim klien biasa maupun `tx`; hanya delegate
 * `credentialDelivery` yang dibutuhkan.
 */
export const latestDeliveryStatusByTarget = async (
  db: Pick<CredentialDatabase, "credentialDelivery">,
  targetAccountIds: string[],
  now: Date = new Date(),
): Promise<Map<string, CredentialDeliveryMetadata>> => {
  if (targetAccountIds.length === 0) return new Map();
  const rows = await db.credentialDelivery.findMany({
    where: { targetAccountId: { in: targetAccountIds } },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
  });
  const map = new Map<string, CredentialDeliveryMetadata>();
  for (const row of rows)
    if (!map.has(row.targetAccountId))
      map.set(row.targetAccountId, effectiveDeliveryMetadata(row, now));
  return map;
};

/** Bentuk aman untuk perbandingan kunci pada pengujian rotasi. */
export const constantTimeEqual = (a: string, b: string): boolean => {
  const left = Buffer.from(a, "utf8");
  const right = Buffer.from(b, "utf8");
  return left.length === right.length && timingSafeEqual(left, right);
};
