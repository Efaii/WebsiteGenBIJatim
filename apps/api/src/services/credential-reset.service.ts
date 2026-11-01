import { CmsRole, Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { ApiError } from '../lib/api-error';
import { loadCredentialDeliveryConfig } from '../lib/credential-delivery-config';
import { CmsSession } from '../middlewares/cms-session.middleware';
import { revokeCmsSessionsForAccount } from './cms-session.service';
import {
  MAX_SAME_SESSION_DISCLOSURES,
  createCredentialDelivery,
  expireStaleDeliveries,
  generateTemporaryPassword,
  hashOperationKey,
  latestDeliveryStatusByTarget,
  revokeDeliveriesForTarget,
  toDeliveryMetadata,
  type CredentialDeliveryMetadata,
} from './credential-delivery.service';
import { hashPassword } from './cms-account-provisioning.service';
import {
  ACCOUNT_REQUEST_KIND,
  ACCOUNT_REQUEST_MAX_REASON_LENGTH,
  ACCOUNT_REQUEST_STATUS,
  accountRequestStatusLabel,
  isSameAccountRequestPayload,
  normalizeAccountRequestReason,
  type AccountRequestStatusValue,
} from '../domain/account-request';
import {
  RESET_REQUESTED_ROLE,
  RESET_TARGET_MESSAGES,
  computeActiveResetRequestKey,
  decideResetRequest,
  inspectResetTarget,
  type ResetReviewFacts,
  type ResetTargetProblem,
} from '../domain/credential-reset';
import {
  registerPeriodInventoryProvider,
  registerPeriodWorkResolver,
  type ClosureInventoryItem,
} from './period-lifecycle.service';
import {
  REQUEST_SELECT,
  REQUEST_VIEW_INCLUDE,
  requestDb,
  type RequestContextRow,
} from './account-request.service';

/*
 * ============================================================================
 * Permintaan RESET kredensial akun Divisi (T06 / issue #120)
 * ============================================================================
 *
 * Alur: Sekretaris umum kehilangan kredensial akun Sekretaris divisi pada
 * Komisariat–Periode PENUGASANNYA; ia meminta reset untuk AKUN ITU. Admin Global
 * menyetujui, dan satu transaksi menerbitkan kredensial sementara baru yang
 * hanya dapat ditampilkan pengaju satu sesi.
 *
 * Yang sengaja TIDAK digandakan di berkas ini:
 *  - tabel `AccountRequest` dan state machine-nya (T05, `domain/account-request`);
 *    kind `CREDENTIAL_RESET` dan kolom `targetAccountId` memang disediakan T05
 *    untuk irisan ini, sehingga tidak ada alur paralel;
 *  - kripto/enkripsi/penampilan sekali-tampil (T04,
 *    `credential-delivery.service`) — password sementara, hash bcrypt, delivery
 *    AES-256-GCM, dan state machine penampilan semuanya dari sana;
 *  - pencabutan sesi (T04, `cms-session.service#revokeCmsSessionsForAccount`);
 *  - kebijakan periode (T02, `period-lifecycle.service`).
 *
 * Modul ini hanya menambah: validasi target reset, keputusan review reset,
 * penulisan kredensial baru di dalam transaksi keputusan, daftar pengaju,
 * antrean Admin, dan hook penutupan Periode.
 *
 * TIDAK MEMBUAT AKUN. Persetujuan reset TIDAK PERNAH membuat `CmsAccount`,
 * `CmsAssignment`, atau `User` baru, tidak menyentuh `activeScopeKey`, dan tidak
 * menulis `resultingAccountId` — akun yang sudah ada tetap menjadi akun yang
 * sama dengan username, peran, scope, dan kepemilikan konten yang tidak berubah.
 * `resultingAccountId` sengaja dibiarkan NULL karena artinya "akun yang LAHIR
 * dari pengajuan ini", dan reset tidak melahirkan akun.
 *
 * MENGAPA TIDAK MEMANGGIL `resetAccountCredential` T04
 * ---------------------------------------------------
 * Primitif reset T04 yang diekspor (`resetAccountCredential`) MEMBUKA
 * transaksinya sendiri, sehingga keputusan `APPROVED` dan penggantian kredensial
 * tidak dapat berada dalam satu transaksi — persis blocker yang T05 laporkan
 * dan selesaikan dengan mengekspor `provisionSecretaryAccountTx`. Bentuk
 * komposisi `resetCredentialTx` T04 **belum diekspor** dan berkas T04 dilarang
 * saya edit, jadi irisan ini menyusun langkah reset di dalam transaksinya
 * sendiri dari primitif T04 yang MEMANG diekspor: `generateTemporaryPassword`,
 * `hashPassword`, `createCredentialDelivery`, `revokeDeliveriesForTarget`,
 * `expireStaleDeliveries`, dan `revokeCmsSessionsForAccount`. Efeknya identik
 * dengan `resetCredentialTx` T04 (hash diganti, `mustChangePassword` kembali
 * true, `passwordVersion` naik, sesi lama dicabut, material delivery lama
 * dihapus, delivery RESET baru dibuat). Bila koordinator mengekspor
 * `resetCredentialTx` dari T04, fungsi `applyCredentialResetTx` di bawah dapat
 * diganti satu panggilan tanpa mengubah apa pun yang lain.
 *
 * KERAHASIAAN
 * -----------
 * Plaintext password sementara hidup hanya di dalam variabel lokal transaksi ini
 * dan di dalam ciphertext delivery T04. Ia tidak pernah masuk audit, log, pesan
 * galat, URL, atau bentuk respons selain muatan penampilan T04.
 *
 * ATOMSITAS & BALAPAN
 * -------------------
 * Arbiter sesungguhnya adalah kolom unik yang sudah ada, bukan pre-check:
 *  - `account_request.activeRequestKey` (unik) menolak permintaan reset KEDUA
 *    untuk akun target yang sama selama yang pertama belum diputuskan;
 *  - `account_request.requestKey` (unik) membuat percobaan ulang pengajuan
 *    mengembalikan permintaan yang SAMA;
 *  - baris `account_request` dikunci `SELECT ... FOR UPDATE` dan statusnya dibaca
 *    dari pembacaan TERKUNCI itu (bukan snapshot repeatable-read), sehingga dua
 *    persetujuan bersamaan menghasilkan tepat satu transisi PENDING→APPROVED dan
 *    tepat satu kredensial;
 *  - baris `CmsAccount` target juga dikunci, sehingga dua persetujuan atas dua
 *    permintaan berbeda untuk akun yang sama tidak dapat saling menyelip.
 */

type Database = Prisma.TransactionClient;

const text = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');

const validationError = (message: string, fields?: Record<string, string[]>) =>
  new ApiError('VALIDATION_ERROR', message, 400, fields);

/* ------------------------------------------------------------------------- *
 * Delegate model pengajuan (model T05 belum ada di client tergenerate)
 * ------------------------------------------------------------------------- */

type ResetDelegate = {
  create(args: { data: Record<string, unknown>; select?: Record<string, unknown> }): Promise<unknown>;
  update(args: Record<string, unknown>): Promise<unknown>;
  updateMany(args: Record<string, unknown>): Promise<{ count: number }>;
};

const resetDelegate = (db: Database | typeof prisma): ResetDelegate =>
  (db as unknown as { accountRequest: ResetDelegate }).accountRequest;

/** Bentuk baris permintaan reset; hanya kolom yang benar-benar dipakai. */
export type CredentialResetRow = RequestContextRow;

/**
 * Bentuk pembacaan permintaan reset: kolom bersama T05 (termasuk
 * `targetAccountId`) + relasi akun target + relasi scope yang sudah dipakai
 * `resetViewOf` dan antrean Admin.
 */
const REQUEST_SELECT_WITH_TARGET = {
  ...REQUEST_SELECT,
  ...REQUEST_VIEW_INCLUDE,
  /** Akun yang akan direset; inilah target sesungguhnya kind ini (T05 tidak memakainya). */
  targetAccount: {
    select: {
      id: true,
      status: true,
      role: true,
      mustChangePassword: true,
      passwordChangedAt: true,
      user: { select: { username: true, name: true } },
      assignments: {
        where: { active: true },
        select: {
          commissariatId: true,
          periodId: true,
          divisionId: true,
          division: { select: { id: true, name: true } },
        },
      },
    },
  },
} as const;

type ResetContextRow = CredentialResetRow & {
  targetAccount:
    | {
        id: string;
        status: 'ACTIVE' | 'DISABLED';
        role: CmsRole;
        mustChangePassword: boolean;
        passwordChangedAt: Date | null;
        user: { username: string; name: string };
        assignments: Array<{
          commissariatId: string | null;
          periodId: string | null;
          divisionId: string | null;
          division: { id: string; name: string } | null;
        }>;
      }
    | null;
};

const resetContextDb = (db: Database | typeof prisma) =>
  db as unknown as {
    accountRequest: {
      findMany(args: Record<string, unknown>): Promise<ResetContextRow[]>;
      findUnique(args: Record<string, unknown>): Promise<ResetContextRow | null>;
      count(args: Record<string, unknown>): Promise<number>;
    };
  };

/* ------------------------------------------------------------------------- *
 * Nilai bersama
 * ------------------------------------------------------------------------- */

export const CREDENTIAL_RESET_KIND = ACCOUNT_REQUEST_KIND.credentialReset;

/**
 * Kunci inventaris penutupan MILIK IRISAN INI. Sengaja BUKAN `account-requests`:
 * registri T02 menolak kunci ganda, dan T05 sudah memegang kunci itu dengan
 * aturan yang berbeda (hanya pengajuan akun baru yang dihitung di sana).
 */
export const CREDENTIAL_RESET_INVENTORY_KEY = 'credential-resets';
/** Kind resolver `POST /periods/:id/resolve-work` milik irisan ini. */
export const CREDENTIAL_RESET_WORK_KIND = 'credentialReset';
/** Aksi audit pengajuan; juga tempat catatan pengaju disimpan (lihat di bawah). */
export const CREDENTIAL_RESET_REQUESTED_ACTION = 'CREDENTIAL_RESET_REQUESTED';
export const CREDENTIAL_RESET_APPROVED_ACTION = 'CREDENTIAL_RESET_APPROVED';
export const CREDENTIAL_RESET_REJECTED_ACTION = 'CREDENTIAL_RESET_REJECTED';
export const CREDENTIAL_RESET_CANCELLED_ACTION = 'CREDENTIAL_RESET_CANCELLED';

/**
 * Batas panjang catatan pengaju. Catatan disimpan pada metadata `AuditEvent`
 * (lihat `requestNotesFor`) karena model `AccountRequest` T05 bersifat sealed
 * untuk irisan ini: menambah kolom di sana akan menyentuh grup schema milik
 * tiket lain. Metadata audit sudah menjadi tempat resmi untuk alasan/alasan
 * penolakan, sehingga catatan pengaju ikut di sana — append-only dan tidak
 * pernah ditimpa keputusan.
 */
export const RESET_REQUEST_NOTE_MAX_LENGTH = 500;

/** Nilai `purpose` pada audit; bukan rahasia. */
const RESET_PURPOSE = 'RESET';

/** Catatan pengaju dinormalkan: dipangkas, tanpa karakter kendali, dibatasi. */
export const normalizeResetRequestNote = (raw: unknown): string =>
  typeof raw === 'string'
    ? raw
        .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')
        .trim()
        .slice(0, RESET_REQUEST_NOTE_MAX_LENGTH)
    : '';

/* ------------------------------------------------------------------------- *
 * 1. Pembacaan fakta (murni terhadap `db` yang diberikan)
 * ------------------------------------------------------------------------- */

/**
 * Kunci baris `account_request` DENGAN pembacaan nilai terkini.
 *
 * `SELECT ... FOR UPDATE` mengembalikan nilai yang sudah di-commit, bukan
 * snapshot repeatable-read transaksi ini. Status dibaca dari baris terkunci itu
 * supaya dua persetujuan bersamaan tidak dapat sama-sama melihat `PENDING`.
 */
type LockedResetRow = {
  id: string;
  kind: string;
  status: string;
  requesterAccountId: string;
  commissariatId: string;
  periodId: string;
  divisionId: string;
  requestedRole: string;
  activeRequestKey: string | null;
  requestKey: string | null;
  targetAccountId: string | null;
};

const lockResetRequestRow = async (
  db: Database,
  requestId: string,
): Promise<LockedResetRow> => {
  const rows = await db.$queryRaw<LockedResetRow[]>`
    SELECT id, kind, status, requesterAccountId, commissariatId, periodId, divisionId,
           requestedRole, activeRequestKey, requestKey, targetAccountId
      FROM account_request
     WHERE id = ${requestId}
     FOR UPDATE
  `;
  const row = rows[0];
  if (!row) throw new ApiError('NOT_FOUND', 'Permintaan reset tidak ditemukan.', 404);
  return row;
};

/** Fakta akun yang dibaca di dalam transaksi keputusan (bukan snapshot halaman). */
type AccountFacts = {
  id: string;
  role: CmsRole;
  status: 'ACTIVE' | 'DISABLED';
  assignments: Array<{ commissariatId: string; periodId: string; divisionId: string | null }>;
};

const accountFacts = async (
  db: Database,
  accountId: string,
): Promise<AccountFacts | null> => {
  const account = await db.cmsAccount.findUnique({
    where: { id: accountId },
    select: {
      id: true,
      role: true,
      status: true,
      assignments: {
        where: { active: true },
        select: { commissariatId: true, periodId: true, divisionId: true },
      },
    },
  });
  if (!account) return null;
  return {
    id: account.id,
    role: account.role,
    status: account.status,
    assignments: account.assignments
      .filter(
        (assignment): assignment is { commissariatId: string; periodId: string; divisionId: string | null } =>
          typeof assignment.commissariatId === 'string' && typeof assignment.periodId === 'string',
      )
      .map((assignment) => ({
        commissariatId: assignment.commissariatId,
        periodId: assignment.periodId,
        divisionId: assignment.divisionId ?? null,
      })),
  };
};

/**
 * Catatan pengaju untuk sekumpulan permintaan.
 *
 * Satu query batch (index `AuditEvent.[entity, entityId]` sudah ada); tidak ada
 * N+1 pada antrean Admin.
 */
const requestNotesFor = async (
  db: Database | typeof prisma,
  requestIds: string[],
): Promise<Map<string, string>> => {
  const map = new Map<string, string>();
  if (requestIds.length === 0) return map;
  const rows = await db.auditEvent.findMany({
    where: {
      action: CREDENTIAL_RESET_REQUESTED_ACTION,
      entity: 'ACCOUNT_REQUEST',
      entityId: { in: requestIds },
    },
    select: { entityId: true, metadata: true },
  });
  for (const row of rows) {
    if (!row.entityId || map.has(row.entityId)) continue;
    const metadata = row.metadata as Record<string, unknown> | null;
    const note = metadata?.requestNote;
    if (typeof note === 'string' && note.trim()) map.set(row.entityId, note);
  }
  return map;
};

/* ------------------------------------------------------------------------- *
 * 2. Bentuk keluaran
 * ------------------------------------------------------------------------- */

export type ResetCredentialFact = {
  requestId: string;
  kind: 'CREDENTIAL_RESET';
  status: AccountRequestStatusValue;
  statusLabel: string;
  /** Akun yang direset; `null` hanya bila akunnya sudah hilang. */
  targetAccount: {
    id: string;
    username: string;
    name: string;
    status: 'ACTIVE' | 'DISABLED';
    role: CmsRole;
  } | null;
  /** Divisi akun target (nama resmi) pada saat pembacaan. */
  targetDivision: { id: string; name: string } | null;
  /** Catatan pengaju (alasan/konteks), `null` bila tidak diisi. */
  requestNote: string | null;
  /** Fakta kredensial T04; tidak pernah disimpulkan dari `status` pengajuan. */
  credentialStatus: 'NONE' | 'AVAILABLE' | 'DISCLOSING' | 'COMPLETED' | 'EXPIRED' | 'REVOKED';
  /** Fakta first-login akun target; wajib ganti password dikembalikan reset. */
  firstLogin: { mustChangePassword: boolean; passwordChangedAt: string | null } | null;
  rejectionReason: string | null;
  cancellationReason: string | null;
  /*
   * Siapa yang memutuskan. Ada di FAKTA, bukan hanya di tampilan antrean:
   * riwayat milik pengaju menampilkan "oleh <nama>" per baris, dan sebelumnya
   * field ini hanya ada pada bentuk antrean sehingga panel pengaju membaca
   * properti yang tidak pernah dikirim server.
   */
  reviewer: { accountId: string; username: string; name: string } | null;
  submittedAt: string;
  reviewedAt: string | null;
  deliveryId: string | null;
  deliveryExpiresAt: string | null;
  disclosureDeadline: string | null;
  retriesRemaining: number | null;
  /** `true` bila PENGAJU boleh membuka sesi penampilan sekarang. */
  disclosable: boolean;
  /**
   * Reset TIDAK PERNAH membuat akun. Field ini ada supaya perbedaan itu
   * eksplisit pada kontrak, bukan hanya pada dokumentasi.
   */
  accountRecreated: false;
};

export type ResetCredentialView = ResetCredentialFact & {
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
  ageHours: number;
};

const resetFactOf = (
  row: ResetContextRow,
  delivery: { status: string; id: string; expiresAt: Date; disclosureExpiresAt: Date | null; retryCount: number } | null,
  note: string | null,
): ResetCredentialFact => {
  const target = row.targetAccount;
  return {
    requestId: row.id,
    kind: 'CREDENTIAL_RESET',
    status: row.status,
    statusLabel: accountRequestStatusLabel(row.status),
    targetAccount: target
      ? {
          id: target.id,
          username: target.user.username,
          name: target.user.name,
          status: target.status,
          role: target.role,
        }
      : null,
    targetDivision: target?.assignments[0]?.division ?? null,
    requestNote: note,
    credentialStatus: (delivery?.status ?? 'NONE') as ResetCredentialFact['credentialStatus'],
    firstLogin: target
      ? {
          mustChangePassword: target.mustChangePassword,
          passwordChangedAt: target.passwordChangedAt?.toISOString() ?? null,
        }
      : null,
    rejectionReason: row.rejectionReason,
    cancellationReason: row.cancellationReason,
    reviewer: row.reviewer
      ? {
          accountId: row.reviewer.id,
          username: row.reviewer.user.username,
          name: row.reviewer.user.name,
        }
      : null,
    submittedAt: row.submittedAt.toISOString(),
    reviewedAt: row.reviewedAt?.toISOString() ?? null,
    deliveryId: delivery?.id ?? null,
    deliveryExpiresAt: delivery?.expiresAt.toISOString() ?? null,
    disclosureDeadline: delivery?.disclosureExpiresAt?.toISOString() ?? null,
    retriesRemaining: delivery
      ? Math.max(0, MAX_SAME_SESSION_DISCLOSURES - delivery.retryCount)
      : null,
    disclosable: delivery?.status === 'AVAILABLE' || delivery?.status === 'DISCLOSING',
    accountRecreated: false,
  };
};

/**
 * Metadata delivery terbaru per AKUN TARGET (bukan per akun hasil seperti T05):
 * pada kind reset akun sudah ada sebelum permintaan dibuat.
 */
const deliveryFactsForTargets = async (
  db: Pick<Database, 'credentialDelivery'>,
  rows: Array<{ id: string; targetAccountId: string | null }>,
): Promise<Map<string, { status: string; id: string; expiresAt: Date; disclosureExpiresAt: Date | null; retryCount: number }>> => {
  const map = new Map<string, { status: string; id: string; expiresAt: Date; disclosureExpiresAt: Date | null; retryCount: number }>();
  const targetIds = rows
    .map((row) => row.targetAccountId)
    .filter((id): id is string => typeof id === 'string' && id.length > 0);
  if (targetIds.length === 0) return map;
  const latest = await latestDeliveryStatusByTarget(db, targetIds);
  for (const row of rows) {
    if (!row.targetAccountId) continue;
    const delivery = latest.get(row.targetAccountId);
    if (!delivery) continue;
    map.set(row.id, {
      id: delivery.id,
      status: delivery.status,
      expiresAt: delivery.expiresAt,
      disclosureExpiresAt: delivery.disclosureExpiresAt,
      retryCount: delivery.retryCount,
    });
  }
  return map;
};

const readResetRequest = async (
  db: Database | typeof prisma,
  requestId: string,
): Promise<ResetContextRow> => {
  const row = await resetContextDb(db).accountRequest.findUnique({
    where: { id: requestId },
    select: { ...REQUEST_SELECT_WITH_TARGET },
  });
  if (!row) throw new ApiError('NOT_FOUND', 'Permintaan reset tidak ditemukan.', 404);
  return row;
};

const resetViewOf = async (
  db: Database | typeof prisma,
  row: ResetContextRow,
  delivery: { status: string; id: string; expiresAt: Date; disclosureExpiresAt: Date | null; retryCount: number } | null,
): Promise<ResetCredentialView> => {
  const notes = await requestNotesFor(db, [row.id]);
  return {
    ...resetFactOf(row, delivery, notes.get(row.id) ?? null),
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
  };
};

/* ------------------------------------------------------------------------- *
 * 3. Pengajuan oleh Sekretaris umum
 * ------------------------------------------------------------------------- */

export type SubmittedCredentialReset = {
  request: ResetCredentialView;
  /** `true` bila ini pemutaran ulang kunci operasi yang sama. */
  replayed: boolean;
};

const RESET_SUBMISSION_OUTCOME: Record<
  ResetTargetProblem,
  { code: 'VALIDATION_ERROR' | 'FORBIDDEN' | 'CONFLICT'; status: number; field: string }
> = {
  REQUESTER_ROLE: { code: 'FORBIDDEN', status: 403, field: 'role' },
  TARGET_ACCOUNT_REQUIRED: { code: 'VALIDATION_ERROR', status: 400, field: 'targetAccountId' },
  NO_ACTIVE_ASSIGNMENT: { code: 'FORBIDDEN', status: 403, field: 'targetAccountId' },
  TARGET_OUTSIDE_ASSIGNMENT_SCOPE: { code: 'FORBIDDEN', status: 403, field: 'targetAccountId' },
  TARGET_ROLE_NOT_RESETTABLE: { code: 'FORBIDDEN', status: 403, field: 'targetAccountId' },
  SELF_RESET_NOT_ALLOWED: { code: 'FORBIDDEN', status: 403, field: 'targetAccountId' },
  OPERATION_KEY_REQUIRED: { code: 'VALIDATION_ERROR', status: 400, field: 'operationKey' },
};

/**
 * Ajukan reset untuk SATU akun Sekretaris divisi pada penugasan pengaju.
 *
 * Scope TIDAK PERNAH diambil dari client: ia selalu penugasan akun pengaju, dan
 * field scope yang dikirim hanya dapat MENOLAK permintaan. Akun target dibaca
 * dari database, sehingga "akun tidak terkait" tidak dapat ditunjuk.
 *
 * Periode tertutup TIDAK memblokir pengajuan: permintaan pemulihan tetap boleh
 * dibuat (akun aktif masih dipakai untuk Berita), sedangkan PERSETUJUANNYA yang
 * period-bound dan akan ditolak dengan pesan yang menyebut jalur administratif.
 */
export const submitCredentialResetRequest = async (
  session: CmsSession,
  body: Record<string, unknown>,
): Promise<SubmittedCredentialReset> => {
  const operationKey = text(body.operationKey);
  const targetAccountId = text(body.targetAccountId);
  const assignment = session.cmsAccount.assignments[0] ?? null;

  if (!targetAccountId)
    throw new ApiError('VALIDATION_ERROR', RESET_TARGET_MESSAGES.TARGET_ACCOUNT_REQUIRED, 400, {
      targetAccountId: ['TARGET_ACCOUNT_REQUIRED'],
    });

  const target = await prisma.cmsAccount.findUnique({
    where: { id: targetAccountId },
    select: {
      id: true,
      role: true,
      status: true,
      assignments: {
        where: { active: true },
        select: { commissariatId: true, periodId: true, divisionId: true },
      },
    },
  });

  const inspection = inspectResetTarget({
    requesterRole: session.cmsAccount.role,
    requesterAccountId: session.cmsAccount.id,
    assignment:
      assignment?.commissariatId && assignment.periodId
        ? {
            commissariatId: assignment.commissariatId,
            periodId: assignment.periodId,
            divisionId: assignment.divisionId ?? null,
          }
        : null,
    target: target
      ? {
          id: target.id,
          role: target.role,
          status: target.status,
          assignments: target.assignments
            .filter(
              (
                item,
              ): item is { commissariatId: string; periodId: string; divisionId: string | null } =>
                typeof item.commissariatId === 'string' && typeof item.periodId === 'string',
            )
            .map((item) => ({
              commissariatId: item.commissariatId,
              periodId: item.periodId,
              divisionId: item.divisionId ?? null,
            })),
        }
      : null,
    requested: {
      commissariatId: typeof body.commissariatId === 'string' ? body.commissariatId : null,
      periodId: typeof body.periodId === 'string' ? body.periodId : null,
      divisionId: typeof body.divisionId === 'string' ? body.divisionId : null,
    },
    operationKey,
  });

  if (inspection.problem) {
    const outcome = RESET_SUBMISSION_OUTCOME[inspection.problem];
    throw new ApiError(outcome.code, RESET_TARGET_MESSAGES[inspection.problem], outcome.status, {
      [outcome.field]: [inspection.problem],
    });
  }

  const scope = inspection.scope;
  const requestKey = hashOperationKey(operationKey);
  const activeRequestKey = computeActiveResetRequestKey({
    commissariatId: scope.commissariatId,
    periodId: scope.periodId,
    targetAccountId: inspection.targetAccountId,
  });
  const note = normalizeResetRequestNote(body.note);
  /** Payload yang diminta SEKARANG; dibandingkan dengan baris tersimpan. */
  const payload = {
    kind: ACCOUNT_REQUEST_KIND.credentialReset,
    commissariatId: scope.commissariatId,
    periodId: scope.periodId,
    divisionId: inspection.scope.divisionId ?? '',
    requestedRole: RESET_REQUESTED_ROLE,
    targetAccountId: inspection.targetAccountId,
  } as const;

  const pendingConflict = (username: string): ApiError =>
    new ApiError(
      'CONFLICT',
      `Sudah ada permintaan reset yang belum diputuskan untuk akun "${username}". Tunggu keputusan Admin atau pakai permintaan yang ada; permintaan ganda tidak dibuat.`,
      409,
      { targetAccountId: ['RESET_ALREADY_PENDING'] },
    );

  const operationKeyReused = (): ApiError =>
    new ApiError(
      'CONFLICT',
      'Kunci operasi ini sudah dipakai pada permintaan lain. Muat ulang halaman lalu ulangi dengan kunci operasi baru.',
      409,
      { operationKey: ['OPERATION_KEY_REUSED'] },
    );

  /**
   * Kolom identitas permintaan yang dibaca untuk memverifikasi replay.
   *
   * `requestKey` unik lintas SELURUH tabel pengajuan, jadi baris yang ditemukan
   * bisa saja (a) milik kind lain, atau (b) milik permintaan reset dengan target
   * atau periode BERBEDA. Dua-duanya bukan replay: (a) adalah pemakaian ulang
   * kunci, dan (b) adalah payload berbeda yang harus tetap ditolak 409 — kalau
   * tidak, percobaan ulang yang salah akan menyamar sebagai sukses dan
   * mengembalikan permintaan yang tidak diminta.
   */
  const readStoredResetPayload = async (
    db: Database | typeof prisma,
  ): Promise<{
    id: string;
    kind: string;
    commissariatId: string;
    periodId: string;
    divisionId: string;
    requestedRole: string;
    targetAccountId: string | null;
  } | null> =>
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
    })) as {
      id: string;
      kind: string;
      commissariatId: string;
      periodId: string;
      divisionId: string;
      requestedRole: string;
      targetAccountId: string | null;
    } | null;

  /** Replay hanya sah bila baris tersimpan memuat permintaan yang identik. */
  const replayStoredReset = async (
    db: Database | typeof prisma,
    stored: { id: string; kind: string } & Record<string, unknown>,
  ): Promise<SubmittedCredentialReset> => {
    if (stored.kind !== ACCOUNT_REQUEST_KIND.credentialReset) throw operationKeyReused();
    if (!isSameAccountRequestPayload(payload, stored as never)) throw operationKeyReused();
    const row = await readResetRequest(db, stored.id);
    const facts = await deliveryFactsForTargets(db, [row]);
    return {
      request: await resetViewOf(db, row, facts.get(row.id) ?? null),
      replayed: true,
    };
  };

  try {
    return await prisma.$transaction(async (tx) => {
      /*
       * Periode tetap dibaca di dalam transaksi supaya scope tidak basi, tetapi
       * TIDAK dipanggil lewat `assertPeriodOpen`: pemulihan kredensial akun yang
       * sudah ada bukan provisioning baru (lihat aturan periode di
       * `domain/credential-reset`).
       */
      const period = await tx.period.findUnique({
        where: { id: scope.periodId },
        select: { commissariatId: true },
      });
      if (!period) throw new ApiError('NOT_FOUND', 'Periode tidak ditemukan.', 404);
      if (period.commissariatId !== scope.commissariatId)
        throw validationError('Periode tersebut bukan milik Komisariat penugasan akun ini.', {
          periodId: ['INVALID_SCOPE'],
        });

      const division = await tx.division.findFirst({
        where: {
          id: scope.divisionId ?? '',
          commissariatId: scope.commissariatId,
          periodId: scope.periodId,
        },
        select: { id: true, name: true },
      });
      if (!division)
        throw validationError(
          'Divisi akun target sudah tidak ada pada Komisariat–Periode tersebut.',
          { targetAccountId: ['TARGET_DIVISION_INVALID'] },
        );

      /*
       * Pemutaran ulang kunci operasi: permintaan yang SAMA, bukan yang kedua.
       * Kind DAN seluruh kolom identitas dibandingkan dengan payload sekarang.
       */
      const replay = await readStoredResetPayload(tx);
      if (replay) return replayStoredReset(tx, replay);

      const pending = await requestDb(tx).accountRequest.findUnique({
        where: { activeRequestKey },
        select: { id: true },
      });
      if (pending) throw pendingConflict(target?.id ?? targetAccountId);

      const created = (await resetDelegate(tx).create({
        data: {
          kind: ACCOUNT_REQUEST_KIND.credentialReset,
          status: ACCOUNT_REQUEST_STATUS.pending,
          requesterAccountId: session.cmsAccount.id,
          commissariatId: scope.commissariatId,
          periodId: scope.periodId,
          divisionId: division.id,
          requestedRole: RESET_REQUESTED_ROLE,
          targetAccountId: inspection.targetAccountId,
          activeRequestKey,
          requestKey,
        },
        select: { id: true },
      })) as { id: string };

      await tx.auditEvent.create({
        data: {
          cmsAccountId: session.cmsAccount.id,
          action: CREDENTIAL_RESET_REQUESTED_ACTION,
          entity: 'ACCOUNT_REQUEST',
          entityId: created.id,
          newStatus: ACCOUNT_REQUEST_STATUS.pending,
          commissariatId: scope.commissariatId,
          periodId: scope.periodId,
          divisionId: division.id,
          metadata: {
            kind: ACCOUNT_REQUEST_KIND.credentialReset,
            targetAccountId: inspection.targetAccountId,
            divisionName: division.name,
            // Catatan pengaju (alasan/konteks). Bukan rahasia; tidak pernah
            // memuat password, hash, ciphertext, atau kunci.
            requestNote: note,
            // Hanya hash identitas permintaan; kunci operasi mentah tidak disimpan.
            operationKeyHash: requestKey,
            accountRecreated: false,
          },
        },
      });

      const row = await readResetRequest(tx, created.id);
      return { request: await resetViewOf(tx, row, null), replayed: false };
    });
  } catch (error) {
    /*
     * Balapan ditengahi index unik: kunci operasi yang sama memutar permintaan
     * yang ada, dan permintaan menunggu kedua untuk akun yang sama ditolak.
     */
    if (isUniqueViolation(error, 'requestKey')) {
      /*
       * `requestKey` unik lintas SELURUH tabel pengajuan, jadi baris yang
       * ditemukan bisa saja milik pengajuan akun BARU (T05) atau permintaan
       * reset dengan payload berbeda. Jalur ini hanya boleh memutar permintaan
       * reset yang identik; selain itu konflik kunci operasi.
       */
      const existing = await readStoredResetPayload(prisma);
      if (existing) return replayStoredReset(prisma, existing);
    }
    if (isUniqueViolation(error, 'activeRequestKey')) {
      /*
       * URUTAN PEMERIKSAAN PENTING (AC-4). Pada submit PERTAMA untuk sebuah
       * akun target, dua permintaan identik dapat menabrak `activeRequestKey`
       * lebih dulu daripada `requestKey`; constraint mana yang ditabrak
       * bergantung pada urutan pemeriksaan MySQL, bukan pada jenis balapannya.
       * Karena itu kunci operasi yang sama dengan payload identik diperiksa
       * lebih dulu dan dikembalikan sebagai replay `200`; hanya permintaan
       * menunggu yang benar-benar BERBEDA yang dilaporkan 409.
       */
      const sameOperation = await readStoredResetPayload(prisma);
      if (sameOperation) return replayStoredReset(prisma, sameOperation);
      const existing = await requestDb(prisma).accountRequest.findUnique({
        where: { activeRequestKey },
        select: { id: true },
      });
      if (existing) throw pendingConflict('akun target');
    }
    throw error;
  }
};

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
 * 4. Daftar milik Sekretaris umum
 * ------------------------------------------------------------------------- */

