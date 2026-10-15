import assert from 'node:assert/strict';
import { prisma } from '../lib/prisma';
import {
  copyDivisions,
  createDivision,
  deleteDivision,
  getDivisionSetupPayload,
  renameDivision,
} from '../controllers/master.controller';

/*
 * Perilaku API master Divisi ber-scope (tiket #117 / T03), diuji pada seam
 * controller dengan pengganti persistensi terisolasi. TIDAK ada database,
 * berkas, atau jaringan nyata yang disentuh.
 *
 * Berkas ini sengaja mengklaim hanya apa yang dapat dibuktikan tanpa MySQL:
 * aturan peran/scope, pemakaian guard lifecycle (`FOR UPDATE` + status OPEN),
 * bentuk audit, dan bentuk respons error. Bukti runtime untuk unique index
 * `[commissariatId, periodId, nameKey]`, row lock nyata, dan dua permintaan
 * bersamaan tetap milik verifikasi integrasi terpisah dan TIDAK diklaim di sini.
 */

const UUID = {
  kom: '11111111-1111-4111-8111-111111111111',
  otherKom: '22222222-2222-4222-8222-222222222222',
  period: '33333333-3333-4333-8333-333333333333',
  otherPeriod: '44444444-4444-4444-8444-444444444444',
  division: '55555555-5555-4555-8555-555555555555',
  created: '66666666-6666-4666-8666-666666666666',
};

type Row = {
  id: string;
  name: string;
  nameKey: string | null;
  commissariatId: string;
  periodId: string;
};

const makeDoubles = (options: {
  lifecycleStatus?: 'OPEN' | 'CLOSED';
  divisions?: Row[];
  usage?: Partial<Record<'membership' | 'programKerja' | 'cmsAssignment' | 'membershipImportAlias' | 'membershipImportRow' | 'membershipChange', number>>;
  uniqueViolationOnCreate?: boolean;
  sourcePeriodId?: string;
  sourceCommissariatId?: string;
  sourceDivisions?: string[];
}) => {
  const state = {
    divisions: options.divisions ?? [],
    audits: [] as Array<Record<string, unknown>>,
    creates: [] as Array<Record<string, unknown>>,
    updates: [] as Array<Record<string, unknown>>,
    deletes: [] as string[],
    locks: 0,
    transactionCalls: 0,
    uniqueGuardActive: options.uniqueViolationOnCreate ?? false,
  };

  const periodRow = (id: string) =>
    id === UUID.period
      ? {
          id: UUID.period,
          label: '2026/2027',
          commissariatId: UUID.kom,
          lifecycleStatus: options.lifecycleStatus ?? 'OPEN',
        }
      : id === UUID.otherPeriod && options.sourcePeriodId === UUID.otherPeriod
        ? {
            id: UUID.otherPeriod,
            label: '2025/2026',
            commissariatId: options.sourceCommissariatId ?? UUID.kom,
            lifecycleStatus: 'CLOSED',
          }
        : null;

  const countValue = (key: keyof NonNullable<typeof options.usage>) => options.usage?.[key] ?? 0;

  const tx = {
    $queryRaw: async () => {
      state.locks++;
      const row = periodRow(UUID.period);
      return row ? [row] : [];
    },
    period: {
      findUnique: async ({ where }: { where: { id: string } }) => {
        if (where.id === UUID.period) return { id: UUID.period, label: '2026/2027', commissariatId: UUID.kom };
        if (where.id === UUID.otherPeriod)
          return {
            id: UUID.otherPeriod,
            label: '2025/2026',
            commissariatId: options.sourceCommissariatId ?? UUID.kom,
          };
        return null;
      },
      findMany: async () => [],
    },
    division: {
      findMany: async ({ where }: { where: Record<string, unknown> }) =>
        state.divisions.filter(
          (row) =>
            (!where.commissariatId || row.commissariatId === where.commissariatId) &&
            (!where.periodId || row.periodId === where.periodId),
        ),
      findUnique: async ({ where }: { where: { id: string } }) => {
        const row = state.divisions.find((item) => item.id === where.id);
        return row ? { ...row } : null;
      },
      findFirst: async ({ where }: { where: Record<string, unknown> }) => {
        const row = state.divisions.find(
          (item) =>
            Object.entries(where).every(
              ([key, value]) => (item as unknown as Record<string, unknown>)[key] === value,
            ),
        );
        return row ? { ...row } : null;
      },
      count: async () => state.divisions.length,
      create: async ({ data }: { data: Record<string, unknown> }) => {
        state.creates.push(data);
        if (state.uniqueGuardActive) {
          const error = new Error('Unique constraint failed') as Error & { code?: string };
          error.code = 'P2002';
          throw error;
        }
        const row: Row = {
          id: UUID.created,
          name: String(data.name),
          nameKey: (data.nameKey as string | null) ?? null,
          commissariatId: String(data.commissariatId),
          periodId: String(data.periodId),
        };
        state.divisions.push(row);
        return row;
      },
      update: async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        state.updates.push({ where, data });
        const row = state.divisions.find((item) => item.id === where.id);
        if (!row) throw new Error('missing row');
        /*
         * `update` mengembalikan SALINAN, bukan objek yang sama. Kalau objek
         * yang sama dikembalikan dan dimutasi, variabel `current` di service
         * (yang menunjuk baris lama) ikut berubah, sehingga audit "before"
         * mencatat nama BARU — persis regresi yang membuat uji ini gagal.
         */
        const updated = {
          ...row,
          name: String(data.name),
          nameKey: (data.nameKey as string | null) ?? null,
        };
        state.divisions[state.divisions.indexOf(row)] = updated;
        return { ...updated };
      },
      delete: async ({ where }: { where: { id: string } }) => {
        state.deletes.push(where.id);
        return state.divisions.find((row) => row.id === where.id) ?? null;
      },
    },
    membership: { count: async () => countValue('membership') },
    programKerja: { count: async () => countValue('programKerja') },
    cmsAssignment: { count: async () => countValue('cmsAssignment') },
    membershipImportAlias: { count: async () => countValue('membershipImportAlias') },
    membershipImportRow: { count: async () => countValue('membershipImportRow') },
    membershipChange: { count: async () => countValue('membershipChange') },
    auditEvent: {
      create: async ({ data }: { data: Record<string, unknown> }) => {
        state.audits.push(data);
        return data;
      },
    },
  };

  const client = {
    $transaction: async (callback: (db: unknown) => unknown) => {
      state.transactionCalls++;
      return callback(tx);
    },
    period: {
      // Pencarian tujuan copy sudah dibatasi scope, jadi bentuknya findFirst.
      findFirst: async ({ where }: { where: Record<string, unknown> }) => {
        // Tiru Prisma secara keras: `Period` TIDAK punya kolom `periodId`.
        // Menyaring Periode dengan kolom itu membuat kueri nyata ditolak
        // (`Unknown argument periodId`) sehingga permintaan yang sah gagal
        // sebagai 400. Pengganti ini sengaja menolaknya supaya regresi itu
        // tidak bisa lolos lagi seperti sebelumnya.
        if ('periodId' in where)
          throw new Error(
            'Period tidak memiliki kolom periodId: filter berbentuk Divisi tidak boleh dipakai pada kueri Periode',
          );
        const period =
          where.id === UUID.period
            ? { id: UUID.period, label: '2026/2027', commissariatId: UUID.kom }
            : where.id === UUID.otherPeriod
              ? {
                  id: UUID.otherPeriod,
                  label: '2025/2026',
                  commissariatId: options.sourceCommissariatId ?? UUID.kom,
                }
              : null;
        if (!period) return null;
        // Tiru filter scope: penugasan akun menentukan baris mana yang terlihat.
        if (where.commissariatId && where.commissariatId !== period.commissariatId) return null;
        return period;
      },
    },
    division: {
      findFirst: async ({ where }: { where: Record<string, unknown> }) => {
        const row = state.divisions.find((item) => item.id === where.id) ?? null;
        if (!row) return null;
        // Filter scope yang sama seperti di atas.
        if (where.commissariatId && where.commissariatId !== row.commissariatId) return null;
        if (where.periodId && where.periodId !== row.periodId) return null;
        return row;
      },
      findUnique: async ({ where }: { where: { id: string } }) =>
        state.divisions.find((row) => row.id === where.id) ?? null,
    },
  };

  return { state, tx, client };
};

