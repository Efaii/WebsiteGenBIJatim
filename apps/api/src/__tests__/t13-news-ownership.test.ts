import assert from "node:assert/strict";
import { CmsRole, PublicationStatus } from "@prisma/client";
import {
  assertNewsRoleTransition,
  assertNewsWriteOwnership,
  resolveNewsWriteRights,
} from "../domain/news-lifecycle";
import {
  buildNewsStatusClaim,
  createDraftNews,
  transitionNews,
  updateDraftNews,
} from "../controllers/v1-news.controller";
import { prisma } from "../lib/prisma";

/*
 * T13 / issue #127 — Berita: kebijakan bebas-Periode + kepemilikan penulis.
 *
 * Dua lapis bukti source-only (TIDAK dijalankan pada tahap ini):
 *
 * 1. Aturan domain murni (`resolveNewsWriteRights` / `assertNewsWriteOwnership`
 *    / `assertNewsRoleTransition`) — cepat dan menyeluruh untuk tepi keputusan.
 * 2. Controller sebenarnya (`updateDraftNews`, `transitionNews`,
 *    `createDraftNews`) dijalankan di atas double Prisma, mengikuti pola
 *    `period-lifecycle-mutations.test.ts`. Ini membuktikan controller MEMANGGIL
 *    penjaganya pada urutan yang benar, bukan sekadar bahwa aturannya ada.
 *
 * Yang tidak dibuktikan di sini (tetap pekerjaan verifikasi koordinator): DB
 * nyata, HTTP/Express nyata, sesi cookie nyata, dan perilaku browser.
 */

// ---------------------------------------------------------------------------
// 1. Kepemilikan penulis eksplisit (spec bagian 12, User Story 63)
// ---------------------------------------------------------------------------

const owner = { role: CmsRole.SEKRETARIS_UMUM, accountId: "acc-a", authorAccountId: "acc-a" };
const sameKomOtherAccount = {
  role: CmsRole.SEKRETARIS_DIVISI,
  accountId: "acc-b",
  authorAccountId: "acc-a",
};
const legacy = { role: CmsRole.SEKRETARIS_UMUM, accountId: "acc-a", authorAccountId: null };
const adminOnForeign = {
  role: CmsRole.ADMIN_GLOBAL,
  accountId: "acc-admin",
  authorAccountId: "acc-a",
};
const adminOnLegacy = {
  role: CmsRole.ADMIN_GLOBAL,
  accountId: "acc-admin",
  authorAccountId: null,
};

// Penulis sendiri boleh menulis — kedua role sekretaris, tanpa syarat Periode.
assert.deepEqual(resolveNewsWriteRights(owner), { canEdit: true, reason: "OWNER" });
assert.doesNotThrow(() => assertNewsWriteOwnership(owner));
assert.deepEqual(resolveNewsWriteRights({ ...owner, role: CmsRole.SEKRETARIS_DIVISI }), {
  canEdit: true,
  reason: "OWNER",
});

// Satu Komisariat saja TIDAK memberi hak tulis atas draft akun lain.
assert.deepEqual(resolveNewsWriteRights(sameKomOtherAccount), {
  canEdit: false,
  reason: "FOREIGN_AUTHOR",
});
assert.throws(
  () => assertNewsWriteOwnership(sameKomOtherAccount),
  /milik akun lain pada Komisariat yang sama/,
);
// Pesannya menjelaskan batasnya, bukan gagal senyap.
assert.throws(
  () => assertNewsWriteOwnership(sameKomOtherAccount),
  /hanya dapat mengubah dan mengajukan Berita yang Anda tulis sendiri/,
);

// Admin Global tetap pengelola penuh (termasuk penerbitan langsung).
assert.deepEqual(resolveNewsWriteRights(adminOnForeign), { canEdit: true, reason: null });
assert.doesNotThrow(() => assertNewsWriteOwnership(adminOnForeign));

