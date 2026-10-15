import api from "@/lib/api";

/**
 * Klien akun operator CMS.
 *
 * Peran yang dapat dibuat lewat alur tahunan hanya Sekretaris umum dan
 * Sekretaris divisi. Password TIDAK PERNAH dikirim ke sini: server membuat
 * password sementara acak dan menyerahkannya lewat satu sesi penampilan
 * terbatas (lihat `CredentialDisclosureDialog`). Daftar akun hanya memuat
 * metadata — tidak ada ciphertext maupun password.
 */

export type CmsOperatorRole =
  | "ADMIN_GLOBAL"
  | "SEKRETARIS_UMUM"
  | "SEKRETARIS_DIVISI";

export type CmsProvisionableRole = "SEKRETARIS_UMUM" | "SEKRETARIS_DIVISI";

export type CmsOperatorStatus = "ACTIVE" | "DISABLED";

export type CmsCredentialDeliveryStatus =
  | "AVAILABLE"
  | "DISCLOSING"
  | "COMPLETED"
  | "EXPIRED"
  | "REVOKED";

export type CmsOperatorAssignment = {
  commissariatId: string | null;
  periodId: string | null;
  divisionId: string | null;
  commissariat: string | null;
  period: string | null;
  /** Status penutupan periode; UI membedakan "terbuka" dari "hanya-baca". */
  periodLifecycleStatus: "OPEN" | "CLOSED" | null;
  division: string | null;
  /** Terisi hanya bila penugasan memegang klaim scope; bukan rahasia. */
  activeScopeKey: string | null;
};

export type CmsCredentialDeliveryMetadata = {
  id: string;
  purpose: "CREATE" | "RESET";
  status: CmsCredentialDeliveryStatus;
  targetAccountId: string;
  recipientAccountId: string;
  passwordVersion: number;
  expiresAt: string;
  disclosureExpiresAt: string | null;
  retryCount: number;
  claimedAt: string | null;
  completedAt: string | null;
  expiredAt: string | null;
  revokedAt: string | null;
  createdAt: string;
  /** Selalu false: aplikasi tidak mengklaim manusia sudah menyimpan berkasnya. */
  humanReceiptConfirmed: false;
};

export type CmsOperatorAccount = {
  id: string;
  username: string;
  name: string;
  role: CmsOperatorRole;
  status: CmsOperatorStatus;
  mustChangePassword: boolean;
  /** Kapan password permanen terakhir ditetapkan; bukan bukti login pemilik. */
  passwordChangedAt: string | null;
  createdAt: string;
  assignment: CmsOperatorAssignment | null;
  credential: CmsCredentialDeliveryMetadata | null;
  /** Fakta terpisah: ketersediaan delivery vs kewajiban ganti password. */
  onboarding: {
    credentialDelivery: CmsCredentialDeliveryStatus | "NONE";
    mustChangePassword: boolean;
    passwordChangedAt: string | null;
  };
};

export type CmsAccountListMeta = {
  /** Kesiapan konfigurasi kunci di deployment ini; bukan rahasia. */
  credentialDeliveryReady?: boolean;
  disclosureLimits?: { maxSameSessionDisclosures: number };
  /** URL login tepercaya dari konfigurasi API; dipakai berkas serah-terima. */
  loginUrl?: string | null;
};

export type CmsOperatorCreatePayload = {
  /** Hanya peran sekretaris; permintaan ADMIN_GLOBAL ditolak server. */
  role: CmsProvisionableRole;
  username: string;
  name: string;
  commissariatId: string;
  periodId: string;
  divisionId?: string | null;
  /** Kunci idempoten: percobaan ulang tidak membuat akun/kredensial kedua. */
  operationKey: string;
};

export type CmsOperatorCreateResult = {
  id: string;
  username: string;
  name: string;
  role: CmsProvisionableRole;
  status: "ACTIVE";
  mustChangePassword: true;
  scope: { commissariatId: string; periodId: string; divisionId: string | null };
  scopeLabels: {
    commissariat: string;
    period: string;
    periodLifecycleStatus: "OPEN" | "CLOSED";
    division: string | null;
  };
  delivery: CmsCredentialDeliveryMetadata;
  replayed: boolean;
};

