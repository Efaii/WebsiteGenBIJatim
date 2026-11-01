import { computeActiveScopeKey } from './account-scope';

/*
 * Kebijakan pengajuan akun Sekretaris divisi (T05 / issue #119) — murni, tanpa
 * Prisma, tanpa kripto, tanpa I/O.
 *
 * Modul ini memegang aturan yang tidak boleh berbeda antara transport, layanan,
 * dan pengujian kebijakan:
 *  - siapa yang boleh mengajukan dan peran apa yang boleh diminta;
 *  - scope mana yang sah (selalu penugasan pengaju, tidak pernah pilihan client);
 *  - kunci unik penengah balapan "satu pengajuan menunggu per scope";
 *  - keputusan review yang boleh diambil pada setiap status, termasuk
 *    pemeriksaan ulang server-side sebelum persetujuan.
 *
 * Implementasi transaksi/enkripsi ada di `services/account-request.service.ts`
 * dan sengaja TIDAK menggandakan logika di sini.
 */

/**
 * Pesan penolakan saat periode penugasan sudah ditutup. Dipakai jalur
 * PENGajuan (pesan provisioning T02 yang generik tidak menyebut pengajuan).
 */
export const ACCOUNT_REQUEST_PERIOD_CLOSED_MESSAGE =
  'Periode penugasan sudah ditutup, jadi pengajuan akun baru tidak dapat dibuat. Penutupan periode tidak menghapus pengajuan yang sudah ada; pengajuan yang belum diputuskan dibatalkan Admin lewat inventaris penutupan dengan alasan.';

/** Peran yang boleh diminta lewat jalur pengajuan sekretaris. */
export const REQUESTABLE_ROLES = ['SEKRETARIS_DIVISI'] as const;
export type RequestableRole = (typeof REQUESTABLE_ROLES)[number];

/** Peran yang boleh mengajukan: hanya Sekretaris umum. */
export const ACCOUNT_REQUEST_REQUESTER_ROLES = ['SEKRETARIS_UMUM'] as const;

export const ACCOUNT_REQUEST_KIND = {
  newAccount: 'NEW_ACCOUNT',
  credentialReset: 'CREDENTIAL_RESET',
} as const;
export type AccountRequestKindValue =
  (typeof ACCOUNT_REQUEST_KIND)[keyof typeof ACCOUNT_REQUEST_KIND];

export const ACCOUNT_REQUEST_STATUS = {
  pending: 'PENDING',
  approved: 'APPROVED',
  rejected: 'REJECTED',
  /**
   * Dibatalkan Admin lewat tindakan penutupan Periode yang beralasan. Hanya
   * berlaku dari PENDING dan TIDAK PERNAH dipakai untuk mengubah pengajuan yang
   * sudah diputuskan: histori keputusan tidak boleh ditulis ulang.
   */
  cancelled: 'CANCELLED',
} as const;
export type AccountRequestStatusValue =
  (typeof ACCOUNT_REQUEST_STATUS)[keyof typeof ACCOUNT_REQUEST_STATUS];

/**
 * Status yang boleh ditinggalkan resolver penutupan. Hanya `PENDING`: pengajuan
 * yang sudah disetujui/ditolak adalah keputusan yang dipertahankan untuk audit.
 */
export const ACCOUNT_REQUEST_CANCELLABLE_STATUSES = [ACCOUNT_REQUEST_STATUS.pending] as const;

export const ACCOUNT_REQUEST_MAX_REASON_LENGTH = 2000;

export const ACCOUNT_REQUEST_STATUS_LABELS: Record<AccountRequestStatusValue, string> = {
  PENDING: 'Menunggu keputusan',
  APPROVED: 'Disetujui',
  REJECTED: 'Ditolak',
  CANCELLED: 'Dibatalkan Admin',
};

/* --------------------------- kunci unik & scope --------------------------- */