// Legacy tanpa authorAccountId tidak ditebak pemiliknya dan tidak dibuka luas:
// sekretaris ditolak, Admin Global tetap bisa (keputusan administrasi).
assert.deepEqual(resolveNewsWriteRights(legacy), {
  canEdit: false,
  reason: "LEGACY_UNOWNED",
});
assert.throws(() => assertNewsWriteOwnership(legacy), /belum punya pemilik akun yang tercatat/);
assert.throws(
  () => assertNewsWriteOwnership({ ...legacy, role: CmsRole.SEKRETARIS_DIVISI }),
  /hanya Admin Global/,
);
assert.doesNotThrow(() => assertNewsWriteOwnership(adminOnLegacy));

// Id akun kosong tidak "kebetulan" cocok dengan authorAccountId null, dan
// kecocokan id bersifat persis (bukan case-insensitive).
assert.equal(
  resolveNewsWriteRights({
    role: CmsRole.SEKRETARIS_UMUM,
    accountId: "",
    authorAccountId: null,
  }).canEdit,
  false,
);
assert.equal(
  resolveNewsWriteRights({
    role: CmsRole.SEKRETARIS_UMUM,
    accountId: "acc-a",
    authorAccountId: "acc-A",
  }).canEdit,
  false,
);

// ---------------------------------------------------------------------------
// 2. Periode tertutup tidak mematikan Berita (spec bagian 12, User Story 61/62)
// ---------------------------------------------------------------------------

/*
 * Keputusan tulis Berita hanya menerima satu argumen: tidak ada parameter
 * Periode yang bisa membuatnya menolak. Penutupan Periode karena itu tidak
 * dapat menjadi gerbang tidak langsung untuk Berita.
 */
assert.equal(
  assertNewsWriteOwnership.length,
  1,
  "keputusan tulis Berita hanya menerima satu argumen: tidak ada parameter periode",
);

// ADR 0016 utuh: sekretaris mengajukan langsung ke Admin, tanpa lapisan
// persetujuan Sekretaris umum tambahan.
for (const role of [CmsRole.SEKRETARIS_UMUM, CmsRole.SEKRETARIS_DIVISI]) {
  assert.doesNotThrow(() => assertNewsRoleTransition(role, "DRAFT", "SUBMITTED"));
  /*
   * `REJECTED -> DRAFT` bukan transisi yang dijalankan sekretaris lewat jalur
   * peran: membuka kembali draft yang ditolak terjadi lewat penyuntingan
   * (`updateDraftNews` menulis DRAFT saat pemiliknya menyimpan). Jalur transisi
   * menolaknya sebagai 403 "publisher" — yang penting di sini adalah penolakan
   * itu terjadi, bukan pesan spesifiknya.
   */
  assert.throws(
    () => assertNewsRoleTransition(role, "REJECTED", "DRAFT"),
    /publisher/,
    "membuka kembali draft ditolak ditangani penyuntingan, bukan transisi peran",
  );
  for (const [from, to] of [
    ["DRAFT", "APPROVED"],
    ["SUBMITTED", "APPROVED"],
    ["APPROVED", "PUBLISHED"],
    ["SUBMITTED", "REJECTED"],
    ["PUBLISHED", "DRAFT"],
  ] as Array<[PublicationStatus, PublicationStatus]>) {
    /*
     * Sebagian pasangan ini memang bukan transisi yang sah secara struktur
     * (mis. DRAFT -> APPROVED), sehingga ditolak sebagai 409 lebih dulu;
     * sisanya ditolak sebagai 403 karena hanya penerbit yang boleh. Keduanya
     * adalah penolakan yang benar, jadi kontraknya adalah "sekretaris ditolak",
     * bukan satu kode galat tertentu.
     */
    assert.throws(
      () => assertNewsRoleTransition(role, from, to, "alasan"),
      (error: unknown) => {
        const status = (error as { status?: number }).status;
        assert.ok(
          status === 403 || status === 409,
          `${role} tidak boleh ${from} -> ${to} (status ${status})`,
        );
        return true;
      },
      `${role} tidak boleh ${from} -> ${to}`,
    );
  }
}
// Admin Global tetap menjalankan seluruh lifecycle dan wajib beralasan saat menolak.
assert.doesNotThrow(() =>
  assertNewsRoleTransition(CmsRole.ADMIN_GLOBAL, "SUBMITTED", "REJECTED", "catatan"),
);
assert.throws(
  () => assertNewsRoleTransition(CmsRole.ADMIN_GLOBAL, "SUBMITTED", "REJECTED"),
  /Rejection reason/,
);

