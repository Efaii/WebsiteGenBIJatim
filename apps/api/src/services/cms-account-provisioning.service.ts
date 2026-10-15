import bcrypt from "bcrypt";
import { CmsRole, Prisma } from "@prisma/client";
import { prisma } from "../lib/prisma";
import { ApiError } from "../lib/api-error";
import { CmsSession } from "../middlewares/cms-session.middleware";
import { assertPeriodOpen } from "./period-lifecycle.service";
import {
  BCRYPT_COST,
  MAX_PASSWORD_BYTES,
  MIN_PASSWORD_LENGTH,
  computeActiveScopeKey,
  findClientSuppliedSecret,
  isValidAccountUsername,
  passwordShapeIssue,
} from "../domain/account-scope";
import {
  CredentialDeliveryMetadata,
  createCredentialDelivery,
  expireStaleDeliveries,
  generateTemporaryPassword,
  hashOperationKey,
  hashRequestFingerprint,
  revokeDeliveriesForRecipient,
  revokeDeliveriesForTarget,
  toDeliveryMetadata,
  MAX_SAME_SESSION_DISCLOSURES,
} from "./credential-delivery.service";

/*
 * Layanan transaksi kanonik untuk akun operator CMS (T04 / issue #118).
 *
 * Semua penulis akun/penugasan aplikasi melewati modul ini supaya invariant
 * berikut dipegang di satu tempat:
 *  - provisioning tahunan hanya membuat akun SEKRETARIS_UMUM/SEKRETARIS_DIVISI;
 *    ADMIN_GLOBAL tidak pernah di-rollover, dibuat ulang, atau dinonaktifkan
 *    diam-diam oleh alur ini;
 *  - satu akun peran aktif per scope operasional, ditegakkan `activeScopeKey`
 *    (unik) di dalam transaksi yang sama — bukan oleh trigger lintas tabel;
 *  - password sementara acak kriptografis + wajib ganti + delivery terenkripsi
 *    dibuat atomik, sehingga kegagalan tidak meninggalkan akun setengah siap;
 *  - reset/ganti password/disable mencabut sesi lama dan material delivery lama
 *    dalam satu transaksi;
 *  - operasi create/reset idempoten melalui klaim `AccountOperation`.
 *
 * `prisma.$transaction` dipakai langsung; tidak ada proxy Prisma global dan
 * setiap helper menerima `tx` eksplisit.
 */

export { MAX_PASSWORD_BYTES, MIN_PASSWORD_LENGTH };

export type ProvisionableRole = typeof CmsRole.SEKRETARIS_UMUM | typeof CmsRole.SEKRETARIS_DIVISI;

export const PROVISIONABLE_ROLES: readonly ProvisionableRole[] = [
  CmsRole.SEKRETARIS_UMUM,
  CmsRole.SEKRETARIS_DIVISI,
] as const;

export const OPERATION_KIND = {
  createAccount: "CMS_ACCOUNT_CREATE",
  resetCredential: "CMS_ACCOUNT_CREDENTIAL_RESET",
} as const;

export type AccountScope = {
  commissariatId: string;
  periodId: string;
  divisionId: string | null;
};

export type AccountScopeLabels = AccountScope & {
  commissariatName: string;
  periodLabel: string;
  periodLifecycleStatus: "OPEN" | "CLOSED";
  divisionName: string | null;
};

export type CredentialDatabase = Prisma.TransactionClient;

const text = (value: unknown): string => (typeof value === "string" ? value.trim() : "");

const validationError = (message: string, fields?: Record<string, string[]>) =>
  new ApiError("VALIDATION_ERROR", message, 400, fields);

export const isUniqueViolation = (error: unknown, target?: string): boolean => {
  if (typeof error !== "object" || error === null) return false;
  const candidate = error as { code?: unknown; meta?: { target?: unknown } };
  if (candidate.code !== "P2002") return false;
  if (!target) return true;
  const raw = candidate.meta?.target;
  const fields = Array.isArray(raw) ? raw.map(String) : [String(raw ?? "")];
  return fields.some((field) => field.includes(target));
};

/**
 * Kunci kanonik "satu akun peran per scope". ADMIN_GLOBAL tidak berscope,
 * sehingga tidak pernah memegang kunci ini. Implementasi kebijakannya ada di
 * `domain/account-scope` supaya skrip inventaris memakai aturan yang sama.
 */
export { computeActiveScopeKey };

const scopeConflict = (role: CmsRole, labels: AccountScopeLabels): ApiError =>
  new ApiError(
    "CONFLICT",
    role === CmsRole.SEKRETARIS_UMUM
      ? `Sudah ada akun Sekretaris umum aktif untuk ${labels.commissariatName} periode ${labels.periodLabel}. Nonaktifkan atau pakai akun itu alih-alih membuat yang baru.`
      : `Sudah ada akun Sekretaris divisi aktif untuk ${labels.divisionName ?? "divisi tersebut"} pada ${labels.commissariatName} periode ${labels.periodLabel}. Nonaktifkan atau pakai akun itu alih-alih membuat yang baru.`,
    409,
  );

/**
 * Validasi relasi Komisariat–Periode–Divisi di server. Client tidak boleh
 * menentukan scope yang bertentangan dengan data master.
 */