/**
 * Kunci penengah balapan "satu pengajuan menunggu per kind+scope".
 *
 * Berbeda dari `activeScopeKey` (T04, satu AKUN aktif per scope) dan dari
 * `activeAccountKey` (satu penugasan aktif per akun): kunci ini hanya menjawab
 * "apakah sudah ada pengajuan yang belum diputuskan untuk scope ini". Dilepas
 * (NULL) begitu diputuskan, supaya pengajuan koreksi yang eksplisit dapat
 * diajukan tanpa menyentuh histori lama. Index uniknya adalah arbitrase
 * sesungguhnya; fungsi ini hanya menghitung nilainya.
 */
export const computeActiveRequestKey = (input: {
  kind: AccountRequestKindValue | string;
  commissariatId: string;
  periodId: string;
  divisionId: string;
  requestedRole: string;
}): string =>
  [
    'AR',
    input.kind,
    input.commissariatId,
    input.periodId,
    input.divisionId,
    input.requestedRole,
  ].join(':');

/**
 * Kunci scope operasional yang akan dipegang akun hasil persetujuan. Dipakai
 * untuk menolak pengajuan yang menunjuk scope akun pengaju sendiri.
 */
export const resultingAccountScopeKey = (input: {
  requestedRole: string;
  commissariatId: string;
  periodId: string;
  divisionId: string | null;
}): string | null =>
  computeActiveScopeKey(input.requestedRole, {
    commissariatId: input.commissariatId,
    periodId: input.periodId,
    divisionId: input.divisionId,
  });

/* ------------------------------ validasi input ---------------------------- */

export type AccountRequestSubmissionProblem =
  | 'REQUESTER_ROLE'
  | 'REQUESTED_ROLE_NOT_REQUESTABLE'
  | 'REQUESTED_ROLE_ESCALATION'
  | 'SELF_REQUEST'
  | 'SCOPE_OUTSIDE_ASSIGNMENT'
  | 'DIVISION_REQUIRED'
  | 'OPERATION_KEY_REQUIRED';

export const ACCOUNT_REQUEST_SUBMISSION_MESSAGES: Record<
  AccountRequestSubmissionProblem,
  string
> = {
  REQUESTER_ROLE:
    'Hanya Sekretaris umum yang dapat mengajukan akun Sekretaris divisi. Akun Sekretaris divisi dan Admin Global memakai jalur lain.',
  REQUESTED_ROLE_NOT_REQUESTABLE:
    'Jalur pengajuan ini hanya membuat akun Sekretaris divisi.',
  REQUESTED_ROLE_ESCALATION:
    'Peran Admin Global tidak dapat diminta lewat pengajuan akun; eskalasi peran bukan bagian dari alur ini.',
  SELF_REQUEST:
    'Pengajuan tidak boleh menunjuk scope akun pengaju sendiri. Ajukan akun untuk Divisi lain pada periode penugasan.',
  SCOPE_OUTSIDE_ASSIGNMENT:
    'Scope pengajuan berada di luar Komisariat–Periode penugasan akun ini. Pengajuan hanya dapat dibuat pada penugasan yang sedang aktif.',
  DIVISION_REQUIRED: 'Divisi wajib dipilih untuk pengajuan akun Sekretaris divisi.',
  OPERATION_KEY_REQUIRED:
    'Kunci operasi wajib dikirim agar percobaan ulang tidak membuat pengajuan kedua.',
};

export type AccountRequestSubmissionFacts = {
  requesterRole: string;
  requestedRole: string;
  /** Penugasan aktif pengaju; `null` bila tidak ada. */
  assignment: { commissariatId: string; periodId: string; divisionId: string | null } | null;
  /** Scope yang diminta client; nilai yang menyimpang ditolak, bukan diabaikan. */
  requested: { commissariatId?: string | null; periodId?: string | null; divisionId?: string | null };
  /** Kunci scope akun pengaju (bila ada), untuk menolak pengajuan atas dirinya sendiri. */
  requesterScopeKey: string | null;
  operationKey: string;
};