export type CmsCredentialResetResult = {
  accountId: string;
  username: string;
  role: CmsOperatorRole;
  status: "ACTIVE";
  mustChangePassword: true;
  scope: { commissariatId: string; periodId: string; divisionId: string | null } | null;
  delivery: CmsCredentialDeliveryMetadata;
  sessionCount: number;
  voidedDeliveries: number;
  replayed: boolean;
};

export type CmsCredentialDisclosure = {
  delivery: CmsCredentialDeliveryMetadata;
  deadline: string | null;
  retriesRemaining: number;
  credential: {
    username: string;
    displayName: string;
    temporaryPassword: string;
    role: CmsOperatorRole;
    scope: {
      commissariat: string | null;
      period: string | null;
      division: string | null;
    };
    loginUrl: string | null;
  };
  humanReceiptConfirmed: false;
  warning: string;
};

const pickData = <T>(data: T | undefined, message: string): T => {
  if (data === undefined) throw new Error(message);
  return data;
};

const uuid = (): string => {
  const webCrypto = globalThis.crypto as Crypto | undefined;
  if (webCrypto && typeof webCrypto.randomUUID === "function")
    return webCrypto.randomUUID();
  // Fallback hanya untuk lingkungan tanpa WebCrypto; tetap acak, bukan konstanta.
  const bytes = new Uint8Array(16);
  if (webCrypto && typeof webCrypto.getRandomValues === "function")
    webCrypto.getRandomValues(bytes);
  else for (let index = 0; index < bytes.length; index += 1) bytes[index] = Math.floor(Math.random() * 256);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0"));
  return `${hex.slice(0, 4).join("")}-${hex.slice(4, 6).join("")}-${hex.slice(6, 8).join("")}-${hex.slice(8, 10).join("")}-${hex.slice(10, 16).join("")}`;
};

/** Kunci operasi baru per percobaan pengguna; bukan bearer token apa pun. */
export const newOperationKey = uuid;

/** Daftar akun operator untuk admin global. */
export const listCmsAccounts = async (): Promise<{
  accounts: CmsOperatorAccount[];
  meta: CmsAccountListMeta;
}> => {
  const response = await api.get<{
    data?: CmsOperatorAccount[];
    meta?: CmsAccountListMeta;
  }>("/v1/cms-accounts", { withCredentials: true });
  return { accounts: response.data.data ?? [], meta: response.data.meta ?? {} };
};

/**
 * Buat akun sekretaris dengan scope tervalidasi server. `operationKey` harus
 * stabil untuk satu percobaan pengguna: percobaan ulang setelah koneksi gagal
 * mengembalikan hasil yang sama, bukan akun kedua.
 */
export const createCmsAccount = async (
  payload: CmsOperatorCreatePayload,
): Promise<CmsOperatorCreateResult> => {
  const response = await api.post<{ data?: CmsOperatorCreateResult }>(
    "/v1/cms-accounts",
    payload,
    { withCredentials: true },
  );
  return pickData(response.data.data, "Respons buat akun kosong.");
};

/**
 * Reset kredensial akun: server membuat password sementara BARU tanpa membuat
 * ulang akun, mencabut sesi lama, dan menghapus material kredensial lama.
 */
export const resetCmsAccountCredential = async (
  id: string,
  operationKey: string,
): Promise<CmsCredentialResetResult> => {
  const response = await api.post<{ data?: CmsCredentialResetResult }>(
    `/v1/cms-accounts/${id}/reset-password`,
    { operationKey },
    { withCredentials: true },
  );
  return pickData(response.data.data, "Respons reset kredensial kosong.");
};

/** Aktifkan atau nonaktifkan akun operator. */
export const setCmsAccountStatus = async (
  id: string,
  status: CmsOperatorStatus,
): Promise<{ id: string; status: CmsOperatorStatus }> => {
  const response = await api.post<{ data?: { id: string; status: CmsOperatorStatus } }>(
    `/v1/cms-accounts/${id}/status`,
    { status },
    { withCredentials: true },
  );
  return pickData(response.data.data, "Respons ubah status kosong.");
};

