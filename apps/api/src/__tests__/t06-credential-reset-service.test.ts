import assert from 'node:assert/strict';
import { prisma } from '../lib/prisma';
import { computeActiveRequestKey } from '../domain/account-request';
import { computeActiveResetRequestKey } from '../domain/credential-reset';
import { hashOperationKey } from '../services/credential-delivery.service';
import {
  CREDENTIAL_RESET_INVENTORY_KEY,
  CREDENTIAL_RESET_WORK_KIND,
  credentialResetClosureInventory,
  listCredentialResetQueue,
  listOwnResetTargets,
  registerCredentialResetHooks,
  resolveCredentialResetWork,
  submitCredentialResetRequest,
} from '../services/credential-reset.service';
import { isPeriodWorkKind, periodWorkResolvableStatuses } from '../services/period-lifecycle.service';

/*
 * Perilaku permintaan reset kredensial pada seam layanan (T06 / issue #120),
 * dengan pengganti persistensi terisolasi. TIDAK ada database, berkas, kunci
 * enkripsi, atau jaringan nyata yang disentuh.
 *
 * Berkas ini hanya mengklaim apa yang dapat dibuktikan tanpa MySQL:
 * aturan peran/scope pada jalur pengajuan dan daftar, bentuk inventaris
 * penutupan (termasuk invariant count = records.length milik T02), kontrak
 * resolver pembatalan, dan SELURUH jalur penolakan keputusan (alasan wajib,
 * periode tertutup, akun target nonaktif, pengaju tidak berwenang, sudah
 * diputuskan, kind yang salah).
 *
 * KESENGAJAAN: jalur SUKSES persetujuan — yang benar-benar memanggil
 * `generateTemporaryPassword`, `hashPassword` (bcrypt), `createCredentialDelivery`
 * (AES-256-GCM), dan transaksi MySQL nyata — TIDAK diuji di sini. Mengarang
 * double untuk langkah itu akan menguji tiruan saya sendiri, bukan perilakunya.
 * Bukti "persetujuan menghasilkan tepat satu kredensial, password lama tidak
 * berlaku, dan sesi lama dicabut" karena itu ada pada suite integrasi ber-guard
 * (`t06-credential-reset.integration.test.ts`), bukan diklaim di sini.
 */

const UUID = {
  kom: '11111111-1111-4111-8111-111111111111',
  otherKom: '22222222-2222-4222-8222-222222222222',
  period: '33333333-3333-4333-8333-333333333333',
  otherPeriod: '44444444-4444-4444-8444-444444444444',
  division: '55555555-5555-4555-8555-555555555555',
  division2: '66666666-6666-4666-8666-666666666666',
  request: '77777777-7777-4777-8777-777777777777',
  adminAccount: '88888888-8888-4888-8888-888888888888',
  targetAccount: '99999999-9999-4999-8999-999999999999',
  requesterAccount: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
};

const REQUESTER = UUID.requesterAccount;

/** Kunci penengah dihitung dengan fungsi domain yang SAMA dengan produksi. */
const expectedActiveRequestKey = computeActiveResetRequestKey({
  commissariatId: UUID.kom,
  periodId: UUID.period,
  targetAccountId: UUID.targetAccount,
});

type RequestRow = {
  id: string;
  kind: string;
  status: string;
  requesterAccountId: string;
  commissariatId: string;
  periodId: string;
  divisionId: string;
  requestedRole: string;
  reviewedByAccountId: string | null;
  reviewedAt: Date | null;
  rejectionReason: string | null;
  cancellationReason: string | null;
  cancelledAt: Date | null;
  activeRequestKey: string | null;
  requestKey: string | null;
  targetAccountId: string | null;
  resultingAccountId: string | null;
  submittedAt: Date;
  createdAt: Date;
  updatedAt: Date;
};

const makeRequestRow = (overrides: Partial<RequestRow> = {}): RequestRow => ({
  id: UUID.request,
  kind: 'CREDENTIAL_RESET',
  status: 'PENDING',
  requesterAccountId: REQUESTER,
  commissariatId: UUID.kom,
  periodId: UUID.period,
  divisionId: UUID.division,
  requestedRole: 'SEKRETARIS_DIVISI',
  reviewedByAccountId: null,
  reviewedAt: null,
  rejectionReason: null,
  cancellationReason: null,
  cancelledAt: null,
  activeRequestKey: expectedActiveRequestKey,
  requestKey: 'hash-1',
  targetAccountId: UUID.targetAccount,
  resultingAccountId: null,
  submittedAt: new Date('2027-01-01T00:00:00.000Z'),
  createdAt: new Date('2027-01-01T00:00:00.000Z'),
  updatedAt: new Date('2027-01-01T00:00:00.000Z'),
  ...overrides,
});

/** Baris siap-pakai untuk `select` layanan (relasi scope dan target sudah di-join). */
const joined = (row: RequestRow, overrides: Record<string, unknown> = {}) => ({
  ...row,
  commissariat: { id: UUID.kom, name: 'ITS Surabaya', slug: 'its' },
  period: { id: UUID.period, label: '2027/2028', lifecycleStatus: 'OPEN', closedAt: null },
  division: { id: row.divisionId, name: 'Media Komunikasi' },
  requester: {
    id: row.requesterAccountId,
    user: { username: 'sekum-its', name: 'Sekretaris Umum ITS' },
  },
  reviewer: null,
  resultingAccount: null,
  targetAccount: {
    id: row.targetAccountId ?? UUID.targetAccount,
    status: 'ACTIVE',
    role: 'SEKRETARIS_DIVISI',
    mustChangePassword: false,
    passwordChangedAt: new Date('2027-01-03T00:00:00.000Z'),
    user: { username: 'its-media-komunikasi-2027-2028', name: 'Sekretaris Divisi Media Komunikasi' },
    assignments: [
      {
        commissariatId: UUID.kom,
        periodId: UUID.period,
        divisionId: UUID.division,
        division: { id: UUID.division, name: 'Media Komunikasi' },
      },
    ],
  },
  ...overrides,
});

type Doubles = ReturnType<typeof makeDoubles>;