export type ResetTargetRow = {
  account: {
    id: string;
    username: string;
    name: string;
    status: 'ACTIVE' | 'DISABLED';
  };
  division: { id: string; name: string } | null;
  /** Fakta T04, berdiri sendiri. */
  mustChangePassword: boolean;
  passwordChangedAt: string | null;
  credentialStatus: 'NONE' | 'AVAILABLE' | 'DISCLOSING' | 'COMPLETED' | 'EXPIRED' | 'REVOKED';
  deliveryId: string | null;
  deliveryExpiresAt: string | null;
  disclosureDeadline: string | null;
  retriesRemaining: number | null;
  disclosable: boolean;
  /** Permintaan yang belum diputuskan; `null` bila tidak ada. */
  pending: ResetCredentialFact | null;
  /** Riwayat permintaan reset akun ini, terbaru lebih dulu. */
  history: ResetCredentialFact[];
};

export type OwnResetTargetList = {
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
  /** `false` bila peran bukan Sekretaris umum. Periode tertutup TIDAK mematikan ini. */
  canRequest: boolean;
  blockedReason: string | null;
  /**
   * Catatan operasional saat periode ditutup: permintaan tetap boleh dibuat,
   * tetapi persetujuannya period-bound sehingga Admin memakai reset langsung.
   */
  periodNotice: string | null;
  loginUrl: string | null;
  rows: ResetTargetRow[];
  summary: {
    total: number;
    withoutPending: number;
    pending: number;
    approved: number;
    rejected: number;
    cancelled: number;
  };
};

