/*
 * Kebijakan siklus hidup kredensial sementara — murni, tanpa Prisma/crypto.
 *
 * Dipisahkan supaya aturan "satu sesi penampilan terbatas" dapat diuji tanpa
 * database maupun kunci enkripsi. Implementasi kripto dan transaksi ada di
 * `services/credential-delivery.service.ts`.
 */

export type DeliveryStatus =
  | "AVAILABLE"
  | "DISCLOSING"
  | "COMPLETED"
  | "EXPIRED"
  | "REVOKED";

export type DeliveryPurpose = "CREATE" | "RESET";

/** Jumlah respons penampilan tambahan dalam sesi yang sama. */
export const MAX_SAME_SESSION_DISCLOSURES = 3;

export type DeliveryFacts = {
  status: DeliveryStatus;
  expiresAt: Date;
  disclosureExpiresAt: Date | null;
  claimedSessionId: string | null;
  retryCount: number;
  /** Versi password akun tujuan saat delivery dibuat. */
  passwordVersion: number;
  /** Versi password akun tujuan saat ini. */
  currentPasswordVersion: number;
  recipientAccountId: string;
  /**
   * Akun yang MEMBUAT delivery (penyetuju pengajuan, atau Admin pembuat langsung).
   *
   * Delivery pengajuan punya DUA pihak yang sah menampilkan kredensial: pengaju
   * (yang akan menyerahkan kata sandi ke sekretaris divisi) dan Admin yang
   * menyetujui. Keduanya dinamai terpisah, sedangkan sekretaris lain tetap
   * ditolak — lihat `decideDisclosure`.
   */
  createdByAccountId: string | null;
  targetAccountActive: boolean;
};

export type DeliveryDecision =
  | { kind: "open"; deadline: Date }
  | { kind: "retry"; deadline: Date; retriesRemaining: number }
  | { kind: "deny"; reason: DeliveryDenyReason; status: number };

export type DeliveryDenyReason =
  | "EXPIRED"
  | "REVOKED"
  | "COMPLETED"
  | "WRONG_RECIPIENT"
  | "TARGET_INACTIVE"
  | "PASSWORD_ROTATED"
  | "HELD_BY_OTHER_SESSION"
  | "RETRY_LIMIT";

/**
 * Status efektif: waktu selalu diperhitungkan, bukan hanya kolom status.
 * Delivery yang lewat batas dianggap EXPIRED walau kolomnya belum diperbarui.
 */
export const effectiveDeliveryStatus = (
  delivery: Pick<DeliveryFacts, "status" | "expiresAt" | "disclosureExpiresAt">,
  now: Date,
): DeliveryStatus => {
  if (delivery.status === "COMPLETED" || delivery.status === "REVOKED" || delivery.status === "EXPIRED")
    return delivery.status;
  if (delivery.expiresAt <= now) return "EXPIRED";
  if (delivery.status === "DISCLOSING" && delivery.disclosureExpiresAt && delivery.disclosureExpiresAt <= now)
    return "EXPIRED";
  return delivery.status;
};

/**
 * Putuskan permintaan penampilan. Aturan yang dikunci:
 *  - hanya PENERIMA atau PEMBUAT delivery yang boleh menampilkan; sekretaris
 *    lain tidak pernah dapat membukanya;
 *  - penerima yang sama pada sesi BERBEDA tidak dapat mengambil alih DISCLOSING;
 *  - retry hanya untuk sesi pengklaim, dibatasi, dan tidak memperpanjang deadline;
 *  - deadline tidak pernah melampaui masa berlaku asli delivery.
 */
export const decideDisclosure = (input: {
  delivery: DeliveryFacts;
  requestingRecipientAccountId: string;
  requestingSessionId: string;
  now: Date;
  disclosureTtlSeconds: number;
  maxRetries?: number;
}): DeliveryDecision => {
  const maxRetries = input.maxRetries ?? MAX_SAME_SESSION_DISCLOSURES;
  const status = effectiveDeliveryStatus(input.delivery, input.now);

  /*
   * Dua pihak sah, bukan satu.
   *
   * Pada delivery hasil PERSETUJUAN pengajuan, pengaju (Sekretaris umum) adalah
   * yang menyerahkan kata sandi sementara ke sekretaris divisi — itulah langkah
   * runbook-nya. Sebelum ini hanya pembuat delivery (Admin penyetuju) yang
   * dikenali, sehingga tombol "Serahkan kredensial" yang DITAWARKAN ke pengaju
   * selalu dijawab 403. Keduanya kini diterima; pihak ketiga tetap ditolak.
   */
  const isRecipient = input.requestingRecipientAccountId === input.delivery.recipientAccountId;
  const isCreator =
    input.delivery.createdByAccountId !== null &&
    input.requestingRecipientAccountId === input.delivery.createdByAccountId;
  if (!isRecipient && !isCreator)
    return { kind: "deny", reason: "WRONG_RECIPIENT", status: 403 };
  if (status === "EXPIRED") return { kind: "deny", reason: "EXPIRED", status: 409 };
  if (status === "REVOKED") return { kind: "deny", reason: "REVOKED", status: 409 };
  if (status === "COMPLETED") return { kind: "deny", reason: "COMPLETED", status: 409 };
  if (!input.delivery.targetAccountActive)
    return { kind: "deny", reason: "TARGET_INACTIVE", status: 409 };
  if (input.delivery.passwordVersion !== input.delivery.currentPasswordVersion)
    return { kind: "deny", reason: "PASSWORD_ROTATED", status: 409 };

  if (input.delivery.status === "DISCLOSING") {
    if (input.delivery.claimedSessionId !== input.requestingSessionId)
      return { kind: "deny", reason: "HELD_BY_OTHER_SESSION", status: 409 };
    if (input.delivery.retryCount >= maxRetries)
      return { kind: "deny", reason: "RETRY_LIMIT", status: 409 };
    return {
      kind: "retry",
      // Deadline tidak pernah diperpanjang oleh retry.
      deadline: input.delivery.disclosureExpiresAt ?? input.delivery.expiresAt,
      retriesRemaining: maxRetries - input.delivery.retryCount,
    };
  }

  const requested = new Date(input.now.getTime() + input.disclosureTtlSeconds * 1000);
  return {
    kind: "open",
    deadline: input.delivery.expiresAt < requested ? input.delivery.expiresAt : requested,
  };
};

/** Deadline penutupan hanya boleh dipersempit, tidak pernah diperlebar. */
export const clampDeadline = (candidate: Date, hardLimit: Date): Date =>
  candidate < hardLimit ? candidate : hardLimit;

/**
 * Apakah password baru secara efektif sama dengan yang lama? Perbandingan
 * sebenarnya memakai `bcrypt.compare`; helper ini hanya menegaskan bahwa
 * kesamaan string bukan satu-satunya pemeriksaan yang diperlukan.
 */
export const isTriviallyUnchanged = (currentPassword: string, newPassword: string): boolean =>
  currentPassword === newPassword;

/**
 * bcrypt memotong input setelah 72 byte, sehingga dua password dapat "sama"
 * secara efektif. Fungsi ini menyatakan apakah dua nilai dapat dibedakan
 * setelah aturan pemotongan diterapkan.
 */
export const collapseForBcrypt = (password: string): Buffer =>
  Buffer.from(password, "utf8").subarray(0, 72);

export const passwordsCollapseToSameHash = (a: string, b: string): boolean =>
  collapseForBcrypt(a).equals(collapseForBcrypt(b));