export const resolveAccountScope = async (
  db: CredentialDatabase,
  role: CmsRole,
  raw: { commissariatId?: unknown; periodId?: unknown; divisionId?: unknown },
): Promise<AccountScopeLabels> => {
  if (!PROVISIONABLE_ROLES.includes(role as ProvisionableRole))
    throw validationError(
      "Alur ini hanya membuat akun Sekretaris umum atau Sekretaris divisi.",
      { role: ["INVALID_ROLE"] },
    );

  const commissariatId = text(raw.commissariatId);
  const periodId = text(raw.periodId);
  if (!commissariatId || !periodId)
    throw validationError("Komisariat dan periode wajib dipilih.", {
      commissariatId: commissariatId ? [] : ["REQUIRED"],
      periodId: periodId ? [] : ["REQUIRED"],
      scope: ["REQUIRED"],
    });

  const [commissariat, period] = await Promise.all([
    db.commissariat.findUnique({
      where: { id: commissariatId },
      select: { id: true, name: true },
    }),
    db.period.findUnique({
      where: { id: periodId },
      select: { id: true, label: true, commissariatId: true, lifecycleStatus: true },
    }),
  ]);
  if (!commissariat)
    throw validationError("Komisariat tidak ditemukan.", {
      commissariatId: ["NOT_FOUND"],
    });
  if (!period || period.commissariatId !== commissariatId)
    throw validationError("Periode tersebut bukan milik komisariat yang dipilih.", {
      periodId: ["INVALID_SCOPE"],
    });

  if (role === CmsRole.SEKRETARIS_UMUM)
    return {
      commissariatId,
      periodId,
      divisionId: null,
      commissariatName: commissariat.name,
      periodLabel: period.label,
      periodLifecycleStatus: period.lifecycleStatus,
      divisionName: null,
    };

  const divisionId = text(raw.divisionId);
  if (!divisionId)
    throw validationError("Divisi wajib dipilih.", { divisionId: ["REQUIRED"] });
  const division = await db.division.findFirst({
    where: { id: divisionId, commissariatId, periodId },
    select: { id: true, name: true },
  });
  if (!division)
    throw validationError("Divisi tidak termasuk komisariat dan periode yang dipilih.", {
      divisionId: ["INVALID_DIVISION"],
    });

  return {
    commissariatId,
    periodId,
    divisionId: division.id,
    commissariatName: commissariat.name,
    periodLabel: period.label,
    periodLifecycleStatus: period.lifecycleStatus,
    divisionName: division.name,
  };
};

/** Validasi format password baru; menolak input yang tidak dapat dibedakan bcrypt. */
export const assertPasswordShape = (password: string, field: string): void => {
  const issue = passwordShapeIssue(password);
  if (issue === "MIN_LENGTH")
    throw validationError(
      `Password minimal ${MIN_PASSWORD_LENGTH} karakter.`,
      { [field]: ["MIN_LENGTH"] },
    );
  if (issue === "TOO_LONG")
    throw validationError(
      `Password maksimal ${MAX_PASSWORD_BYTES} byte agar tidak dipotong oleh penyimpanan hash.`,
      { [field]: ["TOO_LONG"] },
    );
};

/**
 * Password sementara tidak boleh bertahan sebagai password permanen. Perbandingan
 * memakai bcrypt, bukan kesamaan string: "TempPass123" dan "TempPass123xxxx"
 * (di luar 72 byte bcrypt) harus sama-sama ditolak.
 */
export const assertPasswordEffectivelyChanged = async (
  newPassword: string,
  currentHash: string,
): Promise<void> => {
  // bcrypt.compare sudah menangani pemotongan 72 byte: password baru yang
  // hanya berbeda setelah byte ke-72 tetap dianggap sama dan ditolak. Input
  // yang lebih panjang dari 72 byte sendiri sudah ditolak `assertPasswordShape`.
  if (await bcrypt.compare(newPassword, currentHash))
    throw validationError(
      "Password baru harus berbeda dari password saat ini.",
      { newPassword: ["SAME_AS_CURRENT"] },
    );
};

export const hashPassword = (password: string): Promise<string> =>
  bcrypt.hash(password, BCRYPT_COST);

/** Kunci baris akun; dipakai semua jalur yang mengubah kredensial/status. */
const lockAccount = async (
  db: CredentialDatabase,
  cmsAccountId: string,
): Promise<{
  id: string;
  role: CmsRole;
  status: "ACTIVE" | "DISABLED";
  mustChangePassword: boolean;
  passwordVersion: number;
  userId: string;
}> => {
  const rows = await db.$queryRaw<
    Array<{
      id: string;
      role: CmsRole;
      status: "ACTIVE" | "DISABLED";
      mustChangePassword: boolean | number;
      passwordVersion: number;
      userId: string;
    }>
  >`SELECT id, role, status, mustChangePassword, passwordVersion, userId FROM CmsAccount WHERE id = ${cmsAccountId} FOR UPDATE`;
  const account = rows[0];
  if (!account) throw new ApiError("NOT_FOUND", "Akun tidak ditemukan.", 404);
  return {
    ...account,
    mustChangePassword: Boolean(account.mustChangePassword),
    passwordVersion: Number(account.passwordVersion ?? 0),
  };
};

const audit = async (
  db: CredentialDatabase,
  actorAccountId: string,
  data: {
    action: string;
    entityId: string;
    scope?: Partial<AccountScope>;
    oldStatus?: string;
    newStatus?: string;
    metadata?: Prisma.InputJsonValue;
  },
) => {
  await db.auditEvent.create({
    data: {
      cmsAccountId: actorAccountId,
      action: data.action,
      entity: "CMS_ACCOUNT",
      entityId: data.entityId,
      oldStatus: data.oldStatus ?? null,
      newStatus: data.newStatus ?? null,
      commissariatId: data.scope?.commissariatId ?? null,
      periodId: data.scope?.periodId ?? null,
      divisionId: data.scope?.divisionId ?? null,
      metadata: data.metadata ?? Prisma.JsonNull,
    },
  });
};