const makeDoubles = (
  options: {
    lifecycleStatus?: 'OPEN' | 'CLOSED';
    requests?: RequestRow[];
    accounts?: Array<{
      id: string;
      role: string;
      status: string;
      assignments?: Array<{ commissariatId: string; periodId: string; divisionId: string | null }>;
    }>;
    divisions?: Array<{ id: string; name: string }>;
    targetAssignment?: { commissariatId: string; periodId: string; divisionId: string | null } | null;
    targetStatus?: 'ACTIVE' | 'DISABLED';
    targetRole?: string;
    targetAccountId?: string;
    requesterStatus?: 'ACTIVE' | 'DISABLED';
    requesterPeriodId?: string;
    audits?: Array<{ action: string; entityId?: string | null; metadata?: Record<string, unknown> }>;
  } = {},
) => {
  const state = {
    requests: [...(options.requests ?? [])],
    locks: 0,
    requestLocks: 0,
    transactions: 0,
    audits: [] as Array<Record<string, unknown>>,
    creates: [] as Array<Record<string, unknown>>,
    updates: [] as Array<Record<string, unknown>>,
    updateMany: [] as Array<Record<string, unknown>>,
    passwordUpdates: [] as Array<Record<string, unknown>>,
    sessionRevocations: 0,
  };

  const divisions =
    options.divisions ??
    [
      { id: UUID.division, name: 'Media Komunikasi' },
      { id: UUID.division2, name: 'Pendidikan' },
    ];

  const targetAccountId = options.targetAccountId ?? UUID.targetAccount;
  const targetStatus = options.targetStatus ?? 'ACTIVE';
  const targetRole = options.targetRole ?? 'SEKRETARIS_DIVISI';
  const targetAssignment =
    options.targetAssignment === undefined
      ? { commissariatId: UUID.kom, periodId: UUID.period, divisionId: UUID.division }
      : options.targetAssignment;

  const accountById = (id: string) => {
    if (id === targetAccountId)
      return {
        id,
        role: targetRole,
        status: targetStatus,
        assignments: targetAssignment ? [targetAssignment] : [],
      };
    if (id === REQUESTER)
      return {
        id,
        role: 'SEKRETARIS_UMUM',
        status: options.requesterStatus ?? 'ACTIVE',
        assignments: [
          {
            commissariatId: UUID.kom,
            periodId: options.requesterPeriodId ?? UUID.period,
            divisionId: null,
          },
        ],
      };
    if (id === UUID.adminAccount)
      return { id, role: 'ADMIN_GLOBAL', status: 'ACTIVE' as const, assignments: [] };
    const extra = (options.accounts ?? []).find((account) => account.id === id);
    return extra ? { ...extra, assignments: extra.assignments ?? [targetAssignment ?? { commissariatId: UUID.kom, periodId: UUID.period, divisionId: UUID.division }] } : null;
  };

  const matches = (row: RequestRow, where: Record<string, unknown>): boolean => {
    for (const [key, value] of Object.entries(where)) {
      if (value !== null && typeof value === 'object' && 'in' in (value as object)) {
        if (!(value as { in: string[] }).in.includes(String((row as never as Record<string, unknown>)[key])))
          return false;
        continue;
      }
      if ((row as unknown as Record<string, unknown>)[key] !== value) return false;
    }
    return true;
  };

  const makeCredentialDelivery = (data: Record<string, unknown>) => ({
    id: 'delivery-new',
    purpose: data.purpose,
    status: 'AVAILABLE',
    targetAccountId: data.targetAccountId,
    recipientAccountId: data.recipientAccountId,
    createdByAccountId: data.createdByAccountId,
    passwordVersion: data.passwordVersion,
    keyVersion: 'test',
    expiresAt: new Date('2027-01-02T00:00:00.000Z'),
    disclosureExpiresAt: null,
    retryCount: 0,
    claimedSessionId: null,
    claimedAt: null,
    completedAt: null,
    expiredAt: null,
    revokedAt: null,
    createdAt: new Date('2027-01-01T12:00:00.000Z'),
    updatedAt: new Date('2027-01-01T12:00:00.000Z'),
    encryptedPayload: null,
    encryptionNonce: null,
    encryptionTag: null,
  });

  const tx = {
    /*
     * `$queryRaw` dipakai dua kali dengan SQL berbeda: kunci baris
     * `account_request` dan kunci baris `CmsAccount`. Double ini membedakannya
     * dari teks SQL-nya.
     */
    $queryRaw: async (strings: unknown, ...values: unknown[]) => {
      const sql = Array.isArray(strings) ? strings.join('?') : String(strings);
      if (/FROM\s+account_request/i.test(sql)) {
        state.requestLocks++;
        /*
         * Ditiru seperti MySQL: yang dikembalikan adalah NILAI TERKINI baris
         * yang terkunci, bukan snapshot awal transaksi. Inilah yang membuat dua
         * persetujuan bersamaan tidak dapat sama-sama melihat PENDING.
         */
        const found = state.requests.find((item) => item.id === values[0]);
        return found ? [{ ...found }] : [];
      }
      if (/FROM\s+CmsAccount/i.test(sql)) {
        state.locks++;
        const account = accountById(String(values[0]));
        return account
          ? [
              {
                id: account.id,
                role: account.role,
                status: account.status,
                mustChangePassword: 0,
                passwordVersion: 3,
                userId: `user-${account.id}`,
              },
            ]
          : [];
      }
      return [];
    },
    period: {
      findUnique: async ({ where }: { where: { id: string } }) =>
        where.id === UUID.period
          ? {
              id: UUID.period,
              label: '2027/2028',
              commissariatId: UUID.kom,
              lifecycleStatus: options.lifecycleStatus ?? 'OPEN',
              closedAt: null,
            }
          : where.id === UUID.otherPeriod
            ? {
                id: UUID.otherPeriod,
                label: '2026/2027',
                commissariatId: UUID.kom,
                lifecycleStatus: 'OPEN',
                closedAt: null,
              }
            : null,
    },
    division: {
      findFirst: async ({ where }: { where: Record<string, unknown> }) => {
        const row = divisions.find((item) => item.id === where.id);
        if (!row) return null;
        if (where.commissariatId && where.commissariatId !== UUID.kom) return null;
        if (where.periodId && where.periodId !== UUID.period) return null;
        return row;
      },
      findMany: async () => divisions.map((row) => ({ ...row })),
    },
    commissariat: {
      findUnique: async () => ({ id: UUID.kom, name: 'ITS Surabaya', slug: 'its' }),
    },
    cmsAccount: {
      findUnique: async ({ where }: { where: { id: string } }) => {
        const account = accountById(where.id);
        return account
          ? {
              id: account.id,
              role: account.role,
              status: account.status,
              assignments: account.assignments,
            }
          : null;
      },
      findMany: async ({ where }: { where: Record<string, unknown> }) => {
        const assignmentFilter = (
          where.assignments as { some?: { commissariatId?: string; periodId?: string } } | undefined
        )?.some;
        /*
         * Bentuk keluaran disamakan dengan `select` produksi: relasi `user` dan
         * `division` pada penugasan ikut di-join. Tanpa itu, uji akan gagal
         * karena bentuk double-nya, bukan karena logika layanannya.
         */
        return (options.accounts ?? [])
          .filter(
            (account) =>
              account.role === 'SEKRETARIS_DIVISI' &&
              (!assignmentFilter ||
                (account.assignments ?? []).some(
                  (assignment) =>
                    (!assignmentFilter.commissariatId ||
                      assignment.commissariatId === assignmentFilter.commissariatId) &&
                    (!assignmentFilter.periodId ||
                      assignment.periodId === assignmentFilter.periodId),
                )),
          )
          .map((account) => ({
            id: account.id,
            status: account.status,
            mustChangePassword: false,
            passwordChangedAt: null,
            user: { username: `akun-${account.id.slice(0, 8)}`, name: `Sekretaris Divisi ${account.id.slice(0, 4)}` },
            assignments: (account.assignments ?? []).map((assignment) => ({
              commissariatId: assignment.commissariatId,
              periodId: assignment.periodId,
              divisionId: assignment.divisionId,
              division: assignment.divisionId
                ? {
                    id: assignment.divisionId,
                    name:
                      divisions.find((item) => item.id === assignment.divisionId)?.name ??
                      'Divisi',
                  }
                : null,
            })),
          }));
      },
      update: async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        state.updates.push({ model: 'cmsAccount', where, data });
        return { id: where.id };
      },
    },
    cmsAssignment: {
      findMany: async () => [],
      findFirst: async () => null,
      // Reset TIDAK PERNAH membuat penugasan; pemanggilan ini akan gagal terang.
      create: async () => {
        throw new Error('reset tidak boleh membuat penugasan');
      },
    },
    cmsSession: {
      updateMany: async ({ where }: { where: Record<string, unknown> }) => {
        state.sessionRevocations += 1;
        void where;
        return { count: 2 };
      },
    },
    user: {
      findUnique: async ({ where }: { where: { id?: string; username?: string } }) => {
        void where;
        return { id: 'user-target', username: 'its-media-komunikasi-2027-2028' };
      },
      findUniqueOrThrow: async () => ({
        id: 'user-target',
        username: 'its-media-komunikasi-2027-2028',
      }),
      update: async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        state.passwordUpdates.push({ where, data });
        return { id: where.id };
      },
      create: async () => {
        throw new Error('reset tidak boleh membuat user baru');
      },
    },
    credentialDelivery: {
      findMany: async () => [],
      create: async ({ data }: { data: Record<string, unknown> }) => makeCredentialDelivery(data),
      updateMany: async ({ where, data }: { where: Record<string, unknown>; data: Record<string, unknown> }) => {
        state.updateMany.push({ model: 'credentialDelivery', where, data });
        return { count: 1 };
      },
      update: async ({ where }: { where: Record<string, unknown> }) => ({
        ...makeCredentialDelivery({}),
        ...where,
      }),
    },
    auditEvent: {
      findMany: async ({ where }: { where: Record<string, unknown> }) => {
        const ids = (where.entityId as { in?: string[] })?.in ?? [];
        return (options.audits ?? [])
          .filter((entry) => entry.action === where.action)
          .filter((entry) => !entry.entityId || ids.includes(entry.entityId))
          .map((entry) => ({ entityId: entry.entityId ?? null, metadata: entry.metadata ?? null }));
      },
      create: async ({ data }: { data: Record<string, unknown> }) => {
        state.audits.push(data);
        return data;
      },
    },
    accountRequest: {
      findUnique: async ({ where }: { where: Record<string, unknown> }) => {
        const key = Object.keys(where)[0];
        const value = where[key];
        const row =
          key === 'id'
            ? state.requests.find((item) => item.id === value)
            : key === 'requestKey'
              ? state.requests.find((item) => item.requestKey === value)
              : key === 'activeRequestKey'
                ? state.requests.find((item) => item.activeRequestKey === value)
                : undefined;
        return row ? joined(row) : null;
      },
      findFirst: async ({ where }: { where: Record<string, unknown> }) => {
        const row = state.requests.find((item) => matches(item, where));
        return row ? joined(row) : null;
      },
      findMany: async ({ where }: { where: Record<string, unknown> }) =>
        state.requests.filter((item) => matches(item, where)).map((row) => joined(row)),
      count: async ({ where }: { where: Record<string, unknown> }) =>
        state.requests.filter((item) => matches(item, where)).length,
      create: async ({ data }: { data: Record<string, unknown> }) => {
        state.creates.push(data);
        const row = makeRequestRow({
          ...(data as Partial<RequestRow>),
          id: UUID.request,
          submittedAt: new Date('2027-01-02T00:00:00.000Z'),
          createdAt: new Date('2027-01-02T00:00:00.000Z'),
          updatedAt: new Date('2027-01-02T00:00:00.000Z'),
        });
        state.requests.push(row);
        return { id: row.id };
      },
      update: async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        state.updates.push({ model: 'accountRequest', where, data });
        const row = state.requests.find((item) => item.id === where.id);
        if (!row) throw new Error('missing row');
        Object.assign(row, data);
        return { id: row.id };
      },
      updateMany: async ({ where, data }: { where: Record<string, unknown>; data: Record<string, unknown> }) => {
        state.updateMany.push({ model: 'accountRequest', where, data });
        let count = 0;
        for (const row of state.requests)
          if (matches(row, where)) {
            Object.assign(row, data);
            count++;
          }
        return { count };
      },
    },
  };

  const client = {
    $transaction: async (callback: (db: unknown) => unknown) => {
      state.transactions++;
      return callback(tx);
    },
    ...tx,
  };

  return { state, tx, client };
};

