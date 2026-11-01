import { CmsRole, Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { ApiError } from '../lib/api-error';
import { loadCredentialDeliveryConfig } from '../lib/credential-delivery-config';
import { CmsSession } from '../middlewares/cms-session.middleware';
import {
  MAX_SAME_SESSION_DISCLOSURES,
  hashOperationKey,
  latestDeliveryStatusByTarget,
  type CredentialDeliveryMetadata,
} from './credential-delivery.service';
import {
  createFingerprintParts,
  provisionSecretaryAccountTx,
  type ProvisionInput,
  type ProvisionedAccount,
} from './cms-account-provisioning.service';
import { computeActiveScopeKey } from '../domain/account-scope';
import {
  ACCOUNT_REQUEST_CANCELLABLE_STATUSES,
  ACCOUNT_REQUEST_KIND,
  ACCOUNT_REQUEST_PERIOD_CLOSED_MESSAGE,
  ACCOUNT_REQUEST_REVIEW_MESSAGES,
  ACCOUNT_REQUEST_STATUS,
  ACCOUNT_REQUEST_SUBMISSION_MESSAGES,
  type AccountRequestStatusValue,
  accountRequestStatusLabel,
  blocksPeriodClosure,
  computeActiveRequestKey,
  decideAccountRequestReview,
  inspectAccountRequestSubmission,
  isSameAccountRequestPayload,
  normalizeAccountRequestReason,
} from '../domain/account-request';
import {
  assertPeriodOpen,
  registerPeriodInventoryProvider,
  registerPeriodWorkResolver,
  type ClosureInventoryItem,
} from './period-lifecycle.service';
import {
  registerDivisionAccountRequestProvider,
  type DivisionAccountRequestFacts,
  type DivisionScope,
} from './division-master.service';

/**
 * Kebutuhan baca seam T03 (`ReadDatabase` di `division-master.service.ts`).
 *
 * T03 sengaja tidak mengekspor tipe itu, jadi bentuk minimumnya dinyatakan di
 * sini alih-alih mengedit berkas T03 hanya untuk menambah `export`. Provider di
 * bawah hanya membaca satu delegate baru, dan cast-nya terlokalisasi.
 */
type ReadDatabase = Parameters<
  Parameters<typeof registerDivisionAccountRequestProvider>[0]
>[0];

/*
 * ============================================================================
 * Pengajuan akun Sekretaris divisi (T05 / issue #119)
 * ============================================================================
 *
 * Alur: Sekretaris umum mengajukan akun untuk satu Divisi pada
 * Komisariat–Periode PENUGASANNYA; Admin Global menyetujui atau menolak dengan
 * alasan. Persetujuan membuat tepat satu akun scoped + kredensial sementara
 * lewat primitif T04, dan kredensial itu hanya dapat ditampilkan pengaju.
 *
 * Yang sengaja TIDAK digandakan di berkas ini:
 *  - kripto password & enkripsi delivery  -> `credential-delivery.service` (T04);
 *  - pembuatan akun/penugasan + `activeScopeKey` + `AccountOperation`
 *    -> `cms-account-provisioning.service` (T04);
 *  - row lock Periode & status OPEN       -> `assertPeriodOpen` (T02);
 *  - state machine penampilan sekali-tampil -> T04.
 *
 * Modul ini hanya menambah: model pengajuan, keputusan review, arbitrase
 * "satu pengajuan menunggu" dan "satu akun per pengajuan", serta registrasi
 * hook penutupan Periode dan kesiapan Divisi.
 *
 * STATUS MODEL (empat keadaan, satu kolom `status`):
 *   PENDING   -> belum diputuskan; menahan penutupan Periode (kind NEW_ACCOUNT).
 *   APPROVED  -> keputusan disetujui DAN akun hasil sudah tertaut. Karena
 *                provisioning berjalan di transaksi yang sama, tidak ada
 *                pengajuan APPROVED tanpa akun.
 *   REJECTED  -> keputusan ditolak dengan alasan wajib; pengaju mengajukan
 *                permintaan BARU, histori lama tidak pernah diubah.
 *   CANCELLED -> Admin membatalkan pengajuan yang belum diputuskan lewat
 *                `resolve-work` penutupan Periode, dengan alasan wajib. Ini
 *                BUKAN keputusan atas pokok pengajuan, sehingga tidak boleh
 *                ditulis sebagai REJECTED.
 *
 * Fakta yang BERDIRI SENDIRI dan tidak pernah disimpulkan dari `status`:
 * ketersediaan kredensial (`CredentialDelivery.status`), penyelesaian
 * penampilan (`COMPLETED`), dan penggantian password pertama
 * (`CmsAccount.mustChangePassword` / `passwordChangedAt`). Semuanya diteruskan
 * apa adanya dari T04 lewat `factOf`.
 *
 * KEPUTUSAN: pengajuan pada periode yang sudah ditutup TIDAK dapat disetujui.
 * Persetujuan adalah provisioning baru, dan penutupan Periode memblokir
 * provisioning baru. Pengajuan seperti itu tidak "terdampar": ia tetap PENDING
 * (karenanya masih memblokir penutupan dan tidak dapat disembunyikan), dan
 * Admin menyelesaikannya lewat tindakan `resolve-work` yang beralasan sehingga
 * statusnya CANCELLED dan pengaju dapat mengajukan ulang pada periode terbuka.
 * Penolakan justru TETAP mungkin pada periode tertutup, supaya sebuah pengajuan
 * selalu dapat diselesaikan.
 *
 * ATOMISITAS PERSETUJUAN
 * ----------------------
 * Persetujuan berjalan di dalam SATU `prisma.$transaction` yang:
 *   1. mengunci baris pengajuan (`SELECT ... FOR UPDATE`) dan membaca ULANG
 *      periode, Divisi, serta wewenang pengaju;
 *   2. menolak lebih awal bila scope itu sudah punya akun aktif;
 *   3. mengambil row lock Periode (`assertPeriodOpen`, guard T02);
 *   4. memanggil `provisionSecretaryAccountTx(db, ...)` milik T04 di dalam
 *      transaksi yang SAMA — password sementara acak, hash bcrypt,
 *      `mustChangePassword`, delivery terenkripsi, klaim `activeScopeKey`, dan
 *      klaim `AccountOperation` semuanya dibuat oleh primitif itu;
 *   5. menulis keputusan APPROVED + `resultingAccountId`, lalu audit.
 *
 * Bila salah satu langkah gagal, penggulungan transaksi membatalkan keputusan,
 * akun, penugasan, dan delivery sekaligus: tidak ada pengajuan APPROVED tanpa
 * akun, dan tidak ada akun tanpa pengajuan APPROVED.
 *
 * Balapan ditengahi constraint database, bukan pre-check: index unik
 * `CmsAssignment.activeScopeKey` (satu akun per scope), index unik
 * `account_request.resultingAccountId` (satu akun per pengajuan), dan klaim
 * `AccountOperation` T04 untuk pemutaran ulang. Kunci operasi persetujuan
 * sengaja DETERMINISTIK (`ACCOUNT_REQUEST_APPROVE:<requestId>`) sehingga klik
 * ulang memutar klaim yang sama alih-alih memprovisioning ulang.
 */

type Database = Prisma.TransactionClient;

/**
 * Delegate model baru. `prisma generate` belum dijalankan untuk model T05
 * (perintah Prisma dilarang di tiket ini), sehingga tipenya belum ada pada
 * client yang di-generate. Cast sempit ini hilang sendiri setelah generate;
 * seluruh pemanggilan tetap bertipe eksplisit lewat `AccountRequestRow`.
 */
/**
 * Diekspor (aditif, T06 / #120) supaya irisan permintaan reset memakai delegate
 * yang sama persis alih-alih menyalin cast-nya. Perilaku dan tanda tangan T05
 * tidak berubah.
 */
export type AccountRequestDelegate = {
  create(args: { data: Record<string, unknown>; select?: Record<string, unknown> }): Promise<unknown>;
  findUnique(args: Record<string, unknown>): Promise<unknown>;
  findFirst(args: Record<string, unknown>): Promise<unknown>;
  findMany(args: Record<string, unknown>): Promise<unknown[]>;
  count(args: Record<string, unknown>): Promise<number>;
  update(args: Record<string, unknown>): Promise<unknown>;
  updateMany(args: Record<string, unknown>): Promise<{ count: number }>;
};

export const accountRequestDelegate = (db: Database | typeof prisma): AccountRequestDelegate =>
  (db as unknown as { accountRequest: AccountRequestDelegate }).accountRequest;

/**
 * Bentuk `select` bersama baris pengajuan. Diekspor supaya modul lain membaca
 * kolom yang sama (termasuk `targetAccountId` milik kind reset) dan tidak ada
 * dua bentuk seleksi yang dapat menyimpang.
 */
export const REQUEST_SELECT = {
  id: true,
  kind: true,
  status: true,
  requesterAccountId: true,
  /*
   * Akun yang direset; hanya terisi untuk kind reset.
   *
   * Kolom ini WAJIB ada di sini: `listOwnResetTargets` mengelompokkan riwayat
   * per akun target lewat `row.targetAccountId`, dan melewati baris yang
   * kosong. Tanpa kolom ini setiap baris dilewati, sehingga panel pengaju
   * selalu menampilkan "Belum pernah diminta" dan tidak pernah menawarkan
   * penyerahan kredensial — walau barisnya ada dan sudah disetujui.
   */
  targetAccountId: true,
  commissariatId: true,
  periodId: true,
  divisionId: true,
  requestedRole: true,
  reviewedByAccountId: true,
  reviewedAt: true,
  rejectionReason: true,
  cancellationReason: true,
  cancelledAt: true,
  activeRequestKey: true,
  requestKey: true,
  resultingAccountId: true,
  submittedAt: true,
  createdAt: true,
  updatedAt: true,
} as const;

export const REQUEST_VIEW_INCLUDE = {
  commissariat: { select: { id: true, name: true, slug: true } },
  period: { select: { id: true, label: true, lifecycleStatus: true, closedAt: true } },
  division: { select: { id: true, name: true } },
  requester: { select: { id: true, user: { select: { username: true, name: true } } } },
  reviewer: { select: { id: true, user: { select: { username: true, name: true } } } },
  resultingAccount: {
    select: {
      id: true,
      status: true,
      mustChangePassword: true,
      passwordChangedAt: true,
      user: { select: { username: true } },
    },
  },
} as const;

export const OPERATION_KIND = {
  requestAccount: 'ACCOUNT_REQUEST_CREATE',
  approveRequest: 'ACCOUNT_REQUEST_APPROVE',
  rejectRequest: 'ACCOUNT_REQUEST_REJECT',
} as const;

/** Status pengajuan yang masih menahan penutupan Periode. */
export const PENDING_ACCOUNT_REQUEST_STATUSES = [ACCOUNT_REQUEST_STATUS.pending] as const;

/** Kunci inventaris penutupan; milik tiket ini dan tidak boleh dipakai ulang. */
export const ACCOUNT_REQUEST_INVENTORY_KEY = 'account-requests';
/** Kind resolver untuk `POST /periods/:id/resolve-work`. */
export const ACCOUNT_REQUEST_WORK_KIND = 'accountRequest';

const text = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');

const validationError = (message: string, fields?: Record<string, string[]>) =>
  new ApiError('VALIDATION_ERROR', message, 400, fields);

const isUniqueViolation = (error: unknown, target?: string): boolean => {
  if (typeof error !== 'object' || error === null) return false;
  const candidate = error as { code?: unknown; meta?: { target?: unknown } };
  if (candidate.code !== 'P2002') return false;
  if (!target) return true;
  const raw = candidate.meta?.target;
  const fields = Array.isArray(raw) ? raw.map(String) : [String(raw ?? '')];
  return fields.some((field) => field.includes(target));
};

/* ------------------------------------------------------------------------- *
 * Bentuk baris dan bentuk keluaran
 * ------------------------------------------------------------------------- */

/** Bentuk baris yang dibaca modul ini; subset kolom yang benar-benar dipakai. */
export type AccountRequestRow = {
  id: string;
  kind: string;
  status: AccountRequestStatusValue;
  requesterAccountId: string;
  commissariatId: string;
  periodId: string;
  divisionId: string;
  requestedRole: CmsRole;
  reviewedByAccountId: string | null;
  reviewedAt: Date | null;
  rejectionReason: string | null;
  cancellationReason: string | null;
  cancelledAt: Date | null;
  activeRequestKey: string | null;
  requestKey: string | null;
  /** Akun target untuk kind CREDENTIAL_RESET (T06); null untuk NEW_ACCOUNT. */
  targetAccountId: string | null;
  resultingAccountId: string | null;
  submittedAt: Date;
  createdAt: Date;
  updatedAt: Date;
};

export type RequestContextRow = AccountRequestRow & {
  commissariat: { id: string; name: string; slug: string };
  period: { id: string; label: string; lifecycleStatus: 'OPEN' | 'CLOSED'; closedAt: Date | null };
  division: { id: string; name: string };
  requester: { id: string; user: { username: string; name: string } };
  reviewer: { id: string; user: { username: string; name: string } } | null;
  resultingAccount:
    | {
        id: string;
        status: 'ACTIVE' | 'DISABLED';
        mustChangePassword: boolean;
        passwordChangedAt: Date | null;
        user: { username: string };
      }
    | null;
};

export type DeliveryFacts = Pick<
  CredentialDeliveryMetadata,
  | 'id'
  | 'status'
  | 'expiresAt'
  | 'disclosureExpiresAt'
  | 'retryCount'
  | 'recipientAccountId'
  | 'createdByAccountId'
>;

export type AccountRequestFact = {
  requestId: string;
  kind: string;
  status: AccountRequestStatusValue;
  statusLabel: string;
  /** Selalu eksplisit: status pengajuan bukan status kredensial. */
  credentialStatus: 'NONE' | 'AVAILABLE' | 'DISCLOSING' | 'COMPLETED' | 'EXPIRED' | 'REVOKED';
  /** Fakta first-login akun hasil; `null` bila belum ada akun. */
  firstLogin: { mustChangePassword: boolean; passwordChangedAt: string | null } | null;
  rejectionReason: string | null;
  cancellationReason: string | null;
  submittedAt: string;
  reviewedAt: string | null;
  resultingAccount: { id: string; username: string; status: 'ACTIVE' | 'DISABLED' } | null;
  /** Metadata delivery terbaru untuk akun hasil; tidak pernah memuat isi. */
  deliveryId: string | null;
  deliveryExpiresAt: string | null;
  disclosureDeadline: string | null;
  retriesRemaining: number | null;
  /** `true` bila pengaju boleh membuka sesi penampilan sekarang. */
  disclosable: boolean;
};

export type AccountRequestView = AccountRequestFact & {
  scope: {
    commissariat: { id: string; name: string; slug: string };
    period: {
      id: string;
      label: string;
      lifecycleStatus: 'OPEN' | 'CLOSED';
      closedAt: string | null;
    };
    division: { id: string; name: string };
  };
  requester: { accountId: string; username: string; name: string } | null;
  reviewer: { accountId: string; username: string; name: string } | null;
  requestedRole: CmsRole;
  /** Umur pengajuan dalam jam; dihitung server supaya angkanya konsisten. */
  ageHours: number;
};

export type SekretarisRequestListRow = {
  division: { id: string; name: string };
  /** Pengajuan yang belum diputuskan; `null` bila tidak ada. */
  request: AccountRequestFact | null;
  /** Riwayat keputusan Divisi ini, terbaru lebih dulu (histori tetap terlihat). */
  history: AccountRequestFact[];
};

export type SekretarisRequestList = {
  generatedAt: string;
  scope: {
    commissariat: { id: string; name: string; slug: string };
    period: {
      id: string;
      label: string;
      lifecycleStatus: 'OPEN' | 'CLOSED';
      closedAt: string | null;
    };
  };
  /** `false` bila periode ditutup atau akun tidak berwenang mengajukan. */
  canRequest: boolean;
  blockedReason: string | null;
  /** Divisi yang belum punya akun Sekretaris divisi aktif (fakta T03). */
  divisionsWithoutAccount: string[];
  loginUrl: string | null;
  rows: SekretarisRequestListRow[];
  summary: {
    total: number;
    withoutRequest: number;
    pending: number;
    approved: number;
    rejected: number;
    cancelled: number;
  };
};

export type AdminRequestQueue = {
  generatedAt: string;
  /** Admin Global memang lintas scope; filter hanya mempersempit antrean. */
  filters: {
    status: AccountRequestStatusValue | null;
    commissariatId: string | null;
    periodId: string | null;
  };
  counts: { pending: number; approved: number; rejected: number; cancelled: number };
  items: AccountRequestView[];
};

/* ------------------------------------------------------------------------- *
 * Pembacaan bersama
 * ------------------------------------------------------------------------- */

export const requestDb = (db: Database | typeof prisma) =>
  db as unknown as {
    accountRequest: {
      findMany(args: Record<string, unknown>): Promise<RequestContextRow[]>;
      findUnique(args: Record<string, unknown>): Promise<RequestContextRow | null>;
      findFirst(args: Record<string, unknown>): Promise<RequestContextRow | null>;
      count(args: Record<string, unknown>): Promise<number>;
    };
  };

export const factOf = (
  row: RequestContextRow,
  delivery: DeliveryFacts | null,
): AccountRequestFact => ({
  requestId: row.id,
  kind: row.kind,
  status: row.status,
  statusLabel: accountRequestStatusLabel(row.status),
  // Fakta terpisah: approval tidak pernah berarti kredensial sudah tersedia.
  credentialStatus: delivery?.status ?? 'NONE',
  firstLogin: row.resultingAccount
    ? {
        mustChangePassword: row.resultingAccount.mustChangePassword,
        passwordChangedAt: row.resultingAccount.passwordChangedAt?.toISOString() ?? null,
      }
    : null,
  rejectionReason: row.rejectionReason,
  cancellationReason: row.cancellationReason,
  submittedAt: row.submittedAt.toISOString(),
  reviewedAt: row.reviewedAt?.toISOString() ?? null,
  resultingAccount: row.resultingAccount
    ? {
        id: row.resultingAccount.id,
        username: row.resultingAccount.user.username,
        status: row.resultingAccount.status,
      }
    : null,
  deliveryId: delivery?.id ?? null,
  deliveryExpiresAt: delivery?.expiresAt.toISOString() ?? null,
  disclosureDeadline: delivery?.disclosureExpiresAt?.toISOString() ?? null,
  retriesRemaining: delivery
    ? Math.max(0, MAX_SAME_SESSION_DISCLOSURES - delivery.retryCount)
    : null,
  /*
   * Boleh dibuka SEKARANG oleh pengaju: statusnya masih dapat ditampilkan DAN
   * delivery ini memang menamai pengaju — sebagai penerima, atau sebagai
   * pembuatnya (Admin yang juga menyetujui sendiri pengajuannya).
   *
   * Sebelumnya flag ini HANYA melihat status, sehingga tombol "Serahkan
   * kredensial" ditawarkan ke pengaju untuk delivery yang penerimanya Admin
   * penyetuju — dan setiap klik dijawab 403 FORBIDDEN.
   */
  disclosable:
    (delivery?.status === 'AVAILABLE' || delivery?.status === 'DISCLOSING') &&
    (delivery?.recipientAccountId === row.requesterAccountId ||
      delivery?.createdByAccountId === row.requesterAccountId),
});

export const viewOf = (row: RequestContextRow, delivery: DeliveryFacts | null): AccountRequestView => ({
  ...factOf(row, delivery),
  scope: {
    commissariat: row.commissariat,
    period: {
      id: row.period.id,
      label: row.period.label,
      lifecycleStatus: row.period.lifecycleStatus,
      closedAt: row.period.closedAt?.toISOString() ?? null,
    },
    division: row.division,
  },
  requester: row.requester
    ? {
        accountId: row.requester.id,
        username: row.requester.user.username,
        name: row.requester.user.name,
      }
    : null,
  reviewer: row.reviewer
    ? {
        accountId: row.reviewer.id,
        username: row.reviewer.user.username,
        name: row.reviewer.user.name,
      }
    : null,
  requestedRole: row.requestedRole,
  ageHours: Math.max(0, Math.floor((Date.now() - row.submittedAt.getTime()) / 3_600_000)),
});

/**
 * Metadata delivery terbaru untuk akun hasil sekumpulan pengajuan.
 *
 * Angka batas retry diambil dari T04 (`MAX_SAME_SESSION_DISCLOSURES`), tidak
 * disalin, sehingga tidak ada dua sumber kebenaran untuk batas yang sama.
 */
export const deliveryFactsFor = async (
  db: Pick<Database, 'credentialDelivery'>,
  rows: RequestContextRow[],
): Promise<Map<string, DeliveryFacts>> => {
  const map = new Map<string, DeliveryFacts>();
  const targetIds = rows
    .map((row) => row.resultingAccountId)
    .filter((id): id is string => typeof id === 'string' && id.length > 0);
  if (targetIds.length === 0) return map;
  const latest = await latestDeliveryStatusByTarget(db, targetIds);
  for (const row of rows) {
    if (!row.resultingAccountId) continue;
    const delivery = latest.get(row.resultingAccountId);
    if (!delivery) continue;
    map.set(row.id, {
      id: delivery.id,
      status: delivery.status,
      expiresAt: delivery.expiresAt,
      disclosureExpiresAt: delivery.disclosureExpiresAt,
      retryCount: delivery.retryCount,
      recipientAccountId: delivery.recipientAccountId,
      createdByAccountId: delivery.createdByAccountId,
    });
  }
  return map;
};

/** Baca ulang satu pengajuan sebagai tampilan lengkap. */
export const rehydrate = async (
  db: Database | typeof prisma,
  requestId: string,
): Promise<AccountRequestView> => {
  const row = await requestDb(db).accountRequest.findUnique({
    where: { id: requestId },
    select: { ...REQUEST_SELECT, ...REQUEST_VIEW_INCLUDE },
  });
  if (!row) throw new ApiError('NOT_FOUND', 'Pengajuan akun tidak ditemukan.', 404);
  const facts = await deliveryFactsFor(db, [row]);
  return viewOf(row, facts.get(row.id) ?? null);
};

/* ------------------------------------------------------------------------- *
 * 1. Pengajuan oleh Sekretaris umum
 * ------------------------------------------------------------------------- */

export type SubmittedAccountRequest = {
  request: AccountRequestView;
  /** `true` bila permintaan ini adalah pemutaran ulang kunci operasi yang sama. */
  replayed: boolean;
};

/**
 * Pembacaan payload tersimpan untuk memverifikasi replay.
 *
 * `requestKey` unik lintas SELURUH tabel pengajuan, jadi baris yang ditemukan
 * bisa saja dibuat untuk payload yang berbeda. Kunci operasi identik dengan
 * payload berbeda adalah KONFLIK NYATA, bukan replay; tanpa pemeriksaan ini
 * percobaan ulang yang salah akan menyamar sebagai sukses.
 */
type StoredRequestPayload = {
  id: string;
  kind: string;
  commissariatId: string;
  periodId: string;
  divisionId: string;
  requestedRole: string;
  targetAccountId: string | null;
};

const readStoredPayload = async (
  db: Database | typeof prisma,
  requestKey: string,
): Promise<StoredRequestPayload | null> =>
  (await requestDb(db).accountRequest.findUnique({
    where: { requestKey },
    select: {
      id: true,
      kind: true,
      commissariatId: true,
      periodId: true,
      divisionId: true,
      requestedRole: true,
      targetAccountId: true,
    },
  })) as StoredRequestPayload | null;

/** Pemetaan masalah pengajuan ke kode HTTP, pesan, dan field yang dapat ditindak. */
const SUBMISSION_OUTCOME: Record<
  string,
  { code: 'VALIDATION_ERROR' | 'FORBIDDEN' | 'CONFLICT'; status: number; field: string }
> = {
  REQUESTER_ROLE: { code: 'FORBIDDEN', status: 403, field: 'role' },
  REQUESTED_ROLE_NOT_REQUESTABLE: { code: 'VALIDATION_ERROR', status: 400, field: 'requestedRole' },
  REQUESTED_ROLE_ESCALATION: { code: 'FORBIDDEN', status: 403, field: 'requestedRole' },
  SELF_REQUEST: { code: 'FORBIDDEN', status: 403, field: 'divisionId' },
  SCOPE_OUTSIDE_ASSIGNMENT: { code: 'FORBIDDEN', status: 403, field: 'scope' },
  DIVISION_REQUIRED: { code: 'VALIDATION_ERROR', status: 400, field: 'divisionId' },
  OPERATION_KEY_REQUIRED: { code: 'VALIDATION_ERROR', status: 400, field: 'operationKey' },
};

/**
 * Ajukan akun Sekretaris divisi untuk satu Divisi.
 *
 * Idempotensi: `requestKey` (hash kunci operasi dari client) unik, jadi
 * percobaan ulang setelah koneksi ambigu mengembalikan pengajuan yang SAMA.
 * Duplikasi: `activeRequestKey` unik adalah arbitrase "satu pengajuan menunggu
 * per scope"; pre-check hanya membuat pesannya lebih ramah.
 */
export const submitDivisionAccountRequest = async (
  session: CmsSession,
  body: Record<string, unknown>,
): Promise<SubmittedAccountRequest> => {
  const operationKey = text(body.operationKey);
  const requestedRole = text(body.requestedRole) || CmsRole.SEKRETARIS_DIVISI;
  const assignment = session.cmsAccount.assignments[0] ?? null;

  const inspection = inspectAccountRequestSubmission({
    requesterRole: session.cmsAccount.role,
    requestedRole,
    assignment:
      assignment?.commissariatId && assignment.periodId
        ? {
            commissariatId: assignment.commissariatId,
            periodId: assignment.periodId,
            divisionId: assignment.divisionId ?? null,
          }
        : null,
    requested: {
      commissariatId: typeof body.commissariatId === 'string' ? body.commissariatId : null,
      periodId: typeof body.periodId === 'string' ? body.periodId : null,
      divisionId: typeof body.divisionId === 'string' ? body.divisionId : null,
    },
    requesterScopeKey:
      assignment?.commissariatId && assignment.periodId
        ? computeActiveScopeKey(session.cmsAccount.role, {
            commissariatId: assignment.commissariatId,
            periodId: assignment.periodId,
            divisionId: assignment.divisionId ?? null,
          })
        : null,
    operationKey,
  });

  if (inspection.problem) {
    const outcome = SUBMISSION_OUTCOME[inspection.problem];
    throw new ApiError(
      outcome.code,
      ACCOUNT_REQUEST_SUBMISSION_MESSAGES[inspection.problem],
      outcome.status,
      { [outcome.field]: [inspection.problem] },
    );
  }

  const scope = inspection.scope;
  const requestKey = hashOperationKey(operationKey);
  const activeRequestKey = computeActiveRequestKey({
    kind: ACCOUNT_REQUEST_KIND.newAccount,
    ...scope,
    requestedRole,
  });
  /** Payload yang diminta SEKARANG; dibandingkan dengan baris tersimpan. */
  const payload = {
    kind: ACCOUNT_REQUEST_KIND.newAccount,
    commissariatId: scope.commissariatId,
    periodId: scope.periodId,
    divisionId: scope.divisionId,
    requestedRole,
    targetAccountId: null,
  } as const;

  const pendingConflict = (divisionName: string): ApiError =>
    new ApiError(
      'CONFLICT',
      `Sudah ada pengajuan akun yang belum diputuskan untuk Divisi "${divisionName}" pada periode ini. Tunggu keputusan Admin atau gunakan pengajuan yang ada; pengajuan ganda tidak dibuat.`,
      409,
      { divisionId: ['REQUEST_ALREADY_PENDING'] },
    );

  /**
   * Kunci operasi yang sama untuk PAYLOAD BERBEDA adalah konflik nyata, bukan
   * replay. Kunci operasi identik dengan payload identik tetap replay 200.
   */
  const payloadConflict = (): ApiError =>
    new ApiError(
      'CONFLICT',
      'Kunci operasi ini sudah dipakai untuk permintaan yang berbeda. Muat ulang halaman lalu ulangi dengan kunci operasi baru.',
      409,
      { operationKey: ['OPERATION_KEY_REUSED'] },
    );

  /** Replay hanya sah bila baris tersimpan memuat permintaan yang identik. */
  const replayOrConflict = async (
    db: Database | typeof prisma,
    stored: StoredRequestPayload,
  ): Promise<SubmittedAccountRequest> => {
    if (!isSameAccountRequestPayload(payload, stored)) throw payloadConflict();
    return { request: await rehydrate(db, stored.id), replayed: true };
  };

  try {
    return await prisma.$transaction(async (tx) => {
      /*
       * Kunci baris Periode diambil di transaksi yang sama dengan pembuatan
       * pengajuan: pengajuan tidak boleh lahir pada periode yang baru saja
       * ditutup. Guard T02 dipakai apa adanya, bukan disalin.
       */
      const period = await assertPeriodOpen(scope.periodId, tx);
      if (period.commissariatId !== scope.commissariatId)
        throw validationError('Periode tersebut bukan milik Komisariat penugasan akun ini.', {
          periodId: ['INVALID_SCOPE'],
        });

      const division = await tx.division.findFirst({
        where: {
          id: scope.divisionId,
          commissariatId: scope.commissariatId,
          periodId: scope.periodId,
        },
        select: { id: true, name: true },
      });
      if (!division)
        throw validationError('Divisi tidak termasuk Komisariat–Periode penugasan akun ini.', {
          divisionId: ['INVALID_DIVISION'],
        });

      // Pemutaran ulang kunci operasi: kembalikan pengajuan yang SAMA.
      const replay = await readStoredPayload(tx, requestKey);
      if (replay) return replayOrConflict(tx, replay);

      const pending = await requestDb(tx).accountRequest.findUnique({
        where: { activeRequestKey },
        select: { id: true },
      });
      if (pending) throw pendingConflict(division.name);

      const created = (await accountRequestDelegate(tx).create({
        data: {
          kind: ACCOUNT_REQUEST_KIND.newAccount,
          status: ACCOUNT_REQUEST_STATUS.pending,
          requesterAccountId: session.cmsAccount.id,
          commissariatId: scope.commissariatId,
          periodId: scope.periodId,
          divisionId: scope.divisionId,
          requestedRole,
          activeRequestKey,
          requestKey,
        },
        select: { id: true },
      })) as { id: string };

      await tx.auditEvent.create({
        data: {
          cmsAccountId: session.cmsAccount.id,
          action: 'ACCOUNT_REQUEST_SUBMITTED',
          entity: 'ACCOUNT_REQUEST',
          entityId: created.id,
          newStatus: ACCOUNT_REQUEST_STATUS.pending,
          commissariatId: scope.commissariatId,
          periodId: scope.periodId,
          divisionId: scope.divisionId,
          metadata: {
            kind: ACCOUNT_REQUEST_KIND.newAccount,
            requestedRole,
            divisionName: division.name,
            // Rahasia tidak pernah masuk audit; hanya hash identitas permintaan.
            operationKeyHash: requestKey,
          },
        },
      });

      return { request: await rehydrate(tx, created.id), replayed: false };
    });
  } catch (error) {
    /*
     * Balapan: dua permintaan paralel dengan kunci operasi yang sama, atau dua
     * pengajuan menunggu untuk scope yang sama. Pemenang ditentukan index unik;
     * yang kalah membaca ulang hasilnya dan tidak pernah membuat baris kedua.
     *
     * URUTAN PEMERIKSAAN PENTING. Constraint mana yang ditabrak pelari kedua
     * bergantung pada urutan pemeriksaan di MySQL, bukan pada jenis balapannya:
     * pada submit PERTAMA untuk sebuah scope, dua permintaan identik dapat
     * menabrak `activeRequestKey` lebih dulu. Karena itu `requestKey` diperiksa
     * di kedua cabang sebelum melaporkan konflik: kunci operasi yang sama dengan
     * payload identik harus SELALU menjadi replay `200` — itulah arti
     * idempotensi, dan percobaan ulang jaringan yang sah tidak boleh menerima
     * 409.
     */
    if (isUniqueViolation(error, 'requestKey')) {
      const existing = await readStoredPayload(prisma, requestKey);
      if (existing) return replayOrConflict(prisma, existing);
    }
    if (isUniqueViolation(error, 'activeRequestKey')) {
      const sameOperation = await readStoredPayload(prisma, requestKey);
      if (sameOperation) return replayOrConflict(prisma, sameOperation);
      const existing = await requestDb(prisma).accountRequest.findUnique({
        where: { activeRequestKey },
        select: { id: true, division: { select: { name: true } } },
      });
      if (existing) throw pendingConflict(existing.division.name);
    }
    throw error;
  }
};

/* ------------------------------------------------------------------------- *
 * 2. Daftar milik Sekretaris umum
 * ------------------------------------------------------------------------- */

/**
 * Daftar Divisi pada penugasan pengaju beserta status pengajuannya.
 *
 * Scope diturunkan dari penugasan akun, bukan dari query: daftar ini tidak dapat
 * dipakai untuk mengintip Divisi atau pengajuan Komisariat lain.
 */
export const listOwnAccountRequests = async (
  session: CmsSession,
): Promise<SekretarisRequestList> => {
  const assignment = session.cmsAccount.assignments[0];
  if (!assignment?.commissariatId || !assignment.periodId)
    throw new ApiError('FORBIDDEN', 'Tidak ada penugasan Komisariat–Periode yang aktif.', 403);

  const commissariatId = assignment.commissariatId;
  const periodId = assignment.periodId;

  const [commissariat, period, divisions, rows, accountRows] = await Promise.all([
    prisma.commissariat.findUnique({
      where: { id: commissariatId },
      select: { id: true, name: true, slug: true },
    }),
    prisma.period.findUnique({
      where: { id: periodId },
      select: { id: true, label: true, lifecycleStatus: true, closedAt: true },
    }),
    prisma.division.findMany({
      where: { commissariatId, periodId },
      select: { id: true, name: true },
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
    }),
    requestDb(prisma).accountRequest.findMany({
      where: { commissariatId, periodId, kind: ACCOUNT_REQUEST_KIND.newAccount },
      select: { ...REQUEST_SELECT, ...REQUEST_VIEW_INCLUDE },
      orderBy: [{ submittedAt: 'desc' }, { id: 'desc' }],
    }),
    prisma.cmsAssignment.findMany({
      where: {
        commissariatId,
        periodId,
        active: true,
        cmsAccount: { status: 'ACTIVE', role: CmsRole.SEKRETARIS_DIVISI },
      },
      select: { divisionId: true },
    }),
  ]);
  if (!commissariat) throw new ApiError('NOT_FOUND', 'Komisariat tidak ditemukan.', 404);
  if (!period) throw new ApiError('NOT_FOUND', 'Periode tidak ditemukan.', 404);

  const facts = await deliveryFactsFor(prisma, rows);
  const historyByDivision = new Map<string, AccountRequestFact[]>();
  for (const row of rows) {
    const list = historyByDivision.get(row.divisionId) ?? [];
    list.push(factOf(row, facts.get(row.id) ?? null));
    historyByDivision.set(row.divisionId, list);
  }
  const withAccount = new Set(
    accountRows.map((row) => row.divisionId).filter((id): id is string => Boolean(id)),
  );

  const listRows: SekretarisRequestListRow[] = divisions.map((division) => {
    const history = historyByDivision.get(division.id) ?? [];
    return {
      division,
      request: history.find((item) => item.status === ACCOUNT_REQUEST_STATUS.pending) ?? null,
      history,
    };
  });

  const countOf = (status: AccountRequestStatusValue) =>
    rows.filter((row) => row.status === status).length;
  const closed = period.lifecycleStatus !== 'OPEN';
  const canRequestRole = session.cmsAccount.role === CmsRole.SEKRETARIS_UMUM;

  let loginUrl: string | null = null;
  try {
    loginUrl = loadCredentialDeliveryConfig().loginUrl;
  } catch {
    // Konfigurasi belum lengkap: URL login hanya tampilan, bukan rahasia.
    loginUrl = null;
  }

  return {
    generatedAt: new Date().toISOString(),
    scope: {
      commissariat,
      period: {
        id: period.id,
        label: period.label,
        lifecycleStatus: period.lifecycleStatus,
        closedAt: period.closedAt?.toISOString() ?? null,
      },
    },
    canRequest: !closed && canRequestRole,
    blockedReason: closed
      ? ACCOUNT_REQUEST_PERIOD_CLOSED_MESSAGE
      : canRequestRole
        ? null
        : ACCOUNT_REQUEST_SUBMISSION_MESSAGES.REQUESTER_ROLE,
    divisionsWithoutAccount: divisions
      .filter((division) => !withAccount.has(division.id))
      .map((division) => division.name),
    loginUrl,
    rows: listRows,
    summary: {
      total: rows.length,
      withoutRequest: listRows.filter((row) => row.history.length === 0).length,
      pending: countOf(ACCOUNT_REQUEST_STATUS.pending),
      approved: countOf(ACCOUNT_REQUEST_STATUS.approved),
      rejected: countOf(ACCOUNT_REQUEST_STATUS.rejected),
      cancelled: countOf(ACCOUNT_REQUEST_STATUS.cancelled),
    },
  };
};

/* ------------------------------------------------------------------------- *
 * 3. Antrean review Admin Global
 * ------------------------------------------------------------------------- */

/**
 * Antrean review lintas scope untuk Admin Global.
 *
 * Admin Global memang tidak ter-scope, jadi filter di sini benar-benar hanya
 * mempersempit tampilan; keputusan tetap divalidasi ulang di dalam transaksi.
 */
export const listAccountRequestQueue = async (query: {
  status?: unknown;
  commissariatId?: unknown;
  periodId?: unknown;
}): Promise<AdminRequestQueue> => {
  const status = text(query.status);
  const commissariatId = text(query.commissariatId);
  const periodId = text(query.periodId);
  if (
    status &&
    !Object.values(ACCOUNT_REQUEST_STATUS).includes(status as AccountRequestStatusValue)
  )
    throw validationError('Status pengajuan tidak dikenal.', { status: ['INVALID_STATUS'] });

  const where: Record<string, unknown> = { kind: ACCOUNT_REQUEST_KIND.newAccount };
  if (status) where.status = status;
  if (commissariatId) where.commissariatId = commissariatId;
  if (periodId) where.periodId = periodId;

  const scopeWhere = { kind: ACCOUNT_REQUEST_KIND.newAccount };
  const [rows, pending, approved, rejected, cancelled] = await Promise.all([
    requestDb(prisma).accountRequest.findMany({
      where,
      select: { ...REQUEST_SELECT, ...REQUEST_VIEW_INCLUDE },
      // Paling lama menunggu lebih dulu: antrean review yang adil.
      orderBy: [{ submittedAt: 'asc' }, { id: 'asc' }],
      take: 500,
    }),
    requestDb(prisma).accountRequest.count({
      where: { ...scopeWhere, status: ACCOUNT_REQUEST_STATUS.pending },
    }),
    requestDb(prisma).accountRequest.count({
      where: { ...scopeWhere, status: ACCOUNT_REQUEST_STATUS.approved },
    }),
    requestDb(prisma).accountRequest.count({
      where: { ...scopeWhere, status: ACCOUNT_REQUEST_STATUS.rejected },
    }),
    requestDb(prisma).accountRequest.count({
      where: { ...scopeWhere, status: ACCOUNT_REQUEST_STATUS.cancelled },
    }),
  ]);

  const facts = await deliveryFactsFor(prisma, rows);
  return {
    generatedAt: new Date().toISOString(),
    filters: {
      status: (status as AccountRequestStatusValue) || null,
      commissariatId: commissariatId || null,
      periodId: periodId || null,
    },
    counts: { pending, approved, rejected, cancelled },
    items: rows.map((row) => viewOf(row, facts.get(row.id) ?? null)),
  };
};

/* ------------------------------------------------------------------------- *
 * 4. Keputusan Admin Global
 * ------------------------------------------------------------------------- */

export type AccountRequestDecisionResult = {
  request: AccountRequestView;
  /**
   * `true` bila tidak ada keputusan baru yang ditulis: keputusan yang diminta
   * sudah menjadi keadaan sekarang, atau akun hasil dipulihkan lalu ditautkan.
   */
  replayed: boolean;
  /** Akun hasil pada persetujuan; `null` pada penolakan dan pemutaran ulang. */
  account: {
    id: string;
    username: string;
    role: CmsRole;
    scope: { commissariatId: string; periodId: string; divisionId: string | null };
    delivery: CredentialDeliveryMetadata;
  } | null;
};

export const lockRequestRow = async (db: Database, requestId: string): Promise<void> => {
  // Kunci baris pengajuan: hanya satu keputusan yang boleh menang.
  const rows = await db.$queryRaw<Array<{ id: string }>>`
    SELECT id FROM account_request WHERE id = ${requestId} FOR UPDATE
  `;
  if (!rows[0]) throw new ApiError('NOT_FOUND', 'Pengajuan akun tidak ditemukan.', 404);
};

export const readRequest = async (
  db: Database | typeof prisma,
  requestId: string,
): Promise<RequestContextRow> => {
  const row = await requestDb(db).accountRequest.findUnique({
    where: { id: requestId },
    select: { ...REQUEST_SELECT, ...REQUEST_VIEW_INCLUDE },
  });
  if (!row) throw new ApiError('NOT_FOUND', 'Pengajuan akun tidak ditemukan.', 404);
  return row;
};

/**
 * Kunci scope operasional yang akan dipegang akun hasil persetujuan. Dipakai
 * untuk menolak persetujuan saat scope itu sudah punya akun aktif, dengan pesan
 * yang lebih ramah daripada galat index unik T04 (aturannya sama).
 */
const scopeKeyForRequest = (row: RequestContextRow): string | null =>
  computeActiveScopeKey(CmsRole.SEKRETARIS_DIVISI, {
    commissariatId: row.commissariatId,
    periodId: row.periodId,
    divisionId: row.divisionId,
  });

const findActiveScopeHolder = async (
  db: Database,
  scopeKey: string,
  row: RequestContextRow,
): Promise<{ cmsAccountId: string } | null> => {
  const byKey = await db.cmsAssignment.findFirst({
    where: { activeScopeKey: scopeKey },
    select: { cmsAccountId: true },
  });
  if (byKey) return byKey;
  // Baris warisan yang belum di-backfill tetap tertangkap lewat tuple scope.
  return db.cmsAssignment.findFirst({
    where: {
      active: true,
      commissariatId: row.commissariatId,
      periodId: row.periodId,
      divisionId: row.divisionId,
      cmsAccount: { role: CmsRole.SEKRETARIS_DIVISI, status: 'ACTIVE' },
    },
    select: { cmsAccountId: true },
  });
};

/**
 * Username kandidat untuk akun Divisi baru.
 *
 * Deterministik dari slug Komisariat + Divisi + Periode, lalu diperiksa
 * terhadap `User` yang sudah ada. Bentuk akhirnya tetap divalidasi
 * `assertUsernameShape` milik T04 di dalam primitif provisioning.
 */
const nextDivisionUsername = async (db: Database, row: RequestContextRow): Promise<string> => {
  const slug = (value: string): string =>
    value
      .normalize('NFKD')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 18) || 'divisi';
  const komSlug = slug(row.commissariat.slug || row.commissariat.name);
  const periodSlug = slug(row.period.label);
  const divisionSlug = slug(row.division.name);
  const base = `${komSlug}-${divisionSlug}-${periodSlug}`.replace(/-+/g, '-').slice(0, 26);
  for (let suffix = 0; suffix < 50; suffix += 1) {
    const candidate = suffix === 0 ? base : `${base}-${suffix + 1}`;
    const taken = await db.user.findUnique({
      where: { username: candidate },
      select: { id: true },
    });
    if (!taken) return candidate;
  }
  throw new ApiError(
    'CONFLICT',
    'Tidak ada username bebas yang dapat dibentuk untuk akun Divisi ini. Perbaiki nama Divisi, atau minta Admin Global membuat akunnya langsung dari halaman Akun Operator.',
    409,
    { divisionId: ['USERNAME_EXHAUSTED'] },
  );
};