// ---------------------------------------------------------------------------
// 3. Penerbitan satu langkah tetap atomik & tahan klik ganda (#127 regresi)
// ---------------------------------------------------------------------------

type NewsRow = {
  id: string;
  publicationStatus: PublicationStatus;
  deletedAt: Date | null;
  rejectionReason: string | null;
  publishedAt: Date | null;
};

const applyClaim = (row: NewsRow, claim: ReturnType<typeof buildNewsStatusClaim>) => {
  const { where, data } = claim;
  if (
    row.id !== where.id ||
    row.publicationStatus !== where.publicationStatus ||
    row.deletedAt !== where.deletedAt
  )
    return { count: 0 };
  row.publicationStatus = data.publicationStatus;
  if (data.rejectionReason !== undefined) row.rejectionReason = data.rejectionReason ?? null;
  if (data.publishedAt !== undefined) row.publishedAt = data.publishedAt ?? null;
  return { count: 1 };
};

const submission: NewsRow = {
  id: "news-1",
  publicationStatus: "SUBMITTED",
  deletedAt: null,
  rejectionReason: null,
  publishedAt: null,
};
const publishClaim = buildNewsStatusClaim({
  newsId: "news-1",
  expectedStatus: "SUBMITTED",
  nextStatus: "PUBLISHED",
  publishedAt: new Date("2027-01-05T00:00:00.000Z"),
});
// Klik ganda "Setujui & terbitkan": yang kedua tidak mengubah apa pun.
assert.equal(applyClaim(submission, publishClaim).count, 1);
assert.equal(submission.publicationStatus, "PUBLISHED");
assert.equal(applyClaim(submission, publishClaim).count, 0);
assert.equal(submission.publicationStatus, "PUBLISHED");
assert.equal(submission.publishedAt?.toISOString(), "2027-01-05T00:00:00.000Z");

// Balapan reviewer: klaim yang statusnya sudah berubah tidak menang.
const claimedElsewhere: NewsRow = { ...submission, publicationStatus: "DRAFT" };
assert.equal(applyClaim(claimedElsewhere, publishClaim).count, 0);
assert.equal(claimedElsewhere.publicationStatus, "DRAFT");

// Berita terhapus lunak tidak bisa diterbitkan lewat klaim.
const removed: NewsRow = { ...submission, deletedAt: new Date() };
assert.equal(applyClaim(removed, publishClaim).count, 0);

// Penolakan wajib beralasan dan tidak menyentuh publishedAt.
const rejectClaim = buildNewsStatusClaim({
  newsId: "news-1",
  expectedStatus: "SUBMITTED",
  nextStatus: "REJECTED",
  rejectionReason: "Perbaiki atribusi",
});
const toReject: NewsRow = { ...submission, publicationStatus: "SUBMITTED" };
assert.equal(applyClaim(toReject, rejectClaim).count, 1);
assert.equal(toReject.rejectionReason, "Perbaiki atribusi");
assert.equal("publishedAt" in rejectClaim.data, false);

// ---------------------------------------------------------------------------
// 4. Controller sebenarnya di atas double Prisma
// ---------------------------------------------------------------------------

const responseDouble = () => {
  const res = {
    locals: { requestId: "test-request" },
    body: undefined as unknown,
    json(value: unknown) {
      res.body = value;
      return value;
    },
    setHeader() {
      return undefined;
    },
  };
  return res as typeof res & { json: (value: unknown) => unknown };
};

