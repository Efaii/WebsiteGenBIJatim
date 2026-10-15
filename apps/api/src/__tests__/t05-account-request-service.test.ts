import assert from 'node:assert/strict';
import { prisma } from '../lib/prisma';
import { computeActiveRequestKey } from '../domain/account-request';
import { hashOperationKey } from '../services/credential-delivery.service';
import {
  ACCOUNT_REQUEST_INVENTORY_KEY,
  ACCOUNT_REQUEST_WORK_KIND,
  accountRequestClosureInventory,
  accountRequestReadinessFacts,
  decideAccountRequest,
  listOwnAccountRequests,
  registerAccountRequestHooks,
  resolveAccountRequestWork,
  submitDivisionAccountRequest,
} from '../services/account-request.service';
import {
  isPeriodWorkKind,
  periodWorkResolvableStatuses,
} from '../services/period-lifecycle.service';
import { readAccountsReadiness } from '../services/division-master.service';

/*
 * Perilaku pengajuan akun pada seam layanan (T05 / issue #119), dengan pengganti
 * persistensi terisolasi. TIDAK ada database, berkas, kunci enkripsi, atau
 * jaringan nyata yang disentuh.
 *
 * Berkas ini sengaja hanya mengklaim apa yang dapat dibuktikan tanpa MySQL:
 * aturan peran/scope pada jalur pengajuan dan daftar, bentuk inventaris
 * penutupan (termasuk invariant count = records.length milik T02), bentuk
 * kesiapan Divisi untuk T03, kontrak resolver pembatalan, dan SELURUH jalur
 * penolakan keputusan (alasan wajib, periode tertutup, pengaju tidak berwenang,
 * sudah diputuskan, scope sudah berakun).
 *
 * KESENGAJAAN: jalur SUKSES persetujuan (yang benar-benar memanggil
 * `provisionSecretaryAccountTx` T04) TIDAK diuji di sini. Ia memerlukan bcrypt,
 * kunci AES-256-GCM, dan transaksi MySQL nyata; mengarang double untuk langkah
 * itu akan menguji tiruan saya sendiri, bukan perilaku T04. Bukti untuk
 * "persetujuan menghasilkan tepat satu akun + satu kredensial" karena itu ada
 * pada suite integrasi ber-guard (`t05-account-request.integration.test.ts`),
 * bukan diklaim di sini.
 *
 * Efektivitas index unik, row lock `FOR UPDATE` nyata, dan dua permintaan
 * bersamaan juga milik verifikasi integrasi terpisah.
 */

const UUID = {
  kom: '11111111-1111-4111-8111-111111111111',
  otherKom: '22222222-2222-4222-8222-222222222222',
  period: '33333333-3333-4333-8333-333333333333',
  otherPeriod: '44444444-4444-4444-8444-444444444444',
  division: '55555555-5555-4555-8555-555555555555',
  division2: '66666666-6666-4666-8666-666666666666',
  request: '77777777-7777-4777-8777-777777777777',
  account: '88888888-8888-4888-8888-888888888888',
};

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
  resultingAccountId: string | null;
  submittedAt: Date;
  createdAt: Date;
  updatedAt: Date;
};

/*
 * Kunci penengah dihitung dengan fungsi domain yang SAMA dengan produksi, bukan
 * ditulis tangan. Nilai literal seperti `'AR:NEW_ACCOUNT:key'` tidak pernah
 * cocok dengan kunci yang dihitung layanan, sehingga uji "satu pengajuan
 * menunggu per scope" akan lulus secara palsu (tidak ada baris yang ditemukan)
 * alih-alih membuktikan konfliknya.
 */
const expectedActiveRequestKey = computeActiveRequestKey({
  kind: 'NEW_ACCOUNT',
  commissariatId: UUID.kom,
  periodId: UUID.period,
  divisionId: UUID.division,
  requestedRole: 'SEKRETARIS_DIVISI',
});

const makeRequestRow = (overrides: Partial<RequestRow> = {}): RequestRow => ({
  id: UUID.request,
  kind: 'NEW_ACCOUNT',
  status: 'PENDING',
  requesterAccountId: 'account-sekum',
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
  resultingAccountId: null,
  submittedAt: new Date('2027-01-01T00:00:00.000Z'),
  createdAt: new Date('2027-01-01T00:00:00.000Z'),
  updatedAt: new Date('2027-01-01T00:00:00.000Z'),
  ...overrides,
});

/** Baris siap-pakai untuk `select` yang dipakai layanan (relasi sudah di-join). */
const joined = (row: RequestRow, overrides: Record<string, unknown> = {}) => ({
  ...row,
  commissariat: { id: UUID.kom, name: 'ITS Surabaya', slug: 'its' },
  period: {
    id: UUID.period,
    label: '2027/2028',
    lifecycleStatus: 'OPEN',
    closedAt: null,
  },
  division: { id: row.divisionId, name: 'Media Komunikasi' },
  requester: { id: row.requesterAccountId, user: { username: 'sekum-its', name: 'Sekretaris Umum ITS' } },
  reviewer: null,
  resultingAccount: null,
  ...overrides,
});