/**
 * Input provisioning untuk satu pengajuan, memakai kontrak `ProvisionInput` T04.
 *
 * Kunci operasi DETERMINISTIK per pengajuan: seluruh percobaan ulang persetujuan
 * memakai klaim `AccountOperation` yang sama, sehingga T04 memutar akun yang
 * sudah dibuat alih-alih membuat akun kedua. `fingerprintParts` dibangun dengan
 * helper T04 yang sama seperti jalur HTTP, supaya fingerprint kedua jalur tidak
 * dapat menyimpang.
 */
const provisionInputFor = (
  session: CmsSession,
  row: RequestContextRow,
  username: string,
): ProvisionInput => {
  const fields = {
    role: CmsRole.SEKRETARIS_DIVISI,
    username,
    name: `Sekretaris Divisi ${row.division.name}`,
    commissariatId: row.commissariatId,
    periodId: row.periodId,
    divisionId: row.divisionId,
    operationKey: `${OPERATION_KIND.approveRequest}:${row.id}`,
  };
  return {
    actorAccountId: session.cmsAccount.id,
    actorSessionId: session.id,
    /*
     * Kredensial hasil persetujuan diserahkan oleh PENGAJU, bukan oleh Admin
     * yang menyetujui: Sekretaris umum pengajulah yang menyerahkan kata sandi
     * sementara ke sekretaris divisi (langkah runbook). Admin penyetuju tetap
     * dapat membukanya karena ia tercatat sebagai pembuat delivery.
     */
    recipientAccountId: row.requesterAccountId,
    ...fields,
    fingerprintParts: createFingerprintParts(fields),
  };
};