/** Status satu delivery; tidak pernah memuat isi kredensial. */
export const getCmsCredentialDelivery = async (
  id: string,
): Promise<{ delivery: CmsCredentialDeliveryMetadata; disclosable: boolean }> => {
  const response = await api.get<{
    data?: { delivery: CmsCredentialDeliveryMetadata; disclosable: boolean };
  }>(`/v1/cms-accounts/credentials/${id}`, { withCredentials: true });
  return pickData(response.data.data, "Status kredensial tidak tersedia.");
};

/**
 * Buka sesi penampilan. Hanya boleh dipanggil setelah peringatan satu kali
 * tampil dikonfirmasi admin. Isi kredensial hanya hidup di memori halaman.
 */
export const openCmsCredentialDisclosure = async (
  id: string,
): Promise<CmsCredentialDisclosure> => {
  const response = await api.post<{ data?: CmsCredentialDisclosure }>(
    `/v1/cms-accounts/credentials/${id}/open`,
    {},
    { withCredentials: true },
  );
  return pickData(response.data.data, "Respons penampilan kredensial kosong.");
};

/** Tutup sesi penampilan; material terenkripsi dihapus di server. */
export const finishCmsCredentialDisclosure = async (
  id: string,
): Promise<{ delivery: CmsCredentialDeliveryMetadata }> => {
  const response = await api.post<{
    data?: { delivery: CmsCredentialDeliveryMetadata };
  }>(`/v1/cms-accounts/credentials/${id}/finish`, {}, { withCredentials: true });
  return pickData(response.data.data, "Respons penutupan sesi kosong.");
};

export type { CmsLoginResult } from "@/lib/services/cms-auth.service";

/* ========================================================================== *
 * Pengajuan akun Sekretaris divisi (T05 / issue #119)
 * ========================================================================== *
 *
 * Klien untuk `/v1/cms-account-requests`. Modul ini TIDAK PERNAH menerima
 * password: ia hanya membaca status pengajuan dan id delivery. Penampilan
 * kredensial tetap memakai `openCmsCredentialDisclosure` di atas (endpoint T04),
 * yang terikat penerima di server.
 *
 * Fakta yang sengaja dipisahkan pada tipe di bawah — persetujuan (`status`),
 * ketersediaan kredensial (`credentialStatus`), dan kewajiban ganti password
 * (`firstLogin`) — tidak pernah disimpulkan satu dari yang lain oleh UI.
 */

export type CmsAccountRequestStatus = "PENDING" | "APPROVED" | "REJECTED" | "CANCELLED";

export type CmsAccountRequestFact = {
  requestId: string;
  kind: "NEW_ACCOUNT" | "CREDENTIAL_RESET";
  status: CmsAccountRequestStatus;
  statusLabel: string;
  /** `NONE` berarti belum ada kredensial sama sekali; bukan kegagalan. */
  credentialStatus: CmsCredentialDeliveryStatus | "NONE";
  firstLogin: { mustChangePassword: boolean; passwordChangedAt: string | null } | null;
  rejectionReason: string | null;
  cancellationReason: string | null;
  submittedAt: string;
  reviewedAt: string | null;
  resultingAccount: {
    id: string;
    username: string;
    status: CmsOperatorStatus;
  } | null;
  /** Metadata delivery; isi kredensial tidak pernah ada di sini. */
  deliveryId: string | null;
  deliveryExpiresAt: string | null;
  disclosureDeadline: string | null;
  retriesRemaining: number | null;
  /** `true` bila pengaju boleh membuka sesi penampilan sekarang. */
  disclosable: boolean;
};

export type CmsAccountRequestScope = {
  commissariat: { id: string; name: string; slug: string };
  period: {
    id: string;
    label: string;
    lifecycleStatus: "OPEN" | "CLOSED";
    closedAt: string | null;
  };
  division: { id: string; name: string };
};

export type CmsAccountRequestView = CmsAccountRequestFact & {
  scope: CmsAccountRequestScope;
  requester: { accountId: string; username: string; name: string } | null;
  reviewer: { accountId: string; username: string; name: string } | null;
  requestedRole: CmsOperatorRole;
  ageHours: number;
};