const session = (
  role: 'ADMIN_GLOBAL' | 'SEKRETARIS_UMUM' | 'SEKRETARIS_DIVISI',
  assignment?: { commissariatId: string; periodId: string; divisionId?: string },
) =>
  ({
    cmsAccountId: 'account-1',
    cmsAccount: {
      id: 'account-1',
      role,
      assignments: assignment ? [assignment] : [],
    },
  }) as never;

const response = () =>
  ({
    locals: {},
    json: (value: unknown) => value,
    setHeader: () => undefined,
  }) as never;

/** Jalankan handler dengan pengganti klien Prisma dan pulihkan setelahnya. */
const withDoubles = async <T>(
  doubles: ReturnType<typeof makeDoubles>,
  operation: () => Promise<T>,
): Promise<T> => {
  const original = {
    transaction: prisma.$transaction,
    periodFindFirst: prisma.period.findFirst,
    divisionFindFirst: prisma.division.findFirst,
  };
  (prisma as unknown as { $transaction: unknown }).$transaction = doubles.client.$transaction;
  (prisma.period as unknown as { findFirst: unknown }).findFirst = doubles.client.period.findFirst;
  (prisma.division as unknown as { findFirst: unknown }).findFirst = doubles.client.division.findFirst;
  try {
    return await operation();
  } finally {
    (prisma as unknown as { $transaction: unknown }).$transaction = original.transaction;
    (prisma.period as unknown as { findFirst: unknown }).findFirst = original.periodFindFirst;
    (prisma.division as unknown as { findFirst: unknown }).findFirst = original.divisionFindFirst;
  }
};

/**
 * Pengganti lengkap untuk jalur BACA `getDivisionSetup`.
 *
 * Semua pembacaan harus diganti: satu metode yang lolos akan mencoba koneksi
 * MySQL nyata, dan suite unit ini tidak boleh menyentuh database.
 */