export const RESET_PERIOD_CLOSED_NOTICE =
  'Periode akun ini sudah ditutup. Permintaan reset tetap dapat diajukan, tetapi persetujuannya tidak dijalankan pada periode tertutup karena menerbitkan kredensial baru. Admin Global dapat mereset akun secara langsung dari halaman Akun Operator, dan pemulihan itu tidak dibatasi periode.';

/**
 * Akun Sekretaris divisi pada penugasan pengaju beserta status kredensialnya.
 *
 * Scope diturunkan dari penugasan akun; daftar ini tidak dapat dipakai untuk
 * melihat akun Komisariat atau Periode lain. Akun Admin Global, akun pengaju
 * sendiri, dan akun di luar scope tidak pernah muncul — sehingga client tidak
 * punya cara menamai target di luar kewenangannya, bahkan sebelum server
 * memvalidasi ulang.
 */
export const listOwnResetTargets = async (session: CmsSession): Promise<OwnResetTargetList> => {
  const assignment = session.cmsAccount.assignments[0];
  if (!assignment?.commissariatId || !assignment.periodId)
    throw new ApiError('FORBIDDEN', 'Tidak ada penugasan Komisariat–Periode yang aktif.', 403);

  const commissariatId = assignment.commissariatId;
  const periodId = assignment.periodId;

  const [commissariat, period, accounts, rows] = await Promise.all([
    prisma.commissariat.findUnique({
      where: { id: commissariatId },
      select: { id: true, name: true, slug: true },
    }),
    prisma.period.findUnique({
      where: { id: periodId },
      select: { id: true, label: true, lifecycleStatus: true, closedAt: true },
    }),
    prisma.cmsAccount.findMany({
      where: {
        role: CmsRole.SEKRETARIS_DIVISI,
        status: { in: ['ACTIVE', 'DISABLED'] },
        assignments: {
          some: { active: true, commissariatId, periodId },
        },
      },
      select: {
        id: true,
        status: true,
        mustChangePassword: true,
        passwordChangedAt: true,
        user: { select: { username: true, name: true } },
        assignments: {
          where: { active: true },
          select: {
            commissariatId: true,
            periodId: true,
            divisionId: true,
            division: { select: { id: true, name: true } },
          },
        },
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    }),
    resetContextDb(prisma).accountRequest.findMany({
      where: { commissariatId, periodId, kind: ACCOUNT_REQUEST_KIND.credentialReset },
      select: { ...REQUEST_SELECT_WITH_TARGET },
      orderBy: [{ submittedAt: 'desc' }, { id: 'desc' }],
    }),
  ]);
  if (!commissariat) throw new ApiError('NOT_FOUND', 'Komisariat tidak ditemukan.', 404);
  if (!period) throw new ApiError('NOT_FOUND', 'Periode tidak ditemukan.', 404);

  const [facts, notes, deliveries] = await Promise.all([
    deliveryFactsForTargets(prisma, rows),
    requestNotesFor(prisma, rows.map((row) => row.id)),
    latestDeliveryStatusByTarget(
      prisma,
      accounts.map((account) => account.id),
    ),
  ]);

  const historyByTarget = new Map<string, ResetCredentialFact[]>();
  for (const row of rows) {
    if (!row.targetAccountId) continue;
    const list = historyByTarget.get(row.targetAccountId) ?? [];
    list.push(resetFactOf(row, facts.get(row.id) ?? null, notes.get(row.id) ?? null));
    historyByTarget.set(row.targetAccountId, list);
  }

  const scopedAccounts = accounts.filter((account) =>
    account.assignments.some(
      (item) => item.commissariatId === commissariatId && item.periodId === periodId,
    ),
  );

  const listRows: ResetTargetRow[] = scopedAccounts.map((account) => {
    const history = historyByTarget.get(account.id) ?? [];
    const delivery = deliveries.get(account.id) ?? null;
    return {
      account: {
        id: account.id,
        username: account.user.username,
        name: account.user.name,
        status: account.status,
      },
      division: account.assignments[0]?.division ?? null,
      mustChangePassword: account.mustChangePassword,
      passwordChangedAt: account.passwordChangedAt?.toISOString() ?? null,
      credentialStatus: (delivery?.status ?? 'NONE') as ResetTargetRow['credentialStatus'],
      deliveryId: delivery?.id ?? null,
      deliveryExpiresAt: delivery?.expiresAt.toISOString() ?? null,
      disclosureDeadline: delivery?.disclosureExpiresAt?.toISOString() ?? null,
      retriesRemaining: delivery
        ? Math.max(0, MAX_SAME_SESSION_DISCLOSURES - delivery.retryCount)
        : null,
      disclosable: delivery?.status === 'AVAILABLE' || delivery?.status === 'DISCLOSING',
      pending: history.find((item) => item.status === ACCOUNT_REQUEST_STATUS.pending) ?? null,
      history,
    };
  });

  const countOf = (status: AccountRequestStatusValue) =>
    rows.filter((row) => row.status === status).length;
  const canRequestRole = session.cmsAccount.role === CmsRole.SEKRETARIS_UMUM;
  const closed = period.lifecycleStatus !== 'OPEN';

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
    // Pemulihan kredensial tidak dimatikan oleh penutupan periode.
    canRequest: canRequestRole,
    blockedReason: canRequestRole
      ? null
      : 'Hanya Sekretaris umum yang dapat meminta reset kredensial akun Divisi.',
    periodNotice: closed ? RESET_PERIOD_CLOSED_NOTICE : null,
    loginUrl,
    rows: listRows,
    summary: {
      total: rows.length,
      withoutPending: listRows.filter((row) => !row.pending).length,
      pending: countOf(ACCOUNT_REQUEST_STATUS.pending),
      approved: countOf(ACCOUNT_REQUEST_STATUS.approved),
      rejected: countOf(ACCOUNT_REQUEST_STATUS.rejected),
      cancelled: countOf(ACCOUNT_REQUEST_STATUS.cancelled),
    },
  };
};