/**
 * Validasi bentuk pengajuan. Murni: tidak menyentuh database, sehingga aturan
 * "tidak ada eskalasi peran / tidak ada scope lain / bukan untuk diri sendiri"
 * dapat diuji secara menyeluruh tanpa MySQL.
 */
export const inspectAccountRequestSubmission = (
  facts: AccountRequestSubmissionFacts,
): { problem: AccountRequestSubmissionProblem } | { problem: null; scope: {
  commissariatId: string;
  periodId: string;
  divisionId: string;
} } => {
  if (!(ACCOUNT_REQUEST_REQUESTER_ROLES as readonly string[]).includes(facts.requesterRole))
    return { problem: 'REQUESTER_ROLE' };

  if (facts.requestedRole === 'ADMIN_GLOBAL') return { problem: 'REQUESTED_ROLE_ESCALATION' };
  if (!(REQUESTABLE_ROLES as readonly string[]).includes(facts.requestedRole))
    return { problem: 'REQUESTED_ROLE_NOT_REQUESTABLE' };

  const assignment = facts.assignment;
  if (!assignment?.commissariatId || !assignment.periodId)
    return { problem: 'SCOPE_OUTSIDE_ASSIGNMENT' };

  const requestedCommissariat = facts.requested.commissariatId ?? null;
  const requestedPeriod = facts.requested.periodId ?? null;
  if (
    (requestedCommissariat && requestedCommissariat !== assignment.commissariatId) ||
    (requestedPeriod && requestedPeriod !== assignment.periodId)
  )
    return { problem: 'SCOPE_OUTSIDE_ASSIGNMENT' };

  const divisionId = (facts.requested.divisionId ?? '').trim();
  if (!divisionId) return { problem: 'DIVISION_REQUIRED' };

  const scope = {
    commissariatId: assignment.commissariatId,
    periodId: assignment.periodId,
    divisionId,
  };

  const selfKey = resultingAccountScopeKey({
    requestedRole: facts.requestedRole,
    ...scope,
  });
  if (!selfKey) return { problem: 'REQUESTED_ROLE_NOT_REQUESTABLE' };
  if (facts.requesterScopeKey && selfKey === facts.requesterScopeKey)
    return { problem: 'SELF_REQUEST' };

  if (!facts.operationKey.trim() || facts.operationKey.length > 200)
    return { problem: 'OPERATION_KEY_REQUIRED' };

  return { problem: null, scope };
};

/* ----------------------------- keputusan review --------------------------- */

export type AccountRequestDecisionValue = 'APPROVE' | 'REJECT';

export type AccountRequestReviewProblem =
  | 'ALREADY_DECIDED'
  | 'PERIOD_CLOSED'
  | 'DIVISION_INVALID'
  | 'REQUESTER_INVALID'
  | 'REQUESTER_SCOPE_CHANGED'
  | 'TARGET_ACCOUNT_MISSING'
  | 'REASON_REQUIRED';

export const ACCOUNT_REQUEST_REVIEW_MESSAGES: Record<AccountRequestReviewProblem, string> = {
  ALREADY_DECIDED:
    'Pengajuan ini sudah diputuskan. Keputusan lama tidak diubah; Sekretaris umum mengajukan permintaan baru yang eksplisit bila perlu perbaikan.',
  PERIOD_CLOSED:
    'Periode pengajuan ini sudah ditutup, jadi pengajuan tidak dapat disetujui menjadi akun baru. Batalikan pengajuan ini lewat inventaris penutupan Periode dengan alasan, atau mintakan pengajuan baru pada periode yang terbuka.',
  DIVISION_INVALID:
    'Divisi pengajuan ini sudah tidak ada pada Komisariat–Periode tersebut. Pengajuan disetujui tidak akan menunjuk Divisi yang sah.',
  REQUESTER_INVALID:
    'Akun pengaju tidak lagi aktif, sehingga kredensial hasil persetujuan tidak dapat diserahkan kepadanya. Pengajuan tidak disetujui berdasarkan data lama.',
  REQUESTER_SCOPE_CHANGED:
    'Penugasan Komisariat–Periode akun pengaju sudah berubah. Pengajuan tidak disetujui berdasarkan snapshot lama.',
  TARGET_ACCOUNT_MISSING:
    'Akun target pengajuan ini tidak ditemukan, sehingga tidak ada yang dapat direset.',
  REASON_REQUIRED: 'Alasan penolakan wajib diisi (maksimal 2000 karakter).',
};