const withReadDoubles = async <T>(
  options: {
    divisions?: Row[];
    copySources?: Array<{ id: string; label: string; lifecycleStatus: 'OPEN' | 'CLOSED'; divisions: number }>;
    sourceDivisions?: Array<{ id: string; name: string; periodId: string }>;
    lifecycleStatus?: 'OPEN' | 'CLOSED';
    accounts?: Array<{ divisionId: string | null; cmsAccountId: string }>;
    /** Simulasi pembacaan akun yang gagal; hasilnya harus `null`, bukan 0. */
    failAccounts?: boolean;
    usage?: Record<string, number>;
    profiles?: string[];
    awardee?: number;
    programs?: number;
  },
  operation: () => Promise<T>,
): Promise<T> => {
  const rows = options.divisions ?? [];
  const replacements: Array<[Record<string, unknown>, string, unknown]> = [];
  const patch = (target: Record<string, unknown>, key: string, value: unknown) => {
    replacements.push([target, key, target[key]]);
    target[key] = value;
  };

  patch(prisma.commissariat as unknown as Record<string, unknown>, 'findUnique', async () => ({
    id: UUID.kom,
    name: 'GenBI ITS',
    slug: 'its',
  }));
  patch(prisma.period as unknown as Record<string, unknown>, 'findUnique', async () => ({
    id: UUID.period,
    label: '2026/2027',
    commissariatId: UUID.kom,
    lifecycleStatus: options.lifecycleStatus ?? 'OPEN',
    closedAt: null,
    closureReason: null,
  }));
  patch(prisma.period as unknown as Record<string, unknown>, 'findMany', async () =>
    (options.copySources ?? []).map((source) => ({
      id: source.id,
      label: source.label,
      lifecycleStatus: source.lifecycleStatus,
      _count: { divisions: source.divisions },
    })),
  );
  patch(prisma.division as unknown as Record<string, unknown>, 'findMany', async (args: {
    where?: { periodId?: { in?: string[] } | string };
  }) => {
    const filter = args?.where?.periodId;
    if (filter && typeof filter === 'object' && Array.isArray(filter.in))
      return (options.sourceDivisions ?? []).filter((row) => filter.in!.includes(row.periodId));
    // Daftar Divisi periode terpilih: kembalikan barisnya apa adanya supaya
    // `periodId` milik baris tidak tertimpa nilai default.
    return rows;
  });
  patch(prisma.division as unknown as Record<string, unknown>, 'count', async (args: {
    where?: { nameKey?: null };
  }) => (args?.where?.nameKey === null ? rows.filter((row) => row.nameKey === null).length : rows.length));
  patch(prisma.cmsAssignment as unknown as Record<string, unknown>, 'findMany', async () => {
    if (options.failAccounts) throw new Error('account read unavailable');
    return options.accounts ?? [];
  });
  /*
   * `countDivisionUsage` memanggil `cmsAssignment.count`, bukan `findMany`.
   * Tanpa patch ini panggilan tersebut jatuh ke klien Prisma sungguhan dan uji
   * unit menyentuh database operasional — pelanggaran isolasi yang harus
   * dihindari, terlepas dari apakah koneksinya kebetulan berhasil.
   */
  patch(prisma.cmsAssignment as unknown as Record<string, unknown>, 'count', async () =>
    options.usage?.cmsAssignment ?? 0,
  );
  for (const model of [
    'membership',
    'programKerja',
    'membershipImportAlias',
    'membershipImportRow',
    'membershipChange',
  ] as const)
    patch(prisma[model] as unknown as Record<string, unknown>, 'count', async () =>
      options.usage?.[model] ?? 0,
    );
  patch(prisma.membership as unknown as Record<string, unknown>, 'count', async () =>
    options.awardee ?? options.usage?.membership ?? 0,
  );
  patch(prisma.programKerja as unknown as Record<string, unknown>, 'count', async () =>
    options.programs ?? options.usage?.programKerja ?? 0,
  );
  patch(prisma.profileContent as unknown as Record<string, unknown>, 'findUnique', async (args: {
    where: { periodSlug: string };
  }) => ((options.profiles ?? []).includes(args.where.periodSlug) ? { id: 'profile-1' } : null));

  try {
    return await operation();
  } finally {
    for (const [target, key, value] of replacements.reverse()) target[key] = value;
  }
};