/* ------------------------------------------------------------------------- *
 * 5. Antrean review Admin Global
 * ------------------------------------------------------------------------- */

export type CredentialResetQueue = {
  generatedAt: string;
  filters: {
    status: AccountRequestStatusValue | null;
    commissariatId: string | null;
    periodId: string | null;
  };
  counts: { pending: number; approved: number; rejected: number; cancelled: number };
  items: ResetCredentialView[];
};

/** Antrean lintas scope untuk Admin Global; bukan bulk approve. */
export const listCredentialResetQueue = async (query: {
  status?: unknown;
  commissariatId?: unknown;
  periodId?: unknown;
}): Promise<CredentialResetQueue> => {
  const status = text(query.status);
  const commissariatId = text(query.commissariatId);
  const periodId = text(query.periodId);
  if (
    status &&
    !Object.values(ACCOUNT_REQUEST_STATUS).includes(status as AccountRequestStatusValue)
  )
    throw validationError('Status permintaan reset tidak dikenal.', { status: ['INVALID_STATUS'] });

  const where: Record<string, unknown> = { kind: ACCOUNT_REQUEST_KIND.credentialReset };
  if (status) where.status = status;
  if (commissariatId) where.commissariatId = commissariatId;
  if (periodId) where.periodId = periodId;

  const scopeWhere = { kind: ACCOUNT_REQUEST_KIND.credentialReset };
  const [rows, pending, approved, rejected, cancelled] = await Promise.all([
    resetContextDb(prisma).accountRequest.findMany({
      where,
      select: { ...REQUEST_SELECT_WITH_TARGET },
      // Paling lama menunggu lebih dulu: antrean review yang adil.
      orderBy: [{ submittedAt: 'asc' }, { id: 'asc' }],
      take: 500,
    }),
    resetContextDb(prisma).accountRequest.count({
      where: { ...scopeWhere, status: ACCOUNT_REQUEST_STATUS.pending },
    }),
    resetContextDb(prisma).accountRequest.count({
      where: { ...scopeWhere, status: ACCOUNT_REQUEST_STATUS.approved },
    }),
    resetContextDb(prisma).accountRequest.count({
      where: { ...scopeWhere, status: ACCOUNT_REQUEST_STATUS.rejected },
    }),
    resetContextDb(prisma).accountRequest.count({
      where: { ...scopeWhere, status: ACCOUNT_REQUEST_STATUS.cancelled },
    }),
  ]);

  const [facts, notes] = await Promise.all([
    deliveryFactsForTargets(prisma, rows),
    requestNotesFor(prisma, rows.map((row) => row.id)),
  ]);

  return {
    generatedAt: new Date().toISOString(),
    filters: {
      status: (status as AccountRequestStatusValue) || null,
      commissariatId: commissariatId || null,
      periodId: periodId || null,
    },
    counts: { pending, approved, rejected, cancelled },
    items: rows.map((row) => ({
      ...resetFactOf(row, facts.get(row.id) ?? null, notes.get(row.id) ?? null),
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
      // `reviewer` sudah dibawa `resetFactOf`, jadi tidak diulang di sini:
      // satu sumber membuat kedua bentuk tampilan tidak dapat berbeda.
      requestedRole: row.requestedRole,
      ageHours: Math.max(
        0,
        Math.floor((Date.now() - row.submittedAt.getTime()) / 3_600_000),
      ),
    })),
  };
};