type Account = {
  id: string;
  role: CmsRole;
  name: string;
  commissariatId: string | null;
  /**
   * Periode penugasan. Sengaja diisi periode LAMA/tertutup pada akun sekretaris
   * untuk membuktikan Berita tidak pernah membaca Periode sama sekali.
   */
  periodId: string | null;
};

const sessionDouble = (account: Account) => ({
  cmsAccountId: account.id,
  cmsAccount: {
    id: account.id,
    role: account.role,
    user: { name: account.name, username: `user-${account.id}` },
    assignments: account.commissariatId
      ? [
          {
            commissariatId: account.commissariatId,
            periodId: account.periodId,
            divisionId: null,
          },
        ]
      : [],
  },
});

type NewsRecord = {
  id: string;
  title: string;
  slug: string;
  excerpt: string;
  content: string;
  category: string | null;
  publicationStatus: PublicationStatus;
  publishedAt: Date | null;
  author: string;
  publisher: string | null;
  commissariatId: string | null;
  authorAccountId: string | null;
  rejectionReason: string | null;
  featuredOrder: number | null;
  deletedAt: Date | null;
  updatedAt: Date;
};

const newsRecord = (overrides: Partial<NewsRecord> = {}): NewsRecord => ({
  id: "news-1",
  title: "Judul Berita",
  slug: "judul-berita",
  excerpt: "Ringkasan",
  content: "<p>Isi</p>",
  category: "KEGIATAN",
  publicationStatus: "DRAFT",
  publishedAt: null,
  author: "Sama Sekretaris ITS",
  publisher: "ITS",
  commissariatId: "kom-its",
  authorAccountId: "acc-a",
  rejectionReason: null,
  featuredOrder: null,
  deletedAt: null,
  updatedAt: new Date("2027-01-01T00:00:00.000Z"),
  ...overrides,
});

type Double = {
  /** Nama-nama penulisan yang benar-benar terjadi, berurutan. */
  writes: string[];
  /** Ganti satu operasi dengan implementasi sukses yang dicatat. */
  expect: (path: string, value: unknown) => void;
};

/**
 * Pasang double Prisma untuk jalur tulis Berita.
 *
 * Default setiap operasi tulis adalah "melempar + catat", sehingga jalur yang
 * seharusnya DITOLAK tidak bisa lolos sebagai sukses tanpa efek. Kasus yang
 * memang boleh menulis menggantinya lewat `expect`.
 */