/**
 * Setujui atau tolak satu pengajuan.
 *
 * SELURUH keputusan berada dalam SATU transaksi. Pada persetujuan, transaksi itu
 * juga menjalankan primitif provisioning T04 (`provisionSecretaryAccountTx`)
 * sehingga keputusan dan pembuatan akun tidak dapat terpisah: bila salah satu
 * langkah gagal, penggulungan transaksi membatalkan keputusan, akun, penugasan,
 * dan delivery sekaligus. Tidak ada pengajuan APPROVED tanpa akun yang dapat
 * dipulihkan, dan tidak ada akun tanpa pengajuan APPROVED.
 *
 * Fakta scope dibaca ULANG di dalam transaksi: periode ditutup, Divisi berubah,
 * atau pengaju kehilangan penugasan setelah pengajuan dibuat semuanya terlihat di
 * sini — persetujuan tidak pernah memakai snapshot lama.
 *
 * Penolakan memakai jalur transaksi yang sama tanpa langkah provisioning, dan
 * tetap mungkin dilakukan pada periode yang sudah ditutup supaya pengajuan tidak
 * dapat "terdampar" tanpa penyelesaian.
 */
export const decideAccountRequest = async (
  session: CmsSession,
  requestId: string,
  input: { decision: 'APPROVE' | 'REJECT'; reason?: unknown },
): Promise<AccountRequestDecisionResult> => {
  const reason = normalizeAccountRequestReason(input.reason);
  const actorAccountId = session.cmsAccount.id;

  type Outcome =
    | { kind: 'replay' }
    | { kind: 'decided' }
    | {
        kind: 'provisioned';
        account: ProvisionedAccount;
      };

  const outcome = await prisma.$transaction(async (tx): Promise<Outcome> => {
    await lockRequestRow(tx, requestId);
    const row = await readRequest(tx, requestId);

    const requesterNow = await tx.cmsAccount.findUnique({
      where: { id: row.requesterAccountId },
      select: {
        status: true,
        assignments: {
          where: { active: true },
          select: { commissariatId: true, periodId: true },
        },
      },
    });
    const periodRow = await tx.period.findUnique({
      where: { id: row.periodId },
      select: { lifecycleStatus: true },
    });
    const divisionNow = await tx.division.findFirst({
      where: {
        id: row.divisionId,
        commissariatId: row.commissariatId,
        periodId: row.periodId,
      },
      select: { id: true },
    });
    const targetAccount =
      row.kind === ACCOUNT_REQUEST_KIND.credentialReset && row.targetAccountId
        ? await tx.cmsAccount.findUnique({
            where: { id: row.targetAccountId },
            select: { id: true },
          })
        : null;

    const decision = decideAccountRequestReview({
      decision: input.decision,
      status: row.status,
      kind: row.kind,
      requestedRole: row.requestedRole,
      periodLifecycleStatus: periodRow?.lifecycleStatus ?? 'CLOSED',
      divisionExistsInScope: Boolean(divisionNow),
      requesterAccountActive: requesterNow?.status === 'ACTIVE',
      requesterAssignmentMatches:
        requesterNow?.assignments.some(
          (assignment) =>
            assignment.commissariatId === row.commissariatId &&
            assignment.periodId === row.periodId,
        ) ?? false,
      targetAccountExists: Boolean(targetAccount),
      reason,
    });

    if (decision.kind === 'deny')
      throw new ApiError(
        /*
         * Kode galat mengikuti sifat masalahnya, bukan selalu konflik: alasan
         * penolakan yang kosong adalah galat validasi (400), sedangkan
         * "sudah diputuskan" adalah konflik yang dapat dipulihkan (409).
         * Periode tertutup dan pengaju tidak berwenang tetap FORBIDDEN.
         */
        decision.status === 400
          ? 'VALIDATION_ERROR'
          : decision.status === 403
            ? 'FORBIDDEN'
            : 'CONFLICT',
        ACCOUNT_REQUEST_REVIEW_MESSAGES[decision.problem],
        decision.status,
        { status: [decision.problem] },
      );

    if (decision.kind === 'replay') return { kind: 'replay' };

    if (input.decision === 'REJECT') {
      await accountRequestDelegate(tx).update({
        where: { id: row.id },
        data: {
          status: ACCOUNT_REQUEST_STATUS.rejected,
          reviewedByAccountId: actorAccountId,
          reviewedAt: new Date(),
          rejectionReason: reason,
          // Klaim dilepas: pengajuan koreksi yang eksplisit harus mungkin.
          activeRequestKey: null,
        },
        select: { id: true },
      });
      await tx.auditEvent.create({
        data: {
          cmsAccountId: actorAccountId,
          action: 'ACCOUNT_REQUEST_REJECTED',
          entity: 'ACCOUNT_REQUEST',
          entityId: row.id,
          oldStatus: ACCOUNT_REQUEST_STATUS.pending,
          newStatus: ACCOUNT_REQUEST_STATUS.rejected,
          commissariatId: row.commissariatId,
          periodId: row.periodId,
          divisionId: row.divisionId,
          metadata: {
            reason,
            requestedRole: row.requestedRole,
            requesterAccountId: row.requesterAccountId,
            // Keputusan baru = baris baru; keputusan lama tidak pernah diubah.
            historyPreserved: true,
          },
        },
      });
      return { kind: 'decided' };
    }

    /* ------------------------------ APPROVE ------------------------------ */
    /*
     * Tolak lebih awal bila scope sudah punya akun aktif. Aturannya sama dengan
     * `claimScopeKey` T04; pre-check di sini hanya membuat pesannya dapat
     * ditindaklanjuti alih-alih galat index unik. Index unik T04 tetap menjadi
     * penengah balapan yang sebenarnya.
     */
    const scopeKey = scopeKeyForRequest(row);
    if (scopeKey) {
      const holder = await findActiveScopeHolder(tx, scopeKey, row);
      if (holder)
        throw new ApiError(
          'CONFLICT',
          `Sudah ada akun Sekretaris divisi aktif untuk Divisi "${row.division.name}" pada periode ini. Nonaktifkan atau pakai akun itu; persetujuan ini tidak membuat akun kedua.`,
          409,
          { divisionId: ['ACCOUNT_ALREADY_ACTIVE'] },
        );
    }

    /*
     * Kunci baris Periode diambil di dalam transaksi yang sama sebelum akun
     * dibuat, sehingga penutupan Periode tidak dapat menyelip di antara
     * pemeriksaan dan provisioning. `provisionSecretaryAccountTx` T04 juga
     * memanggilnya; panggilan ganda hanya mengambil lock yang sama.
     */
    await assertPeriodOpen(row.periodId, tx);

    const username = await nextDivisionUsername(tx, row);
    const provisioned = await provisionSecretaryAccountTx(tx, provisionInputFor(session, row, username));

    await accountRequestDelegate(tx).update({
      where: { id: row.id },
      data: {
        status: ACCOUNT_REQUEST_STATUS.approved,
        reviewedByAccountId: actorAccountId,
        reviewedAt: new Date(),
        rejectionReason: null,
        resultingAccountId: provisioned.id,
        activeRequestKey: null,
      },
      select: { id: true },
    });

    await tx.auditEvent.create({
      data: {
        cmsAccountId: actorAccountId,
        action: 'ACCOUNT_REQUEST_APPROVED',
        entity: 'ACCOUNT_REQUEST',
        entityId: row.id,
        oldStatus: ACCOUNT_REQUEST_STATUS.pending,
        newStatus: ACCOUNT_REQUEST_STATUS.approved,
        commissariatId: row.commissariatId,
        periodId: row.periodId,
        divisionId: row.divisionId,
        metadata: {
          requestedRole: row.requestedRole,
          resultingAccountId: provisioned.id,
          purpose: 'CREATE',
          // UUID, bukan token: cukup untuk korelasi, tidak dapat dipakai ulang.
          deliveryId: provisioned.delivery.id,
          passwordVersion: provisioned.delivery.passwordVersion,
          mustChangePassword: true,
          recipientAccountId: row.requesterAccountId,
        },
      },
    });

    return { kind: 'provisioned', account: provisioned };
  });

  if (outcome.kind === 'replay')
    return { request: await rehydrate(prisma, requestId), replayed: true, account: null };
  if (outcome.kind === 'decided')
    return { request: await rehydrate(prisma, requestId), replayed: false, account: null };

  const provisioned = outcome.account;
  return {
    request: await rehydrate(prisma, requestId),
    replayed: provisioned.replayed,
    account: {
      id: provisioned.id,
      username: provisioned.username,
      role: provisioned.role,
      scope: provisioned.scope,
      delivery: provisioned.delivery,
    },
  };
};