/* ------------------------------------------------------------------------- *
 * 6. Keputusan Admin Global
 * ------------------------------------------------------------------------- */

export type CredentialResetDecisionResult = {
  request: ResetCredentialView;
  /** `true` bila tidak ada keputusan baru yang ditulis. */
  replayed: boolean;
  /** Hasil reset; `null` pada penolakan dan pemutaran ulang. */
  reset: {
    targetAccountId: string;
    username: string;
    role: CmsRole;
    mustChangePassword: true;
    passwordVersion: number;
    revokedSessions: number;
    voidedDeliveries: number;
    /** Selalu false: reset tidak pernah membuat akun. */
    accountRecreated: false;
    delivery: CredentialDeliveryMetadata;
  } | null;
};

/** Baris akun yang dikunci sebelum kredensialnya diganti. */
type LockedCredentialAccount = {
  id: string;
  role: CmsRole;
  status: 'ACTIVE' | 'DISABLED';
  mustChangePassword: boolean;
  passwordVersion: number;
  userId: string;
};

const lockCredentialAccount = async (
  db: Database,
  cmsAccountId: string,
): Promise<LockedCredentialAccount> => {
  const rows = await db.$queryRaw<
    Array<{
      id: string;
      role: CmsRole;
      status: 'ACTIVE' | 'DISABLED';
      mustChangePassword: boolean | number;
      passwordVersion: number;
      userId: string;
    }>
  >`SELECT id, role, status, mustChangePassword, passwordVersion, userId FROM CmsAccount WHERE id = ${cmsAccountId} FOR UPDATE`;
  const account = rows[0];
  if (!account) throw new ApiError('NOT_FOUND', 'Akun target tidak ditemukan.', 404);
  return {
    id: account.id,
    role: account.role,
    status: account.status,
    mustChangePassword: Boolean(account.mustChangePassword),
    passwordVersion: Number(account.passwordVersion ?? 0),
    userId: account.userId,
  };
};