const session = (
  role: 'ADMIN_GLOBAL' | 'SEKRETARIS_UMUM' | 'SEKRETARIS_DIVISI',
  assignment?: { commissariatId: string; periodId: string; divisionId?: string | null },
  accountId = REQUESTER,
) =>
  ({
    id: 'session-1',
    cmsAccountId: accountId,
    cmsAccount: {
      id: accountId,
      role,
      user: { username: 'sekum-its', name: 'Sekretaris Umum ITS' },
      assignments: assignment
        ? [{ ...assignment, divisionId: assignment.divisionId ?? null }]
        : [],
    },
  }) as never;

/**
 * Jalankan operasi dengan klien Prisma diganti; selalu dipulihkan.
 *
 * Penggantian harus LENGKAP untuk delegate yang benar-benar dipakai modul ini.
 * Kalau ada satu saja yang lolos, uji unit akan menembus database operasional
 * dan gagal dengan galat driver MySQL — bukan karena logika yang salah.
 */
const withDoubles = async <T>(doubles: Doubles, operation: () => Promise<T>): Promise<T> => {
  const originals = {
    transaction: prisma.$transaction,
    periodFindUnique: prisma.period.findUnique,
    divisionFindFirst: prisma.division.findFirst,
    commissariatFindUnique: prisma.commissariat.findUnique,
    cmsAccountFindUnique: prisma.cmsAccount.findUnique,
    cmsAccountFindMany: prisma.cmsAccount.findMany,
    cmsAssignmentFindMany: prisma.cmsAssignment.findMany,
    credentialDeliveryFindMany: prisma.credentialDelivery.findMany,
    auditEventFindMany: prisma.auditEvent.findMany,
    accountRequest: (prisma as unknown as { accountRequest?: unknown }).accountRequest,
  };
  const target = prisma as unknown as Record<string, unknown>;
  const client = doubles.client as unknown as Record<string, unknown>;
  target.$transaction = client.$transaction;
  (target.period as Record<string, unknown>).findUnique = (
    client.period as Record<string, unknown>
  ).findUnique;
  (target.division as Record<string, unknown>).findFirst = (
    client.division as Record<string, unknown>
  ).findFirst;
  (target.commissariat as Record<string, unknown>).findUnique = (
    client.commissariat as Record<string, unknown>
  ).findUnique;
  (target.cmsAccount as Record<string, unknown>).findUnique = (
    client.cmsAccount as Record<string, unknown>
  ).findUnique;
  (target.cmsAccount as Record<string, unknown>).findMany = (
    client.cmsAccount as Record<string, unknown>
  ).findMany;
  (target.cmsAssignment as Record<string, unknown>).findMany = (
    client.cmsAssignment as Record<string, unknown>
  ).findMany;
  (target.credentialDelivery as Record<string, unknown>).findMany = (
    client.credentialDelivery as Record<string, unknown>
  ).findMany;
  (target.auditEvent as Record<string, unknown>).findMany = (
    client.auditEvent as Record<string, unknown>
  ).findMany;
  target.accountRequest = client.accountRequest;
  try {
    return await operation();
  } finally {
    target.$transaction = originals.transaction;
    (target.period as Record<string, unknown>).findUnique = originals.periodFindUnique;
    (target.division as Record<string, unknown>).findFirst = originals.divisionFindFirst;
    (target.commissariat as Record<string, unknown>).findUnique = originals.commissariatFindUnique;
    (target.cmsAccount as Record<string, unknown>).findUnique = originals.cmsAccountFindUnique;
    (target.cmsAccount as Record<string, unknown>).findMany = originals.cmsAccountFindMany;
    (target.cmsAssignment as Record<string, unknown>).findMany = originals.cmsAssignmentFindMany;
    (target.credentialDelivery as Record<string, unknown>).findMany =
      originals.credentialDeliveryFindMany;
    (target.auditEvent as Record<string, unknown>).findMany = originals.auditEventFindMany;
    target.accountRequest = originals.accountRequest;
  }
};