/* ------------------------------------------------------------------------- *
 * 5. Hook penutupan Periode (T02) + kesiapan Divisi (T03)
 * ------------------------------------------------------------------------- */

/**
 * Inventaris penutupan: HANYA pengajuan akun BARU yang belum diputuskan.
 *
 * Permintaan pemulihan kredensial (T06) tidak pernah memblokir penutupan, dan
 * keputusan yang sudah diambil adalah histori yang dipertahankan.
 *
 * Invariant T02 dipenuhi secara STRUKTURAL: `count` diturunkan dari
 * `records.length` pada satu pembacaan yang sama, sehingga item ber-`kind` ini
 * tidak mungkin melaporkan jumlah yang berbeda dari rinciannya.
 */
export const accountRequestClosureInventory = async (
  db: Database,
  periodId: string,
): Promise<ClosureInventoryItem[]> => {
  const rows = await requestDb(db).accountRequest.findMany({
    where: {
      periodId,
      kind: ACCOUNT_REQUEST_KIND.newAccount,
      status: { in: [...PENDING_ACCOUNT_REQUEST_STATUSES] },
    },
    select: {
      id: true,
      status: true,
      division: { select: { name: true } },
      requester: { select: { user: { select: { name: true } } } },
    },
    orderBy: [{ submittedAt: 'asc' }, { id: 'asc' }],
  });
  return [
    {
      key: ACCOUNT_REQUEST_INVENTORY_KEY,
      label: 'Permintaan akun Divisi belum diputuskan',
      count: rows.length,
      kind: ACCOUNT_REQUEST_WORK_KIND,
      records: rows.map((item) => ({
        id: item.id,
        label: `Akun Sekretaris Divisi ${item.division.name} (diajukan ${item.requester.user.name})`,
        status: item.status,
      })),
    },
  ];
};