export type CmsOwnAccountRequestList = {
  generatedAt: string;
  scope: {
    commissariat: { id: string; name: string; slug: string };
    period: {
      id: string;
      label: string;
      lifecycleStatus: "OPEN" | "CLOSED";
      closedAt: string | null;
    };
  };
  canRequest: boolean;
  blockedReason: string | null;
  divisionsWithoutAccount: string[];
  /** URL login tepercaya dari konfigurasi API; dipakai berkas serah-terima. */
  loginUrl: string | null;
  rows: Array<{
    division: { id: string; name: string };
    /** Pengajuan yang belum diputuskan; `null` bila tidak ada. */
    request: CmsAccountRequestFact | null;
    /** Riwayat keputusan Divisi ini, terbaru lebih dulu. */
    history: CmsAccountRequestFact[];
  }>;
  summary: {
    total: number;
    withoutRequest: number;
    pending: number;
    approved: number;
    rejected: number;
    cancelled: number;
  };
};

export type CmsAccountRequestQueue = {
  generatedAt: string;
  filters: {
    status: CmsAccountRequestStatus | null;
    commissariatId: string | null;
    periodId: string | null;
  };
  counts: { pending: number; approved: number; rejected: number; cancelled: number };
  items: CmsAccountRequestView[];
};

export type CmsAccountRequestDecisionResult = {
  request: CmsAccountRequestView;
  /** `true` bila keputusan yang diminta sudah menjadi keadaan sekarang. */
  replayed: boolean;
  account: {
    id: string;
    username: string;
    role: CmsProvisionableRole;
    scope: { commissariatId: string; periodId: string; divisionId: string | null };
    delivery: CmsCredentialDeliveryMetadata;
  } | null;
};

/**
 * Ajukan akun Sekretaris divisi untuk satu Divisi pada penugasan pengaju.
 *
 * `operationKey` harus stabil untuk satu percobaan pengguna: percobaan ulang
 * setelah koneksi gagal mengembalikan pengajuan yang SAMA, bukan pengajuan kedua.
 * Scope yang dikirim hanya divalidasi server terhadap penugasan; ia bukan
 * penentu kewenangan.
 */
export const submitDivisionAccountRequest = async (payload: {
  divisionId: string;
  /** Opsional: hanya untuk pengecekan eksplisit; server memakai penugasan. */
  commissariatId?: string;
  periodId?: string;
  requestedRole?: CmsProvisionableRole;
  operationKey: string;
}): Promise<{ request: CmsAccountRequestView; replayed: boolean }> => {
  const response = await api.post<{
    data?: { request: CmsAccountRequestView; replayed: boolean };
  }>("/v1/cms-account-requests", { requestedRole: "SEKRETARIS_DIVISI", ...payload }, {
    withCredentials: true,
  });
  return pickData(response.data.data, "Respons pengajuan akun kosong.");
};

/** Daftar Divisi penugasan pengaju beserta status pengajuan masing-masing. */
export const listOwnAccountRequests = async (): Promise<CmsOwnAccountRequestList> => {
  const response = await api.get<{ data?: CmsOwnAccountRequestList }>(
    "/v1/cms-account-requests/mine",
    { withCredentials: true },
  );
  return pickData(response.data.data, "Daftar pengajuan akun tidak tersedia.");
};

/** Antrean review lintas scope untuk Admin Global. */
export const listAccountRequestQueue = async (filters?: {
  status?: CmsAccountRequestStatus;
  commissariatId?: string;
  periodId?: string;
}): Promise<CmsAccountRequestQueue> => {
  const response = await api.get<{ data?: CmsAccountRequestQueue }>(
    "/v1/cms-account-requests",
    { params: filters, withCredentials: true },
  );
  return pickData(response.data.data, "Antrean pengajuan akun tidak tersedia.");
};

/** Setujui satu pengajuan; server membuat akun + kredensial lewat primitif T04. */
export const approveAccountRequest = async (
  requestId: string,
): Promise<CmsAccountRequestDecisionResult> => {
  const response = await api.post<{ data?: CmsAccountRequestDecisionResult }>(
    `/v1/cms-account-requests/${requestId}/approve`,
    {},
    { withCredentials: true },
  );
  return pickData(response.data.data, "Respons persetujuan pengajuan kosong.");
};

