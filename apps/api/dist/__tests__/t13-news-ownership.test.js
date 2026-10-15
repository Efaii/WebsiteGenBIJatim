"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const strict_1 = __importDefault(require("node:assert/strict"));
const client_1 = require("@prisma/client");
const news_lifecycle_1 = require("../domain/news-lifecycle");
const v1_news_controller_1 = require("../controllers/v1-news.controller");
const prisma_1 = require("../lib/prisma");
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
const owner = { role: client_1.CmsRole.SEKRETARIS_UMUM, accountId: "acc-a", authorAccountId: "acc-a" };
const sameKomOtherAccount = {
    role: client_1.CmsRole.SEKRETARIS_DIVISI,
    accountId: "acc-b",
    authorAccountId: "acc-a",
};
const legacy = { role: client_1.CmsRole.SEKRETARIS_UMUM, accountId: "acc-a", authorAccountId: null };
const adminOnForeign = {
    role: client_1.CmsRole.ADMIN_GLOBAL,
    accountId: "acc-admin",
    authorAccountId: "acc-a",
};
const adminOnLegacy = {
    role: client_1.CmsRole.ADMIN_GLOBAL,
    accountId: "acc-admin",
    authorAccountId: null,
};
// Penulis sendiri boleh menulis — kedua role sekretaris, tanpa syarat Periode.
strict_1.default.deepEqual((0, news_lifecycle_1.resolveNewsWriteRights)(owner), { canEdit: true, reason: "OWNER" });
strict_1.default.doesNotThrow(() => (0, news_lifecycle_1.assertNewsWriteOwnership)(owner));
strict_1.default.deepEqual((0, news_lifecycle_1.resolveNewsWriteRights)({ ...owner, role: client_1.CmsRole.SEKRETARIS_DIVISI }), {
    canEdit: true,
    reason: "OWNER",
});
// Satu Komisariat saja TIDAK memberi hak tulis atas draft akun lain.
strict_1.default.deepEqual((0, news_lifecycle_1.resolveNewsWriteRights)(sameKomOtherAccount), {
    canEdit: false,
    reason: "FOREIGN_AUTHOR",
});
strict_1.default.throws(() => (0, news_lifecycle_1.assertNewsWriteOwnership)(sameKomOtherAccount), /milik akun lain pada Komisariat yang sama/);
// Pesannya menjelaskan batasnya, bukan gagal senyap.
strict_1.default.throws(() => (0, news_lifecycle_1.assertNewsWriteOwnership)(sameKomOtherAccount), /hanya dapat mengubah dan mengajukan Berita yang Anda tulis sendiri/);
// Admin Global tetap pengelola penuh (termasuk penerbitan langsung).
strict_1.default.deepEqual((0, news_lifecycle_1.resolveNewsWriteRights)(adminOnForeign), { canEdit: true, reason: null });
strict_1.default.doesNotThrow(() => (0, news_lifecycle_1.assertNewsWriteOwnership)(adminOnForeign));
// Legacy tanpa authorAccountId tidak ditebak pemiliknya dan tidak dibuka luas:
// sekretaris ditolak, Admin Global tetap bisa (keputusan administrasi).
strict_1.default.deepEqual((0, news_lifecycle_1.resolveNewsWriteRights)(legacy), {
    canEdit: false,
    reason: "LEGACY_UNOWNED",
});
strict_1.default.throws(() => (0, news_lifecycle_1.assertNewsWriteOwnership)(legacy), /belum punya pemilik akun yang tercatat/);
strict_1.default.throws(() => (0, news_lifecycle_1.assertNewsWriteOwnership)({ ...legacy, role: client_1.CmsRole.SEKRETARIS_DIVISI }), /hanya Admin Global/);
strict_1.default.doesNotThrow(() => (0, news_lifecycle_1.assertNewsWriteOwnership)(adminOnLegacy));
// Id akun kosong tidak "kebetulan" cocok dengan authorAccountId null, dan
// kecocokan id bersifat persis (bukan case-insensitive).
strict_1.default.equal((0, news_lifecycle_1.resolveNewsWriteRights)({
    role: client_1.CmsRole.SEKRETARIS_UMUM,
    accountId: "",
    authorAccountId: null,
}).canEdit, false);
strict_1.default.equal((0, news_lifecycle_1.resolveNewsWriteRights)({
    role: client_1.CmsRole.SEKRETARIS_UMUM,
    accountId: "acc-a",
    authorAccountId: "acc-A",
}).canEdit, false);
// ---------------------------------------------------------------------------
// 2. Periode tertutup tidak mematikan Berita (spec bagian 12, User Story 61/62)
// ---------------------------------------------------------------------------
/*
 * Keputusan tulis Berita hanya menerima satu argumen: tidak ada parameter
 * Periode yang bisa membuatnya menolak. Penutupan Periode karena itu tidak
 * dapat menjadi gerbang tidak langsung untuk Berita.
 */