const withPrismaDouble = async (
  record: NewsRecord,
  operation: (double: Double) => Promise<void>,
) => {
  const writes: string[] = [];
  const unexpected = (name: string) => async () => {
    writes.push(name);
    throw new Error(`unexpected write: ${name}`);
  };
  const slots: Array<{ path: string; original: unknown }> = [];
  const expect = (path: string, value: unknown) => {
    const [root, member] = path.split(".");
    const target = (prisma as unknown as Record<string, Record<string, unknown>>)[root];
    if (slots.every((slot) => slot.path !== path))
      slots.push({ path, original: target[member] });
    target[member] = value;
  };
  const original = {
    findUnique: prisma.news.findUnique,
    update: prisma.news.update,
    updateMany: prisma.news.updateMany,
    findUniqueOrThrow: prisma.news.findUniqueOrThrow,
    create: prisma.news.create,
    auditCreate: prisma.auditEvent.create,
    assetFindMany: prisma.newsCoverAsset.findMany,
    assetCount: prisma.newsCoverAsset.count,
    assetUpdateMany: prisma.newsCoverAsset.updateMany,
    komFindUnique: prisma.commissariat.findUnique,
  };
  try {
    (prisma.news as any).findUnique = async () => ({ ...record });
    (prisma.news as any).update = unexpected("news.update");
    (prisma.news as any).updateMany = unexpected("news.updateMany");
    (prisma.news as any).findUniqueOrThrow = unexpected("news.findUniqueOrThrow");
    (prisma.news as any).create = unexpected("news.create");
    (prisma.auditEvent as any).create = unexpected("auditEvent.create");
    (prisma.newsCoverAsset as any).findMany = async () => [];
    (prisma.newsCoverAsset as any).count = async () => 0;
    (prisma.newsCoverAsset as any).updateMany = unexpected("newsCoverAsset.updateMany");
    (prisma.commissariat as any).findUnique = async () => ({ name: "ITS" });
    await operation({ writes, expect });
  } finally {
    for (const slot of slots) {
      const [root, member] = slot.path.split(".");
      (prisma as unknown as Record<string, Record<string, unknown>>)[root][member] =
        slot.original;
    }
    (prisma.news as any).findUnique = original.findUnique;
    (prisma.news as any).update = original.update;
    (prisma.news as any).updateMany = original.updateMany;
    (prisma.news as any).findUniqueOrThrow = original.findUniqueOrThrow;
    (prisma.news as any).create = original.create;
    (prisma.auditEvent as any).create = original.auditCreate;
    (prisma.newsCoverAsset as any).findMany = original.assetFindMany;
    (prisma.newsCoverAsset as any).count = original.assetCount;
    (prisma.newsCoverAsset as any).updateMany = original.assetUpdateMany;
    (prisma.commissariat as any).findUnique = original.komFindUnique;
  }
};

const ITS_SECRETARY: Account = {
  id: "acc-a",
  role: CmsRole.SEKRETARIS_UMUM,
  name: "Sekretaris ITS",
  commissariatId: "kom-its",
  // Periode penugasan sudah DITUTUP: Berita tetap boleh berjalan.
  periodId: "period-its-2025-2026-closed",
};
const ITS_SECRETARY_DIVISI: Account = {
  id: "acc-b",
  role: CmsRole.SEKRETARIS_DIVISI,
  name: "Sekretaris Divisi ITS",
  commissariatId: "kom-its",
  periodId: "period-its-2025-2026-closed",
};
const PENS_SECRETARY: Account = {
  id: "acc-c",
  role: CmsRole.SEKRETARIS_UMUM,
  name: "Sekretaris PENS",
  commissariatId: "kom-pens",
  periodId: "period-pens-2025-2026",
};
const ADMIN: Account = {
  id: "acc-admin",
  role: CmsRole.ADMIN_GLOBAL,
  name: "Admin Global",
  commissariatId: null,
  periodId: null,
};

const requestDouble = (account: Account, body: Record<string, unknown> = {}) =>
  ({
    cmsSession: sessionDouble(account),
    params: { id: "news-1" },
    query: {},
    body,
    file: undefined,
  }) as any;