type OperationClaimInput = {
  actorAccountId: string;
  sessionId: string;
  operationKind: string;
  operationKey: string;
  fingerprintParts: Array<string | null | undefined>;
};

type OperationReplay = {
  state: "replay";
  resultingAccountId: string | null;
  resultingDeliveryId: string | null;
  responseSnapshot: Prisma.JsonValue | null;
};

type OperationClaimed = { state: "claimed"; id: string };

const readOperation = async (
  db: CredentialDatabase,
  input: Pick<OperationClaimInput, "sessionId" | "operationKind" | "operationKey">,
) =>
  db.accountOperation.findUnique({
    where: {
      authenticatedSessionId_operationKind_operationKeyHash: {
        authenticatedSessionId: input.sessionId,
        operationKind: input.operationKind,
        operationKeyHash: hashOperationKey(input.operationKey),
      },
    },
  });

const fingerprintOf = (input: OperationClaimInput): string =>
  hashRequestFingerprint([input.operationKind, ...input.fingerprintParts]);

const replayOrConflict = (
  record: { requestFingerprint: string; resultingAccountId: string | null; resultingDeliveryId: string | null; responseSnapshot: Prisma.JsonValue | null },
  fingerprint: string,
): OperationReplay => {
  if (record.requestFingerprint !== fingerprint)
    throw new ApiError(
      "CONFLICT",
      "Kunci operasi ini sudah dipakai untuk permintaan yang berbeda. Muat ulang halaman lalu ulangi dengan kunci operasi baru.",
      409,
    );
  return {
    state: "replay",
    resultingAccountId: record.resultingAccountId,
    resultingDeliveryId: record.resultingDeliveryId,
    responseSnapshot: record.responseSnapshot,
  };
};

/**
 * Klaim idempotensi di dalam transaksi. Kunci unik
 * `[authenticatedSessionId, operationKind, operationKeyHash]` adalah penengah
 * balapan; pre-check hanya membuat pesan lebih ramah.
 */
const claimOperation = async (
  db: CredentialDatabase,
  input: OperationClaimInput,
): Promise<OperationClaimed | OperationReplay> => {
  const operationKey = text(input.operationKey);
  if (!operationKey || operationKey.length > 200)
    throw validationError(
      "Kunci operasi wajib dikirim agar percobaan ulang tidak membuat akun atau kredensial kedua.",
      { operationKey: ["REQUIRED"] },
    );
  const fingerprint = fingerprintOf(input);
  const existing = await readOperation(db, input);
  if (existing) return replayOrConflict(existing, fingerprint);
  const created = await db.accountOperation.create({
    data: {
      actorAccountId: input.actorAccountId,
      authenticatedSessionId: input.sessionId,
      operationKind: input.operationKind,
      operationKeyHash: hashOperationKey(operationKey),
      requestFingerprint: fingerprint,
    },
  });
  return { state: "claimed", id: created.id };
};

const completeOperation = async (
  db: CredentialDatabase,
  operationId: string,
  result: {
    resultingAccountId: string;
    resultingDeliveryId: string;
    responseSnapshot: Prisma.InputJsonValue;
  },
) => {
  await db.accountOperation.update({
    where: { id: operationId },
    data: {
      resultingAccountId: result.resultingAccountId,
      resultingDeliveryId: result.resultingDeliveryId,
      responseSnapshot: result.responseSnapshot,
    },
  });
};

/**
 * Snapshot idempoten harus JSON-safe. Tanggal disimpan sebagai ISO-8601 supaya
 * bentuk yang diputar ulang sama dengan yang dilihat client lewat `res.json()`
 * (Date selalu diserialisasi menjadi string pada respons HTTP).
 */
const toJsonSnapshot = <T>(value: T): Prisma.InputJsonValue =>
  JSON.parse(
    JSON.stringify(value, (_key, item) =>
      item instanceof Date ? item.toISOString() : item,
    ),
  ) as Prisma.InputJsonValue;

/**
 * Tandai snapshot tersimpan sebagai pemutaran ulang.
 *
 * Snapshot dibangun saat operasi BENAR-BENAR berjalan, jadi ia selalu memuat
 * `replayed: false`. Mengembalikannya apa adanya membuat pemutaran ulang
 * mengaku sebagai pembuatan baru: UI memberi tahu admin bahwa akun "dibuat"
 * padahal tidak ada baris yang ditulis. Flag-nya dibalik di sini, satu tempat
 * untuk keempat jalur pemutaran ulang.
 */
const asReplay = <T extends { replayed: boolean }>(snapshot: Prisma.JsonValue): T => ({
  ...(snapshot as unknown as T),
  replayed: true,
});

export type ProvisionedAccount = {
  id: string;
  username: string;
  name: string;
  role: CmsRole;
  status: "ACTIVE";
  mustChangePassword: true;
  scope: AccountScope;
  scopeLabels: {
    commissariat: string;
    period: string;
    periodLifecycleStatus: "OPEN" | "CLOSED";
    division: string | null;
  };
  delivery: CredentialDeliveryMetadata;
  loginUrl: string | null;
  replayed: boolean;
};

export const assertUsernameShape = (username: string): void => {
  if (!isValidAccountUsername(username))
    throw validationError(
      "Username hanya boleh huruf kecil, angka, titik, garis bawah, atau strip (3 sampai 31 karakter).",
      { username: ["INVALID_FORMAT"] },
    );
};

/** Kunci scope dilepas saat pemiliknya tidak lagi aktif; histori tetap utuh. */
export const releaseAccountScopeKey = async (
  db: CredentialDatabase,
  cmsAccountId: string,
): Promise<void> => {
  await db.cmsAssignment.updateMany({
    where: { cmsAccountId, activeScopeKey: { not: null } },
    data: { activeScopeKey: null },
  });
};