const main = async () => {
  const secretaryUmum = session('SEKRETARIS_UMUM', {
    commissariatId: UUID.kom,
    periodId: UUID.period,
  });
  const secretaryDivisi = session('SEKRETARIS_DIVISI', {
    commissariatId: UUID.kom,
    periodId: UUID.period,
    divisionId: UUID.division,
  });
  const admin = session('ADMIN_GLOBAL');

  // --- Sekretaris divisi TIDAK pernah menjadi pengelola master ------------
  {
    const doubles = makeDoubles({});
    await withDoubles(doubles, async () => {
      await assert.rejects(
        () =>
          createDivision(
            { cmsSession: secretaryDivisi, body: { name: 'Media', commissariatId: UUID.kom, periodId: UUID.period } } as never,
            response(),
          ),
        /Sekretaris divisi tidak memiliki wewenang master/,
      );
      assert.equal(doubles.state.transactionCalls, 0, 'ditolak sebelum menyentuh transaksi');
      assert.equal(doubles.state.locks, 0, 'ditolak sebelum mengambil lock Periode');
      assert.equal(doubles.state.audits.length, 0);
    });
  }

  // --- Sekretaris umum: create di scope penugasannya ----------------------
  {
    const doubles = makeDoubles({});
    const payload = await withDoubles(doubles, () =>
      createDivision(
        { cmsSession: secretaryUmum, body: { name: '  Media   Komunikasi ', commissariatId: UUID.kom, periodId: UUID.period } } as never,
        response(),
      ),
    );
    const data = (payload as unknown as { data: { name: string; nameKey: string; periodId: string } }).data;
    assert.equal(data.name, 'Media Komunikasi', 'nama tampilan dirapikan tanpa mengubah kapitalisasi');
    assert.equal(data.nameKey, 'media komunikasi');
    assert.equal(data.periodId, UUID.period);
    assert.equal(doubles.state.locks, 1, 'lock Periode diambil di transaksi yang sama');
    assert.equal(doubles.state.transactionCalls, 1);
    assert.equal(doubles.state.creates[0].commissariatId, UUID.kom);
    assert.equal(doubles.state.audits.length, 1);
    assert.equal(doubles.state.audits[0].action, 'DIVISION_CREATED');
    assert.equal(doubles.state.audits[0].commissariatId, UUID.kom);
    assert.equal(doubles.state.audits[0].periodId, UUID.period);
    assert.equal(doubles.state.audits[0].divisionId, UUID.created);
  }

  // --- Scope tampering: Sekretaris umum mengirim periode lain -------------
  {
    const doubles = makeDoubles({});
    await withDoubles(doubles, async () => {
      await assert.rejects(
        () =>
          createDivision(
            { cmsSession: secretaryUmum, body: { name: 'Media', commissariatId: UUID.kom, periodId: UUID.otherPeriod } } as never,
            response(),
          ),
        /di luar penugasan akun ini/,
      );
      assert.equal(doubles.state.locks, 0, 'scope tampering tidak menahan lock Periode lain');
      assert.equal(doubles.state.creates.length, 0);
    });
  }

  // --- Scope tampering: Sekretaris umum mengirim komisariat lain ----------
  {
    const doubles = makeDoubles({});
    await withDoubles(doubles, async () => {
      await assert.rejects(
        () =>
          createDivision(
            { cmsSession: secretaryUmum, body: { name: 'Media', commissariatId: UUID.otherKom, periodId: UUID.period } } as never,
            response(),
          ),
        /di luar penugasan akun ini/,
      );
      assert.equal(doubles.state.creates.length, 0);
    });
  }

  // --- Periode tertutup memblokir penulisan sekretaris --------------------
  {
    const doubles = makeDoubles({ lifecycleStatus: 'CLOSED' });
    await withDoubles(doubles, async () => {
      await assert.rejects(
        () =>
          createDivision(
            { cmsSession: secretaryUmum, body: { name: 'Media', commissariatId: UUID.kom, periodId: UUID.period } } as never,
            response(),
          ),
        /hanya-baca/,
      );
      assert.equal(doubles.state.locks, 1, 'status dibaca dari baris terkunci, bukan dari client');
      assert.equal(doubles.state.creates.length, 0);
      assert.equal(doubles.state.audits.length, 0, 'penolakan tidak menulis audit perubahan');
    });
  }

  // --- Duplikat ditolak ramah sebelum menyentuh database ------------------
  {
    const doubles = makeDoubles({
      divisions: [
        {
          id: UUID.division,
          name: 'Media Komunikasi',
          nameKey: 'media komunikasi',
          commissariatId: UUID.kom,
          periodId: UUID.period,
        },
      ],
    });
    await withDoubles(doubles, async () => {
      await assert.rejects(
        () =>
          createDivision(
            { cmsSession: secretaryUmum, body: { name: 'media  komunikasi', commissariatId: UUID.kom, periodId: UUID.period } } as never,
            response(),
          ),
        /sudah ada pada periode 2026\/2027/,
      );
      assert.equal(doubles.state.creates.length, 0);
    });
  }

  // --- Duplikat bersamaan: unique index adalah penjaga sebenarnya ---------
  {
    // Pemeriksaan aplikasi lolos (tidak ada kandidat terbaca), lalu index unik
    // menolak. Pengguna harus melihat 409 ramah, bukan 500 generik.
    const doubles = makeDoubles({ uniqueViolationOnCreate: true });
    await withDoubles(doubles, async () => {
      await assert.rejects(
        () =>
          createDivision(
            { cmsSession: secretaryUmum, body: { name: 'Media Komunikasi', commissariatId: UUID.kom, periodId: UUID.period } } as never,
            response(),
          ),
        (error: unknown) => {
          const apiError = error as { code?: string; status?: number; message?: string };
          assert.equal(apiError.code, 'CONFLICT');
          assert.equal(apiError.status, 409);
          assert.match(String(apiError.message), /sudah ada pada periode/);
          return true;
        },
      );
      assert.equal(doubles.state.audits.length, 0, 'kegagalan tidak meninggalkan audit sukses');
    });
  }

  // --- Rename mempertahankan ID dan scope ---------------------------------
  {
    const doubles = makeDoubles({
      divisions: [
        {
          id: UUID.division,
          name: 'Media',
          nameKey: 'media',
          commissariatId: UUID.kom,
          periodId: UUID.period,
        },
      ],
      usage: { membership: 12, programKerja: 3, cmsAssignment: 1 },
    });
    const payload = await withDoubles(doubles, () =>
      renameDivision(
        { cmsSession: secretaryUmum, params: { id: UUID.division }, body: { name: 'Media Komunikasi' } } as never,
        response(),
      ),
    );
    const data = (payload as unknown as { data: { id: string; name: string; nameKey: string; referenceCount: number } }).data;
    assert.equal(data.id, UUID.division, 'ID Divisi tidak berubah');
    assert.equal(data.name, 'Media Komunikasi');
    assert.equal(data.nameKey, 'media komunikasi');
    assert.equal(data.referenceCount, 16, 'relasi akun/Membership/program tetap terhitung');
    assert.deepEqual(
      doubles.state.updates[0].data,
      { name: 'Media Komunikasi', nameKey: 'media komunikasi' },
      'hanya nama dan kuncinya yang ditulis; scope tidak pernah ikut',
    );
    const audit = doubles.state.audits[0];
    assert.equal(audit.action, 'DIVISION_RENAMED');
    const metadata = audit.metadata as {
      before: { name: string };
      after: { name: string };
      unchanged: { id: string; commissariatId: string; periodId: string };
    };
    assert.equal(metadata.before.name, 'Media');
    assert.equal(metadata.after.name, 'Media Komunikasi');
    assert.deepEqual(metadata.unchanged, {
      id: UUID.division,
      commissariatId: UUID.kom,
      periodId: UUID.period,
    });
  }

  // --- Rename: Divisi di luar penugasan tidak dibedakan dari "tidak ada" ---
  {
    const doubles = makeDoubles({
      divisions: [
        {
          id: UUID.division,
          name: 'Media',
          nameKey: 'media',
          commissariatId: UUID.otherKom,
          periodId: UUID.otherPeriod,
        },
      ],
    });
    await withDoubles(doubles, async () => {
      // 404 (bukan 403) supaya sekretaris tidak dapat memetakan Divisi milik
      // scope lain hanya dari perbedaan kode respons.
      await assert.rejects(
        () =>
          renameDivision(
            { cmsSession: secretaryUmum, params: { id: UUID.division }, body: { name: 'Media Baru' } } as never,
            response(),
          ),
        (error: unknown) => {
          const apiError = error as { code?: string; status?: number };
          assert.equal(apiError.code, 'NOT_FOUND');
          assert.equal(apiError.status, 404);
          return true;
        },
      );
      assert.equal(doubles.state.updates.length, 0);
      assert.equal(doubles.state.locks, 0);
    });
  }

  // --- Rename: pemindahan scope ditolak, bukan diabaikan ------------------
  {
    const doubles = makeDoubles({
      divisions: [
        {
          id: UUID.division,
          name: 'Media',
          nameKey: 'media',
          commissariatId: UUID.kom,
          periodId: UUID.period,
        },
      ],
    });
    await withDoubles(doubles, async () => {
      await assert.rejects(
        () =>
          renameDivision(
            {
              cmsSession: secretaryUmum,
              params: { id: UUID.division },
              body: { name: 'Media Baru', periodId: UUID.otherPeriod },
            } as never,
            response(),
          ),
        /tidak dapat dipindahkan/,
      );
      assert.equal(doubles.state.updates.length, 0);
      assert.equal(
        doubles.state.locks,
        0,
        'permintaan pemindahan ditolak sebelum lock Periode diambil',
      );
    });
  }

  // --- Rename: 409 ramah saat nama dipakai Divisi lain --------------------
  {
    const doubles = makeDoubles({
      divisions: [
        {
          id: UUID.division,
          name: 'Media',
          nameKey: 'media',
          commissariatId: UUID.kom,
          periodId: UUID.period,
        },
        {
          id: '77777777-7777-4777-8777-777777777777',
          name: 'Pendidikan',
          nameKey: 'pendidikan',
          commissariatId: UUID.kom,
          periodId: UUID.period,
        },
      ],
    });
    await withDoubles(doubles, async () => {
      await assert.rejects(
        () =>
          renameDivision(
            { cmsSession: secretaryUmum, params: { id: UUID.division }, body: { name: 'Pendidikan' } } as never,
            response(),
          ),
        (error: unknown) => {
          const apiError = error as { code?: string; status?: number };
          assert.equal(apiError.code, 'CONFLICT');
          assert.equal(apiError.status, 409);
          return true;
        },
      );
      assert.equal(doubles.state.updates.length, 0);
    });
  }

  // --- Rename: penjaga optimistis menolak nama yang sudah berubah ---------
  {
    const doubles = makeDoubles({
      divisions: [
        {
          id: UUID.division,
          name: 'Media Komunikasi',
          nameKey: 'media komunikasi',
          commissariatId: UUID.kom,
          periodId: UUID.period,
        },
      ],
    });
    await withDoubles(doubles, async () => {
      await assert.rejects(
        () =>
          renameDivision(
            {
              cmsSession: secretaryUmum,
              params: { id: UUID.division },
              body: { name: 'Media Sosial', expectedNameKey: 'media' },
            } as never,
            response(),
          ),
        /Muat ulang daftar/,
      );
      assert.equal(doubles.state.updates.length, 0);
    });
  }

  // --- Rename idempoten: nama yang sama tidak menulis audit --------------
  {
    const doubles = makeDoubles({
      divisions: [
        {
          id: UUID.division,
          name: 'Media Komunikasi',
          nameKey: 'media komunikasi',
          commissariatId: UUID.kom,
          periodId: UUID.period,
        },
      ],
    });
    await withDoubles(doubles, () =>
      renameDivision(
        { cmsSession: secretaryUmum, params: { id: UUID.division }, body: { name: '  Media   Komunikasi ' } } as never,
        response(),
      ),
    );
    assert.equal(doubles.state.updates.length, 0);
    assert.equal(doubles.state.audits.length, 0, 'tidak ada perubahan berarti');
  }

  // --- Hapus Divisi terpakai: 409 yang menyebut setiap pemakai -----------
  {
    const doubles = makeDoubles({
      divisions: [
        {
          id: UUID.division,
          name: 'Media Komunikasi',
          nameKey: 'media komunikasi',
          commissariatId: UUID.kom,
          periodId: UUID.period,
        },
      ],
      usage: {
        membership: 4,
        programKerja: 2,
        cmsAssignment: 1,
        membershipImportAlias: 3,
        membershipImportRow: 5,
        membershipChange: 6,
      },
    });
    await withDoubles(doubles, async () => {
      await assert.rejects(
        () =>
          deleteDivision(
            { cmsSession: secretaryUmum, params: { id: UUID.division } } as never,
            response(),
          ),
        (error: unknown) => {
          const message = String((error as { message?: string }).message);
          assert.match(message, /4 Awardee\/Membership/);
          assert.match(message, /2 Program Kerja/);
          assert.match(message, /1 penugasan akun CMS/);
          assert.match(message, /3 alias pemetaan impor/);
          assert.match(message, /5 baris pratinjau impor/, 'pratinjau impor yang memetakan harus menyebutkan jumlahnya');
          assert.match(message, /6 histori keputusan Awardee/);
          assert.match(message, /tidak pernah menghapus/);
          return true;
        },
      );
      assert.equal(doubles.state.deletes.length, 0, 'tidak ada cascade-delete histori');
      assert.equal(doubles.state.audits.length, 0);
    });
  }

  // --- Hapus Divisi terpakai hanya oleh baris pratinjau impor ------------
  {
    // Regresi penting: `MembershipImportRow.mappedDivisionId` bukan FK, jadi
    // tanpa hitungan eksplisit Divisi ini akan terhapus dan pemetaannya
    // menggantung.
    const doubles = makeDoubles({
      divisions: [
        {
          id: UUID.division,
          name: 'Media Komunikasi',
          nameKey: 'media komunikasi',
          commissariatId: UUID.kom,
          periodId: UUID.period,
        },
      ],
      usage: { membershipImportRow: 2 },
    });
    await withDoubles(doubles, async () => {
      await assert.rejects(
        () =>
          deleteDivision(
            { cmsSession: secretaryUmum, params: { id: UUID.division } } as never,
            response(),
          ),
        /2 baris pratinjau impor/,
      );
      assert.equal(doubles.state.deletes.length, 0);
    });
  }

  // --- Hapus Divisi tak terpakai: berhasil dan diaudit --------------------
  {
    const doubles = makeDoubles({
      divisions: [
        {
          id: UUID.division,
          name: 'Media Komunikasi',
          nameKey: 'media komunikasi',
          commissariatId: UUID.kom,
          periodId: UUID.period,
        },
      ],
    });
    const payload = await withDoubles(doubles, () =>
      deleteDivision(
        { cmsSession: secretaryUmum, params: { id: UUID.division } } as never,
        response(),
      ),
    );
    assert.deepEqual(
      (payload as unknown as { data: { id: string; name: string } }).data,
      { id: UUID.division, name: 'Media Komunikasi' },
    );
    assert.deepEqual(doubles.state.deletes, [UUID.division]);
    assert.equal(doubles.state.audits[0].action, 'DIVISION_DELETED');
  }

  // --- Hapus Divisi pada periode tertutup ditolak ------------------------
  {
    const doubles = makeDoubles({
      lifecycleStatus: 'CLOSED',
      divisions: [
        {
          id: UUID.division,
          name: 'Media Komunikasi',
          nameKey: 'media komunikasi',
          commissariatId: UUID.kom,
          periodId: UUID.period,
        },
      ],
    });
    await withDoubles(doubles, async () => {
      await assert.rejects(
        () =>
          deleteDivision(
            { cmsSession: secretaryUmum, params: { id: UUID.division } } as never,
            response(),
          ),
        /hanya-baca/,
      );
      assert.equal(doubles.state.deletes.length, 0);
    });
  }

  // --- Salin nama: hanya nama, tidak ada akun/anggota/program ------------
  {
    const doubles = makeDoubles({
      sourcePeriodId: UUID.otherPeriod,
      divisions: [
        {
          id: '88888888-8888-4888-8888-888888888888',
          name: 'Pendidikan',
          nameKey: 'pendidikan',
          commissariatId: UUID.kom,
          periodId: UUID.otherPeriod,
        },
        {
          id: '99999999-9999-4999-8999-999999999999',
          name: 'Media Komunikasi',
          nameKey: 'media komunikasi',
          commissariatId: UUID.kom,
          periodId: UUID.otherPeriod,
        },
      ],
    });
    const payload = await withDoubles(doubles, () =>
      copyDivisions(
        {
          cmsSession: secretaryUmum,
          params: { id: UUID.period },
          body: { fromPeriodId: UUID.otherPeriod },
        } as never,
        response(),
      ),
    );
    const data = (payload as unknown as {
      data: { created: number; createdNames: string[]; copied?: never; targetLabel: string; sourceLabel: string };
    }).data;
    assert.equal(data.created, 2);
    assert.deepEqual(data.createdNames.sort(), ['Media Komunikasi', 'Pendidikan']);
    assert.equal(data.targetLabel, '2026/2027');
    assert.equal(data.sourceLabel, '2025/2026');
    assert.equal(doubles.state.creates.length, 2);
    for (const created of doubles.state.creates) {
      assert.deepEqual(
        Object.keys(created).sort(),
        ['commissariatId', 'name', 'nameKey', 'periodId'],
        'salinan hanya membuat baris Divisi baru: tidak ada akun/membership/program/dokumen/alias',
      );
      assert.equal(created.commissariatId, UUID.kom);
      assert.equal(created.periodId, UUID.period, 'identitas baru berada di periode tujuan');
    }
    assert.equal(doubles.state.audits[0].action, 'PERIOD_DIVISIONS_COPIED');
    assert.equal((doubles.state.audits[0].metadata as { copied: string }).copied, 'NAMES_ONLY');
    // Periode sumber hanya dibaca; satu lock pun hanya untuk periode tujuan.
    assert.equal(doubles.state.locks, 1);
  }

  // --- Salin: periode sumber dari komisariat lain ditolak ---------------
  {
    const doubles = makeDoubles({
      sourcePeriodId: UUID.otherPeriod,
      sourceCommissariatId: UUID.otherKom,
    });
    await withDoubles(doubles, async () => {
      await assert.rejects(
        () =>
          copyDivisions(
            {
              cmsSession: secretaryUmum,
              params: { id: UUID.period },
              body: { fromPeriodId: UUID.otherPeriod },
            } as never,
            response(),
          ),
        /komisariat berbeda/,
      );
      assert.equal(doubles.state.creates.length, 0);
    });
  }

  // --- Salin: target di luar periode penugasan tampak "tidak ditemukan" ---
  // Regresi D1: pencarian Periode tujuan pernah memakai filter berbentuk Divisi
  // (`commissariatId` + `periodId`), sehingga kueri Periode ditolak Prisma dan
  // Sekretaris umum selalu gagal 400 saat menyalin Divisi.
  {
    const doubles = makeDoubles({});
    await withDoubles(doubles, async () => {
      await assert.rejects(
        () =>
          copyDivisions(
            {
              cmsSession: secretaryUmum,
              params: { id: UUID.otherPeriod },
              body: { fromPeriodId: UUID.otherPeriod },
            } as never,
            response(),
          ),
        /tidak ditemukan/,
      );
      assert.equal(doubles.state.creates.length, 0);
      assert.equal(
        doubles.state.locks,
        0,
        'permintaan di luar penugasan tidak boleh menahan lock Periode',
      );
    });
  }

  // --- Salin: periode sumber sama dengan tujuan ditolak ------------------
  {
    const doubles = makeDoubles({});
    await withDoubles(doubles, async () => {
      await assert.rejects(
        () =>
          copyDivisions(
            {
              cmsSession: secretaryUmum,
              params: { id: UUID.period },
              body: { fromPeriodId: UUID.period },
            } as never,
            response(),
          ),
        /sama; salin Divisi hanya masuk akal dari periode lain/,
      );
      assert.equal(doubles.state.creates.length, 0);
    });
  }

  // --- Salin ke periode di luar penugasan tampak "tidak ditemukan" --------
  {
    const doubles = makeDoubles({ sourcePeriodId: UUID.otherPeriod });
    await withDoubles(doubles, async () => {
      // Periode tujuan milik periode lain pada Komisariat yang sama; penugasan
      // akun adalah periode ini, jadi targetnya tampak tidak ada.
      await assert.rejects(
        () =>
          copyDivisions(
            {
              cmsSession: secretaryUmum,
              params: { id: UUID.otherPeriod },
              body: { fromPeriodId: UUID.period },
            } as never,
            response(),
          ),
        (error: unknown) => {
          const apiError = error as { code?: string; status?: number };
          assert.equal(apiError.code, 'NOT_FOUND');
          assert.equal(apiError.status, 404);
          return true;
        },
      );
      assert.equal(doubles.state.locks, 0);
      assert.equal(doubles.state.creates.length, 0);
    });
  }

  // --- Setup: Sekretaris umum mengirim scope lain ditolak ---------------
  {
    // Permintaan scope yang menyimpang TIDAK pernah diabaikan diam-diam: ia
    // ditolak, sehingga client tidak bisa "menebak" scope yang bukan miliknya.
    await withReadDoubles({ divisions: [] }, async () => {
      await assert.rejects(
        () =>
          getDivisionSetupPayload(
            { cmsSession: secretaryUmum, query: { periodId: UUID.otherPeriod } } as never,
            response(),
          ),
        /di luar penugasan akun ini/,
      );
      await assert.rejects(
        () =>
          getDivisionSetupPayload(
            { cmsSession: secretaryUmum, query: { commissariatId: UUID.otherKom } } as never,
            response(),
          ),
        /di luar penugasan akun ini/,
      );
    });
  }

  // --- Setup/kesiapan: sekretaris umum membaca penugasannya sendiri -------
  {
    await withReadDoubles(
      {
        divisions: [
          {
            id: UUID.division,
            name: 'Media Komunikasi',
            nameKey: null,
            commissariatId: UUID.kom,
            periodId: UUID.period,
          },
        ],
        copySources: [
          { id: UUID.otherPeriod, label: '2025/2026', lifecycleStatus: 'CLOSED', divisions: 2 },
          { id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', label: '2024/2025', lifecycleStatus: 'CLOSED', divisions: 0 },
        ],
        sourceDivisions: [
          { id: 'source-1', name: 'Pendidikan', periodId: UUID.otherPeriod },
          { id: 'source-2', name: 'Media Komunikasi', periodId: UUID.otherPeriod },
        ],
        profiles: ['2026-2027'],
      },
      async () => {
        const payload = await getDivisionSetupPayload(
          { cmsSession: secretaryUmum, query: {} } as never,
          response(),
        );
        const data = (payload as unknown as {
          data: {
            context: {
              period: { id: string; lifecycleStatus: string };
              commissariat: { id: string };
              canManageDivisions: boolean;
              writeBlockedReason: string | null;
            };
            divisions: Array<{ name: string; effectiveNameKey: string }>;
            readiness: {
              lifecycle: { status: string };
              divisions: { count: number; nameKeyComplete: boolean; nameKeyMissing: number };
              accounts: { unavailable: boolean; approvedDivisions: number | null };
              content: {
                publishedAwardee: number;
                publishedPrograms: number;
                profil: { labelScoped: boolean; periodSlug: string; available: boolean };
              };
            };
            copySources: Array<{ id: string; divisionCount: number; isOpen: boolean }>;
            sourceDivisions: Record<string, Array<{ name: string }>>;
          };
        }).data;

        assert.equal(
          data.context.period.id,
          UUID.period,
          'tanpa periodId dari client, penugasan akun yang dipakai',
        );
        assert.equal(data.context.commissariat.id, UUID.kom);
        assert.equal(data.context.canManageDivisions, true);
        assert.equal(data.context.writeBlockedReason, null);
        assert.equal(data.divisions.length, 1);
        assert.equal(
          data.divisions[0].effectiveNameKey,
          'media komunikasi',
          'baris warisan tetap punya kunci efektif untuk perbandingan',
        );

        // Empat fakta terpisah, tidak ada yang diturunkan dari yang lain.
        assert.equal(data.readiness.lifecycle.status, 'OPEN');
        assert.equal(data.readiness.divisions.count, 1);
        assert.equal(
          data.readiness.divisions.nameKeyComplete,
          false,
          'backfill yang belum jalan terlihat pada kesiapan, bukan disembunyikan',
        );
        assert.equal(data.readiness.divisions.nameKeyMissing, 1);
        assert.equal(data.readiness.accounts.unavailable, false);
        assert.equal(
          data.readiness.accounts.approvedDivisions,
          0,
          'jumlah Divisi tidak pernah disimpulkan sebagai akun disetujui',
        );
        assert.equal(data.readiness.content.publishedAwardee, 0);
        assert.equal(
          data.readiness.content.profil.available,
          true,
          'Profil terpisah: kontennya ada walau belum ada Awardee terbit',
        );
        assert.equal(data.readiness.content.profil.labelScoped, true);
        assert.equal(data.readiness.content.profil.periodSlug, '2026-2027');

        // Sumber salin: hanya periode lain di Komisariat yang sama.
        assert.deepEqual(
          data.copySources.map((source) => source.id),
          [UUID.otherPeriod, 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'],
          'periode tujuan tidak pernah menjadi sumber salin',
        );
        assert.equal(data.sourceDivisions[UUID.otherPeriod].length, 2);
      },
    );
  }

  // --- Setup: pembacaan akun yang gagal bukan angka nol -------------------
  {
    await withReadDoubles(
      {
        divisions: [
          {
            id: UUID.division,
            name: 'Media Komunikasi',
            nameKey: 'media komunikasi',
            commissariatId: UUID.kom,
            periodId: UUID.period,
          },
        ],
        failAccounts: true,
      },
      async () => {
        const payload = await getDivisionSetupPayload(
          { cmsSession: secretaryUmum, query: {} } as never,
          response(),
        );
        const accounts = (payload as unknown as {
          data: {
            readiness: {
              accounts: {
                unavailable: boolean;
                approvedDivisions: number | null;
                activeAccounts: number | null;
              };
            };
          };
        }).data.readiness.accounts;
        assert.equal(accounts.unavailable, true, 'gagal baca ditandai tidak tersedia');
        assert.equal(accounts.approvedDivisions, null, 'gagal baca bukan nol');
        assert.equal(accounts.activeAccounts, null);
      },
    );
  }

  // --- Setup: Admin Global memilih scope lintas komisariat ---------------
  {
    await withReadDoubles(
      {
        divisions: [
          {
            id: UUID.division,
            name: 'Media Komunikasi',
            nameKey: 'media komunikasi',
            commissariatId: UUID.kom,
            periodId: UUID.period,
          },
        ],
        accounts: [{ divisionId: UUID.division, cmsAccountId: 'account-div-1' }],
        usage: { membership: 7, programKerja: 2 },
        awardee: 7,
        programs: 2,
        profiles: ['2026-2027'],
      },
      async () => {
        const payload = await getDivisionSetupPayload(
          { cmsSession: admin, query: { periodId: UUID.period } } as never,
          response(),
        );
        const data = (payload as unknown as {
          data: {
            context: { role: string; canManageDivisions: boolean; period: { id: string } };
            divisions: Array<{ account: { activeAccounts: number }; referenceCount: number }>;
            readiness: {
              accounts: { approvedDivisions: number | null; activeAccounts: number | null };
              content: { publishedAwardee: number; publishedPrograms: number };
            };
          };
        }).data;
        assert.equal(data.context.role, 'ADMIN_GLOBAL');
        assert.equal(data.context.canManageDivisions, true);
        assert.equal(data.context.period.id, UUID.period);
        assert.equal(
          data.divisions[0].account.activeAccounts,
          1,
          'akun aktif dihitung per Divisi, bukan disimpulkan dari jumlah Divisi',
        );
        assert.equal(data.divisions[0].referenceCount, 9);
        assert.equal(data.readiness.accounts.approvedDivisions, 1);
        assert.equal(data.readiness.accounts.activeAccounts, 1);
        assert.equal(data.readiness.content.publishedAwardee, 7);
        assert.equal(data.readiness.content.publishedPrograms, 2);
      },
    );
  }

  // --- Setup: Admin Global menyebut Komisariat yang tidak cocok ----------
  {
    // `period.findUnique` pada jalur Admin mengembalikan Komisariat pemilik
    // Periode; komisariatId yang menyimpang harus ditolak, bukan dipaksakan.
    const original = prisma.period.findUnique;
    (prisma.period as unknown as { findUnique: unknown }).findUnique = async () => ({
      id: UUID.period,
      commissariatId: UUID.kom,
    });
    try {
      await assert.rejects(
        () =>
          getDivisionSetupPayload(
            { cmsSession: admin, query: { periodId: UUID.period, commissariatId: UUID.otherKom } } as never,
            response(),
          ),
        /bukan milik Komisariat yang dipilih/,
      );
    } finally {
      (prisma.period as unknown as { findUnique: unknown }).findUnique = original;
    }
  }

  // --- Setup: Admin Global menyebut scope yang tidak nyata ---------------
  {
    const original = prisma.period.findUnique;
    (prisma.period as unknown as { findUnique: unknown }).findUnique = async () => null;
    try {
      await assert.rejects(
        () =>
          getDivisionSetupPayload(
            { cmsSession: admin, query: { periodId: UUID.otherPeriod } } as never,
            response(),
          ),
        /Periode tidak ditemukan/,
      );
    } finally {
      (prisma.period as unknown as { findUnique: unknown }).findUnique = original;
    }
  }

  // --- Setup: Admin Global wajib menyebut scope --------------------------
  {
    await assert.rejects(
      () => getDivisionSetupPayload({ cmsSession: admin, query: {} } as never, response()),
      /Pilih Periode yang akan diperiksa/,
    );
  }

  // --- Setup: Sekretaris divisi ditolak ----------------------------------
  {
    await assert.rejects(
      () =>
        getDivisionSetupPayload(
          { cmsSession: secretaryDivisi, query: { periodId: UUID.period } } as never,
          response(),
        ),
      /Sekretaris divisi tidak memiliki wewenang master/,
    );
  }

  // --- Bentuk request invalid ditolak di transport ------------------------
  {
    const doubles = makeDoubles({});
    await withDoubles(doubles, async () => {
      // Nama kosong setelah trim ditolak skema transport; pesan yang ramah
      // tetap menempel pada field `name` supaya ringkasan dapat menautkannya.
      await assert.rejects(
        () =>
          createDivision(
            { cmsSession: secretaryUmum, body: { name: '   ', commissariatId: UUID.kom, periodId: UUID.period } } as never,
            response(),
          ),
        (error: unknown) => {
          const apiError = error as {
            code?: string;
            status?: number;
            message?: string;
            fields?: Record<string, string[]>;
          };
          assert.equal(apiError.code, 'VALIDATION_ERROR');
          assert.equal(apiError.status, 400);
          assert.match(String(apiError.message), /wajib valid/);
          assert.deepEqual(apiError.fields?.name, ['Nama Divisi wajib diisi.']);
          return true;
        },
      );
      await assert.rejects(
        () =>
          createDivision(
            { cmsSession: secretaryUmum, body: { name: 'Media', commissariatId: 'bukan-uuid', periodId: UUID.period } } as never,
            response(),
          ),
        /wajib valid/,
      );
      // Nama yang lolos skema tetapi melampaui lebar kolom ditolak di aplikasi.
      await assert.rejects(
        () =>
          createDivision(
            {
              cmsSession: secretaryUmum,
              body: { name: 'x'.repeat(200), commissariatId: UUID.kom, periodId: UUID.period },
            } as never,
            response(),
          ),
        /maksimal 191 karakter/,
      );
      await assert.rejects(
        () =>
          copyDivisions(
            { cmsSession: secretaryUmum, params: { id: UUID.period }, body: { fromPeriodId: 'nope' } } as never,
            response(),
          ),
        /fromPeriodId/,
      );
      await assert.rejects(
        () =>
          renameDivision(
            { cmsSession: secretaryUmum, params: { id: 'nope' }, body: { name: 'Media' } } as never,
            response(),
          ),
        /ID Divisi tidak valid/,
      );
      assert.equal(doubles.state.creates.length, 0);
      assert.equal(doubles.state.locks, 0);
    });
  }
};

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