/**
 * Resolver penutupan: membatalkan SATU pengajuan yang belum diputuskan dengan
 * alasan wajib. Keputusan yang sudah diambil tidak pernah disentuh, dan
 * `changed !== 1` dilaporkan sebagai 409 oleh pemanggil
 * (`master.controller#resolvePeriodWork`).
 */
export const resolveAccountRequestWork = async (input: {
  db: Database;
  periodId: string;
  id: string;
  reason: string;
  accountId: string;
}) => {
  const before = await requestDb(input.db).accountRequest.findFirst({
    where: { id: input.id, periodId: input.periodId },
    select: { status: true, kind: true, divisionId: true, submittedAt: true },
  });
  const changed = (
    await accountRequestDelegate(input.db).updateMany({
      where: {
        id: input.id,
        periodId: input.periodId,
        status: { in: [...ACCOUNT_REQUEST_CANCELLABLE_STATUSES] },
        kind: ACCOUNT_REQUEST_KIND.newAccount,
      },
      data: {
        status: ACCOUNT_REQUEST_STATUS.cancelled,
        cancellationReason: input.reason,
        cancelledAt: new Date(),
        reviewedByAccountId: input.accountId,
        reviewedAt: new Date(),
        activeRequestKey: null,
      },
    })
  ).count;
  return {
    changed,
    before,
    after: { status: ACCOUNT_REQUEST_STATUS.cancelled, reason: input.reason },
    nextStatus: ACCOUNT_REQUEST_STATUS.cancelled,
  };
};