/**
 * Cari akun AKTIF lain yang sudah memegang scope operasional yang sama.
 *
 * Dua bentuk pemeriksaan, keduanya diperlukan:
 *  1. lewat `activeScopeKey` (jalur cepat, menghasilkan pesan ramah);
 *  2. lewat tuple scope + role akun pemilik (menangkap baris warisan yang belum
 *     di-backfill, sehingga aturan tetap berlaku sebelum backfill dijalankan).
 *
 * Index unik tetap penengah balapan yang sebenarnya; pre-check hanya membuat
 * pesan lebih ramah dan menutup celah sebelum backfill.
 */
const findScopeHolder = async (
  db: CredentialDatabase,
  input: {
    assignmentId: string;
    role: CmsRole;
    scopeKey: string;
    labels: AccountScopeLabels;
  },
): Promise<{ id: string; cmsAccountId: string } | null> => {
  const byKey = await db.cmsAssignment.findFirst({
    where: { activeScopeKey: input.scopeKey, NOT: { id: input.assignmentId } },
    select: { id: true, cmsAccountId: true },
  });
  if (byKey) return byKey;
  return db.cmsAssignment.findFirst({
    where: {
      NOT: { id: input.assignmentId },
      active: true,
      commissariatId: input.labels.commissariatId,
      periodId: input.labels.periodId,
      divisionId: input.role === CmsRole.SEKRETARIS_DIVISI ? input.labels.divisionId : null,
      cmsAccount: { role: input.role, status: "ACTIVE" },
    },
    select: { id: true, cmsAccountId: true },
  });
};

/** Satu klaim scope per akun aktif; index unik yang memutuskan balapan. */
const claimScopeKey = async (
  db: CredentialDatabase,
  input: {
    assignmentId: string;
    role: CmsRole;
    labels: AccountScopeLabels;
  },
): Promise<void> => {
  const key = computeActiveScopeKey(input.role, input.labels);
  if (!key) return;
  const conflicting = await findScopeHolder(db, {
    assignmentId: input.assignmentId,
    role: input.role,
    scopeKey: key,
    labels: input.labels,
  });
  if (conflicting) throw scopeConflict(input.role, input.labels);
  try {
    await db.cmsAssignment.update({
      where: { id: input.assignmentId },
      data: { activeScopeKey: key },
    });
  } catch (error) {
    if (isUniqueViolation(error, "activeScopeKey")) throw scopeConflict(input.role, input.labels);
    throw error;
  }
};

/**
 * Bentuk input provisioning. Diekspor bersama `provisionSecretaryAccountTx`
 * supaya pemanggil yang menyusun transaksinya sendiri memakai bentuk yang sama
 * persis dengan jalur HTTP — bukan salinan yang bisa menyimpang.
 */
export type ProvisionInput = {
  actorAccountId: string;
  actorSessionId: string;
  /**
   * Akun yang berhak menampilkan kredensial sementara.
   *
   * Kosong berarti pembuatnya sendiri — perilaku jalur HTTP Admin (pembuatan
   * langsung). Persetujuan PENGAJUAN mengisinya dengan pengaju, karena
   * Sekretaris umum pengajulah yang menyerahkan kata sandi ke sekretaris divisi;
   * Admin penyetuju tetap dapat membukanya lewat `createdByAccountId`.
   */
  recipientAccountId?: string;
  role: unknown;
  username: unknown;
  name: unknown;
  commissariatId?: unknown;
  periodId?: unknown;
  divisionId?: unknown;
  operationKey: unknown;
  /** Fingerprint sudah dinormalkan di pemanggil supaya jalur pemulihan memakai nilai yang sama. */
  fingerprintParts: string[];
};

export const assertNoClientSecrets = (body: Record<string, unknown>): void => {
  const field = findClientSuppliedSecret(body);
  if (field)
    throw validationError(
      "Password tidak boleh dikirim dari client; sistem membuat password sementara acak.",
      { [field]: ["NOT_ALLOWED"] },
    );
};

/**
 * Komposisi provisioning di dalam transaksi milik PEMANGGIL.
 *
 * Diekspor untuk tiket yang harus menyatukan keputusan dan pembuatan akun dalam
 * satu transaksi (mis. persetujuan pengajuan akun T05). Pemanggil bertanggung
 * jawab menyediakan `db` sebagai `TransactionClient` yang sedang aktif dan
 * memakai `db` itu untuk seluruh penulisan lain di transaksi yang sama.
 *
 * Jalur ini TIDAK menutup transaksi sendiri: kalau pemanggil menggulung
 * transaksinya, akun, penugasan, dan delivery ikut tergulung — itulah alasan
 * ekspornya ada, supaya "pengajuan disetujui" dan "akun dibuat" tidak dapat
 * terpisah.
 */