/**
 * Ganti kredensial akun target DI DALAM transaksi pemanggil.
 *
 * Langkahnya sama persis dengan `resetCredentialTx` T04 (yang belum diekspor):
 * kunci baris akun, ganti hash password, kembalikan `mustChangePassword`, naikkan
 * `passwordVersion`, cabut SELURUH sesi lama, hapus material delivery lama,
 * bersihkan delivery kedaluwarsa, lalu buat satu delivery `RESET` baru untuk
 * PENGAJU. Tidak ada akun, penugasan, username, peran, atau scope yang dibuat
 * atau diubah.
 */
const applyCredentialResetTx = async (
  db: Database,
  input: {
    actorAccountId: string;
    targetAccountId: string;
    recipientAccountId: string;
  },
): Promise<{
  targetAccountId: string;
  username: string;
  role: CmsRole;
  passwordVersion: number;
  revokedSessions: number;
  voidedDeliveries: number;
  delivery: CredentialDeliveryMetadata;
}> => {
  const account = await lockCredentialAccount(db, input.targetAccountId);

  // Eskalasi peran: akun Admin Global tidak pernah menjadi target jalur ini.
  if (account.role === CmsRole.ADMIN_GLOBAL)
    throw new ApiError(
      'FORBIDDEN',
      'Akun Admin Global tidak dapat direset lewat permintaan reset akun Divisi; gunakan administrasi akun langsung.',
      403,
      { targetAccountId: ['TARGET_ROLE_NOT_RESETTABLE'] },
    );
  if (account.id === input.actorAccountId)
    throw new ApiError(
      'FORBIDDEN',
      'Permintaan reset tidak boleh menunjuk akun pengaju sendiri.',
      403,
      { targetAccountId: ['SELF_RESET_NOT_ALLOWED'] },
    );
  // Reset TIDAK PERNAH mengaktifkan akun; status diperiksa ulang di sini juga.
  if (account.status !== 'ACTIVE')
    throw new ApiError(
      'CONFLICT',
      'Akun target sedang nonaktif. Reset tidak mengaktifkan akun kembali; aktifkan lebih dulu lewat administrasi akun, lalu mintakan reset baru.',
      409,
      { targetAccountId: ['TARGET_DISABLED'] },
    );

  const user = await db.user.findUniqueOrThrow({
    where: { id: account.userId },
    select: { username: true },
  });

  const nextVersion = account.passwordVersion + 1;
  const temporaryPassword = generateTemporaryPassword();
  const hashed = await hashPassword(temporaryPassword);
  const now = new Date();

  await db.user.update({ where: { id: account.userId }, data: { password: hashed } });
  await db.cmsAccount.update({
    where: { id: account.id },
    data: {
      mustChangePassword: true,
      passwordVersion: nextVersion,
      passwordChangedAt: now,
    },
  });

  // Sesi lama tidak boleh tetap hidup dengan password lama.
  const revokedSessions = await revokeCmsSessionsForAccount(account.id, db);
  // Material delivery lama dicabut dan dihapus, bukan dibiarkan terbaca.
  const voidedDeliveries = await revokeDeliveriesForTarget(db, account.id);
  await expireStaleDeliveries(db, now);

  const delivery = await createCredentialDelivery(db, {
    purpose: 'RESET',
    targetAccountId: account.id,
    // Kredensial baru hanya untuk PENGAJU; sekretaris lain ditolak T04.
    recipientAccountId: input.recipientAccountId,
    createdByAccountId: input.actorAccountId,
    passwordVersion: nextVersion,
    temporaryPassword,
  });

  return {
    targetAccountId: account.id,
    username: user.username,
    role: account.role,
    passwordVersion: nextVersion,
    revokedSessions,
    voidedDeliveries,
    delivery: toDeliveryMetadata(delivery),
  };
};