/**
 * Kesiapan Divisi (T03): jumlah pengajuan yang belum diputuskan pada satu
 * Komisariat–Periode, menggantikan `pendingRequests: null` ("belum tersedia")
 * dengan fakta nyata. Satu pembacaan dipakai untuk jumlah DAN daftar Divisi,
 * sehingga keduanya tidak dapat berbeda.
 *
 * Pembacaan yang gagal tetap dilaporkan sebagai kegagalan: pemanggil T03
 * (`readAccountsReadiness`) menangkap `throw` dan menampilkan `unavailable`,
 * tidak pernah sebagai nol.
 */
export const accountRequestReadinessFacts = async (
  db: ReadDatabase,
  scope: DivisionScope,
): Promise<DivisionAccountRequestFacts> => {
  /*
   * `ReadDatabase` milik T03 sengaja sempit dan BELUM memuat delegate model
   * baru ini (model T05 ditambahkan setelah T03 membekukan daftarnya, dan
   * `division-master.service.ts` bukan berkas milik tiket ini). Cast sempit ini
   * adalah satu-satunya cara mendaftarkan provider tanpa mengedit T03; ia hilang
   * sendiri bila T03 menambahkan `accountRequest` ke `Pick`-nya. Tanda tangan
   * fungsi tetap `DivisionAccountRequestProvider` supaya pendaftarannya
   * typecheck — mempersempit parameter akan melanggar kontravarian dan gagal.
   */
  const rows = await (
    db as unknown as {
      accountRequest: {
        findMany(args: Record<string, unknown>): Promise<Array<{ divisionId: string }>>;
      };
    }
  ).accountRequest.findMany({
    where: {
      commissariatId: scope.commissariatId,
      periodId: scope.periodId,
      kind: ACCOUNT_REQUEST_KIND.newAccount,
      status: { in: [...PENDING_ACCOUNT_REQUEST_STATUSES] },
    },
    select: { divisionId: true },
  });
  return { pendingRequests: rows.length, divisionIds: rows.map((row) => row.divisionId) };
};