export const provisionSecretaryAccountTx = async (
  db: CredentialDatabase,
  input: ProvisionInput,
): Promise<ProvisionedAccount> => {
  const role = text(input.role) as CmsRole;
  const username = text(input.username).toLowerCase();
  const name = text(input.name);

  assertUsernameShape(username);
  if (!name || name.length > 120)
    throw validationError("Nama operator wajib diisi (maksimal 120 karakter).", {
      name: ["REQUIRED"],
    });

  const claim = await claimOperation(db, provisionClaimInput(input));
  if (claim.state === "replay") {
    if (claim.responseSnapshot)
      return asReplay<ProvisionedAccount>(claim.responseSnapshot);
    throw new ApiError(
      "CONFLICT",
      "Permintaan ini sudah diproses; muat ulang daftar akun untuk melihat hasilnya.",
      409,
    );
  }

  const scope = await resolveAccountScope(db, role, {
    commissariatId: input.commissariatId,
    periodId: input.periodId,
    divisionId: input.divisionId,
  });

  // Provisioning akun BARU selalu butuh periode terbuka; lock Periode diambil
  // di transaksi yang sama dengan pembuatan akun.
  await assertPeriodOpen(scope.periodId, db);

  const existingUser = await db.user.findUnique({
    where: { username },
    select: { id: true, cmsAccount: { select: { id: true, role: true } } },
  });
  if (existingUser)
    throw new ApiError(
      "CONFLICT",
      existingUser.cmsAccount
        ? "Username sudah dipakai akun operator lain."
        : "Username sudah dipakai.",
      409,
      { username: ["TAKEN"] },
    );

  const temporaryPassword = generateTemporaryPassword();
  const hashed = await hashPassword(temporaryPassword);
  const now = new Date();

  const user = await db.user.create({
    // `User.role` menyimpan peran untuk kompatibilitas; otorisasi CMS selalu
    // memakai `CmsAccount.role` (lihat cms-session/cms-scope).
    data: { username, name, password: hashed, role },
    select: { id: true },
  });
  const account = await db.cmsAccount.create({
    data: {
      userId: user.id,
      role,
      status: "ACTIVE",
      mustChangePassword: true,
      passwordVersion: 1,
      passwordChangedAt: now,
    },
    select: { id: true },
  });
  const assignment = await db.cmsAssignment.create({
    data: {
      cmsAccountId: account.id,
      commissariatId: scope.commissariatId,
      periodId: scope.periodId,
      divisionId: scope.divisionId,
      active: true,
    },
    select: { id: true },
  });
  await claimScopeKey(db, { assignmentId: assignment.id, role, labels: scope });

  const delivery = await createCredentialDelivery(db, {
    purpose: "CREATE",
    targetAccountId: account.id,
    recipientAccountId: input.recipientAccountId ?? input.actorAccountId,
    createdByAccountId: input.actorAccountId,
    passwordVersion: 1,
    temporaryPassword,
  });

  const scopePayment: AccountScope = {
    commissariatId: scope.commissariatId,
    periodId: scope.periodId,
    divisionId: scope.divisionId,
  };
  const response: ProvisionedAccount = {
    id: account.id,
    username,
    name,
    role,
    status: "ACTIVE",
    mustChangePassword: true,
    scope: scopePayment,
    scopeLabels: {
      commissariat: scope.commissariatName,
      period: scope.periodLabel,
      periodLifecycleStatus: scope.periodLifecycleStatus,
      division: scope.divisionName,
    },
    delivery: toDeliveryMetadata(delivery),
    loginUrl: null,
    replayed: false,
  };

  await completeOperation(db, claim.id, {
    resultingAccountId: account.id,
    resultingDeliveryId: delivery.id,
    responseSnapshot: toJsonSnapshot(response),
  });

  await audit(db, input.actorAccountId, {
    action: "CREATED",
    entityId: account.id,
    scope: scopePayment,
    newStatus: "ACTIVE",
    metadata: {
      role,
      username,
      purpose: "CREATE",
      deliveryId: delivery.id,
      recipientAccountId: input.recipientAccountId ?? input.actorAccountId,
      passwordVersion: 1,
      deliveryExpiresAt: delivery.expiresAt.toISOString(),
      mustChangePassword: true,
      operationId: claim.id,
    },
  });

  return response;
};

/**
 * Bagian fingerprint create yang dinormalkan sekali dan dipakai baik oleh
 * transaksi maupun jalur pemulihan balapan, sehingga nilai keduanya identik.
 *
 * Diekspor supaya pemanggil yang menyusun `ProvisionInput` sendiri (mis.
 * persetujuan pengajuan akun T05) menghasilkan fingerprint yang sama dengan
 * jalur HTTP: kalau normalisasinya berbeda, percobaan ulang yang sah akan
 * dianggap permintaan berbeda dan berujung konflik palsu.
 */
export const createFingerprintParts = (raw: Record<string, unknown>): string[] => [
  text(raw.role),
  text(raw.username).toLowerCase(),
  text(raw.name),
  text(raw.commissariatId),
  text(raw.periodId),
  text(raw.divisionId),
];

/** Bentuk input klaim dari `ProvisionInput` supaya fingerprint kedua jalur identik. */
const provisionClaimInput = (input: ProvisionInput): OperationClaimInput => ({
  actorAccountId: input.actorAccountId,
  sessionId: input.actorSessionId,
  operationKind: OPERATION_KIND.createAccount,
  operationKey: text(input.operationKey),
  fingerprintParts: input.fingerprintParts,
});

/**
 * Buat akun sekretaris langsung (tanpa pengajuan) beserta delivery kredensial.
 * Permintaan berulang dengan kunci operasi yang sama mengembalikan hasil yang
 * sama tanpa membuat akun atau kredensial kedua.
 */