/** Tolak satu pengajuan. Alasan wajib; server juga menolak alasan kosong. */
export const rejectAccountRequest = async (
  requestId: string,
  reason: string,
): Promise<CmsAccountRequestDecisionResult> => {
  const response = await api.post<{ data?: CmsAccountRequestDecisionResult }>(
    `/v1/cms-account-requests/${requestId}/reject`,
    { reason },
    { withCredentials: true },
  );
  return pickData(response.data.data, "Respons penolakan pengajuan kosong.");
};

/* ========================================================================== *
 * Permintaan RESET kredensial akun Divisi (T06 / issue #120)
 * ========================================================================== *
 *
 * Klien untuk `/v1/cms-credential-resets`. Modul ini TIDAK PERNAH menerima
 * password: ia hanya membaca status permintaan, metadata delivery, dan id
 * delivery. Penampilan kredensial tetap memakai `openCmsCredentialDisclosure`
 * di atas (endpoint T04) yang terikat penerima di server.
 *
 * Perbedaan yang harus terlihat di UI dan karena itu eksplisit pada tipe:
 *  - `accountRecreated` selalu `false` — reset BUKAN pembuatan akun baru;
 *  - `targetAccount` adalah akun yang SUDAH ada (username/peran/scope tetap);
 *  - fakta keputusan, ketersediaan kredensial, dan kewajiban ganti password
 *    tetap tiga fakta terpisah, sama seperti alur pengajuan akun.
 */

export type CmsResetRequestFact = {
  requestId: string;
  kind: "CREDENTIAL_RESET";
  status: CmsAccountRequestStatus;
  statusLabel: string;
  /** Akun yang direset; `null` hanya bila akunnya sudah tidak ditemukan. */
  targetAccount: {
    id: string;
    username: string;
    name: string;
    status: CmsOperatorStatus;
    role: CmsOperatorRole;
  } | null;
  targetDivision: { id: string; name: string } | null;
  /** Catatan/alasan pengaju; bukan rahasia. */
  requestNote: string | null;
  credentialStatus: CmsCredentialDeliveryStatus | "NONE";
  firstLogin: { mustChangePassword: boolean; passwordChangedAt: string | null } | null;
  rejectionReason: string | null;
  cancellationReason: string | null;
  /**
   * Siapa yang memutuskan; `null` selama masih PENDING.
   *
   * Berada di FAKTA, bukan hanya di bentuk antrean Admin: riwayat milik pengaju
   * menampilkan "oleh <nama>" per baris, jadi field ini harus ikut pada setiap
   * baris riwayat.
   */
  reviewer: { accountId: string; username: string; name: string } | null;
  submittedAt: string;
  reviewedAt: string | null;
  deliveryId: string | null;
  deliveryExpiresAt: string | null;
  disclosureDeadline: string | null;
  retriesRemaining: number | null;
  disclosable: boolean;
  /** Selalu false: reset tidak pernah membuat akun. */
  accountRecreated: false;
};

export type CmsResetRequestView = CmsResetRequestFact & {
  scope: CmsAccountRequestScope;
  requester: { accountId: string; username: string; name: string } | null;
  requestedRole: CmsOperatorRole;
  ageHours: number;
};

export type CmsOwnResetTargetList = {
  generatedAt: string;
  scope: {
    commissariat: { id: string; name: string; slug: string };
    period: {
      id: string;
      label: string;
      lifecycleStatus: "OPEN" | "CLOSED";
      closedAt: string | null;
    };
  };
  canRequest: boolean;
  blockedReason: string | null;
  /** Catatan saat periode ditutup: permintaan boleh, persetujuannya period-bound. */
  periodNotice: string | null;
  loginUrl: string | null;
  rows: Array<{
    account: {
      id: string;
      username: string;
      name: string;
      status: CmsOperatorStatus;
    };
    division: { id: string; name: string } | null;
    mustChangePassword: boolean;
    passwordChangedAt: string | null;
    credentialStatus: CmsCredentialDeliveryStatus | "NONE";
    deliveryId: string | null;
    deliveryExpiresAt: string | null;
    disclosureDeadline: string | null;
    retriesRemaining: number | null;
    disclosable: boolean;
    pending: CmsResetRequestFact | null;
    history: CmsResetRequestFact[];
  }>;
  summary: {
    total: number;
    withoutPending: number;
    pending: number;
    approved: number;
    rejected: number;
    cancelled: number;
  };
};