strict_1.default.equal(news_lifecycle_1.assertNewsWriteOwnership.length, 1, "keputusan tulis Berita hanya menerima satu argumen: tidak ada parameter periode");
// ADR 0016 utuh: sekretaris mengajukan langsung ke Admin, tanpa lapisan
// persetujuan Sekretaris umum tambahan.
for (const role of [client_1.CmsRole.SEKRETARIS_UMUM, client_1.CmsRole.SEKRETARIS_DIVISI]) {
    strict_1.default.doesNotThrow(() => (0, news_lifecycle_1.assertNewsRoleTransition)(role, "DRAFT", "SUBMITTED"));
    /*
     * `REJECTED -> DRAFT` bukan transisi yang dijalankan sekretaris lewat jalur
     * peran: membuka kembali draft yang ditolak terjadi lewat penyuntingan
     * (`updateDraftNews` menulis DRAFT saat pemiliknya menyimpan). Jalur transisi
     * menolaknya sebagai 403 "publisher" — yang penting di sini adalah penolakan
     * itu terjadi, bukan pesan spesifiknya.
     */
    strict_1.default.throws(() => (0, news_lifecycle_1.assertNewsRoleTransition)(role, "REJECTED", "DRAFT"), /publisher/, "membuka kembali draft ditolak ditangani penyuntingan, bukan transisi peran");
    for (const [from, to] of [
        ["DRAFT", "APPROVED"],
        ["SUBMITTED", "APPROVED"],
        ["APPROVED", "PUBLISHED"],
        ["SUBMITTED", "REJECTED"],
        ["PUBLISHED", "DRAFT"],
    ]) {
        /*
         * Sebagian pasangan ini memang bukan transisi yang sah secara struktur
         * (mis. DRAFT -> APPROVED), sehingga ditolak sebagai 409 lebih dulu;
         * sisanya ditolak sebagai 403 karena hanya penerbit yang boleh. Keduanya
         * adalah penolakan yang benar, jadi kontraknya adalah "sekretaris ditolak",
         * bukan satu kode galat tertentu.
         */
        strict_1.default.throws(() => (0, news_lifecycle_1.assertNewsRoleTransition)(role, from, to, "alasan"), (error) => {
            const status = error.status;
            strict_1.default.ok(status === 403 || status === 409, `${role} tidak boleh ${from} -> ${to} (status ${status})`);
            return true;
        }, `${role} tidak boleh ${from} -> ${to}`);
    }
}
// Admin Global tetap menjalankan seluruh lifecycle dan wajib beralasan saat menolak.
strict_1.default.doesNotThrow(() => (0, news_lifecycle_1.assertNewsRoleTransition)(client_1.CmsRole.ADMIN_GLOBAL, "SUBMITTED", "REJECTED", "catatan"));
strict_1.default.throws(() => (0, news_lifecycle_1.assertNewsRoleTransition)(client_1.CmsRole.ADMIN_GLOBAL, "SUBMITTED", "REJECTED"), /Rejection reason/);
const applyClaim = (row, claim) => {
    const { where, data } = claim;
    if (row.id !== where.id ||
        row.publicationStatus !== where.publicationStatus ||
        row.deletedAt !== where.deletedAt)
        return { count: 0 };
    row.publicationStatus = data.publicationStatus;
    if (data.rejectionReason !== undefined)
        row.rejectionReason = data.rejectionReason ?? null;
    if (data.publishedAt !== undefined)
        row.publishedAt = data.publishedAt ?? null;
    return { count: 1 };
};
const submission = {
    id: "news-1",
    publicationStatus: "SUBMITTED",
    deletedAt: null,
    rejectionReason: null,
    publishedAt: null,
};
const publishClaim = (0, v1_news_controller_1.buildNewsStatusClaim)({
    newsId: "news-1",
    expectedStatus: "SUBMITTED",
    nextStatus: "PUBLISHED",
    publishedAt: new Date("2027-01-05T00:00:00.000Z"),
});
// Klik ganda "Setujui & terbitkan": yang kedua tidak mengubah apa pun.
strict_1.default.equal(applyClaim(submission, publishClaim).count, 1);
strict_1.default.equal(submission.publicationStatus, "PUBLISHED");
strict_1.default.equal(applyClaim(submission, publishClaim).count, 0);
strict_1.default.equal(submission.publicationStatus, "PUBLISHED");
strict_1.default.equal(submission.publishedAt?.toISOString(), "2027-01-05T00:00:00.000Z");
// Balapan reviewer: klaim yang statusnya sudah berubah tidak menang.
const claimedElsewhere = { ...submission, publicationStatus: "DRAFT" };
strict_1.default.equal(applyClaim(claimedElsewhere, publishClaim).count, 0);
strict_1.default.equal(claimedElsewhere.publicationStatus, "DRAFT");
// Berita terhapus lunak tidak bisa diterbitkan lewat klaim.
const removed = { ...submission, deletedAt: new Date() };
strict_1.default.equal(applyClaim(removed, publishClaim).count, 0);
// Penolakan wajib beralasan dan tidak menyentuh publishedAt.
const rejectClaim = (0, v1_news_controller_1.buildNewsStatusClaim)({
    newsId: "news-1",
    expectedStatus: "SUBMITTED",
    nextStatus: "REJECTED",
    rejectionReason: "Perbaiki atribusi",
});
const toReject = { ...submission, publicationStatus: "SUBMITTED" };
strict_1.default.equal(applyClaim(toReject, rejectClaim).count, 1);
strict_1.default.equal(toReject.rejectionReason, "Perbaiki atribusi");
strict_1.default.equal("publishedAt" in rejectClaim.data, false);
// ---------------------------------------------------------------------------
// 4. Controller sebenarnya di atas double Prisma
// ---------------------------------------------------------------------------
const responseDouble = () => {
    const res = {
        locals: { requestId: "test-request" },
        body: undefined,
        json(value) {
            res.body = value;
            return value;
        },
        setHeader() {
            return undefined;
        },
    };
    return res;
};
const sessionDouble = (account) => ({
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
const newsRecord = (overrides = {}) => ({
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
/**
 * Pasang double Prisma untuk jalur tulis Berita.
 *
 * Default setiap operasi tulis adalah "melempar + catat", sehingga jalur yang
 * seharusnya DITOLAK tidak bisa lolos sebagai sukses tanpa efek. Kasus yang
 * memang boleh menulis menggantinya lewat `expect`.
 */
const withPrismaDouble = async (record, operation) => {
    const writes = [];
    const unexpected = (name) => async () => {
        writes.push(name);
        throw new Error(`unexpected write: ${name}`);
    };
    const slots = [];
    const expect = (path, value) => {
        const [root, member] = path.split(".");
        const target = prisma_1.prisma[root];
        if (slots.every((slot) => slot.path !== path))
            slots.push({ path, original: target[member] });
        target[member] = value;
    };
    const original = {
        findUnique: prisma_1.prisma.news.findUnique,
        update: prisma_1.prisma.news.update,
        updateMany: prisma_1.prisma.news.updateMany,
        findUniqueOrThrow: prisma_1.prisma.news.findUniqueOrThrow,
        create: prisma_1.prisma.news.create,
        auditCreate: prisma_1.prisma.auditEvent.create,
        assetFindMany: prisma_1.prisma.newsCoverAsset.findMany,
        assetCount: prisma_1.prisma.newsCoverAsset.count,
        assetUpdateMany: prisma_1.prisma.newsCoverAsset.updateMany,
        komFindUnique: prisma_1.prisma.commissariat.findUnique,
    };
    try {
        prisma_1.prisma.news.findUnique = async () => ({ ...record });
        prisma_1.prisma.news.update = unexpected("news.update");
        prisma_1.prisma.news.updateMany = unexpected("news.updateMany");
        prisma_1.prisma.news.findUniqueOrThrow = unexpected("news.findUniqueOrThrow");
        prisma_1.prisma.news.create = unexpected("news.create");
        prisma_1.prisma.auditEvent.create = unexpected("auditEvent.create");
        prisma_1.prisma.newsCoverAsset.findMany = async () => [];
        prisma_1.prisma.newsCoverAsset.count = async () => 0;
        prisma_1.prisma.newsCoverAsset.updateMany = unexpected("newsCoverAsset.updateMany");
        prisma_1.prisma.commissariat.findUnique = async () => ({ name: "ITS" });
        await operation({ writes, expect });
    }
    finally {
        for (const slot of slots) {
            const [root, member] = slot.path.split(".");
            prisma_1.prisma[root][member] =
                slot.original;
        }
        prisma_1.prisma.news.findUnique = original.findUnique;
        prisma_1.prisma.news.update = original.update;
        prisma_1.prisma.news.updateMany = original.updateMany;
        prisma_1.prisma.news.findUniqueOrThrow = original.findUniqueOrThrow;
        prisma_1.prisma.news.create = original.create;
        prisma_1.prisma.auditEvent.create = original.auditCreate;
        prisma_1.prisma.newsCoverAsset.findMany = original.assetFindMany;
        prisma_1.prisma.newsCoverAsset.count = original.assetCount;
        prisma_1.prisma.newsCoverAsset.updateMany = original.assetUpdateMany;
        prisma_1.prisma.commissariat.findUnique = original.komFindUnique;
    }
};
const ITS_SECRETARY = {
    id: "acc-a",
    role: client_1.CmsRole.SEKRETARIS_UMUM,
    name: "Sekretaris ITS",
    commissariatId: "kom-its",
    // Periode penugasan sudah DITUTUP: Berita tetap boleh berjalan.
    periodId: "period-its-2025-2026-closed",
};
const ITS_SECRETARY_DIVISI = {
    id: "acc-b",
    role: client_1.CmsRole.SEKRETARIS_DIVISI,
    name: "Sekretaris Divisi ITS",
    commissariatId: "kom-its",
    periodId: "period-its-2025-2026-closed",
};
const PENS_SECRETARY = {
    id: "acc-c",
    role: client_1.CmsRole.SEKRETARIS_UMUM,
    name: "Sekretaris PENS",
    commissariatId: "kom-pens",
    periodId: "period-pens-2025-2026",
};
const ADMIN = {
    id: "acc-admin",
    role: client_1.CmsRole.ADMIN_GLOBAL,
    name: "Admin Global",
    commissariatId: null,
    periodId: null,
};
const requestDouble = (account, body = {}) => ({
    cmsSession: sessionDouble(account),
    params: { id: "news-1" },
    query: {},
    body,
    file: undefined,
});
const main = async () => {
    // 4a. Draft milik akun lain pada Komisariat yang sama: 403 tanpa penulisan.
    await withPrismaDouble(newsRecord(), async ({ writes }) => {
        await strict_1.default.rejects(() => (0, v1_news_controller_1.updateDraftNews)(requestDouble(ITS_SECRETARY_DIVISI, { title: "Diubah" }), responseDouble()), /milik akun lain pada Komisariat yang sama/);
        strict_1.default.deepEqual(writes, [], "permintaan ditolak tidak boleh menulis apa pun");
    });
    // 4b. Draft legacy tanpa pemilik: 403 untuk sekretaris (tidak ditebak, tidak dibuka).
    await withPrismaDouble(newsRecord({ authorAccountId: null }), async ({ writes }) => {
        await strict_1.default.rejects(() => (0, v1_news_controller_1.updateDraftNews)(requestDouble(ITS_SECRETARY, { title: "Diubah" }), responseDouble()), /belum punya pemilik akun yang tercatat/);
        strict_1.default.deepEqual(writes, []);
    });
    // 4c. Beda Komisariat: 403 (aturan scope existing tetap berlaku).
    await withPrismaDouble(newsRecord(), async ({ writes }) => {
        await strict_1.default.rejects(() => (0, v1_news_controller_1.updateDraftNews)(requestDouble(PENS_SECRETARY, { title: "Diubah" }), responseDouble()), /outside the active CMS scope/);
        strict_1.default.deepEqual(writes, []);
    });
    // 4d. Pengajuan draft milik akun lain: 403 sebelum menyentuh aset/status.
    await withPrismaDouble(newsRecord(), async ({ writes }) => {
        await strict_1.default.rejects(() => (0, v1_news_controller_1.transitionNews)(requestDouble(ITS_SECRETARY_DIVISI, { status: "SUBMITTED" }), responseDouble()), /milik akun lain pada Komisariat yang sama/);
        strict_1.default.deepEqual(writes, []);
    });
    // 4e. Pengajuan draft legacy: 403 dan pesannya menunjuk keputusan administrasi.
    await withPrismaDouble(newsRecord({ authorAccountId: null }), async ({ writes }) => {
        await strict_1.default.rejects(() => (0, v1_news_controller_1.transitionNews)(requestDouble(ITS_SECRETARY, { status: "SUBMITTED" }), responseDouble()), /belum punya pemilik akun yang tercatat/);
        strict_1.default.deepEqual(writes, []);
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
    ]) {
        await withPrismaDouble(newsRecord({ publicationStatus: from }), async ({ writes }) => {
            await strict_1.default.rejects(() => (0, v1_news_controller_1.transitionNews)(requestDouble(ITS_SECRETARY, { status: to }), responseDouble()), /publisher/);
            strict_1.default.deepEqual(writes, []);
        });
    }
    // Sekretaris juga tidak bisa menolak pengajuan rekan sekomisariat.
    await withPrismaDouble(newsRecord({ publicationStatus: "SUBMITTED", authorAccountId: "acc-a" }), async ({ writes }) => {
        await strict_1.default.rejects(() => (0, v1_news_controller_1.transitionNews)(requestDouble(ITS_SECRETARY_DIVISI, {
            status: "REJECTED",
            rejectionReason: "x",
        }), responseDouble()), /publisher/);
        strict_1.default.deepEqual(writes, []);
    });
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
            await (0, v1_news_controller_1.updateDraftNews)(requestDouble(ADMIN, { title: "Diubah Admin" }), responseDouble());
            strict_1.default.deepEqual(writes, ["news.update", "auditEvent.create"]);
        });
    }
    // 4h. Berita terbit/bukan-draft tidak bisa disunting lewat jalur draft: draft
    //     save dan unggah media tidak pernah mengubah Berita yang sudah tayang.
    for (const status of [
        "PUBLISHED",
        "SUBMITTED",
        "APPROVED",
        "ARCHIVED",
    ]) {
        await withPrismaDouble(newsRecord({ publicationStatus: status }), async ({ writes }) => {
            await strict_1.default.rejects(() => (0, v1_news_controller_1.updateDraftNews)(requestDouble(ITS_SECRETARY, { title: "Diubah" }), responseDouble()), /Only editable News drafts can be updated/);
            strict_1.default.deepEqual(writes, []);
        });
    }
    /*
     * 4i. Periode penugasan CLOSED tidak menghalangi pembuatan draft Berita baru,
     *     untuk KEDUA role sekretaris (ADR 0016).
     */
    for (const account of [ITS_SECRETARY, ITS_SECRETARY_DIVISI]) {
        await withPrismaDouble(newsRecord(), async ({ writes, expect }) => {
            expect("news.create", async ({ data }) => {
                writes.push("news.create");
                strict_1.default.equal(data.publicationStatus, "DRAFT");
                strict_1.default.equal(data.authorAccountId, account.id, "penulis dari sesi, bukan body");
                strict_1.default.equal(data.commissariatId, "kom-its", "Komisariat dari scope akun");
                strict_1.default.equal(data.publisher, "ITS");
                // Tidak ada field Periode/Divisi pada Berita.
                strict_1.default.equal("periodId" in data, false);
                strict_1.default.equal("divisionId" in data, false);
                return { ...newsRecord(), ...data };
            });
            expect("auditEvent.create", async () => {
                writes.push("auditEvent.create");
                return {};
            });
            await (0, v1_news_controller_1.createDraftNews)(requestDouble(account, {
                title: "Berita setelah periode ditutup",
                excerpt: "E",
                content: "C",
            }), responseDouble());
            strict_1.default.deepEqual(writes, ["news.create", "auditEvent.create"]);
        });
    }
    /*
     * 4j. Kanal GenBI Jatim: Admin Global tanpa assignment menulis Berita dengan
     *     commissariatId null dan publisher null — tidak ditempelkan ke Komisariat
     *     mana pun, dan tidak ada Periode/Divisi yang dipaksakan.
     */
    await withPrismaDouble(newsRecord({ commissariatId: null }), async ({ writes, expect }) => {
        expect("news.create", async ({ data }) => {
            writes.push("news.create");
            strict_1.default.equal(data.commissariatId, null);
            strict_1.default.equal(data.publisher, null);
            strict_1.default.equal(data.authorAccountId, "acc-admin");
            strict_1.default.equal(data.author, "GenBI Jatim", "kanal pusat memakai nama kanal");
            strict_1.default.equal("periodId" in data, false);
            strict_1.default.equal("divisionId" in data, false);
            return { ...newsRecord(), ...data };
        });
        expect("auditEvent.create", async () => {
            writes.push("auditEvent.create");
            return {};
        });
        await (0, v1_news_controller_1.createDraftNews)(requestDouble(ADMIN, { title: "Kabar pusat", excerpt: "E", content: "C" }), responseDouble());
        strict_1.default.deepEqual(writes, ["news.create", "auditEvent.create"]);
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
            await strict_1.default.rejects(() => (0, v1_news_controller_1.createDraftNews)(requestDouble(ADMIN, {
                title: "X",
                excerpt: "E",
                content: "C",
                ...injected,
            }), responseDouble()), (error) => typeof error === "object" &&
                error !== null &&
                error.status === 400);
            strict_1.default.deepEqual(writes, []);
        });
    }
    console.log("t13-news-ownership: ok");
};
main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
});