export const provisionSecretaryAccount = async (
  session: CmsSession,
  body: Record<string, unknown>,
): Promise<ProvisionedAccount> => {
  assertNoClientSecrets(body);
  const input: ProvisionInput = {
    actorAccountId: session.cmsAccount.id,
    actorSessionId: session.id,
    role: body.role,
    username: body.username,
    name: body.name,
    commissariatId: body.commissariatId,
    periodId: body.periodId,
    divisionId: body.divisionId,
    operationKey: body.operationKey,
    fingerprintParts: createFingerprintParts(body),
  };
  try {
    return await prisma.$transaction((tx) => provisionSecretaryAccountTx(tx, input));
  } catch (error) {
    /*
     * Dua permintaan paralel dengan kunci operasi yang sama: yang kalah
     * menabrak index unik `AccountOperation`. Pemulihan di sini hanya membaca
     * ulang klaim yang menang dan memutar hasilnya — tidak pernah membuat akun
     * atau kredensial kedua.
     */
    if (isUniqueViolation(error, "AccountOperation")) {
      const record = await readOperation(prisma, {
        sessionId: input.actorSessionId,
        operationKind: OPERATION_KIND.createAccount,
        operationKey: text(input.operationKey),
      });
      if (record) {
        const replay = replayOrConflict(record, fingerprintOf(provisionClaimInput(input)));
        if (replay.responseSnapshot)
          return asReplay<ProvisionedAccount>(replay.responseSnapshot);
      }
    }
    throw error;
  }
};

export type ResetCredentialResult = {
  accountId: string;
  username: string;
  role: CmsRole;
  status: "ACTIVE";
  mustChangePassword: true;
  scope: AccountScope | null;
  delivery: CredentialDeliveryMetadata;
  sessionCount: number;
  voidedDeliveries: number;
  replayed: boolean;
};

const resetCredentialTx = async (
  db: CredentialDatabase,
  input: {
    actorAccountId: string;
    actorSessionId: string;
    targetAccountId: string;
    operationKey: unknown;
  },
): Promise<ResetCredentialResult> => {
  const claim = await claimOperation(db, {
    actorAccountId: input.actorAccountId,
    sessionId: input.actorSessionId,
    operationKind: OPERATION_KIND.resetCredential,
    operationKey: text(input.operationKey),
    fingerprintParts: [input.targetAccountId],
  });
  if (claim.state === "replay") {
    if (claim.responseSnapshot)
      return asReplay<ResetCredentialResult>(claim.responseSnapshot);
    throw new ApiError(
      "CONFLICT",
      "Permintaan reset ini sudah diproses; muat ulang daftar akun untuk melihat hasilnya.",
      409,
    );
  }

  const account = await lockAccount(db, input.targetAccountId);
  if (account.role === CmsRole.ADMIN_GLOBAL && account.id === input.actorAccountId)
    throw validationError(
      "Akun Admin Global yang sedang dipakai tidak dapat direset dari halaman ini; pakai ganti password mandiri.",
      { accountId: ["SELF_RESET_NOT_ALLOWED"] },
    );

  const assignment = await db.cmsAssignment.findFirst({
    where: { cmsAccountId: account.id, active: true },
    select: { commissariatId: true, periodId: true, divisionId: true },
  });
  const scope: AccountScope | null =
    assignment?.commissariatId && assignment.periodId
      ? {
          commissariatId: assignment.commissariatId,
          periodId: assignment.periodId,
          divisionId: assignment.divisionId ?? null,
        }
      : null;

  // Pemulihan password akun yang sudah berwenang tetap boleh walau periode
  // ditutup (akses Berita berlanjut): guard periode sengaja TIDAK dipanggil.
  // Akun nonaktif harus diaktifkan lebih dulu secara eksplisit.
  if (account.status !== "ACTIVE")
    throw new ApiError(
      "CONFLICT",
      "Akun sedang nonaktif. Aktifkan akun lebih dulu, lalu reset kredensialnya.",
      409,
      { accountId: ["DISABLED"] },
    );

  const user = await db.user.findUniqueOrThrow({
    where: { id: account.userId },
    select: { username: true, password: true },
  });

  const nextVersion = account.passwordVersion + 1;
  const temporaryPassword = generateTemporaryPassword();
  const hashed = await hashPassword(temporaryPassword);
  const now = new Date();

  await db.user.update({ where: { id: account.userId }, data: { password: hashed } });
  await db.cmsAccount.update({
    where: { id: account.id },
    data: { mustChangePassword: true, passwordVersion: nextVersion, passwordChangedAt: now },
  });

  const sessionRevocation = await db.cmsSession.updateMany({
    where: { cmsAccountId: account.id, revokedAt: null },
    data: { revokedAt: now },
  });
  const voidedDeliveries = await revokeDeliveriesForTarget(db, account.id);
  await expireStaleDeliveries(db, now);

  const delivery = await createCredentialDelivery(db, {
    purpose: "RESET",
    targetAccountId: account.id,
    recipientAccountId: input.actorAccountId,
    createdByAccountId: input.actorAccountId,
    passwordVersion: nextVersion,
    temporaryPassword,
  });

  const response: ResetCredentialResult = {
    accountId: account.id,
    username: user.username,
    role: account.role,
    status: "ACTIVE",
    mustChangePassword: true,
    scope,
    delivery: toDeliveryMetadata(delivery),
    sessionCount: sessionRevocation.count,
    voidedDeliveries,
    replayed: false,
  };

  await completeOperation(db, claim.id, {
    resultingAccountId: account.id,
    resultingDeliveryId: delivery.id,
    responseSnapshot: toJsonSnapshot(response),
  });

  await audit(db, input.actorAccountId, {
    action: "RESET_PASSWORD",
    entityId: account.id,
    scope: scope ?? undefined,
    metadata: {
      username: user.username,
      role: account.role,
      purpose: "RESET",
      deliveryId: delivery.id,
      passwordVersion: nextVersion,
      revokedSessions: sessionRevocation.count,
      voidedDeliveries,
      operationId: claim.id,
    },
  });

  return response;
};