type Doubles = ReturnType<typeof makeDoubles>;

const makeDoubles = (options: {
  lifecycleStatus?: 'OPEN' | 'CLOSED';
  requests?: RequestRow[];
  divisions?: Array<{ id: string; name: string }>;
  existingUsername?: string | null;
  activeScopeHolder?: { cmsAccountId: string } | null;
  requesterActive?: boolean;
  requesterAssignedToRequest?: boolean;
} = {}) => {
  const state = {
    requests: [...(options.requests ?? [])],
    locks: 0,
    requestLocks: 0,
    transactions: 0,
    audits: [] as Array<Record<string, unknown>>,
    creates: [] as Array<Record<string, unknown>>,
    updates: [] as Array<Record<string, unknown>>,
    updateMany: [] as Array<Record<string, unknown>>,
  };

  const divisions =
    options.divisions ??
    [
      { id: UUID.division, name: 'Media Komunikasi' },
      { id: UUID.division2, name: 'Pendidikan' },
    ];

  const matches = (row: RequestRow, where: Record<string, unknown>): boolean => {
    for (const [key, value] of Object.entries(where)) {
      if (key === 'status' && typeof value === 'object' && value !== null && 'in' in value) {
        if (!(value as { in: string[] }).in.includes(row.status)) return false;
        continue;
      }
      if (key === 'kind' && typeof value === 'object' && value !== null && 'in' in value) {
        if (!(value as { in: string[] }).in.includes(row.kind)) return false;
        continue;
      }
      if ((row as unknown as Record<string, unknown>)[key] !== value) return false;
    }
    return true;
  };

  const tx = {
    /*
     * Dua pemanggil memakai `$queryRaw` dengan SQL berbeda: guard T02 mengambil
     * baris Periode (`SELECT * FROM Period … FOR UPDATE`) dan kunci keputusan
     * mengambil baris pengajuan. Double ini membedakannya dari teks SQL-nya,
     * sehingga jalur bahagia tidak ikut tertolak sebagai "periode tidak OPEN".
     */
    $queryRaw: async (strings: unknown, ...values: unknown[]) => {
      const sql = Array.isArray(strings) ? strings.join('?') : String(strings);
      if (/FROM\s+Period/i.test(sql)) {
        state.locks++;
        return [
          {
            id: UUID.period,
            label: '2027/2028',
            commissariatId: UUID.kom,
            lifecycleStatus: options.lifecycleStatus ?? 'OPEN',
            closedAt: null,
          },
        ];
      }
      state.requestLocks++;
      void values;
      const found = state.requests.find((item) => item.id === values[0]);
      return found ? [{ id: found.id }] : [];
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
        if (where.id !== 'account-sekum') return null;
        return {
          id: 'account-sekum',
          status: options.requesterActive === false ? 'DISABLED' : 'ACTIVE',
          assignments:
            options.requesterAssignedToRequest === false
              ? [{ commissariatId: UUID.kom, periodId: UUID.otherPeriod }]
              : [{ commissariatId: UUID.kom, periodId: UUID.period }],
        };
      },
    },
    cmsAssignment: {
      findMany: async () => [],
      findFirst: async () =>
        options.activeScopeHolder === undefined ? null : options.activeScopeHolder,
    },
    user: {
      findUnique: async ({ where }: { where: { username: string } }) =>
        options.existingUsername && where.username === options.existingUsername
          ? { id: 'user-taken' }
          : null,
    },
    credentialDelivery: {
      findMany: async () => [],
    },
    auditEvent: {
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
        state.updates.push({ where, data });
        const row = state.requests.find((item) => item.id === where.id);
        if (!row) throw new Error('missing row');
        Object.assign(row, data);
        return { id: row.id };
      },
      updateMany: async ({ where, data }: { where: Record<string, unknown>; data: Record<string, unknown> }) => {
        state.updateMany.push({ where, data });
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
  options: { username?: string; name?: string } = {},
) =>
  ({
    id: 'session-1',
    cmsAccountId: 'account-sekum',
    cmsAccount: {
      id: 'account-sekum',
      role,
      user: { username: options.username ?? 'sekum-its', name: options.name ?? 'Sekretaris Umum ITS' },
      assignments: assignment
        ? [{ ...assignment, divisionId: assignment.divisionId ?? null }]
        : [],
    },
  }) as never;

/** Jalankan operasi dengan klien Prisma diganti; selalu dipulihkan. */
const withDoubles = async <T>(doubles: Doubles, operation: () => Promise<T>): Promise<T> => {
  /*
   * Delegasi yang dipakai layanan ini harus diganti SELURUHNYA. `rehydrate`
   * memanggil `latestDeliveryStatusByTarget`, yang membaca
   * `credentialDelivery.findMany` langsung dari `prisma`; kalau hanya
   * `accountRequest` yang diganti, uji unit akan menembus database operasional
   * dan gagal dengan galat driver MySQL — bukan karena logika yang salah.
   */
  const original = {
    transaction: prisma.$transaction,
    periodFindUnique: prisma.period.findUnique,
    divisionFindFirst: prisma.division.findFirst,
    divisionFindMany: prisma.division.findMany,
    commissariatFindUnique: prisma.commissariat.findUnique,
    cmsAssignmentFindMany: prisma.cmsAssignment.findMany,
    credentialDeliveryFindMany: prisma.credentialDelivery.findMany,
    accountRequest: (prisma as unknown as { accountRequest?: unknown }).accountRequest,
  };
  (prisma as unknown as { $transaction: unknown }).$transaction = doubles.client.$transaction;
  (prisma.period as unknown as { findUnique: unknown }).findUnique = doubles.client.period.findUnique;
  (prisma.division as unknown as { findFirst: unknown }).findFirst = doubles.client.division.findFirst;
  (prisma.division as unknown as { findMany: unknown }).findMany = doubles.client.division.findMany;
  (prisma.commissariat as unknown as { findUnique: unknown }).findUnique =
    doubles.client.commissariat.findUnique;
  (prisma.cmsAssignment as unknown as { findMany: unknown }).findMany =
    doubles.client.cmsAssignment.findMany;
  (prisma.credentialDelivery as unknown as { findMany: unknown }).findMany =
    doubles.client.credentialDelivery.findMany;
  (prisma as unknown as { accountRequest: unknown }).accountRequest = doubles.client.accountRequest;
  try {
    return await operation();
  } finally {
    (prisma as unknown as { $transaction: unknown }).$transaction = original.transaction;
    (prisma.period as unknown as { findUnique: unknown }).findUnique = original.periodFindUnique;
    (prisma.division as unknown as { findFirst: unknown }).findFirst = original.divisionFindFirst;
    (prisma.division as unknown as { findMany: unknown }).findMany = original.divisionFindMany;
    (prisma.commissariat as unknown as { findUnique: unknown }).findUnique =
      original.commissariatFindUnique;
    (prisma.cmsAssignment as unknown as { findMany: unknown }).findMany = original.cmsAssignmentFindMany;
    (prisma.credentialDelivery as unknown as { findMany: unknown }).findMany =
      original.credentialDeliveryFindMany;
    (prisma as unknown as { accountRequest: unknown }).accountRequest = original.accountRequest;
  }
};

const main = async () => {
  const sekum = session('SEKRETARIS_UMUM', {
    commissariatId: UUID.kom,
    periodId: UUID.period,
  });
  const admin = session('ADMIN_GLOBAL', undefined, { username: 'admin-global', name: 'Admin Global' });

  /* ---------------------------- pengajuan ------------------------------- */

  {
    const doubles = makeDoubles({});
    await withDoubles(doubles, async () => {
      const result = await submitDivisionAccountRequest(sekum, {
        divisionId: UUID.division,
        operationKey: 'op-1',
      });
      assert.equal(result.replayed, false);
      assert.equal(result.request.status, 'PENDING');
      assert.equal(result.request.scope.division.id, UUID.division);

      // Periode dikunci di transaksi yang sama dengan pembuatan pengajuan.
      assert.equal(doubles.state.locks, 1, 'pengajuan harus mengambil row lock Periode');
      assert.equal(doubles.state.transactions, 1);

      // Klaim "satu pengajuan menunggu" dan kunci idempotensi ditulis eksplisit.
      const created = doubles.state.creates[0];
      assert.match(String(created.activeRequestKey), /^AR:NEW_ACCOUNT:/);
      assert.ok(created.requestKey, 'kunci idempotensi harus disimpan sebagai hash');
      assert.ok(
        !String(created.requestKey).includes('op-1'),
        'kunci operasi mentah tidak boleh disimpan',
      );
      // Pengajuan selalu SEKRETARIS_DIVISI lewat jalur ini.
      assert.equal(created.requestedRole, 'SEKRETARIS_DIVISI');
      // Fakta kredensial tidak pernah ditulis ke baris pengajuan.
      assert.ok(!('resultingAccountId' in created) || created.resultingAccountId === undefined);

      // Audit memuat hash, bukan kunci mentah.
      const audit = doubles.state.audits.find((row) => row.action === 'ACCOUNT_REQUEST_SUBMITTED');
      assert.ok(audit, 'pengajuan harus diaudit');
      assert.equal((audit?.metadata as Record<string, unknown>).kind, 'NEW_ACCOUNT');
      assert.ok(!JSON.stringify(audit).includes('op-1'), 'audit tidak boleh memuat kunci operasi');
    });
  }

  // Pengajuan ulang dengan kunci operasi yang sama memutar pengajuan yang ada.
  {
    const doubles = makeDoubles({
      requests: [makeRequestRow({ requestKey: hashOperationKey('op-1') })],
    });
    await withDoubles(doubles, async () => {
      const result = await submitDivisionAccountRequest(sekum, {
        divisionId: UUID.division,
        operationKey: 'op-1',
      });
      assert.equal(result.replayed, true, 'kunci operasi yang sama harus memutar hasil');
      assert.equal(doubles.state.creates.length, 0, 'tidak boleh ada pengajuan kedua');
    });
  }

  // Pengajuan kedua untuk Divisi yang sama saat masih menunggu ditolak 409.
  {
    const doubles = makeDoubles({
      requests: [makeRequestRow({ requestKey: hashOperationKey('kunci-lain') })],
    });
    await withDoubles(doubles, async () => {
      await assert.rejects(
        () => submitDivisionAccountRequest(sekum, { divisionId: UUID.division, operationKey: 'op-1' }),
        (error: unknown) => {
          const apiError = error as { code?: string; status?: number; fields?: Record<string, string[]> };
          assert.equal(apiError.code, 'CONFLICT');
          assert.equal(apiError.status, 409);
          assert.deepEqual(apiError.fields?.divisionId, ['REQUEST_ALREADY_PENDING']);
          return true;
        },
      );
      assert.equal(doubles.state.creates.length, 0, 'pengajuan ganda tidak boleh dibuat');
    });
  }

  // Divisi di luar scope penugasan ditolak sebelum lock diambil.
  {
    const doubles = makeDoubles({ divisions: [] });
    await withDoubles(doubles, async () => {
      await assert.rejects(
        () => submitDivisionAccountRequest(sekum, { divisionId: UUID.division, operationKey: 'op-1' }),
        (error: unknown) => {
          const apiError = error as { code?: string; fields?: Record<string, string[]> };
          assert.equal(apiError.code, 'VALIDATION_ERROR');
          assert.deepEqual(apiError.fields?.divisionId, ['INVALID_DIVISION']);
          return true;
        },
      );
      assert.equal(doubles.state.creates.length, 0);
    });
  }

  // Periode ditutup: pengajuan baru ditolak dengan pesan yang menyebut jalannya.
  {
    const doubles = makeDoubles({ lifecycleStatus: 'CLOSED' });
    await withDoubles(doubles, async () => {
      await assert.rejects(
        () => submitDivisionAccountRequest(sekum, { divisionId: UUID.division, operationKey: 'op-1' }),
        (error: unknown) => {
          const apiError = error as { code?: string; status?: number };
          // Guard T02 dipakai apa adanya: FORBIDDEN 403.
          assert.equal(apiError.status, 403);
          assert.equal(apiError.code, 'FORBIDDEN');
          return true;
        },
      );
      assert.equal(doubles.state.creates.length, 0, 'periode tertutup tidak boleh membuat pengajuan');
    });
  }

  // Sekretaris divisi tidak dapat mengajukan (bahkan bila URL ditebak).
  {
    const doubles = makeDoubles({});
    const sekdiv = session('SEKRETARIS_DIVISI', {
      commissariatId: UUID.kom,
      periodId: UUID.period,
      divisionId: UUID.division,
    });
    await withDoubles(doubles, async () => {
      await assert.rejects(
        () => submitDivisionAccountRequest(sekdiv, { divisionId: UUID.division, operationKey: 'op-1' }),
        (error: unknown) => {
          const apiError = error as { code?: string; status?: number };
          assert.equal(apiError.status, 403);
          assert.equal(apiError.code, 'FORBIDDEN');
          return true;
        },
      );
      assert.equal(doubles.state.creates.length, 0);
      assert.equal(doubles.state.locks, 0, 'penolakan peran terjadi sebelum lock Periode');
    });
  }

  // Permintaan peran Admin Global ditolak sebagai eskalasi.
  {
    const doubles = makeDoubles({});
    await withDoubles(doubles, async () => {
      await assert.rejects(
        () =>
          submitDivisionAccountRequest(sekum, {
            divisionId: UUID.division,
            requestedRole: 'ADMIN_GLOBAL',
            operationKey: 'op-1',
          }),
        (error: unknown) => {
          const apiError = error as { status?: number; fields?: Record<string, string[]> };
          assert.equal(apiError.status, 403);
          assert.deepEqual(apiError.fields?.requestedRole, ['REQUESTED_ROLE_ESCALATION']);
          return true;
        },
      );
      assert.equal(doubles.state.creates.length, 0);
    });
  }

  // Scope Komisariat/Periode lain ditolak tegas, bukan diabaikan.
  {
    const doubles = makeDoubles({});
    await withDoubles(doubles, async () => {
      await assert.rejects(
        () =>
          submitDivisionAccountRequest(sekum, {
            divisionId: UUID.division,
            commissariatId: UUID.otherKom,
            operationKey: 'op-1',
          }),
        (error: unknown) => {
          const apiError = error as { status?: number; fields?: Record<string, string[]> };
          assert.equal(apiError.status, 403);
          assert.deepEqual(apiError.fields?.scope, ['SCOPE_OUTSIDE_ASSIGNMENT']);
          return true;
        },
      );
      assert.equal(doubles.state.locks, 0);
    });
  }

  /* ------------------------------ daftar -------------------------------- */

  {
    const doubles = makeDoubles({
      requests: [
        makeRequestRow({ id: 'req-pending', divisionId: UUID.division, status: 'PENDING' }),
        makeRequestRow({
          id: 'req-rejected',
          divisionId: UUID.division2,
          status: 'REJECTED',
          rejectionReason: 'Nama akun perlu diperbaiki.',
          activeRequestKey: null,
        }),
      ],
    });
    await withDoubles(doubles, async () => {
      const list = await listOwnAccountRequests(sekum);
      assert.equal(list.rows.length, 2, 'setiap Divisi mendapat satu baris');
      assert.equal(list.canRequest, true);
      assert.equal(list.blockedReason, null);
      assert.equal(list.summary.pending, 1);
      assert.equal(list.summary.rejected, 1);
      assert.equal(list.summary.withoutRequest, 0);

      const media = list.rows.find((row) => row.division.id === UUID.division);
      const pendidikan = list.rows.find((row) => row.division.id === UUID.division2);
      // Pengajuan yang belum diputuskan muncul sebagai `request` aktif.
      assert.equal(media?.request?.status, 'PENDING');
      // Pengajuan yang sudah ditolak TIDAK muncul sebagai aktif, tetapi
      // historinya tetap terbaca lengkap dengan alasannya.
      assert.equal(pendidikan?.request, null);
      assert.equal(pendidikan?.history[0]?.status, 'REJECTED');
      assert.equal(pendidikan?.history[0]?.rejectionReason, 'Nama akun perlu diperbaiki.');
      // Fakta kredensial berdiri sendiri dan tidak dikarang.
      assert.equal(media?.request?.credentialStatus, 'NONE');
      assert.equal(media?.request?.resultingAccount, null);
      assert.equal(media?.request?.disclosable, false);
    });
  }

  // Sekretaris divisi dapat membaca daftarnya sendiri tetapi tidak boleh mengajukan.
  {
    const doubles = makeDoubles({ requests: [] });
    const sekdiv = session('SEKRETARIS_DIVISI', {
      commissariatId: UUID.kom,
      periodId: UUID.period,
      divisionId: UUID.division,
    });
    await withDoubles(doubles, async () => {
      const list = await listOwnAccountRequests(sekdiv);
      assert.equal(list.canRequest, false);
      assert.match(String(list.blockedReason), /Hanya Sekretaris umum/);
    });
  }

  // Tanpa penugasan, daftar ditolak — bukan dikembalikan kosong.
  {
    const doubles = makeDoubles({});
    await withDoubles(doubles, async () => {
      await assert.rejects(() => listOwnAccountRequests(admin), /Tidak ada penugasan/);
    });
  }

  /* --------------------- inventaris penutupan (T02) --------------------- */

  {
    const doubles = makeDoubles({
      requests: [
        makeRequestRow({ id: 'req-1', status: 'PENDING' }),
        makeRequestRow({
          id: 'req-2',
          status: 'PENDING',
          divisionId: UUID.division2,
          submittedAt: new Date('2027-01-03T00:00:00.000Z'),
        }),
        makeRequestRow({ id: 'req-3', status: 'APPROVED', activeRequestKey: null }),
      ],
    });
    const items = await accountRequestClosureInventory(doubles.tx as never, UUID.period);
    assert.equal(items.length, 1);
    // Provider ini memakai SATU pembacaan untuk jumlah DAN rincian, sehingga
    // invariant count = records.length milik T02 dipenuhi secara struktural.
    // (Jumlah item sengaja tidak dikunci: T06 menambahkan item inventarisnya
    // sendiri di bawah kunci `credential-resets`.)
    const item = items[0];    assert.equal(item.key, ACCOUNT_REQUEST_INVENTORY_KEY);
    assert.equal(item.kind, ACCOUNT_REQUEST_WORK_KIND);
    assert.equal(item.count, 2, 'hanya pengajuan belum diputuskan yang dihitung');
    // INVARIANT T02: item ber-`kind` dengan count > 0 harus mengembalikan
    // tepat `count` records, supaya tidak ada penghalang yang tak dapat dialamatkan.
    assert.equal(item.records?.length, item.count);
    for (const record of item.records ?? []) {
      assert.ok(record.id, 'setiap record harus punya id');
      assert.equal(record.status, 'PENDING');
      assert.match(record.label, /Media Komunikasi|Pendidikan/);
    }
  }

  // Pengajuan yang semuanya sudah diputuskan tidak menahan penutupan.
  {
    const doubles = makeDoubles({
      requests: [
        makeRequestRow({ id: 'req-a', status: 'APPROVED', activeRequestKey: null }),
        makeRequestRow({ id: 'req-b', status: 'REJECTED', activeRequestKey: null }),
      ],
    });
    const items = await accountRequestClosureInventory(doubles.tx as never, UUID.period);
    assert.equal(items[0].count, 0);
    assert.equal(items[0].records?.length, 0);
  }

  /* ----------------------- resolver pembatalan -------------------------- */

  {
    const doubles = makeDoubles({
      requests: [
        makeRequestRow({ id: 'req-1', status: 'PENDING' }),
        makeRequestRow({ id: 'req-2', status: 'APPROVED', activeRequestKey: null }),
      ],
    });
    const cancelled = await resolveAccountRequestWork({
      db: doubles.tx as never,
      periodId: UUID.period,
      id: 'req-1',
      reason: 'Divisi tidak jadi diisi tahun ini.',
      accountId: 'account-admin',
    });
    assert.equal(cancelled.changed, 1, 'pengajuan menunggu harus dapat dibatalkan');
    assert.equal(cancelled.nextStatus, 'CANCELLED');
    const row = doubles.state.requests.find((item) => item.id === 'req-1');
    assert.equal(row?.status, 'CANCELLED');
    assert.equal(row?.cancellationReason, 'Divisi tidak jadi diisi tahun ini.');
    assert.equal(row?.activeRequestKey, null, 'klaim menunggu harus dilepas');

    // Keputusan yang sudah diambil tidak pernah ditulis ulang sebagai CANCELLED.
    const refused = await resolveAccountRequestWork({
      db: doubles.tx as never,
      periodId: UUID.period,
      id: 'req-2',
      reason: 'coba ubah keputusan',
      accountId: 'account-admin',
    });
    assert.equal(refused.changed, 0, 'pengajuan yang sudah diputuskan tidak boleh dibatalkan');
    assert.equal(doubles.state.requests.find((item) => item.id === 'req-2')?.status, 'APPROVED');
  }

  // Kind resolver terdaftar dan hanya menerima status PENDING.
  {
    assert.equal(isPeriodWorkKind(ACCOUNT_REQUEST_WORK_KIND), true);
    assert.deepEqual([...periodWorkResolvableStatuses(ACCOUNT_REQUEST_WORK_KIND)], ['PENDING']);
  }

  /* ------------------------------ keputusan ----------------------------- */

  // Penolakan menulis satu keputusan dengan alasan dan melepas klaim menunggu.
  {
    const doubles = makeDoubles({
      requests: [makeRequestRow({ id: UUID.request, status: 'PENDING' })],
    });
    await withDoubles(doubles, async () => {
      const result = await decideAccountRequest(admin, UUID.request, {
        decision: 'REJECT',
        reason: '  Nama Divisi belum final.  ',
      });
      assert.equal(result.replayed, false);
      assert.equal(result.account, null, 'penolakan tidak pernah membuat akun');
      assert.equal(doubles.state.requestLocks, 1, 'keputusan harus mengunci baris pengajuan');
      const row = doubles.state.requests[0];
      assert.equal(row.status, 'REJECTED');
      // Alasan dinormalkan (dipangkas) sebelum disimpan.
      assert.equal(row.rejectionReason, 'Nama Divisi belum final.');
      assert.equal(row.reviewedByAccountId, 'account-sekum');
      assert.ok(row.reviewedAt, 'waktu review harus dicatat');
      assert.equal(row.activeRequestKey, null, 'klaim menunggu harus dilepas');
      // Histori keputusan lama tidak diubah: hanya satu baris, tidak dihapus.
      assert.equal(doubles.state.requests.length, 1);
      const audit = doubles.state.audits.find((entry) => entry.action === 'ACCOUNT_REQUEST_REJECTED');
      assert.ok(audit, 'penolakan harus diaudit');
      assert.equal((audit?.metadata as Record<string, unknown>).historyPreserved, true);
      assert.ok(!('account' in result) || result.account === null);
    });
  }

  // Penolakan tanpa alasan ditolak sebagai galat validasi, bukan konflik.
  {
    const doubles = makeDoubles({
      requests: [makeRequestRow({ id: UUID.request, status: 'PENDING' })],
    });
    await withDoubles(doubles, async () => {
      await assert.rejects(
        () => decideAccountRequest(admin, UUID.request, { decision: 'REJECT', reason: '   ' }),
        (error: unknown) => {
          const apiError = error as { code?: string; status?: number; fields?: Record<string, string[]> };
          assert.equal(apiError.status, 400);
          assert.equal(apiError.code, 'VALIDATION_ERROR');
          assert.deepEqual(apiError.fields?.status, ['REASON_REQUIRED']);
          return true;
        },
      );
      // Tidak ada keputusan yang ditulis dan tidak ada audit keputusan.
      assert.equal(doubles.state.requests[0].status, 'PENDING');
      assert.equal(
        doubles.state.audits.filter((entry) => entry.action === 'ACCOUNT_REQUEST_REJECTED').length,
        0,
      );
    });
  }

  /*
   * Pengajuan pada periode yang sudah ditutup TIDAK dapat disetujui, dan
   * penggulungan transaksi membatalkan seluruh efek samping: status tetap
   * PENDING sehingga masih terlihat oleh inventaris penutupan.
   */
  {
    const doubles = makeDoubles({
      lifecycleStatus: 'CLOSED',
      requests: [makeRequestRow({ id: UUID.request, status: 'PENDING' })],
    });
    await withDoubles(doubles, async () => {
      await assert.rejects(
        () => decideAccountRequest(admin, UUID.request, { decision: 'APPROVE' }),
        (error: unknown) => {
          const apiError = error as { code?: string; status?: number; fields?: Record<string, string[]> };
          assert.equal(apiError.status, 403);
          assert.equal(apiError.code, 'FORBIDDEN');
          assert.deepEqual(apiError.fields?.status, ['PERIOD_CLOSED']);
          return true;
        },
      );
      assert.equal(doubles.state.requests[0].status, 'PENDING', 'pengajuan tidak boleh terdampak');
      assert.equal(doubles.state.requests[0].resultingAccountId, null);
      assert.equal(
        doubles.state.audits.filter((entry) => entry.action === 'ACCOUNT_REQUEST_APPROVED').length,
        0,
      );
    });
  }

  // Penolakan TETAP mungkin pada periode tertutup: pengajuan harus dapat diselesaikan.
  {
    const doubles = makeDoubles({
      lifecycleStatus: 'CLOSED',
      requests: [makeRequestRow({ id: UUID.request, status: 'PENDING' })],
    });
    await withDoubles(doubles, async () => {
      const result = await decideAccountRequest(admin, UUID.request, {
        decision: 'REJECT',
        reason: 'Periode sudah ditutup; ajukan pada periode berikutnya.',
      });
      assert.equal(result.account, null);
      assert.equal(doubles.state.requests[0].status, 'REJECTED');
    });
  }

  // Pengajuan yang sudah diputuskan tidak ditulis ulang (replay / 409).
  {
    const doubles = makeDoubles({
      requests: [
        makeRequestRow({
          id: UUID.request,
          status: 'APPROVED',
          resultingAccountId: UUID.account,
          activeRequestKey: null,
        }),
      ],
    });
    await withDoubles(doubles, async () => {
      const replay = await decideAccountRequest(admin, UUID.request, { decision: 'APPROVE' });
      assert.equal(replay.replayed, true, 'hasil yang sudah tercapai harus diputar, bukan diulang');
      assert.equal(replay.account, null, 'replay tidak boleh melaporkan akun baru');
      assert.equal(doubles.state.updates.length, 0, 'tidak ada keputusan kedua yang ditulis');
    });
  }

  // Keputusan berlawanan dari keputusan terminal = konflik yang dapat dipulihkan.
  {
    const doubles = makeDoubles({
      requests: [makeRequestRow({ id: UUID.request, status: 'REJECTED', activeRequestKey: null })],
    });
    await withDoubles(doubles, async () => {
      await assert.rejects(
        () => decideAccountRequest(admin, UUID.request, { decision: 'APPROVE' }),
        (error: unknown) => {
          const apiError = error as { code?: string; status?: number; fields?: Record<string, string[]> };
          assert.equal(apiError.status, 409);
          assert.equal(apiError.code, 'CONFLICT');
          assert.deepEqual(apiError.fields?.status, ['ALREADY_DECIDED']);
          return true;
        },
      );
      assert.equal(doubles.state.requests[0].status, 'REJECTED', 'keputusan lama tidak diubah');
    });
  }

  // Pengaju yang sudah tidak aktif tidak boleh disetujui (kredensial tak terjangkau).
  {
    const doubles = makeDoubles({
      requesterActive: false,
      requests: [makeRequestRow({ id: UUID.request, status: 'PENDING' })],
    });
    await withDoubles(doubles, async () => {
      await assert.rejects(
        () => decideAccountRequest(admin, UUID.request, { decision: 'APPROVE' }),
        (error: unknown) => {
          const apiError = error as { status?: number; fields?: Record<string, string[]> };
          assert.equal(apiError.status, 403);
          assert.deepEqual(apiError.fields?.status, ['REQUESTER_INVALID']);
          return true;
        },
      );
    });
  }

  // Penugasan pengaju yang berubah juga menolak persetujuan berbasis snapshot lama.
  {
    const doubles = makeDoubles({
      requesterAssignedToRequest: false,
      requests: [makeRequestRow({ id: UUID.request, status: 'PENDING' })],
    });
    await withDoubles(doubles, async () => {
      await assert.rejects(
        () => decideAccountRequest(admin, UUID.request, { decision: 'APPROVE' }),
        (error: unknown) => {
          const apiError = error as { status?: number; fields?: Record<string, string[]> };
          assert.equal(apiError.status, 403);
          assert.deepEqual(apiError.fields?.status, ['REQUESTER_SCOPE_CHANGED']);
          return true;
        },
      );
    });
  }

  // Scope yang sudah punya akun aktif ditolak lebih awal dengan pesan yang jelas.
  {
    const doubles = makeDoubles({
      activeScopeHolder: { cmsAccountId: 'account-lama' },
      requests: [makeRequestRow({ id: UUID.request, status: 'PENDING' })],
    });
    await withDoubles(doubles, async () => {
      await assert.rejects(
        () => decideAccountRequest(admin, UUID.request, { decision: 'APPROVE' }),
        (error: unknown) => {
          const apiError = error as { status?: number; fields?: Record<string, string[]> };
          assert.equal(apiError.status, 409);
          assert.deepEqual(apiError.fields?.divisionId, ['ACCOUNT_ALREADY_ACTIVE']);
          return true;
        },
      );
      // Tidak ada akun kedua yang dibuat: seluruh jalur provisioning dilewati.
      assert.equal(doubles.state.requests[0].status, 'PENDING');
      assert.equal(doubles.state.requests[0].resultingAccountId, null);
    });
  }

  // Pengajuan yang tidak ada dilaporkan NOT_FOUND, bukan dibuat diam-diam.
  {
    const doubles = makeDoubles({ requests: [] });
    await withDoubles(doubles, async () => {
      await assert.rejects(
        () => decideAccountRequest(admin, UUID.request, { decision: 'APPROVE' }),
        (error: unknown) => {
          const apiError = error as { code?: string; status?: number };
          assert.equal(apiError.status, 404);
          assert.equal(apiError.code, 'NOT_FOUND');
          return true;
        },
      );
    });
  }

  /* -------------------- kesiapan Divisi (T03) --------------------------- */

  {
    const doubles = makeDoubles({
      requests: [
        makeRequestRow({ id: 'req-1', status: 'PENDING', divisionId: UUID.division }),
        makeRequestRow({ id: 'req-2', status: 'APPROVED', divisionId: UUID.division2 }),
      ],
    });
    const facts = await accountRequestReadinessFacts(
      doubles.client as never,
      { commissariatId: UUID.kom, periodId: UUID.period },
    );
    // Jumlah dan daftar berasal dari pembacaan yang sama.
    assert.equal(facts.pendingRequests, 1);
    assert.deepEqual(facts.divisionIds, [UUID.division]);
  }

  /*
   * Registrasi hook T03: `pendingRequests` berhenti menjadi `null` setelah
   * provider terpasang. Ini yang mengubah panel kesiapan dari "belum tersedia"
   * menjadi fakta nyata.
   */
  {
    registerAccountRequestHooks();
    const doubles = makeDoubles({
      requests: [makeRequestRow({ id: 'req-1', status: 'PENDING', divisionId: UUID.division })],
    });
    const originalAssignmentFindMany = prisma.cmsAssignment.findMany;
    (prisma.cmsAssignment as unknown as { findMany: unknown }).findMany = async () => [];
    try {
      const readiness = await readAccountsReadiness(
        doubles.tx as never,
        { commissariatId: UUID.kom, periodId: UUID.period },
        [
          { id: UUID.division, name: 'Media Komunikasi' },
          { id: UUID.division2, name: 'Pendidikan' },
        ],
      );
      assert.equal(readiness.unavailable, false);
      assert.equal(readiness.pendingRequests, 1, 'pengajuan menunggu harus terbaca sebagai fakta');
      assert.ok(
        readiness.divisionsWithoutAccount.includes('Media Komunikasi'),
        'Divisi tanpa akun aktif tetap disebutkan',
      );
    } finally {
      (prisma.cmsAssignment as unknown as { findMany: unknown }).findMany = originalAssignmentFindMany;
    }
  }
};

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