/** Fakta yang dibaca ULANG di dalam transaksi keputusan, bukan snapshot lama. */
export type AccountRequestReviewFacts = {
  decision: AccountRequestDecisionValue;
  status: AccountRequestStatusValue;
  kind: AccountRequestKindValue | string;
  requestedRole: string;
  /** Status periode saat keputusan diambil, dibaca di bawah row lock. */
  periodLifecycleStatus: 'OPEN' | 'CLOSED';
  /** Divisi masih ada pada (commissariatId, periodId) pengajuan. */
  divisionExistsInScope: boolean;
  /** Akun pengaju masih ACTIVE. */
  requesterAccountActive: boolean;
  /** Pengaju masih memegang penugasan aktif pada scope pengajuan. */
  requesterAssignmentMatches: boolean;
  /** Untuk kind CREDENTIAL_RESET: akun target masih ada. */
  targetAccountExists: boolean;
  reason: string;
};

export type AccountRequestReviewDecision =
  /** Keputusan ini yang menang; lanjutkan ke efek samping di dalam transaksi. */
  | { kind: 'proceed' }
  /**
   * Pengajuan sudah berada pada hasil yang diminta. Tidak ada efek samping
   * kedua; layanan mengembalikan hasil yang sekarang.
   */
  | { kind: 'replay'; status: AccountRequestStatusValue }
  | {
      kind: 'deny';
      problem: AccountRequestReviewProblem;
      status: number;
      message: string;
    };

const deny = (
  problem: AccountRequestReviewProblem,
  status: number,
): AccountRequestReviewDecision => ({
  kind: 'deny',
  problem,
  status,
  message: ACCOUNT_REQUEST_REVIEW_MESSAGES[problem],
});

/**
 * Putuskan apakah keputusan review boleh dijalankan. Kembalian `deny` selalu
 * membawa pesan yang dapat ditindaklanjuti operator; tidak ada kegagalan senyap.
 *
 * Aturan yang dikunci di sini:
 *  - hanya PENDING yang dapat diputuskan; keputusan yang sudah ada tidak
 *    ditulis ulang, dan pengajuan yang sudah disetujui tidak menghasilkan akun
 *    kedua (dikembalikan sebagai `replay`);
 *  - persetujuan MEMERIKSA ULANG periode, Divisi, dan wewenang pengaju;
 *  - penolakan selalu menuntut alasan.
 */