/**
 * Primitif reset langsung: mengganti password akun yang sudah ada dengan
 * kredensial sementara baru — tanpa membuat ulang akun dan tanpa kehilangan
 * kepemilikan konten. Boleh dipakai pada periode tertutup.
 */
export const resetAccountCredential = async (
  session: CmsSession,
  targetAccountId: string,
  operationKey: unknown,
): Promise<ResetCredentialResult> => {
  const input = {
    actorAccountId: session.cmsAccount.id,
    actorSessionId: session.id,
    targetAccountId,
    operationKey,
  };
  try {
    return await prisma.$transaction((tx) => resetCredentialTx(tx, input));
  } catch (error) {
    if (isUniqueViolation(error, "AccountOperation")) {
      const record = await readOperation(prisma, {
        sessionId: input.actorSessionId,
        operationKind: OPERATION_KIND.resetCredential,
        operationKey: text(input.operationKey),
      });
      if (record?.responseSnapshot)
        return asReplay<ResetCredentialResult>(record.responseSnapshot);
    }
    throw error;
  }
};

export type StatusChangeResult = {
  id: string;
  status: "ACTIVE" | "DISABLED";
  revokedSessions: number;
  releasedScopeKey: boolean;
  reclaimedScopeKey: boolean;
  voidedDeliveries: number;
};

const setStatusTx = async (
  db: CredentialDatabase,
  input: {
    actorAccountId: string;
    targetAccountId: string;
    status: "ACTIVE" | "DISABLED";
  },
): Promise<StatusChangeResult> => {
  const account = await lockAccount(db, input.targetAccountId);
  if (input.status === "DISABLED" && account.id === input.actorAccountId)
    throw validationError(
      "Akun yang sedang dipakai tidak dapat dinonaktifkan.",
      { accountId: ["SELF_DISABLE_NOT_ALLOWED"] },
    );
  if (account.status === input.status)
    return {
      id: account.id,
      status: account.status,
      revokedSessions: 0,
      releasedScopeKey: false,
      reclaimedScopeKey: false,
      voidedDeliveries: 0,
    };

  const now = new Date();
  const assignment = await db.cmsAssignment.findFirst({
    where: { cmsAccountId: account.id, active: true },
    select: { id: true, commissariatId: true, periodId: true, divisionId: true },
  });
  const scope: AccountScope | undefined =
    assignment?.commissariatId && assignment.periodId
      ? {
          commissariatId: assignment.commissariatId,
          periodId: assignment.periodId,
          divisionId: assignment.divisionId ?? null,
        }
      : undefined;

  let revokedSessions = 0;
  let releasedScopeKey = false;
  let reclaimedScopeKey = false;
  let voidedDeliveries = 0;

  if (input.status === "DISABLED") {
    voidedDeliveries =
      (await revokeDeliveriesForTarget(db, account.id)) +
      (await revokeDeliveriesForRecipient(db, account.id));
    await db.cmsAccount.update({ where: { id: account.id }, data: { status: "DISABLED" } });
    releasedScopeKey = Boolean(assignment);
    await releaseAccountScopeKey(db, account.id);
    revokedSessions = (
      await db.cmsSession.updateMany({
        where: { cmsAccountId: account.id, revokedAt: null },
        data: { revokedAt: now },
      })
    ).count;
  } else {
    /*
     * Enable = pemulihan status, bukan provisioning tahunan: tidak membuka
     * periode dan tidak pernah membuat kredensial baru. Scope tetap divalidasi
     * ulang terhadap data master supaya akun tidak diaktifkan menuju
     * Komisariat/Periode/Divisi yang sudah tidak ada.
     */
    if (assignment?.commissariatId && assignment.periodId) {
      let labels: AccountScopeLabels;
      try {
        labels = await resolveAccountScope(db, account.role, {
          commissariatId: assignment.commissariatId,
          periodId: assignment.periodId,
          divisionId: assignment.divisionId,
        });
      } catch (error) {
        if (error instanceof ApiError && error.code === "VALIDATION_ERROR")
          throw new ApiError(
            "CONFLICT",
            "Penugasan akun ini menunjuk Komisariat/Periode/Divisi yang sudah tidak valid, jadi akun tidak dapat diaktifkan. Perbaiki scope akun lebih dulu.",
            409,
            { accountId: ["INVALID_SCOPE"] },
          );
        throw error;
      }
      await claimScopeKey(db, { assignmentId: assignment.id, role: account.role, labels });
      reclaimedScopeKey = Boolean(computeActiveScopeKey(account.role, labels));
    }
    await db.cmsAccount.update({ where: { id: account.id }, data: { status: "ACTIVE" } });
  }

  await audit(db, input.actorAccountId, {
    action: input.status === "DISABLED" ? "DISABLED" : "ENABLED",
    entityId: account.id,
    scope,
    oldStatus: account.status,
    newStatus: input.status,
    metadata: {
      role: account.role,
      revokedSessions,
      releasedScopeKey,
      reclaimedScopeKey,
      voidedDeliveries,
    },
  });

  return {
    id: account.id,
    status: input.status,
    revokedSessions,
    releasedScopeKey,
    reclaimedScopeKey,
    voidedDeliveries,
  };
};

/** Disable terpisah dari penutupan Periode; proteksi self-disable dipertahankan. */
export const setAccountStatus = (
  session: CmsSession,
  targetAccountId: string,
  status: "ACTIVE" | "DISABLED",
): Promise<StatusChangeResult> =>
  prisma.$transaction((tx) =>
    setStatusTx(tx, {
      actorAccountId: session.cmsAccount.id,
      targetAccountId,
      status,
    }),
  );