let registered = false;

/**
 * Daftarkan seluruh seam downstream satu kali.
 *
 * Idempoten dengan sengaja: pendaftaran dipanggil saat modul dimuat, dan modul
 * dapat dimuat lebih dari sekali (route, controller, pengujian). Registri T02
 * menolak kunci ganda, jadi tanpa penjaga ini urutan impor akan menentukan
 * berhasil/gagalnya boot.
 */
export const registerAccountRequestHooks = (): void => {
  if (registered) return;
  registered = true;
  registerPeriodInventoryProvider(ACCOUNT_REQUEST_INVENTORY_KEY, accountRequestClosureInventory);
  registerPeriodWorkResolver(ACCOUNT_REQUEST_WORK_KIND, {
    statuses: [...ACCOUNT_REQUEST_CANCELLABLE_STATUSES],
    entity: 'ACCOUNT_REQUEST',
    resolve: resolveAccountRequestWork,
  });
  registerDivisionAccountRequestProvider(accountRequestReadinessFacts);
};

/** Status pengajuan yang dapat dibatalkan lewat penutupan Periode (untuk tes). */
export const accountRequestCancellableStatuses = (): readonly string[] => [
  ...ACCOUNT_REQUEST_CANCELLABLE_STATUSES,
];

export { blocksPeriodClosure };

/*
 * Pendaftaran dilakukan saat modul dimuat, sama seperti modul lain yang memiliki
 * pekerjaan periodik (lihat `registerMembershipChangeInventory`). Dengan begitu
 * inventaris penutupan tidak dapat kehilangan pengajuan akun hanya karena urutan
 * impor route; `registerAccountRequestHooks` tetap idempoten sehingga pemanggilan
 * ulang dari controller/pengujian tidak menggandakan registri.
 */
registerAccountRequestHooks();