/**
 * Setujui atau tolak satu permintaan reset.
 *
 * SELURUH keputusan berada dalam SATU `prisma.$transaction`: kunci baris
 * permintaan, pembacaan ULANG fakta (periode, akun target, penugasan target, akun
 * pengaju), penggantian kredensial akun target, penulisan keputusan, dan audit.
 * Kegagalan langkah mana pun menggulung semuanya, sehingga tidak pernah ada
 * permintaan `APPROVED` yang kredensialnya belum diganti, dan tidak pernah ada
 * password terganti tanpa keputusan.
 *
 * ATURAN PERIODE (satu-satunya perbedaan dari persetujuan akun baru T05):
 * persetujuan reset DITOLAK 403 pada periode tertutup, karena ia menerbitkan
 * kredensial sementara BARU atas nama akun orang lain — sebuah penulisan
 * period-bound. Penolakan tetap mungkin, dan Admin Global tetap dapat mereset
 * langsung lewat administrasi akun (T04) yang memang tidak dibatasi periode.
 */
export const decideCredentialReset = async (
  session: CmsSession,
  requestId: string,
  input: { decision: 'APPROVE' | 'REJECT'; reason?: unknown },
): Promise<CredentialResetDecisionResult> => {
  const reason = normalizeAccountRequestReason(input.reason);
  const actorAccountId = session.cmsAccount.id;

  type Outcome =
    | { kind: 'replay' }
    | { kind: 'decided' }
    | { kind: 'reset'; reset: NonNullable<CredentialResetDecisionResult['reset']> };

  const outcome = await prisma.$transaction(async (tx): Promise<Outcome> => {
    const locked = await lockResetRequestRow(tx, requestId);

    /*
     * Kind diperiksa dari baris terkunci: jalur reset tidak boleh memutuskan
     * pengajuan akun baru (dan sebaliknya). Pesannya menunjuk antrean yang benar.
     */
    if (locked.kind !== ACCOUNT_REQUEST_KIND.credentialReset)
      throw new ApiError(
        'CONFLICT',
        'Permintaan ini bukan permintaan reset kredensial. Keputusannya ada pada antrean pengajuan akun baru.',
        409,
        { kind: ['WRONG_REQUEST_KIND'] },
      );

    const requesterNow = await accountFacts(tx, locked.requesterAccountId);
    const targetNow = locked.targetAccountId
      ? await accountFacts(tx, locked.targetAccountId)
      : null;
    const periodRow = await tx.period.findUnique({
      where: { id: locked.periodId },
      select: { lifecycleStatus: true },
    });

    const targetAssignment = targetNow?.assignments.find(
      (assignment) =>
        assignment.commissariatId === locked.commissariatId &&
        assignment.periodId === locked.periodId,
    );

    const facts: ResetReviewFacts = {
      decision: input.decision,
      status: locked.status,
      targetAccountExists: Boolean(targetNow),
      targetAssignmentMatches: Boolean(targetAssignment),
      targetAccountActive: targetNow?.status === 'ACTIVE',
      targetRoleResettable: Boolean(targetNow) && targetNow?.role !== CmsRole.ADMIN_GLOBAL,
      requesterAccountActive: requesterNow?.status === 'ACTIVE',
      requesterAssignmentMatches:
        requesterNow?.assignments.some(
          (assignment) =>
            assignment.commissariatId === locked.commissariatId &&
            assignment.periodId === locked.periodId,
        ) ?? false,
      periodLifecycleStatus: periodRow?.lifecycleStatus ?? 'CLOSED',
      reason,
    };

    const decision = decideResetRequest(facts);
    if (decision.kind === 'deny')
      throw new ApiError(
        decision.status === 400
          ? 'VALIDATION_ERROR'
          : decision.status === 403
            ? 'FORBIDDEN'
            : 'CONFLICT',
        decision.message,
        decision.status,
        { status: [decision.problem] },
      );
    if (decision.kind === 'replay') return { kind: 'replay' };

    if (input.decision === 'REJECT') {
      await resetDelegate(tx).update({
        where: { id: locked.id },
        data: {
          status: ACCOUNT_REQUEST_STATUS.rejected,
          reviewedByAccountId: actorAccountId,
          reviewedAt: new Date(),
          rejectionReason: reason,
          // Klaim dilepas: permintaan baru yang eksplisit harus mungkin.
          activeRequestKey: null,
        },
        select: { id: true },
      });
      await tx.auditEvent.create({
        data: {
          cmsAccountId: actorAccountId,
          action: CREDENTIAL_RESET_REJECTED_ACTION,
          entity: 'ACCOUNT_REQUEST',
          entityId: locked.id,
          oldStatus: ACCOUNT_REQUEST_STATUS.pending,
          newStatus: ACCOUNT_REQUEST_STATUS.rejected,
          commissariatId: locked.commissariatId,
          periodId: locked.periodId,
          divisionId: locked.divisionId,
          metadata: {
            kind: ACCOUNT_REQUEST_KIND.credentialReset,
            reason,
            // Nama field sengaja tidak memakai kata "accountId" telanjang supaya
            // tidak ada yang menyimpulkan reset menautkan akun hasil seperti T05.
            targetAccountId: locked.targetAccountId,
            requesterAccountId: locked.requesterAccountId,
            // Keputusan baru = baris baru; keputusan lama tidak pernah diubah.
            historyPreserved: true,
            // Kredensial: tidak ada yang diterbitkan oleh penolakan.
            credentialIssued: false,
          },
        },
      });
      return { kind: 'decided' };
    }

    /* -------------------------------- APPROVE ------------------------------- */
    const reset = await applyCredentialResetTx(tx, {
      actorAccountId,
      targetAccountId: locked.targetAccountId ?? '',
      recipientAccountId: locked.requesterAccountId,
    });

    await resetDelegate(tx).update({
      where: { id: locked.id },
      data: {
        status: ACCOUNT_REQUEST_STATUS.approved,
        reviewedByAccountId: actorAccountId,
        reviewedAt: new Date(),
        rejectionReason: null,
        // `resultingAccountId` sengaja TIDAK ditulis: reset tidak melahirkan akun.
        activeRequestKey: null,
      },
      select: { id: true },
    });

    await tx.auditEvent.create({
      data: {
        cmsAccountId: actorAccountId,
        action: CREDENTIAL_RESET_APPROVED_ACTION,
        entity: 'ACCOUNT_REQUEST',
        entityId: locked.id,
        oldStatus: ACCOUNT_REQUEST_STATUS.pending,
        newStatus: ACCOUNT_REQUEST_STATUS.approved,
        commissariatId: locked.commissariatId,
        periodId: locked.periodId,
        divisionId: locked.divisionId,
        metadata: {
          kind: ACCOUNT_REQUEST_KIND.credentialReset,
          targetAccountId: reset.targetAccountId,
          targetUsername: reset.username,
          targetRole: reset.role,
          requesterAccountId: locked.requesterAccountId,
          recipientAccountId: locked.requesterAccountId,
          purpose: RESET_PURPOSE,
          // UUID delivery: cukup untuk korelasi, tidak dapat dipakai ulang.
          deliveryId: reset.delivery.id,
          passwordVersion: reset.passwordVersion,
          mustChangePassword: true,
          revokedSessions: reset.revokedSessions,
          voidedDeliveries: reset.voidedDeliveries,
          accountRecreated: false,
          usernameChanged: false,
          scopeChanged: false,
        },
      },
    });

    /*
     * Kedua fakta tetap ini ditulis DI SINI, bukan hanya di lapisan respons:
     * `Outcome` bertipe penuh, sehingga hasil transaksi sudah memenuhi kontrak
     * `CredentialResetDecisionResult` tanpa penambalan di luar. Reset tidak
     * pernah membuat akun dan selalu memaksa ganti password, jadi nilainya
     * memang konstan — bukan sesuatu yang perlu dihitung.
     */
    return {
      kind: 'reset',
      reset: { ...reset, mustChangePassword: true, accountRecreated: false },
    };
  });

  const row = await readResetRequest(prisma, requestId);
  const facts = await deliveryFactsForTargets(prisma, [row]);
  const request = await resetViewOf(prisma, row, facts.get(row.id) ?? null);

  if (outcome.kind === 'reset')
    return { request, replayed: false, reset: outcome.reset };

  /*
   * `replayed` HANYA benar bila tidak ada keputusan baru yang ditulis. Sebuah
   * penolakan yang baru saja diputuskan adalah keputusan BARU (`replayed: false`)
   * — menyatukannya dengan pemutaran ulang akan membuat UI melaporkan
   * "sudah diputuskan sebelumnya" untuk keputusan yang baru saja diambilnya.
   */
  return { request, replayed: outcome.kind === 'replay', reset: null };
};