export type PasswordChangeResult = {
  accountId: string;
  mustChangePassword: false;
  passwordVersion: number;
  revokedSessions: number;
  voidedDeliveries: number;
};

/**
 * Ganti password mandiri secara atomik: hash baru + mustChangePassword=false +
 * passwordChangedAt/passwordVersion, cabut sesi lain, cabut semua material
 * delivery, lalu audit — semuanya dalam satu transaksi. Sesi yang sedang dipakai
 * tetap hidup supaya admin tunggal tidak terkunci dari sesinya sendiri.
 */
export const changeOwnPassword = async (input: {
  cmsAccountId: string;
  currentSessionId: string;
  currentPassword: string;
  newPassword: string;
}): Promise<PasswordChangeResult> =>
  prisma.$transaction(async (tx) => {
    const account = await lockAccount(tx, input.cmsAccountId);
    if (account.status !== "ACTIVE")
      throw new ApiError("FORBIDDEN", "Akun tidak aktif.", 403);

    const user = await tx.user.findUniqueOrThrow({
      where: { id: account.userId },
      select: { password: true },
    });
    if (!(await bcrypt.compare(input.currentPassword, user.password)))
      throw validationError("Password lama tidak cocok.", { currentPassword: ["INVALID"] });

    assertPasswordShape(input.newPassword, "newPassword");
    await assertPasswordEffectivelyChanged(input.newPassword, user.password);

    const nextVersion = account.passwordVersion + 1;
    const now = new Date();
    await tx.user.update({
      where: { id: account.userId },
      data: { password: await hashPassword(input.newPassword) },
    });
    await tx.cmsAccount.update({
      where: { id: account.id },
      data: {
        mustChangePassword: false,
        passwordVersion: nextVersion,
        passwordChangedAt: now,
      },
    });
    const revokedSessions = (
      await tx.cmsSession.updateMany({
        where: { cmsAccountId: account.id, revokedAt: null, NOT: { id: input.currentSessionId } },
        data: { revokedAt: now },
      })
    ).count;
    const voidedDeliveries = await revokeDeliveriesForTarget(tx, account.id);

    await audit(tx, account.id, {
      action: "PASSWORD_CHANGED",
      entityId: account.id,
      metadata: {
        passwordVersion: nextVersion,
        revokedSessions,
        voidedDeliveries,
        // Password sementara tidak pernah bertahan sebagai password permanen.
        temporaryPasswordReplaced: true,
      },
    });

    return {
      accountId: account.id,
      mustChangePassword: false as const,
      passwordVersion: nextVersion,
      revokedSessions,
      voidedDeliveries,
    };
  });

export type LoginVerification =
  | { ok: true; cmsAccountId: string; role: CmsRole; mustChangePassword: boolean }
  | { ok: false };

/**
 * Verifikasi login di bawah kunci akun: hash password dan status ACTIVE
 * divalidasi ulang setelah bcrypt, sehingga login dengan password sementara yang
 * sudah direset/dinonaktifkan tidak menghasilkan sesi.
 *
 * Urutan kunci selalu CmsAccount lalu User, sama dengan reset/ganti password.
 */
export const verifyLoginCredentials = async (
  cmsAccountId: string,
  password: string,
): Promise<LoginVerification> =>
  prisma.$transaction(async (tx) => {
    const account = await lockAccount(tx, cmsAccountId);
    const user = await tx.user.findUnique({
      where: { id: account.userId },
      select: { password: true },
    });
    if (!user || !(await bcrypt.compare(password, user.password))) return { ok: false };
    if (account.status !== "ACTIVE") return { ok: false };
    return {
      ok: true,
      cmsAccountId: account.id,
      role: account.role,
      mustChangePassword: account.mustChangePassword,
    };
  });

/**
 * Utilitas bersama untuk skrip akun: tetapkan password + naikkan versi + cabut
 * sesi/delivery dalam satu transaksi, tanpa pernah mencetak rahasianya.
 */
export const replacePasswordWithVersionBump = async (
  db: CredentialDatabase,
  input: {
    cmsAccountId: string;
    passwordHash: string;
    mustChangePassword?: boolean;
    actorAccountId: string;
    action: string;
    extraMetadata?: Prisma.InputJsonValue;
  },
): Promise<{ passwordVersion: number; revokedSessions: number; voidedDeliveries: number }> => {
  const account = await lockAccount(db, input.cmsAccountId);
  const nextVersion = account.passwordVersion + 1;
  const now = new Date();
  await db.user.update({
    where: { id: account.userId },
    data: { password: input.passwordHash },
  });
  await db.cmsAccount.update({
    where: { id: account.id },
    data: {
      passwordVersion: nextVersion,
      passwordChangedAt: now,
      ...(input.mustChangePassword === undefined
        ? {}
        : { mustChangePassword: input.mustChangePassword }),
    },
  });
  const revokedSessions = (
    await db.cmsSession.updateMany({
      where: { cmsAccountId: account.id, revokedAt: null },
      data: { revokedAt: now },
    })
  ).count;
  const voidedDeliveries = await revokeDeliveriesForTarget(db, account.id);
  await audit(db, input.actorAccountId, {
    action: input.action,
    entityId: account.id,
    metadata: {
      passwordVersion: nextVersion,
      revokedSessions,
      voidedDeliveries,
      ...(typeof input.extraMetadata === "object" && input.extraMetadata !== null
        ? (input.extraMetadata as Record<string, Prisma.InputJsonValue>)
        : {}),
    },
  });
  return { passwordVersion: nextVersion, revokedSessions, voidedDeliveries };
};

export const disclosureLimits = { maxSameSessionDisclosures: MAX_SAME_SESSION_DISCLOSURES };