export const decideAccountRequestReview = (
  facts: AccountRequestReviewFacts,
): AccountRequestReviewDecision => {
  if (facts.decision === 'REJECT') {
    const reason = facts.reason.trim();
    if (!reason || reason.length > ACCOUNT_REQUEST_MAX_REASON_LENGTH)
      return deny('REASON_REQUIRED', 400);
  }

  if (facts.status !== ACCOUNT_REQUEST_STATUS.pending) {
    const alreadyWanted =
      (facts.decision === 'APPROVE' && facts.status === ACCOUNT_REQUEST_STATUS.approved) ||
      (facts.decision === 'REJECT' && facts.status === ACCOUNT_REQUEST_STATUS.rejected);
    if (alreadyWanted) return { kind: 'replay', status: facts.status };
    return deny('ALREADY_DECIDED', 409);
  }

  if (facts.decision === 'REJECT') return { kind: 'proceed' };

  /*
   * Persetujuan adalah provisioning BARU, jadi seluruh syarat provisioning
   * diperiksa lagi di sini. Urutannya sengaja: periode lebih dulu (paling
   * menjelaskan), lalu Divisi, lalu wewenang pengaju.
   */
  if (facts.periodLifecycleStatus !== 'OPEN') return deny('PERIOD_CLOSED', 403);
  if (!facts.divisionExistsInScope) return deny('DIVISION_INVALID', 409);
  if (facts.kind === ACCOUNT_REQUEST_KIND.credentialReset) {
    if (!facts.targetAccountExists) return deny('TARGET_ACCOUNT_MISSING', 409);
    return { kind: 'proceed' };
  }
  if (!facts.requesterAccountActive) return deny('REQUESTER_INVALID', 403);
  if (!facts.requesterAssignmentMatches) return deny('REQUESTER_SCOPE_CHANGED', 403);

  return { kind: 'proceed' };
};

/* ---------------------------------- util ---------------------------------- */

/** Alasan yang dinormalkan: dipangkas dan dibatasi panjangnya. */
export const normalizeAccountRequestReason = (raw: unknown): string =>
  typeof raw === 'string' ? raw.trim().slice(0, ACCOUNT_REQUEST_MAX_REASON_LENGTH) : '';

/**
 * Kunci idempotensi `requestKey` unik lintas SELURUH tabel pengajuan, jadi
 * satu kunci operasi yang sama dapat menabrak baris kind apa pun. Replay hanya
 * sah bila barisnya memuat permintaan yang SAMA PERSIS; kalau payload-nya
 * berbeda, itu konflik nyata (409), bukan replay.
 *
 * Fingerprint dihitung dari KOLOM TERPERSISTENSI + input, bukan kolom baru:
 * skema tidak berubah dan nilai yang dibandingkan tetap dapat diaudit.
 */
export type AccountRequestPayload = {
  kind: string;
  commissariatId: string;
  periodId: string;
  divisionId: string;
  requestedRole: string;
  /** `null` untuk kind NEW_ACCOUNT; akun target untuk kind CREDENTIAL_RESET. */
  targetAccountId: string | null;
};

/** Pemisah NUL: nilai domain tidak boleh memuatnya, jadi tidak ada tabrakan. */
export const accountRequestPayloadFingerprint = (input: AccountRequestPayload): string =>
  [
    input.kind,
    input.commissariatId,
    input.periodId,
    input.divisionId,
    input.requestedRole,
    input.targetAccountId ?? '',
  ].join('\u0000');

/** Apakah baris tersimpan memuat permintaan yang identik dengan input ini. */
export const isSameAccountRequestPayload = (
  input: AccountRequestPayload,
  row: AccountRequestPayload,
): boolean =>
  accountRequestPayloadFingerprint(input) === accountRequestPayloadFingerprint(row);

/**
 * Status delivery/first-login TIDAK PERNAH disimpulkan dari status pengajuan.
 * Helper ini hanya memberi label tampilan; fakta kredensial tetap dibaca dari
 * `CredentialDelivery`/`CmsAccount` (T04).
 */
export const accountRequestStatusLabel = (status: AccountRequestStatusValue): string =>
  ACCOUNT_REQUEST_STATUS_LABELS[status] ?? status;

/**
 * Apakah pengajuan berstatus ini masih menahan penutupan Periode. Hanya
 * pengajuan BARU yang belum diputuskan: permintaan pemulihan kredensial (T06)
 * tidak pernah memblokir penutupan, dan keputusan yang sudah diambil adalah
 * histori yang dipertahankan.
 */
export const blocksPeriodClosure = (input: {
  status: string;
  kind: string;
}): boolean =>
  input.status === ACCOUNT_REQUEST_STATUS.pending &&
  input.kind === ACCOUNT_REQUEST_KIND.newAccount;