const main = async () => {
  // 4a. Draft milik akun lain pada Komisariat yang sama: 403 tanpa penulisan.
  await withPrismaDouble(newsRecord(), async ({ writes }) => {
    await assert.rejects(
      () =>
        updateDraftNews(
          requestDouble(ITS_SECRETARY_DIVISI, { title: "Diubah" }),
          responseDouble() as any,
        ),
      /milik akun lain pada Komisariat yang sama/,
    );
    assert.deepEqual(writes, [], "permintaan ditolak tidak boleh menulis apa pun");
  });

  // 4b. Draft legacy tanpa pemilik: 403 untuk sekretaris (tidak ditebak, tidak dibuka).
  await withPrismaDouble(newsRecord({ authorAccountId: null }), async ({ writes }) => {
    await assert.rejects(
      () =>
        updateDraftNews(
          requestDouble(ITS_SECRETARY, { title: "Diubah" }),
          responseDouble() as any,
        ),
      /belum punya pemilik akun yang tercatat/,
    );
    assert.deepEqual(writes, []);
  });

  // 4c. Beda Komisariat: 403 (aturan scope existing tetap berlaku).
  await withPrismaDouble(newsRecord(), async ({ writes }) => {
    await assert.rejects(
      () =>
        updateDraftNews(
          requestDouble(PENS_SECRETARY, { title: "Diubah" }),
          responseDouble() as any,
        ),
      /outside the active CMS scope/,
    );
    assert.deepEqual(writes, []);
  });

  // 4d. Pengajuan draft milik akun lain: 403 sebelum menyentuh aset/status.
  await withPrismaDouble(newsRecord(), async ({ writes }) => {
    await assert.rejects(
      () =>
        transitionNews(
          requestDouble(ITS_SECRETARY_DIVISI, { status: "SUBMITTED" }),
          responseDouble() as any,
        ),
      /milik akun lain pada Komisariat yang sama/,
    );
    assert.deepEqual(writes, []);
  });

  // 4e. Pengajuan draft legacy: 403 dan pesannya menunjuk keputusan administrasi.
  await withPrismaDouble(newsRecord({ authorAccountId: null }), async ({ writes }) => {
    await assert.rejects(
      () =>
        transitionNews(
          requestDouble(ITS_SECRETARY, { status: "SUBMITTED" }),
          responseDouble() as any,
        ),
      /belum punya pemilik akun yang tercatat/,
    );
    assert.deepEqual(writes, []);
  });

  /*
   * 4f. Role spoofing: sekretaris tidak bisa menyetujui/menerbitkan lewat jalur
   *     transisi, bahkan atas draftnya sendiri. Pasangan transisi yang dipakai
   *     HARUS sah di peta lifecycle (SUBMITTED->APPROVED, APPROVED->PUBLISHED)
   *     supaya yang benar-benar diuji adalah penjaga PERAN, bukan penolakan
   *     pasangan transisi.
   */
  for (const [from, to] of [
    ["SUBMITTED", "APPROVED"],
    ["APPROVED", "PUBLISHED"],
  ] as Array<[PublicationStatus, PublicationStatus]>) {
    await withPrismaDouble(newsRecord({ publicationStatus: from }), async ({ writes }) => {
      await assert.rejects(
        () =>
          transitionNews(
            requestDouble(ITS_SECRETARY, { status: to }),
            responseDouble() as any,
          ),
        /publisher/,
      );
      assert.deepEqual(writes, []);
    });
  }
  // Sekretaris juga tidak bisa menolak pengajuan rekan sekomisariat.
  await withPrismaDouble(
    newsRecord({ publicationStatus: "SUBMITTED", authorAccountId: "acc-a" }),
    async ({ writes }) => {
      await assert.rejects(
        () =>
          transitionNews(
            requestDouble(ITS_SECRETARY_DIVISI, {
              status: "REJECTED",
              rejectionReason: "x",
            }),
            responseDouble() as any,
          ),
        /publisher/,
      );
      assert.deepEqual(writes, []);
    },
  );

  // 4g. Admin Global tetap boleh mengubah draft milik akun mana pun.
  for (const record of [newsRecord(), newsRecord({ authorAccountId: null })]) {
    await withPrismaDouble(record, async ({ writes, expect }) => {
      expect("news.update", async () => {
        writes.push("news.update");
        return newsRecord({ title: "Diubah Admin" });
      });
      expect("auditEvent.create", async () => {
        writes.push("auditEvent.create");
        return {};
      });
      await updateDraftNews(
        requestDouble(ADMIN, { title: "Diubah Admin" }),
        responseDouble() as any,
      );
      assert.deepEqual(writes, ["news.update", "auditEvent.create"]);
    });
  }

  // 4h. Berita terbit/bukan-draft tidak bisa disunting lewat jalur draft: draft
  //     save dan unggah media tidak pernah mengubah Berita yang sudah tayang.
  for (const status of [
    "PUBLISHED",
    "SUBMITTED",
    "APPROVED",
    "ARCHIVED",
  ] as PublicationStatus[]) {
    await withPrismaDouble(newsRecord({ publicationStatus: status }), async ({ writes }) => {
      await assert.rejects(
        () =>
          updateDraftNews(
            requestDouble(ITS_SECRETARY, { title: "Diubah" }),
            responseDouble() as any,
          ),
        /Only editable News drafts can be updated/,
      );
      assert.deepEqual(writes, []);
    });
  }

  /*
   * 4i. Periode penugasan CLOSED tidak menghalangi pembuatan draft Berita baru,
   *     untuk KEDUA role sekretaris (ADR 0016).
   */
  for (const account of [ITS_SECRETARY, ITS_SECRETARY_DIVISI]) {
    await withPrismaDouble(newsRecord(), async ({ writes, expect }) => {
      expect("news.create", async ({ data }: any) => {
        writes.push("news.create");
        assert.equal(data.publicationStatus, "DRAFT");
        assert.equal(data.authorAccountId, account.id, "penulis dari sesi, bukan body");
        assert.equal(data.commissariatId, "kom-its", "Komisariat dari scope akun");
        assert.equal(data.publisher, "ITS");
        // Tidak ada field Periode/Divisi pada Berita.
        assert.equal("periodId" in data, false);
        assert.equal("divisionId" in data, false);
        return { ...newsRecord(), ...data };
      });
      expect("auditEvent.create", async () => {
        writes.push("auditEvent.create");
        return {};
      });
      await createDraftNews(
        requestDouble(account, {
          title: "Berita setelah periode ditutup",
          excerpt: "E",
          content: "C",
        }),
        responseDouble() as any,
      );
      assert.deepEqual(writes, ["news.create", "auditEvent.create"]);
    });
  }

  /*
   * 4j. Kanal GenBI Jatim: Admin Global tanpa assignment menulis Berita dengan
   *     commissariatId null dan publisher null — tidak ditempelkan ke Komisariat
   *     mana pun, dan tidak ada Periode/Divisi yang dipaksakan.
   */
  await withPrismaDouble(newsRecord({ commissariatId: null }), async ({ writes, expect }) => {
    expect("news.create", async ({ data }: any) => {
      writes.push("news.create");
      assert.equal(data.commissariatId, null);
      assert.equal(data.publisher, null);
      assert.equal(data.authorAccountId, "acc-admin");
      assert.equal(data.author, "GenBI Jatim", "kanal pusat memakai nama kanal");
      assert.equal("periodId" in data, false);
      assert.equal("divisionId" in data, false);
      return { ...newsRecord(), ...data };
    });
    expect("auditEvent.create", async () => {
      writes.push("auditEvent.create");
      return {};
    });
    await createDraftNews(
      requestDouble(ADMIN, { title: "Kabar pusat", excerpt: "E", content: "C" }),
      responseDouble() as any,
    );
    assert.deepEqual(writes, ["news.create", "auditEvent.create"]);
  });

  /*
   * 4k. Scope tidak bisa dipalsukan lewat body: skema kanonik `.strict()` tetap
   *     ketat setelah `.partial()`, sehingga field `commissariatId`/`periodId`
   *     yang disuntikkan klien ditolak sebagai galat validasi — bukan diam-diam
   *     dipakai untuk memindahkan Berita ke Komisariat lain.
   */
  for (const injected of [
    { commissariatId: "kom-pens" },
    { periodId: "period-pens-2025-2026" },
    { divisionId: "div-1" },
  ]) {
    await withPrismaDouble(newsRecord(), async ({ writes }) => {
      await assert.rejects(
        () =>
          createDraftNews(
            requestDouble(ADMIN, {
              title: "X",
              excerpt: "E",
              content: "C",
              ...injected,
            }),
            responseDouble() as any,
          ),
        (error: unknown) =>
          typeof error === "object" &&
          error !== null &&
          (error as { status?: number }).status === 400,
      );
      assert.deepEqual(writes, []);
    });
  }

  console.log("t13-news-ownership: ok");
};

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