/* ------------------------------------------------------------------------- *
 * 7. Hook penutupan Periode (T02)
 * ------------------------------------------------------------------------- */

/**
 * Inventaris penutupan untuk permintaan reset yang belum diputuskan.
 *
 * KUNCI SENDIRI (`credential-resets`), bukan `account-requests`: registri T02
 * menolak kunci ganda, dan T05 sudah memegang kunci itu dengan aturan yang
 * berbeda (di sana hanya pengajuan akun BARU yang dihitung). Konsekuensinya
 * kedua item tampil berdampingan di inventaris penutupan, masing-masing dengan
 * resolver-nya sendiri.
 *
 * Invariant T02 dipenuhi secara STRUKTURAL: `count` = `records.length` dari SATU
 * pembacaan, sehingga item ber-`kind` ini tidak mungkin melaporkan jumlah yang
 * berbeda dari rinciannya.
 */
export const credentialResetClosureInventory = async (
  db: Database,
  periodId: string,
): Promise<ClosureInventoryItem[]> => {
  const rows = await requestDb(db).accountRequest.findMany({
    where: {
      periodId,
      kind: ACCOUNT_REQUEST_KIND.credentialReset,
      status: ACCOUNT_REQUEST_STATUS.pending,
    },
    select: {
      id: true,
      status: true,
      targetAccountId: true,
      division: { select: { name: true } },
      requester: { select: { user: { select: { name: true } } } },
    },
    orderBy: [{ submittedAt: 'asc' }, { id: 'asc' }],
  });
  return [
    {
      key: CREDENTIAL_RESET_INVENTORY_KEY,
      label: 'Permintaan reset kredensial belum diputuskan',
      count: rows.length,
      kind: CREDENTIAL_RESET_WORK_KIND,
      records: rows.map((item) => ({
        id: item.id,
        label: `Reset kredensial ${item.division.name} (diminta ${item.requester.user.name})`,
        status: item.status,
      })),
    },
  ];
};

/**
 * Resolver penutupan: membatalkan SATU permintaan reset yang belum diputuskan
 * dengan alasan wajib. Keputusan yang sudah diambil tidak pernah disentuh, dan
 * `changed !== 1` dilaporkan sebagai 409 oleh `master.controller#resolvePeriodWork`.
 *
 * Filter `kind` eksplisit: resolver ini tidak boleh membatalkan pengajuan akun
 * baru milik T05, dan resolver T05 juga sudah memfilter kind-nya sendiri.
 */
export const resolveCredentialResetWork = async (input: {
  db: Database;
  periodId: string;
  id: string;
  reason: string;
  accountId: string;
}) => {
  const before = await requestDb(input.db).accountRequest.findFirst({
    where: { id: input.id, periodId: input.periodId },
    select: {
      status: true,
      kind: true,
      divisionId: true,
      targetAccountId: true,
      submittedAt: true,
    },
  });
  const changed = (
    await resetDelegate(input.db).updateMany({
      where: {
        id: input.id,
        periodId: input.periodId,
        kind: ACCOUNT_REQUEST_KIND.credentialReset,
        status: ACCOUNT_REQUEST_STATUS.pending,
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

let registered = false;

/**
 * Daftarkan seam downstream satu kali.
 *
 * Idempoten: registri T02 menolak kunci ganda, dan modul dapat dimuat lebih dari
 * sekali (router, controller, pengujian).
 */
export const registerCredentialResetHooks = (): void => {
  if (registered) return;
  registered = true;
  registerPeriodInventoryProvider(CREDENTIAL_RESET_INVENTORY_KEY, credentialResetClosureInventory);
  registerPeriodWorkResolver(CREDENTIAL_RESET_WORK_KIND, {
    statuses: [ACCOUNT_REQUEST_STATUS.pending],
    entity: 'ACCOUNT_REQUEST',
    resolve: resolveCredentialResetWork,
  });
};

/** Status yang dapat dibatalkan lewat penutupan Periode (untuk pengujian). */
export const credentialResetCancellableStatuses = (): readonly string[] => [
  ACCOUNT_REQUEST_STATUS.pending,
];

/*
 * Sama seperti T05: pendaftaran terjadi saat modul dimuat supaya inventaris
 * penutupan tidak pernah kehilangan permintaan reset hanya karena urutan impor
 * route. `registerCredentialResetHooks` tetap idempoten.
 */
registerCredentialResetHooks();

/** Alasan panjang alasan keputusan, dipakai UI untuk validasi awal. */
export const RESET_REASON_MAX_LENGTH = ACCOUNT_REQUEST_MAX_REASON_LENGTH;

/** Hash kunci operasi pengajuan; diekspor untuk pengujian tanpa kripto. */
export const resetOperationKeyHash = (operationKey: string): string => hashOperationKey(operationKey);