export type CmsResetRequestQueue = {
  generatedAt: string;
  filters: {
    status: CmsAccountRequestStatus | null;
    commissariatId: string | null;
    periodId: string | null;
  };
  counts: { pending: number; approved: number; rejected: number; cancelled: number };
  items: CmsResetRequestView[];
};

export type CmsResetDecisionResult = {
  request: CmsResetRequestView;
  replayed: boolean;
  /** Hasil reset; `null` pada penolakan dan pemutaran ulang. */
  reset: {
    targetAccountId: string;
    username: string;
    role: CmsOperatorRole;
    mustChangePassword: true;
    passwordVersion: number;
    revokedSessions: number;
    voidedDeliveries: number;
    accountRecreated: false;
    delivery: CmsCredentialDeliveryMetadata;
  } | null;
};

/**
 * Minta reset untuk SATU akun Sekretaris divisi pada penugasan pengaju.
 *
 * `operationKey` harus stabil untuk satu percobaan pengguna: percobaan ulang
 * setelah koneksi gagal mengembalikan permintaan yang SAMA, bukan yang kedua.
 * `targetAccountId` hanya boleh berasal dari daftar `listOwnResetTargets`;
 * scope yang dikirim hanya divalidasi server dan tidak pernah menambah
 * kewenangan.
 */
export const submitCredentialReset = async (payload: {
  targetAccountId: string;
  /** Catatan/alasan pengaju (opsional, maksimum 500 karakter). */
  note?: string;
  /** Opsional: hanya pengecekan eksplisit; server memakai penugasan. */
  commissariatId?: string;
  periodId?: string;
  operationKey: string;
}): Promise<{ request: CmsResetRequestView; replayed: boolean }> => {
  const response = await api.post<{
    data?: { request: CmsResetRequestView; replayed: boolean };
  }>("/v1/cms-credential-resets", payload, { withCredentials: true });
  return pickData(response.data.data, "Respons permintaan reset kosong.");
};

/** Akun Divisi pada penugasan pengaju beserta status kredensial dan reset. */
export const listOwnResetTargets = async (): Promise<CmsOwnResetTargetList> => {
  const response = await api.get<{ data?: CmsOwnResetTargetList }>(
    "/v1/cms-credential-resets/mine",
    { withCredentials: true },
  );
  return pickData(response.data.data, "Daftar akun untuk reset tidak tersedia.");
};

/** Antrean review reset lintas scope untuk Admin Global. */
export const listCredentialResetQueue = async (filters?: {
  status?: CmsAccountRequestStatus;
  commissariatId?: string;
  periodId?: string;
}): Promise<CmsResetRequestQueue> => {
  const response = await api.get<{ data?: CmsResetRequestQueue }>(
    "/v1/cms-credential-resets",
    { params: filters, withCredentials: true },
  );
  return pickData(response.data.data, "Antrean permintaan reset tidak tersedia.");
};

/** Setujui satu permintaan reset; server mengganti kredensial lewat primitif T04. */
export const approveCredentialReset = async (
  requestId: string,
): Promise<CmsResetDecisionResult> => {
  const response = await api.post<{ data?: CmsResetDecisionResult }>(
    `/v1/cms-credential-resets/${requestId}/approve`,
    {},
    { withCredentials: true },
  );
  return pickData(response.data.data, "Respons persetujuan reset kosong.");
};

/** Tolak satu permintaan reset. Alasan wajib; server juga menolak alasan kosong. */
export const rejectCredentialReset = async (
  requestId: string,
  reason: string,
): Promise<CmsResetDecisionResult> => {
  const response = await api.post<{ data?: CmsResetDecisionResult }>(
    `/v1/cms-credential-resets/${requestId}/reject`,
    { reason },
    { withCredentials: true },
  );
  return pickData(response.data.data, "Respons penolakan reset kosong.");
};