const main = async () => {
  const sekum = session('SEKRETARIS_UMUM', {
    commissariatId: UUID.kom,
    periodId: UUID.period,
  });
  const admin = session('ADMIN_GLOBAL', undefined, UUID.adminAccount);

  /* ------------------------------ pengajuan ------------------------------ */

  {
    const doubles = makeDoubles({});
    await withDoubles(doubles, async () => {
      const result = await submitCredentialResetRequest(sekum, {
        targetAccountId: UUID.targetAccount,
        note: '  Kredensial hilang saat serah terima.  ',
        operationKey: 'op-1',
      });
      assert.equal(result.replayed, false);
      assert.equal(result.request.status, 'PENDING');
      assert.equal(result.request.kind, 'CREDENTIAL_RESET');
      assert.equal(result.request.accountRecreated, false, 'reset tidak membuat akun');
      assert.equal(doubles.state.transactions, 1);

      const created = doubles.state.creates[0];
      // Kunci penengah dihitung dengan fungsi domain yang sama.
      assert.equal(created.activeRequestKey, expectedActiveRequestKey);
      assert.equal(created.kind, 'CREDENTIAL_RESET');
      assert.equal(created.targetAccountId, UUID.targetAccount);
      // `resultingAccountId` sengaja TIDAK diisi: reset tidak melahirkan akun.
      assert.ok(
        !('resultingAccountId' in created) || created.resultingAccountId === undefined,
        'reset tidak boleh menautkan akun hasil',
      );
      // Kunci operasi disimpan sebagai hash, bukan nilai mentah.
      assert.equal(created.requestKey, hashOperationKey('op-1'));
      assert.ok(!String(created.requestKey).includes('op-1'));
      assert.equal(created.requestedRole, 'SEKRETARIS_DIVISI');

      const audit = doubles.state.audits.find(
        (row) => row.action === 'CREDENTIAL_RESET_REQUESTED',
      );
      assert.ok(audit, 'pengajuan reset harus diaudit');
      const metadata = audit?.metadata as Record<string, unknown>;
      assert.equal(metadata.kind, 'CREDENTIAL_RESET');
      assert.equal(metadata.requestNote, 'Kredensial hilang saat serah terima.');
      assert.equal(metadata.operationKeyHash, hashOperationKey('op-1'));
      assert.equal(metadata.accountRecreated, false);
      // Rahasia tidak pernah masuk audit.
      const serialized = JSON.stringify(audit);
      assert.ok(!serialized.includes('op-1'), 'kunci operasi mentah tidak boleh diaudit');
      assert.ok(!/password|secret|cipher|encrypted/i.test(serialized), 'audit tidak boleh memuat rahasia');
    });
  }

  // Pengajuan ulang dengan kunci operasi yang sama memutar permintaan yang ada.
  {
    const doubles = makeDoubles({
      requests: [makeRequestRow({ requestKey: hashOperationKey('op-1') })],
    });
    await withDoubles(doubles, async () => {
      const result = await submitCredentialResetRequest(sekum, {
        targetAccountId: UUID.targetAccount,
        operationKey: 'op-1',
      });
      assert.equal(result.replayed, true, 'kunci operasi yang sama harus memutar hasil');
      assert.equal(doubles.state.creates.length, 0, 'tidak boleh ada permintaan kedua');
    });
  }

  /*
   * Sebuah permintaan reset TIDAK PERNAH diputar ulang dari pengajuan akun BARU
   * (kunci T05): tablenya sama, tetapi bentuk keluarannya berbeda. Kunci operasi
   * yang sama dengan pengajuan T05 dilaporkan sebagai konflik, bukan disajikan
   * ulang sebagai permintaan reset.
   */
  {
    const doubles = makeDoubles({
      requests: [
        makeRequestRow({
          kind: 'NEW_ACCOUNT',
          targetAccountId: null,
          requestKey: hashOperationKey('op-t05'),
          activeRequestKey: computeActiveRequestKey({
            kind: 'NEW_ACCOUNT',
            commissariatId: UUID.kom,
            periodId: UUID.period,
            divisionId: UUID.division,
            requestedRole: 'SEKRETARIS_DIVISI',
          }),
        }),
      ],
    });
    const { submitCredentialResetRequest } = await import('../services/credential-reset.service');
    await withDoubles(doubles, async () => {
      await assert.rejects(
        () =>
          submitCredentialResetRequest(sekum, {
            targetAccountId: UUID.targetAccount,
            operationKey: 'op-t05',
          }),
        (error: unknown) => {
          const apiError = error as { status?: number; fields?: Record<string, string[]> };
          assert.equal(apiError.status, 409);
          assert.deepEqual(apiError.fields?.operationKey, ['OPERATION_KEY_REUSED']);
          return true;
        },
      );
      assert.equal(doubles.state.creates.length, 0, 'tidak boleh ada permintaan kedua');
    });
  }

  /*
   * Kunci operasi BARU untuk akun yang sama tetap dapat diajukan selama tidak ada
   * permintaan reset yang menunggu — termasuk saat ada pengajuan akun BARU T05
   * yang menunggu untuk Divisi itu (kunci penengahnya berbeda).
   */
  {
    const doubles = makeDoubles({
      requests: [
        makeRequestRow({
          kind: 'NEW_ACCOUNT',
          targetAccountId: null,
          requestKey: hashOperationKey('op-t05'),
          activeRequestKey: computeActiveRequestKey({
            kind: 'NEW_ACCOUNT',
            commissariatId: UUID.kom,
            periodId: UUID.period,
            divisionId: UUID.division,
            requestedRole: 'SEKRETARIS_DIVISI',
          }),
        }),
      ],
    });
    const { submitCredentialResetRequest } = await import('../services/credential-reset.service');
    await withDoubles(doubles, async () => {
      const result = await submitCredentialResetRequest(sekum, {
        targetAccountId: UUID.targetAccount,
        operationKey: 'op-baru',
      });
      assert.equal(result.replayed, false);
      assert.equal(doubles.state.creates.length, 1);
      assert.equal(doubles.state.creates[0].kind, 'CREDENTIAL_RESET');
      assert.equal(doubles.state.creates[0].targetAccountId, UUID.targetAccount);
    });
  }

  // Permintaan kedua untuk AKUN yang sama saat masih menunggu ditolak 409.
  {
    const doubles = makeDoubles({
      requests: [makeRequestRow({ requestKey: hashOperationKey('kunci-lain') })],
    });
    await withDoubles(doubles, async () => {
      await assert.rejects(
        () =>
          submitCredentialResetRequest(sekum, {
            targetAccountId: UUID.targetAccount,
            operationKey: 'op-1',
          }),
        (error: unknown) => {
          const apiError = error as { code?: string; status?: number; fields?: Record<string, string[]> };
          assert.equal(apiError.code, 'CONFLICT');
          assert.equal(apiError.status, 409);
          assert.deepEqual(apiError.fields?.targetAccountId, ['RESET_ALREADY_PENDING']);
          return true;
        },
      );
      assert.equal(doubles.state.creates.length, 0, 'permintaan ganda tidak boleh dibuat');
    });
  }

  // Akun di luar scope penugasan pengaju ditolak.
  {
    const doubles = makeDoubles({
      targetAssignment: { commissariatId: UUID.otherKom, periodId: UUID.period, divisionId: UUID.division },
    });
    await withDoubles(doubles, async () => {
      await assert.rejects(
        () =>
          submitCredentialResetRequest(sekum, {
            targetAccountId: UUID.targetAccount,
            operationKey: 'op-1',
          }),
        (error: unknown) => {
          const apiError = error as { code?: string; status?: number; fields?: Record<string, string[]> };
          assert.equal(apiError.status, 403);
          assert.deepEqual(apiError.fields?.targetAccountId, ['TARGET_OUTSIDE_ASSIGNMENT_SCOPE']);
          return true;
        },
      );
      assert.equal(doubles.state.creates.length, 0);
    });
  }

  // Akun Admin Global tidak dapat ditargetkan.
  {
    const doubles = makeDoubles({
      targetAccountId: UUID.adminAccount,
      targetRole: 'ADMIN_GLOBAL',
      targetAssignment: { commissariatId: UUID.kom, periodId: UUID.period, divisionId: null },
    });
    await withDoubles(doubles, async () => {
      await assert.rejects(
        () =>
          submitCredentialResetRequest(sekum, {
            targetAccountId: UUID.adminAccount,
            operationKey: 'op-1',
          }),
        (error: unknown) => {
          const apiError = error as { status?: number; fields?: Record<string, string[]> };
          assert.equal(apiError.status, 403);
          assert.deepEqual(apiError.fields?.targetAccountId, ['TARGET_ROLE_NOT_RESETTABLE']);
          return true;
        },
      );
      assert.equal(doubles.state.creates.length, 0);
    });
  }

  // Sekretaris umum tidak dapat mereset akunnya sendiri.
  {
    const doubles = makeDoubles({
      targetAccountId: REQUESTER,
      targetAssignment: { commissariatId: UUID.kom, periodId: UUID.period, divisionId: null },
    });
    await withDoubles(doubles, async () => {
      await assert.rejects(
        () =>
          submitCredentialResetRequest(sekum, {
            targetAccountId: REQUESTER,
            operationKey: 'op-1',
          }),
        (error: unknown) => {
          const apiError = error as { status?: number; fields?: Record<string, string[]> };
          assert.equal(apiError.status, 403);
          assert.deepEqual(apiError.fields?.targetAccountId, ['SELF_RESET_NOT_ALLOWED']);
          return true;
        },
      );
    });
  }

  // Sekretaris divisi tidak dapat meminta reset (bahkan bila URL ditebak).
  {
    const doubles = makeDoubles({});
    const sekdiv = session('SEKRETARIS_DIVISI', {
      commissariatId: UUID.kom,
      periodId: UUID.period,
      divisionId: UUID.division,
    });
    await withDoubles(doubles, async () => {
      await assert.rejects(
        () =>
          submitCredentialResetRequest(sekdiv, {
            targetAccountId: UUID.targetAccount,
            operationKey: 'op-1',
          }),
        (error: unknown) => {
          const apiError = error as { code?: string; status?: number };
          assert.equal(apiError.status, 403);
          assert.equal(apiError.code, 'FORBIDDEN');
          return true;
        },
      );
      assert.equal(doubles.state.creates.length, 0);
      assert.equal(doubles.state.transactions, 0, 'penolakan peran terjadi sebelum transaksi');
    });
  }

  // `targetAccountId` wajib: tidak ada permintaan tanpa target.
  {
    const doubles = makeDoubles({});
    await withDoubles(doubles, async () => {
      await assert.rejects(
        () => submitCredentialResetRequest(sekum, { operationKey: 'op-1' }),
        (error: unknown) => {
          const apiError = error as { fields?: Record<string, string[]> };
          assert.deepEqual(apiError.fields?.targetAccountId, ['TARGET_ACCOUNT_REQUIRED']);
          return true;
        },
      );
      assert.equal(doubles.state.creates.length, 0);
    });
  }

  // Akun target yang tidak ada ditolak, bukan dikarang.
  {
    const doubles = makeDoubles({ accounts: [] });
    await withDoubles(doubles, async () => {
      await assert.rejects(
        () =>
          submitCredentialResetRequest(sekum, {
            targetAccountId: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
            operationKey: 'op-1',
          }),
        (error: unknown) => {
          const apiError = error as { status?: number; fields?: Record<string, string[]> };
          assert.equal(apiError.status, 400);
          assert.deepEqual(apiError.fields?.targetAccountId, ['TARGET_ACCOUNT_REQUIRED']);
          return true;
        },
      );
    });
  }

  /*
   * Periode TERTUTUP tidak memblokir PENGAJUAN reset: pemulihan kredensial akun
   * yang sudah ada bukan provisioning baru. Yang period-bound adalah
   * persetujuannya.
   */
  {
    const doubles = makeDoubles({ lifecycleStatus: 'CLOSED' });
    await withDoubles(doubles, async () => {
      const result = await submitCredentialResetRequest(sekum, {
        targetAccountId: UUID.targetAccount,
        operationKey: 'op-closed',
      });
      assert.equal(result.replayed, false);
      assert.equal(doubles.state.creates.length, 1, 'periode tertutup tetap boleh mengajukan reset');
      // Tidak ada row lock Periode dari guard T02 di jalur ini.
      assert.equal(doubles.state.requestLocks, 0);
    });
  }

  /* --------------------------- daftar pengaju ---------------------------- */

  {
    const doubles = makeDoubles({
      requests: [
        makeRequestRow({ id: 'req-1', status: 'PENDING' }),
        makeRequestRow({
          id: 'req-2',
          status: 'REJECTED',
          activeRequestKey: null,
          rejectionReason: 'Akun sedang dinonaktifkan.',
          submittedAt: new Date('2026-12-01T00:00:00.000Z'),
        }),
      ],
      accounts: [
        {
          id: UUID.targetAccount,
          role: 'SEKRETARIS_DIVISI',
          status: 'ACTIVE',
          assignments: [
            { commissariatId: UUID.kom, periodId: UUID.period, divisionId: UUID.division },
          ],
        },
        {
          id: UUID.division2,
          role: 'SEKRETARIS_DIVISI',
          status: 'ACTIVE',
          assignments: [
            { commissariatId: UUID.kom, periodId: UUID.period, divisionId: UUID.division2 },
          ],
        },
        {
          // Akun Komisariat lain: tidak boleh muncul di daftar.
          id: 'account-lain-kom',
          role: 'SEKRETARIS_DIVISI',
          status: 'ACTIVE',
          assignments: [
            { commissariatId: UUID.otherKom, periodId: UUID.period, divisionId: UUID.division },
          ],
        },
        {
          // Akun pengaju sendiri: tidak boleh menjadi target.
          id: REQUESTER,
          role: 'SEKRETARIS_UMUM',
          status: 'ACTIVE',
          assignments: [{ commissariatId: UUID.kom, periodId: UUID.period, divisionId: null }],
        },
      ],
    });
    await withDoubles(doubles, async () => {
      const list = await listOwnResetTargets(sekum);
      assert.equal(list.canRequest, true, 'pemulihan tidak dimatikan penutupan periode');
      assert.equal(list.rows.length, 2, 'hanya akun Divisi pada penugasan pengaju');
      const ids = list.rows.map((row) => row.account.id);
      assert.ok(!ids.includes('account-lain-kom'), 'akun Komisariat lain tidak boleh muncul');
      assert.ok(!ids.includes(REQUESTER), 'akun pengaju sendiri tidak boleh muncul');

      const media = list.rows.find((row) => row.account.id === UUID.targetAccount);
      assert.ok(media, 'akun Media Komunikasi harus ada');
      assert.equal(media?.division?.name, 'Media Komunikasi');
      assert.equal(media?.pending?.status, 'PENDING');
      assert.equal(
        media?.history.length,
        2,
        'histori keputusan tetap terbaca lengkap meski ada permintaan menunggu',
      );
      assert.equal(
        media?.history.find((item) => item.status === 'REJECTED')?.rejectionReason,
        'Akun sedang dinonaktifkan.',
      );
      // Fakta kredensial berdiri sendiri dan tidak dikarang.
      assert.equal(media?.credentialStatus, 'NONE');
      assert.equal(media?.disclosable, false);
      assert.equal(list.summary.pending, 1);
      assert.equal(list.summary.rejected, 1);
    });
  }

  // Periode tertutup: permintaan tetap boleh, dengan catatan operasional.
  {
    const doubles = makeDoubles({ lifecycleStatus: 'CLOSED', accounts: [] });
    await withDoubles(doubles, async () => {
      const list = await listOwnResetTargets(sekum);
      assert.equal(list.canRequest, true);
      assert.equal(list.scope.period.lifecycleStatus, 'CLOSED');
      assert.ok(list.periodNotice, 'periode tertutup harus menjelaskan jalur pemulihannya');
      assert.match(String(list.periodNotice), /Akun Operator/);
    });
  }

  // Sekretaris divisi boleh membaca daftarnya, tetapi tidak boleh meminta.
  {
    const doubles = makeDoubles({ accounts: [] });
    const sekdiv = session('SEKRETARIS_DIVISI', {
      commissariatId: UUID.kom,
      periodId: UUID.period,
      divisionId: UUID.division,
    });
    await withDoubles(doubles, async () => {
      const list = await listOwnResetTargets(sekdiv);
      assert.equal(list.canRequest, false);
      assert.match(String(list.blockedReason), /Hanya Sekretaris umum/);
    });
  }

  // Tanpa penugasan, daftar ditolak — bukan dikembalikan kosong.
  {
    const doubles = makeDoubles({});
    await withDoubles(doubles, async () => {
      await assert.rejects(() => listOwnResetTargets(admin), /Tidak ada penugasan/);
    });
  }

  /* ---------------------------- antrean Admin ---------------------------- */

  {
    const doubles = makeDoubles({
      requests: [
        makeRequestRow({ id: 'req-1', status: 'PENDING' }),
        makeRequestRow({
          id: 'req-2',
          status: 'APPROVED',
          activeRequestKey: null,
          submittedAt: new Date('2026-12-01T00:00:00.000Z'),
        }),
        // Pengajuan akun baru T05 TIDAK boleh muncul di antrean reset.
        makeRequestRow({
          id: 'req-t05',
          kind: 'NEW_ACCOUNT',
          targetAccountId: null,
          status: 'PENDING',
          activeRequestKey: computeActiveRequestKey({
            kind: 'NEW_ACCOUNT',
            commissariatId: UUID.kom,
            periodId: UUID.period,
            divisionId: UUID.division,
            requestedRole: 'SEKRETARIS_DIVISI',
          }),
        }),
      ],
    });
    await withDoubles(doubles, async () => {
      const queue = await listCredentialResetQueue({ status: 'PENDING' });
      assert.equal(queue.items.length, 1, 'hanya kind CREDENTIAL_RESET yang masuk antrean');
      assert.equal(queue.items[0].kind, 'CREDENTIAL_RESET');
      assert.equal(queue.items[0].accountRecreated, false);
      assert.equal(queue.items[0].scope.commissariat.name, 'ITS Surabaya');
      assert.equal(queue.items[0].targetDivision?.name, 'Media Komunikasi');
      assert.equal(queue.items[0].requester?.name, 'Sekretaris Umum ITS');
      assert.equal(queue.counts.pending, 1, 'counts hanya menghitung kind yang sama');
      assert.equal(queue.counts.approved, 1);
      assert.equal(queue.filters.status, 'PENDING');
    });
  }

  // Status filter tak dikenal ditolak tegas, bukan diabaikan.
  {
    const doubles = makeDoubles({});
    await withDoubles(doubles, async () => {
      await assert.rejects(
        () => listCredentialResetQueue({ status: 'SELESAI' }),
        (error: unknown) => {
          const apiError = error as { fields?: Record<string, string[]> };
          assert.deepEqual(apiError.fields?.status, ['INVALID_STATUS']);
          return true;
        },
      );
    });
  }

  /* ---------------------- inventaris penutupan (T02) --------------------- */

  {
    const doubles = makeDoubles({
      requests: [
        makeRequestRow({ id: 'req-1', status: 'PENDING' }),
        makeRequestRow({ id: 'req-2', status: 'PENDING', submittedAt: new Date('2027-01-03T00:00:00.000Z') }),
        makeRequestRow({ id: 'req-3', status: 'APPROVED', activeRequestKey: null }),
        // Penguin akun baru T05: bukan milik provider ini.
        makeRequestRow({
          id: 'req-t05',
          kind: 'NEW_ACCOUNT',
          targetAccountId: null,
          status: 'PENDING',
        }),
      ],
    });
    const items = await credentialResetClosureInventory(doubles.tx as never, UUID.period);
    assert.equal(items.length, 1);
    const item = items[0];
    assert.equal(item.key, CREDENTIAL_RESET_INVENTORY_KEY);
    assert.equal(
      item.key,
      'credential-resets',
      'kunci sendiri: registri T02 menolak kunci ganda milik T05',
    );
    assert.notEqual(item.key, 'account-requests');
    assert.equal(item.kind, CREDENTIAL_RESET_WORK_KIND);
    assert.equal(item.count, 2, 'hanya permintaan reset yang belum diputuskan');
    // INVARIANT T02: item ber-`kind` dengan count > 0 harus mengembalikan tepat
    // `count` records, supaya tidak ada penghalang yang tak dapat dialamatkan.
    assert.equal(item.records?.length, item.count);
    for (const record of item.records ?? []) {
      assert.ok(record.id, 'setiap record harus punya id');
      assert.equal(record.status, 'PENDING');
      assert.match(record.label, /Reset kredensial/);
    }
  }

  // Semua sudah diputuskan: tidak ada penghalang.
  {
    const doubles = makeDoubles({
      requests: [
        makeRequestRow({ id: 'req-a', status: 'APPROVED', activeRequestKey: null }),
        makeRequestRow({ id: 'req-b', status: 'REJECTED', activeRequestKey: null }),
      ],
    });
    const items = await credentialResetClosureInventory(doubles.tx as never, UUID.period);
    assert.equal(items[0].count, 0);
    assert.equal(items[0].records?.length, 0);
  }

  /* ------------------------- resolver pembatalan ------------------------- */

  {
    const doubles = makeDoubles({
      requests: [
        makeRequestRow({ id: 'req-1', status: 'PENDING' }),
        makeRequestRow({ id: 'req-2', status: 'APPROVED', activeRequestKey: null }),
        // Penguin akun baru T05: resolver ini TIDAK boleh menyentuhnya.
        makeRequestRow({
          id: 'req-t05',
          kind: 'NEW_ACCOUNT',
          targetAccountId: null,
          status: 'PENDING',
          activeRequestKey: computeActiveRequestKey({
            kind: 'NEW_ACCOUNT',
            commissariatId: UUID.kom,
            periodId: UUID.period,
            divisionId: UUID.division,
            requestedRole: 'SEKRETARIS_DIVISI',
          }),
        }),
      ],
    });

    const cancelled = await resolveCredentialResetWork({
      db: doubles.tx as never,
      periodId: UUID.period,
      id: 'req-1',
      reason: 'Akun akan dinonaktifkan tahun ini.',
      accountId: UUID.adminAccount,
    });
    assert.equal(cancelled.changed, 1, 'permintaan menunggu harus dapat dibatalkan');
    assert.equal(cancelled.nextStatus, 'CANCELLED');
    const row = doubles.state.requests.find((item) => item.id === 'req-1');
    assert.equal(row?.status, 'CANCELLED');
    assert.equal(row?.cancellationReason, 'Akun akan dinonaktifkan tahun ini.');
    assert.equal(row?.activeRequestKey, null, 'klaim menunggu harus dilepas');

    // Keputusan yang sudah diambil tidak pernah ditulis ulang sebagai CANCELLED.
    const refused = await resolveCredentialResetWork({
      db: doubles.tx as never,
      periodId: UUID.period,
      id: 'req-2',
      reason: 'coba ubah keputusan',
      accountId: UUID.adminAccount,
    });
    assert.equal(refused.changed, 0, 'keputusan yang sudah diambil tidak boleh dibatalkan');
    assert.equal(doubles.state.requests.find((item) => item.id === 'req-2')?.status, 'APPROVED');

    // Penguin akun baru T05 tidak tersentuh resolver ini.
    const wrongKind = await resolveCredentialResetWork({
      db: doubles.tx as never,
      periodId: UUID.period,
      id: 'req-t05',
      reason: 'bukan milik saya',
      accountId: UUID.adminAccount,
    });
    assert.equal(wrongKind.changed, 0, 'resolver reset tidak boleh membatalkan pengajuan akun baru');
    assert.equal(doubles.state.requests.find((item) => item.id === 'req-t05')?.status, 'PENDING');
  }

  // Kind resolver terdaftar, hanya menerima PENDING, dan bukan duplikat T05.
  {
    registerCredentialResetHooks();
    assert.equal(isPeriodWorkKind(CREDENTIAL_RESET_WORK_KIND), true);
    assert.deepEqual([...periodWorkResolvableStatuses(CREDENTIAL_RESET_WORK_KIND)], ['PENDING']);
    assert.notEqual(
      CREDENTIAL_RESET_WORK_KIND,
      'accountRequest',
      'kind resolver harus berbeda dari milik T05',
    );
  }

  /* ------------------------------- keputusan ----------------------------- */

  // Penolakan menulis satu keputusan dengan alasan dan melepas klaim menunggu.
  {
    const doubles = makeDoubles({
      requests: [makeRequestRow({ id: UUID.request, status: 'PENDING' })],
    });
    const { decideCredentialReset } = await import('../services/credential-reset.service');
    await withDoubles(doubles, async () => {
      const result = await decideCredentialReset(admin, UUID.request, {
        decision: 'REJECT',
        reason: '  Akun akan dinonaktifkan karena pengurus berhenti.  ',
      });
      assert.equal(result.replayed, false, 'penolakan yang baru diputuskan BUKAN pemutaran ulang');
      assert.equal(result.reset, null, 'penolakan tidak pernah menerbitkan kredensial');
      assert.equal(doubles.state.requestLocks, 1, 'keputusan harus mengunci baris permintaan');
      const row = doubles.state.requests[0];
      assert.equal(row.status, 'REJECTED');
      assert.equal(row.rejectionReason, 'Akun akan dinonaktifkan karena pengurus berhenti.');
      assert.equal(row.activeRequestKey, null);
      // Tidak ada password, user, atau kredensial yang dibuat oleh penolakan.
      assert.equal(doubles.state.passwordUpdates.length, 0);
      assert.equal(doubles.state.sessionRevocations, 0);
      const audit = doubles.state.audits.find((entry) => entry.action === 'CREDENTIAL_RESET_REJECTED');
      assert.ok(audit, 'penolakan harus diaudit');
      assert.equal((audit?.metadata as Record<string, unknown>).credentialIssued, false);
    });
  }

  // Alasan kosong ditolak 400 sebelum keputusan apa pun ditulis.
  {
    const doubles = makeDoubles({
      requests: [makeRequestRow({ id: UUID.request, status: 'PENDING' })],
    });
    const { decideCredentialReset } = await import('../services/credential-reset.service');
    await withDoubles(doubles, async () => {
      await assert.rejects(
        () => decideCredentialReset(admin, UUID.request, { decision: 'REJECT', reason: '   ' }),
        (error: unknown) => {
          const apiError = error as { code?: string; status?: number; fields?: Record<string, string[]> };
          assert.equal(apiError.status, 400);
          assert.equal(apiError.code, 'VALIDATION_ERROR');
          assert.deepEqual(apiError.fields?.status, ['REASON_REQUIRED']);
          return true;
        },
      );
      assert.equal(doubles.state.updates.length, 0, 'tidak ada keputusan tanpa alasan');
    });
  }

  /*
   * Persetujuan pada periode TERTUTUP ditolak 403 dan permintaan tetap PENDING,
   * sehingga masih terlihat di inventaris penutupan dan masih dapat ditolak.
   */
  {
    const doubles = makeDoubles({
      lifecycleStatus: 'CLOSED',
      requests: [makeRequestRow({ id: UUID.request, status: 'PENDING' })],
    });
    const { decideCredentialReset } = await import('../services/credential-reset.service');
    await withDoubles(doubles, async () => {
      await assert.rejects(
        () => decideCredentialReset(admin, UUID.request, { decision: 'APPROVE' }),
        (error: unknown) => {
          const apiError = error as { code?: string; status?: number; fields?: Record<string, string[]> };
          assert.equal(apiError.status, 403);
          assert.equal(apiError.code, 'FORBIDDEN');
          assert.deepEqual(apiError.fields?.status, ['PERIOD_CLOSED_RESET']);
          return true;
        },
      );
      assert.equal(doubles.state.passwordUpdates.length, 0, 'tidak boleh ada kredensial baru');
      assert.equal(doubles.state.requests[0].status, 'PENDING');
      assert.equal(
        doubles.state.requests[0].activeRequestKey,
        expectedActiveRequestKey,
        'klaim tetap terpasang supaya tetap terlihat',
      );
    });
  }

  // Akun target nonaktif: reset ditolak 409, akun TIDAK diaktifkan.
  {
    const doubles = makeDoubles({
      targetStatus: 'DISABLED',
      requests: [makeRequestRow({ id: UUID.request, status: 'PENDING' })],
    });
    const { decideCredentialReset } = await import('../services/credential-reset.service');
    await withDoubles(doubles, async () => {
      await assert.rejects(
        () => decideCredentialReset(admin, UUID.request, { decision: 'APPROVE' }),
        (error: unknown) => {
          const apiError = error as { status?: number; fields?: Record<string, string[]> };
          assert.equal(apiError.status, 409);
          assert.deepEqual(apiError.fields?.status, ['TARGET_DISABLED']);
          return true;
        },
      );
      assert.equal(doubles.state.passwordUpdates.length, 0);
      assert.equal(doubles.state.updates.length, 0, 'status akun tidak boleh diubah oleh reset');
    });
  }

  // Pengaju nonaktif: kredensial tidak dapat diserahkan, jadi persetujuan ditolak.
  {
    const doubles = makeDoubles({
      requesterStatus: 'DISABLED',
      requests: [makeRequestRow({ id: UUID.request, status: 'PENDING' })],
    });
    const { decideCredentialReset } = await import('../services/credential-reset.service');
    await withDoubles(doubles, async () => {
      await assert.rejects(
        () => decideCredentialReset(admin, UUID.request, { decision: 'APPROVE' }),
        (error: unknown) => {
          const apiError = error as { status?: number; fields?: Record<string, string[]> };
          assert.equal(apiError.status, 403);
          assert.deepEqual(apiError.fields?.status, ['REQUESTER_INVALID']);
          return true;
        },
      );
      assert.equal(doubles.state.passwordUpdates.length, 0);
    });
  }

  // Penugasan pengaju berpindah periode: persetujuan ditolak berdasarkan data baru.
  {
    const doubles = makeDoubles({
      requesterPeriodId: UUID.otherPeriod,
      requests: [makeRequestRow({ id: UUID.request, status: 'PENDING' })],
    });
    const { decideCredentialReset } = await import('../services/credential-reset.service');
    await withDoubles(doubles, async () => {
      await assert.rejects(
        () => decideCredentialReset(admin, UUID.request, { decision: 'APPROVE' }),
        (error: unknown) => {
          const apiError = error as { status?: number; fields?: Record<string, string[]> };
          assert.equal(apiError.status, 403);
          assert.deepEqual(apiError.fields?.status, ['REQUESTER_INVALID']);
          return true;
        },
      );
    });
  }

  // Penugasan akun target berpindah scope: reset tidak dijalankan.
  {
    const doubles = makeDoubles({
      targetAssignment: { commissariatId: UUID.otherKom, periodId: UUID.period, divisionId: UUID.division },
      requests: [makeRequestRow({ id: UUID.request, status: 'PENDING' })],
    });
    const { decideCredentialReset } = await import('../services/credential-reset.service');
    await withDoubles(doubles, async () => {
      await assert.rejects(
        () => decideCredentialReset(admin, UUID.request, { decision: 'APPROVE' }),
        (error: unknown) => {
          const apiError = error as { status?: number; fields?: Record<string, string[]> };
          assert.equal(apiError.status, 409);
          assert.deepEqual(apiError.fields?.status, ['TARGET_OUTSIDE_SCOPE_CHANGED']);
          return true;
        },
      );
    });
  }

  // Keputusan yang sudah diambil: pemutaran ulang, atau 409 — tidak pernah kedua.
  {
    const doubles = makeDoubles({
      requests: [makeRequestRow({ id: UUID.request, status: 'APPROVED', activeRequestKey: null })],
    });
    const { decideCredentialReset } = await import('../services/credential-reset.service');
    await withDoubles(doubles, async () => {
      const replay = await decideCredentialReset(admin, UUID.request, { decision: 'APPROVE' });
      assert.equal(replay.replayed, true);
      assert.equal(replay.reset, null, 'pemutaran ulang tidak menerbitkan kredensial kedua');
      assert.equal(doubles.state.passwordUpdates.length, 0);
    });
  }
  {
    const doubles = makeDoubles({
      requests: [makeRequestRow({ id: UUID.request, status: 'REJECTED', activeRequestKey: null })],
    });
    const { decideCredentialReset } = await import('../services/credential-reset.service');
    await withDoubles(doubles, async () => {
      await assert.rejects(
        () => decideCredentialReset(admin, UUID.request, { decision: 'APPROVE' }),
        (error: unknown) => {
          const apiError = error as { status?: number; fields?: Record<string, string[]> };
          assert.equal(apiError.status, 409);
          assert.deepEqual(apiError.fields?.status, ['ALREADY_DECIDED']);
          return true;
        },
      );
      assert.equal(doubles.state.passwordUpdates.length, 0);
    });
  }

  /*
   * Jalur reset tidak boleh memutuskan pengajuan akun BARU: tablenya sama, dan
   * salah antrean akan menghasilkan keputusan yang salah arti.
   */
  {
    const doubles = makeDoubles({
      requests: [
        makeRequestRow({
          id: UUID.request,
          kind: 'NEW_ACCOUNT',
          targetAccountId: null,
          status: 'PENDING',
        }),
      ],
    });
    const { decideCredentialReset } = await import('../services/credential-reset.service');
    await withDoubles(doubles, async () => {
      await assert.rejects(
        () => decideCredentialReset(admin, UUID.request, { decision: 'APPROVE' }),
        (error: unknown) => {
          const apiError = error as { status?: number; fields?: Record<string, string[]> };
          assert.equal(apiError.status, 409);
          assert.deepEqual(apiError.fields?.kind, ['WRONG_REQUEST_KIND']);
          return true;
        },
      );
      assert.equal(doubles.state.updates.length, 0);
      assert.equal(doubles.state.passwordUpdates.length, 0);
    });
  }

  // Permintaan yang tidak ada dilaporkan NOT_FOUND, bukan dibuat diam-diam.
  {
    const doubles = makeDoubles({ requests: [] });
    const { decideCredentialReset } = await import('../services/credential-reset.service');
    await withDoubles(doubles, async () => {
      await assert.rejects(
        () => decideCredentialReset(admin, UUID.request, { decision: 'APPROVE' }),
        (error: unknown) => {
          const apiError = error as { code?: string; status?: number };
          assert.equal(apiError.status, 404);
          assert.equal(apiError.code, 'NOT_FOUND');
          return true;
        },
      );
    });
  }
};

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
