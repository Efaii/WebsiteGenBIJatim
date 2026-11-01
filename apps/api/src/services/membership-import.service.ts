import crypto from "crypto";
import path from "path";
import XLSX from "@e965/xlsx";
import {
  ImportPreviewStatus,
  ImportRowClassification,
  MembershipChangeKind,
  MembershipChangeSource,
  MembershipChangeStatus,
  MembershipStatus,
  Prisma,
  PublicationStatus,
} from "@prisma/client";
import { prisma } from "../lib/prisma";
import { ApiError } from "../lib/api-error";
import { CmsSession } from "../middlewares/cms-session.middleware";
import { assertScopeAccess } from "./cms-scope.service";
import {
  assertPeriodMutationAccess,
  registerPeriodInventoryProvider,
  registerPeriodWorkResolver,
  withPeriodMutation,
  type PeriodWorkResolver,
} from "./period-lifecycle.service";
import { buildMembershipPreviewCommitClaim } from "./membership-import-claim";
import {
  approveMembershipChangesTx,
  cancelMembershipChangesTx,
  readMembershipDirectoryPreview,
  saveMembershipChangeTx,
  submitMembershipChangesTx,
} from "./membership-change.service";
import {
  canonicalCommissariatSlug,
  MEMBERSHIP_EXPECTED_COUNTS,
  MEMBERSHIP_EXPECTED_TOTAL,
  MEMBERSHIP_RELEASE_PERIOD,
  normalizeMembershipDivision,
} from "../domain/membership-release";
import {
  BLOCKING_IMPORT_CLASSIFICATIONS as DOMAIN_BLOCKING_IMPORT_CLASSIFICATIONS,
  PURGEABLE_IMPORT_PREVIEW_STATUSES as DOMAIN_PURGEABLE_IMPORT_PREVIEW_STATUSES,
  RETAINED_IMPORT_PREVIEW_STATUSES as DOMAIN_RETAINED_IMPORT_PREVIEW_STATUSES,
  classifyImportRow as classifyImportRowDomain,
  collectUnresolvedDivisionValues,
  importPreviewExpiresAt,
  importRawValueKey,
  importRowProblemMessage,
  isImportPeriodReady as isImportPeriodReadyDomain,
  LARGE_IMPORT_ROW_THRESHOLD,
  matchImportIdentity,
  normalizeImportRawValue,
  planImportBatchGate,
  planImportMappingDecisions,
  purgeRetentionDecision,
  resolveImportDivision,
  tallyImportRowCounts,
  toImportCountColumns,
  type ImportApprovedAlias,
  type ImportDivisionCatalogEntry,
  type ImportPreviewMapping,
  type ImportRowCounts,
} from "../domain/membership-import";
import {
  markImportMappingsPromotedTx,
  promoteImportMappingsTx,
  readApprovedImportAliases,
} from "./membership-import-alias.service";

/*
 * ============================================================================
 * Impor Awardee ber-scope (T08 / #122)
 * ============================================================================
 *
 * TIGA JANJI YANG MENGIKAT SELURUH BERKAS INI:
 *
 * 1. BARIS LIVE TIDAK PERNAH DITULIS DARI SINI. Commit batch hanya membuat
 *    USULAN (`MembershipChange`, `source: IMPORT`) lewat seam T07; hanya
 *    persetujuan batch yang mempromosikannya. Awardee yang sudah TERBIT tetap
 *    tayang di halaman publik selama pengajuan dan peninjauan.
 * 2. PEMETAAN DIVISI DIIKATKAN PADA PRATINJAU. Pilihan operator disimpan di
 *    `MembershipImportMapping` milik pratinjau itu, sehingga validasi dan
 *    simpan-draft selesai tanpa ronde persetujuan alias terselubung. Alias
 *    reusable baru lahir ketika batch DISETUJUI.
 * 3. TIDAK ADA SIMPAN SEBAGIAN. Satu baris bermasalah membatalkan seluruh
 *    commit; satu nilai Divisi yang belum dipetakan juga.
 *
 * Aturan domain yang menentukan nasib baris hidup di `domain/membership-import`
 * (bebas I/O, teruji tanpa database). Berkas ini hanya orkestrasi: transaksi,
 * lock Periode, dan audit.
 */

const MAX_BYTES = 10 * 1024 * 1024;
const MAX_ROWS = 10_000;
export const REQUIRED_HEADERS = [
  "komisariat",
  "nama",
  "jabatan",
  "divisi",
  "prodi",
] as const;
const aliases: Record<string, string> = {
  "nama lengkap": "nama",
  "program studi": "prodi",
};

export type ParsedRow = {
  rowNumber: number;
  rawValues: Record<string, unknown>;
  normalized: {
    komisariat: string;
    nama: string;
    jabatan: string;
    divisi: string | null;
    prodi: string;
  };
};

export {
  canonicalCommissariatSlug,
  normalizeMembershipDivision,
} from "../domain/membership-release";

export const EXPECTED_MEMBERSHIP_COUNTS = MEMBERSHIP_EXPECTED_COUNTS;

export const EXPECTED_MEMBERSHIP_TOTAL = MEMBERSHIP_EXPECTED_TOTAL;

export type ImportScope = { commissariatId: string; periodId: string };

/**
 * Klasifikasi baris yang menghalangi penyimpanan seluruh batch.
 *
 * Nilainya milik domain (`domain/membership-import`), diekspor ulang di sini
 * supaya pemanggil lama (`membership-import-scope.test.ts`, UI) tidak putus.
 */
export const BLOCKING_IMPORT_CLASSIFICATIONS: readonly ImportRowClassification[] =
  DOMAIN_BLOCKING_IMPORT_CLASSIFICATIONS;

/** Scope impor hanya lengkap bila kedua ID canonical terisi. */
export const isCompleteImportScope = (  scope:
    | { commissariatId?: string | null; periodId?: string | null }
    | null
    | undefined,
): scope is ImportScope => Boolean(scope?.commissariatId && scope?.periodId);

/** Periode difilter ke komisariat pemiliknya; identitas tetap ID canonical. */
export const filterPeriodsByCommissariat = <
  T extends { commissariatId: string },
>(
  periods: readonly T[],
  commissariatId: string,
): T[] =>
  commissariatId
    ? periods.filter((period) => period.commissariatId === commissariatId)
    : [];

/**
 * Opsi komisariat diturunkan dari Periode yang benar-benar ada, sehingga UI
 * tidak pernah menawarkan komisariat tanpa scope nyata.
 */
export const commissariatOptionsFromPeriods = <
  T extends { commissariatId: string; commissariatName: string },
>(
  periods: readonly T[],
): Array<{ id: string; name: string }> => {
  const seen = new Map<string, string>();
  for (const period of periods) {
    if (!seen.has(period.commissariatId))
      seen.set(period.commissariatId, period.commissariatName);
  }
  return [...seen.entries()].map(([id, name]) => ({ id, name }));
};

/** Pratinjau hanya sah dipakai pada scope tempat ia dibuat. */
export const isPreviewScopeCompatible = (
  previewScope: ImportScope | null | undefined,
  requestedScope: ImportScope | null | undefined,
): boolean =>
  Boolean(previewScope) &&
  isCompleteImportScope(previewScope) &&
  isCompleteImportScope(requestedScope) &&
  previewScope!.commissariatId === requestedScope!.commissariatId &&
  previewScope!.periodId === requestedScope!.periodId;

/** Klasifikasi baris kanonik dari kode error yang dikumpulkan saat pratinjau. */
export const classifyImportRow = classifyImportRowDomain;

/** Jumlah baris bermasalah pada ringkasan sebuah pratinjau. */
export const previewBlockingRowCount = (summary: {
  invalidCount: number;
  ambiguousCount: number;
  duplicateCount: number;
}): number =>
  summary.invalidCount + summary.ambiguousCount + summary.duplicateCount;

/** True bila batch tidak boleh disimpan, walau sebagian (tidak ada partial commit). */
export const hasBlockingImportRows = (summary: {
  invalidCount: number;
  ambiguousCount: number;
  duplicateCount: number;
}): boolean => previewBlockingRowCount(summary) > 0;

/**
 * Penghalang tingkat baris sebagai lapisan kedua: menjaga agar counter
 * pratinjau yang tidak sinkron tidak pernah meloloskan batch bermasalah, dan
 * menutup jalur commit langsung lewat API.
 */
export const countBlockingClassificationRows = (
  rows: ReadonlyArray<{ classification: string }>,
): number =>
  rows.filter((row) =>
    (BLOCKING_IMPORT_CLASSIFICATIONS as readonly string[]).includes(
      row.classification,
    ),
  ).length;

/** Batch dengan baris bermasalah tidak boleh disimpan sebagian. */
export const previewHasBlockingRows = (preview: {
  invalidCount: number;
  ambiguousCount: number;
  duplicateCount: number;
  rows: ReadonlyArray<{ classification: string }>;
}): boolean =>
  hasBlockingImportRows(preview) ||
  countBlockingClassificationRows(preview.rows) > 0;

/**
 * Gerbang akses scope pratinjau impor. Murni (tanpa query) supaya aturan
 * "sekretaris tidak boleh melampaui penugasannya" dapat diuji tanpa DB.
 */
export const assertImportScopeAccess = (
  session: CmsSession,
  scope: ImportScope,
) => assertScopeAccess(session, scope, "write");

export type CmsPeriodOption = {
  id: string;
  label: string;
  commissariatId: string;
  commissariatName: string;
  /**
   * Jumlah Divisi pada periode ini. Impor Awardee memetakan kolom `Divisi`
   * berkas ke Divisi scope, jadi periode tanpa Divisi tidak mungkin dipakai
   * dan tidak boleh ditawarkan seolah siap pakai.
   */
  divisionCount?: number;
};

export type ImportScopeResolution =
  | { ok: true; scope: ImportScope }
  | {
      ok: false;
      reason: "INCOMPLETE_SCOPE" | "INVALID_SCOPE" | "PERIOD_NOT_READY";
    };

/**
 * Apakah sebuah Periode siap dipakai impor Awardee.
 *
 * Impor memetakan kolom `Divisi` berkas ke Divisi pada scope, jadi Periode
 * tanpa Divisi selalu menghasilkan setiap baris INVALID (UNMAPPED_DIVISION).
 * Periode seperti itu harus ditandai "belum siap", bukan ditawarkan seolah
 * bisa dipakai.
 */
export const isImportPeriodReady = (period: CmsPeriodOption): boolean =>
  isImportPeriodReadyDomain(period);

/**
 * Tentukan scope impor final dari penugasan akun + pilihan yang diminta,
 * hanya memakai Period yang benar-benar ada. ADMIN_GLOBAL wajib memilih
 * komisariat dan periode secara eksplisit; SEKRETARIS_UMUM selalu dikunci
 * ke penugasan akunnya dan permintaan scope lain ditolak.
 */
export const resolveImportScope = (
  role: string,
  accountScope: ImportScope | null,
  requested: { commissariatId?: string | null; periodId?: string | null },
  periods: readonly CmsPeriodOption[],
): ImportScopeResolution => {
  if (role !== "ADMIN_GLOBAL") {
    if (!isCompleteImportScope(accountScope))
      return { ok: false, reason: "INCOMPLETE_SCOPE" };
    if (isCompleteImportScope(requested) && !isPreviewScopeCompatible(requested, accountScope))
      return { ok: false, reason: "INVALID_SCOPE" };
    return { ok: true, scope: accountScope };
  }
  if (!isCompleteImportScope(requested))
    return { ok: false, reason: "INCOMPLETE_SCOPE" };
  const period = periods.find((item) => item.id === requested.periodId);
  if (!period || period.commissariatId !== requested.commissariatId)
    return { ok: false, reason: "INVALID_SCOPE" };
  /*
   * Periode tanpa Divisi tidak dapat dipetakan, jadi ditolak di gerbang yang
   * sama dengan validasi scope — pesannya bisa dibedakan di UI.
   */
  if (!isImportPeriodReady(period))
    return { ok: false, reason: "PERIOD_NOT_READY" };
  return { ok: true, scope: requested };
};

const text = (value: unknown) => {
  if (typeof value === "string" || typeof value === "number")
    return String(value).replace(/\s+/g, " ").trim();
  return "";
};

const normalizeHeader = (value: unknown) =>
  aliases[text(value).toLowerCase()] ?? text(value).toLowerCase();
/** Identitas baris DI DALAM berkas; bukan keputusan bahwa dua baris satu orang. */
export const buildImportRowIdentity = (row: {
  komisariat: string;
  nama: string;
  prodi: string;
}): string =>
  [
    normalizeImportRawValue(row.komisariat).toLowerCase(),
    normalizeImportRawValue(row.nama).toLowerCase(),
    normalizeImportRawValue(row.prodi).toLowerCase(),
  ].join("|");
type WorkbookParseOptions = { periodLabel?: string };

export const parseMembershipWorkbook = (
  buffer: Buffer,
  options: WorkbookParseOptions = {},
): { rows: ParsedRow[]; hash: string; sourceSheet: string } => {
  if (buffer.length > MAX_BYTES)
    throw new ApiError("VALIDATION_ERROR", "Import file exceeds 10 MB.", 400, {
      file: ["Maximum 10 MB"],
    });
  if (!buffer.subarray(0, 2).equals(Buffer.from("PK")))
    throw new ApiError(
      "UNSUPPORTED_MEDIA_TYPE",
      "Only valid XLSX workbooks are supported.",
      415,
    );
  const hash = crypto.createHash("sha256").update(buffer).digest("hex");
  const workbook = XLSX.read(buffer, {
    type: "buffer",
    cellFormula: false,
    cellDates: false,
  });
  const validSheets = workbook.SheetNames.filter((name) => {
    const rows = XLSX.utils.sheet_to_json<unknown[]>(workbook.Sheets[name], {
      header: 1,
      blankrows: false,
      defval: null,
    });
    const headers = (rows[0] ?? []).map(normalizeHeader);
    return REQUIRED_HEADERS.every((header) => headers.includes(header));
  });
  if (validSheets.length !== 1)
    throw new ApiError(
      "VALIDATION_ERROR",
      validSheets.length
        ? "Workbook contains multiple valid sheets."
        : "Workbook has no valid sheet headers.",
      400,
      { sheet: [validSheets.length ? "AMBIGUOUS_SHEET" : "INVALID_HEADER"] },
    );
  const matrix = XLSX.utils.sheet_to_json<unknown[]>(
    workbook.Sheets[validSheets[0]],
    { header: 1, blankrows: true, defval: null },
  );
  const headers = (matrix[0] as unknown[]).map(normalizeHeader);
  const duplicateHeaders = headers.filter(
    (header, index) => headers.indexOf(header) !== index,
  );
  if (
    duplicateHeaders.length ||
    headers.some((header) => !REQUIRED_HEADERS.includes(header as never))
  )
    throw new ApiError(
      "VALIDATION_ERROR",
      "Workbook headers are invalid.",
      400,
      { header: ["INVALID_HEADER"] },
    );
  const data = matrix
    .slice(1)
    .flatMap((row, index) =>
      (row as unknown[]).some((cell) => text(cell))
        ? [{ row, rowNumber: index + 2 }]
        : [],
    );
  if (data.length > MAX_ROWS)
    throw new ApiError(
      "VALIDATION_ERROR",
      "Workbook exceeds 10,000 data rows.",
      400,
    );
  return {
    hash,
    sourceSheet: validSheets[0],
    rows: data.map(({ row, rowNumber }) => {
      const values = Object.fromEntries(
        headers.map((header, column) => [header, (row as unknown[])[column]]),
      );
      const commissariatSlug = canonicalCommissariatSlug(values.komisariat);
      return {
        rowNumber,
        rawValues: values,
        normalized: {
          komisariat: text(values.komisariat),
          nama: text(values.nama),
          jabatan: text(values.jabatan),
          divisi: normalizeMembershipDivision(values.divisi, {
            commissariatSlug,
            periodLabel: options.periodLabel,
          }),
          prodi: text(values.prodi),
        },
      };
    }),
  };
};

export type MembershipSourceValidation = {
  valid: boolean;
  errors: string[];
  totalRows: number;
  expectedTotalRows: number | null;
  commissariatCounts: Record<string, number>;
  expectedCommissariatCounts: Record<string, number> | null;
  divisionCounts: Record<string, Record<string, number>>;
  noDivisionCount: number;
  duplicateRows: number[];
  rejectedRows: Array<{
    rowNumber: number;
    errors: string[];
    normalized: ParsedRow["normalized"];
  }>;
  normalizationRules: Record<
    string,
    { normalized: string; count: number; rowNumbers: number[] }
  >;
  noDivisionCounts: Record<string, number>;
};

export const validateMembershipSource = (
  parsed: { rows: ParsedRow[]; sourceSheet: string },
  options: {
    expectedTotalRows?: number | null;
    expectedCommissariatCounts?: Record<string, number> | null;
    expectedNoDivisionCount?: number | null;
    expectedDivisionNames?: Record<string, readonly string[]> | null;
    requireDivisionCatalog?: boolean;
  } = {},
): MembershipSourceValidation => {
  const expectedTotalRows = options.expectedTotalRows ?? null;
  const expectedCommissariatCounts = options.expectedCommissariatCounts ?? null;
  const expectedNoDivisionCount = options.expectedNoDivisionCount ?? null;
  const expectedDivisionNames = options.expectedDivisionNames ?? null;
  const errors: string[] = [];
  const commissariatCounts: Record<string, number> = {};
  const divisionCounts: Record<string, Record<string, number>> = {};
  const duplicateRows: number[] = [];
  const rejectedRows: MembershipSourceValidation["rejectedRows"] = [];
  const seen = new Map<string, number>();
  const normalizationRules: MembershipSourceValidation["normalizationRules"] =
    {};
  const noDivisionCounts: Record<string, number> = {};

  if (parsed.sourceSheet !== "Data Final")
    errors.push(`INVALID_SOURCE_SHEET:${parsed.sourceSheet}`);
  if (expectedTotalRows !== null && parsed.rows.length !== expectedTotalRows)
    errors.push(`ROW_COUNT_MISMATCH:${parsed.rows.length}`);
  if (options.requireDivisionCatalog && !expectedDivisionNames)
    errors.push("DIVISION_CATALOG_REQUIRED");

  parsed.rows.forEach((row) => {
    const rowErrors: string[] = [];
    const slug = canonicalCommissariatSlug(row.normalized.komisariat);
    if (!slug) rowErrors.push("INVALID_COMMISSARIAT");
    if (!row.normalized.nama) rowErrors.push("INVALID_NAME");
    if (!row.normalized.jabatan) rowErrors.push("INVALID_POSITION");
    if (!row.normalized.prodi) rowErrors.push("INVALID_STUDY_PROGRAM");

    if (slug) {
      commissariatCounts[slug] = (commissariatCounts[slug] ?? 0) + 1;
      divisionCounts[slug] ??= {};
      const division = row.normalized.divisi ?? "-";
      divisionCounts[slug][division] =
        (divisionCounts[slug][division] ?? 0) + 1;
      noDivisionCounts[slug] ??= 0;
      if (!row.normalized.divisi)
        noDivisionCounts[slug] = (noDivisionCounts[slug] ?? 0) + 1;
      if (
        row.normalized.divisi &&
        expectedDivisionNames &&
        (!expectedDivisionNames[slug] ||
          !expectedDivisionNames[slug].includes(row.normalized.divisi))
      )
        rowErrors.push("INVALID_DIVISION");
    }

    const rawDivision = text(row.rawValues.divisi);
    if (
      rawDivision &&
      row.normalized.divisi &&
      rawDivision !== row.normalized.divisi
    ) {
      const current = normalizationRules[rawDivision] ?? {
        normalized: row.normalized.divisi,
        count: 0,
        rowNumbers: [],
      };
      current.count += 1;
      current.rowNumbers.push(row.rowNumber);
      normalizationRules[rawDivision] = current;
    }

    const identity = `${slug ?? row.normalized.komisariat.toLowerCase()}|${row.normalized.nama.toLowerCase()}|${row.normalized.prodi.toLowerCase()}`;
    const previousRow = seen.get(identity);
    if (previousRow) {
      rowErrors.push("DUPLICATE_ROW");
      duplicateRows.push(row.rowNumber);
    } else {
      seen.set(identity, row.rowNumber);
    }

    if (rowErrors.length)
      rejectedRows.push({
        rowNumber: row.rowNumber,
        errors: rowErrors,
        normalized: row.normalized,
      });
  });

  if (expectedCommissariatCounts) {
    for (const [slug, expected] of Object.entries(expectedCommissariatCounts)) {
      if ((commissariatCounts[slug] ?? 0) !== expected)
        errors.push(
          `COMMISSARIAT_COUNT_MISMATCH:${slug}:${commissariatCounts[slug] ?? 0}`,
        );
    }
    for (const slug of Object.keys(commissariatCounts)) {
      if (!(slug in expectedCommissariatCounts))
        errors.push(`UNEXPECTED_COMMISSARIAT:${slug}`);
    }
  }

  if (rejectedRows.length) errors.push(`REJECTED_ROWS:${rejectedRows.length}`);
  const noDivisionCount = parsed.rows.filter(
    (row) => row.normalized.divisi === null,
  ).length;
  if (
    expectedNoDivisionCount !== null &&
    noDivisionCount !== expectedNoDivisionCount
  )
    errors.push(`NO_DIVISION_COUNT_MISMATCH:${noDivisionCount}`);

  return {
    valid: errors.length === 0,
    errors,
    totalRows: parsed.rows.length,
    expectedTotalRows,
    commissariatCounts,
    expectedCommissariatCounts,
    divisionCounts,
    noDivisionCount,
    noDivisionCounts,
    duplicateRows,
    rejectedRows,
    normalizationRules,
  };
};

const assertImportScope = async (
  session: CmsSession,
  commissariatId: string,
  periodId: string,
) => {
  // Urutan penting: otorisasi penugasan diperiksa lebih dulu supaya percobaan
  // melampaui scope akun tetap menghasilkan 403, bukan 400 bentuk scope.
  assertImportScopeAccess(session, { commissariatId, periodId });
  // Reject closed uploads before parsing; final preview persistence locks/checks again.
  await withPeriodMutation(session, { commissariatId, periodId }, async () => undefined);
  const [commissariat, period] = await Promise.all([
    prisma.commissariat.findUnique({ where: { id: commissariatId } }),
    prisma.period.findFirst({ where: { id: periodId, commissariatId } }),
  ]);
  if (!commissariat || !period)
    throw new ApiError("VALIDATION_ERROR", "Import scope is invalid.", 400, {
      scope: ["INVALID_SCOPE"],
    });
  const assignment = session.cmsAccount.assignments[0];
  const accountScope =
    assignment?.commissariatId && assignment.periodId
      ? {
          commissariatId: assignment.commissariatId,
          periodId: assignment.periodId,
        }
      : null;
  const resolution = resolveImportScope(
    session.cmsAccount.role,
    accountScope,
    { commissariatId, periodId },
    [
      {
        id: period.id,
        label: period.label,
        commissariatId,
        commissariatName: commissariat.name,
      },
    ],
  );
  if (!resolution.ok)
    throw new ApiError("VALIDATION_ERROR", "Import scope is invalid.", 400, {
      scope: [resolution.reason],
    });
  return { commissariat, period };
};

/**
 * Katalog Divisi resmi satu scope.
 *
 * Dipakai tiga kali dengan hasil yang sama: membangun template, meresolusi
 * setiap baris pratinjau, dan memvalidasi pilihan yang dikirim operator. Satu
 * sumber berarti sebuah nilai tidak dapat "dikenali" saat pratinjau lalu
 * "tidak dikenal" saat commit.
 */
const readDivisionCatalog = async (input: {
  commissariatId: string;
  periodId: string;
}): Promise<ImportDivisionCatalogEntry[]> =>
  (
    await prisma.division.findMany({
      where: {
        commissariatId: input.commissariatId,
        periodId: input.periodId,
      },
      orderBy: { name: "asc" },
      select: { id: true, name: true },
    })
  ).map((division) => ({ id: division.id, name: division.name }));

/** Pilihan operator yang tersimpan pada satu pratinjau. */
const readPreviewMappings = async (
  previewId: string,
): Promise<ImportPreviewMapping[]> =>
  (
    await prisma.membershipImportMapping.findMany({
      where: { previewId },
      orderBy: { rawValue: "asc" },
      select: { rawValue: true, divisionId: true, divisionName: true },
    })
  ).map((mapping) => ({
    rawValue: mapping.rawValue,
    divisionId: mapping.divisionId,
    divisionName: mapping.divisionName,
  }));

/** Pilihan operator dari `tx` (jalur tulis memakai transaksi yang sama). */
const readPreviewMappingsTx = async (
  tx: Prisma.TransactionClient,
  previewId: string,
): Promise<ImportPreviewMapping[]> =>
  (
    await tx.membershipImportMapping.findMany({
      where: { previewId },
      orderBy: { rawValue: "asc" },
      select: { rawValue: true, divisionId: true, divisionName: true },
    })
  ).map((mapping) => ({
    rawValue: mapping.rawValue,
    divisionId: mapping.divisionId,
    divisionName: mapping.divisionName,
  }));

/**
 * Kolom hitungan pada `MembershipImportPreview`.
 *
 * Satu penerjemah supaya nama kolom database dan nama field domain tidak
 * pernah berbeda antara jalur unggah dan jalur pemetaan ulang.
 */
const toCountColumns = toImportCountColumns;

/**
 * Nilai mentah Divisi dari baris pratinjau yang tersimpan.
 *
 * Dibaca dari `rawValues` (bukan `normalizedValues`) karena nilai MENTAH-lah
 * yang dipetakan operator: nilai yang sudah dinormalisasi aturan rilis lama
 * tidak boleh tampil sebagai nilai berkas.
 */
const rawDivisionOfRow = (rawValues: unknown): string => {
  const record = (rawValues ?? {}) as Record<string, unknown>;
  return normalizeImportRawValue(record.divisi);
};

/** Bentuk baris pratinjau yang dibaca untuk penilaian ulang. */
const toParsedRow = (row: {
  rowNumber: number;
  rawValues: unknown;
  normalizedValues: unknown;
}): ParsedRow => {
  const raw = (row.rawValues ?? {}) as Record<string, unknown>;
  const normalized = (row.normalizedValues ?? {}) as Record<string, unknown>;
  const pick = (value: unknown): string =>
    typeof value === "string" ? value : normalizeImportRawValue(value);
  return {
    rowNumber: row.rowNumber,
    rawValues: raw,
    normalized: {
      komisariat: pick(normalized.komisariat),
      nama: pick(normalized.nama),
      jabatan: pick(normalized.jabatan),
      divisi: normalized.divisi ? pick(normalized.divisi) : null,
      prodi: pick(normalized.prodi),
    },
  };
};

/**
 * Katalog Divisi resmi satu pratinjau.
 *
 * Diambil dari scope pratinjau, bukan dari klien: target pemetaan harus milik
 * Komisariat–Periode yang benar, dan pemeriksaan itu tidak boleh bergantung
 * pada apa yang dikirim pemanggil.
 */
const readPreviewContext = async (preview: {
  id: string;
  commissariatId: string;
  periodId: string;
}) => {
  const [commissariat, period, catalog, aliases] = await Promise.all([
    prisma.commissariat.findUniqueOrThrow({
      where: { id: preview.commissariatId },
      select: { id: true, name: true, slug: true },
    }),
    prisma.period.findUniqueOrThrow({
      where: { id: preview.periodId },
      select: { id: true, label: true },
    }),
    readDivisionCatalog({
      commissariatId: preview.commissariatId,
      periodId: preview.periodId,
    }),
    readApprovedImportAliases(prisma, {
      commissariatId: preview.commissariatId,
      periodId: preview.periodId,
    }),
  ]);
  return { commissariat, period, catalog, aliases };
};

export type ImportRowAssessment = {
  row: ParsedRow;
  problems: string[];
  classification: ImportRowClassification;
  matchedMembershipId: string | null;
  divisionId: string | null;
  divisionName: string | null;
  divisionVia: string | null;
  /** Nilai mentah Divisi apa adanya, supaya UI dapat menampilkan asalnya. */
  rawDivision: string;
  changedFields: string[];
};

/**
 * Nilai seluruh baris terhadap satu scope.
 *
 * Fungsi ini adalah SATU-SATUNYA tempat nasib baris ditentukan, dan ia dipakai
 * ulang oleh dua jalur berbeda:
 *
 *   - `createMembershipPreview` (menilai berkas yang baru diunggah);
 *   - `updateMembershipImportMappings` (menilai ulang berkas yang SAMA setelah
 *     operator memilih pemetaan Divisi).
 *
 * Karena penilaian ulang memakai berkas yang sudah tersimpan, sebuah pilihan
 * pemetaan TIDAK memerlukan unggah ulang dan tidak dapat menghasilkan angka
 * yang berbeda dari yang dilihat operator.
 */
const assessImportRows = (input: {
  rows: readonly ParsedRow[];
  catalog: readonly ImportDivisionCatalogEntry[];
  aliases: readonly ImportApprovedAlias[];
  mappings: readonly ImportPreviewMapping[];
  /** Nama & slug Komisariat scope, untuk memeriksa kolom Komisariat. */
  commissariat: { name: string; slug: string };
  /** Komisariat boleh juga dikenali lewat alias ADMIN yang sudah disetujui. */
  commissariatAliasValues: readonly string[];
  existing: readonly {
    id: string;
    name: string;
    position: string;
    studyProgram: string;
    divisionId: string | null;
  }[];
}): ImportRowAssessment[] => {
  const seenIdentities = new Set<string>();
  return input.rows.map((row) => {
    const problems: string[] = [];
    const rawDivision = normalizeImportRawValue(row.rawValues.divisi);

    const knownCommissariatValues = [
      input.commissariat.name,
      input.commissariat.slug,
      ...input.commissariatAliasValues,
    ].map((value) => normalizeImportRawValue(value).toLowerCase());
    if (
      row.normalized.komisariat &&
      !knownCommissariatValues.includes(
        normalizeImportRawValue(row.normalized.komisariat).toLowerCase(),
      )
    )
      problems.push("INVALID_COMMISSARIAT");
    if (!row.normalized.nama) problems.push("INVALID_ROW");
    if (!row.normalized.jabatan) problems.push("INVALID_ROW");
    if (!row.normalized.prodi) problems.push("INVALID_ROW");

    /*
     * Resolusi Divisi: exact → pilihan pratinjau → alias scope. Nilai nonempty
     * yang tidak dikenali menjadi UNMAPPED_DIVISION, BUKAN Divisi kosong —
     * mengosongkannya diam-diam akan menghapus Divisi orang tanpa jejak.
     */
    const division = resolveImportDivision({
      rawValue: rawDivision,
      catalog: input.catalog,
      aliases: input.aliases,
      mappings: input.mappings,
    });
    if (division.status === "UNKNOWN") problems.push("UNMAPPED_DIVISION");

    const identity = buildImportRowIdentity({
      komisariat: row.normalized.komisariat,
      nama: row.normalized.nama,
      prodi: row.normalized.prodi,
    });
    if (seenIdentities.has(identity)) problems.push("DUPLICATE_IN_FILE");
    seenIdentities.add(identity);

    /*
     * Identitas: nama + prodi yang cocok dengan LEBIH DARI SATU entri live
     * memblokir baris. Menggabungkan orang berbeda menimpa data orang lain dan
     * tidak dapat dibatalkan operator.
     */
    const match = matchImportIdentity(
      { nama: row.normalized.nama, prodi: row.normalized.prodi },
      input.existing,
    );
    if (match.kind === "AMBIGUOUS") problems.push("AMBIGUOUS_MATCH");
    const matched =
      match.kind === "ONE"
        ? (input.existing.find((item) => item.id === match.membershipId) ?? null)
        : null;

    const targetDivisionId = division.divisionId;
    const changedFields =
      matched && problems.length === 0
        ? [
            ...(matched.name !== row.normalized.nama ? ["name"] : []),
            ...(matched.position !== row.normalized.jabatan ? ["position"] : []),
            ...(matched.studyProgram !== row.normalized.prodi
              ? ["studyProgram"]
              : []),
            ...((matched.divisionId ?? null) !== (targetDivisionId ?? null)
              ? ["division"]
              : []),
          ]
        : [];

    return {
      row,
      problems,
      classification: classifyImportRowDomain({
        errors: problems,
        hasMatch: Boolean(matched),
        unchanged: Boolean(matched) && changedFields.length === 0,
      }),
      matchedMembershipId: matched?.id ?? null,
      divisionId: targetDivisionId,
      divisionName: division.divisionName,
      divisionVia: division.via,
      rawDivision,
      changedFields,
    };
  });
};

/**
 * Scope untuk membangun template impor.
 *
 * Memakai gerbang yang SAMA dengan pratinjau (`assertImportScope`): template
 * tidak boleh menjadi jalur belakang untuk membaca daftar Divisi scope lain,
 * dan Periode yang belum punya Divisi harus ditolak di sini juga — template
 * tanpa Divisi akan menuntun operator ke berkas yang pasti gagal.
 */
export const readDivisionCatalogForImport = async (
  session: CmsSession,
  commissariatId: string,
  periodId: string,
): Promise<{
  commissariatName: string;
  periodLabel: string;
  divisions: Array<{ name: string }>;
  approvedAliases: Array<{ rawValue: string; divisionName: string }>;
}> => {
  const { commissariat, period } = await assertImportScope(
    session,
    commissariatId,
    periodId,
  );
  const catalog = await readDivisionCatalog({ commissariatId, periodId });
  if (catalog.length === 0)
    throw new ApiError(
      "VALIDATION_ERROR",
      `Periode ${period.label} belum memiliki Divisi, jadi template impor belum dapat dipakai pada periode ini. Lengkapi Divisi periode tersebut lebih dulu.`,
      400,
      { scope: ["PERIOD_NOT_READY"] },
    );
  const aliases = await readApprovedImportAliases(prisma, {
    commissariatId,
    periodId,
  });
  const divisionNameById = new Map(catalog.map((item) => [item.id, item.name]));
  return {
    commissariatName: commissariat.name,
    periodLabel: period.label,
    divisions: catalog.map((item) => ({ name: item.name })),
    approvedAliases: aliases
      .map((alias) => ({
        rawValue: alias.rawValue,
        divisionName: alias.divisionId
          ? (divisionNameById.get(alias.divisionId) ?? "")
          : "",
      }))
      .filter((alias) => alias.divisionName),
  };
};

export const createMembershipPreview = async (
  session: CmsSession,
  buffer: Buffer,
  sourceFilename: string,
  commissariatId: string,
  periodId: string,
) => {
  const { commissariat, period } = await assertImportScope(
    session,
    commissariatId,
    periodId,
  );
  /*
   * Gerbang kesiapan periode: tanpa Divisi, setiap baris pasti gagal dipetakan
   * (UNMAPPED_DIVISION). Menolak di sini memberi pesan yang dapat ditindaklanjuti
   * dan mencegah batch "3 baris bermasalah" yang membingungkan pengguna.
   */
  const catalog = await readDivisionCatalog({ commissariatId, periodId });
  if (catalog.length === 0)
    throw new ApiError(
      "VALIDATION_ERROR",
      `Periode ${period.label} belum memiliki Divisi, jadi impor Awardee belum dapat dipakai pada periode ini. Lengkapi Divisi periode tersebut lebih dulu, lalu unggah ulang berkas.`,
      400,
      { scope: ["PERIOD_NOT_READY"] },
    );
  const parsed = parseMembershipWorkbook(buffer, { periodLabel: period.label });
  /*
   * Hanya alias SCOPE dan alias lintas scope eksplisit milik Admin yang dibaca.
   * Alias Komisariat–Periode lain tidak pernah masuk ke resolusi baris.
   */
  const aliases = await readApprovedImportAliases(prisma, {
    commissariatId,
    periodId,
  });
  const commissariatAliasValues = (
    await prisma.membershipImportAlias.findMany({
      where: {
        kind: "COMMISSARIAT",
        approved: true,
        OR: [
          { commissariatId, periodId },
          { commissariatId: null, periodId: null },
        ],
      },
      select: { rawValue: true },
    })
  ).map((alias) => alias.rawValue);
  const existing = await prisma.membership.findMany({
    where: { commissariatId, periodId },
    select: {
      id: true,
      name: true,
      position: true,
      studyProgram: true,
      divisionId: true,
      contentVersion: true,
      updatedAt: true,
    },
  });
  const assessments = assessImportRows({
    rows: parsed.rows,
    catalog,
    aliases,
    mappings: [],
    commissariat,
    commissariatAliasValues,
    existing,
  });
  const counts = tallyImportRowCounts(assessments);
  const baselineById = new Map(existing.map((item) => [item.id, item]));
  const createdAt = new Date();
  const preview = await withPeriodMutation(
    session,
    { commissariatId, periodId },
    (tx) =>
      tx.membershipImportPreview.create({
        data: {
          cmsAccountId: session.cmsAccount.id,
          commissariatId,
          periodId,
          sourceFilename: path.basename(sourceFilename),
          sourceFileHash: parsed.hash,
          status: "PREVIEW_READY",
          totalRows: counts.totalRows,
          ...toCountColumns(counts),
          expiresAt: importPreviewExpiresAt(createdAt),
          rows: {
            create: assessments.map((item) => ({
              rowNumber: item.row.rowNumber,
              rawValues: item.row.rawValues as object,
              normalizedValues: item.row.normalized as object,
              classification: item.classification,
              errorCode: item.problems[0],
              errorMessage: item.problems
                .map((problem) => importRowProblemMessage(problem))
                .join(" "),
              matchedMembershipId: item.matchedMembershipId ?? undefined,
              mappedDivisionId: item.divisionId ?? undefined,
              baselineUpdatedAt: item.matchedMembershipId
                ? (baselineById.get(item.matchedMembershipId)?.updatedAt ?? null)
                : null,
              /*
               * Jam staleness yang sebenarnya. Disimpan per baris supaya baris
               * yang tidak punya pasangan live tetap null dan tidak pernah
               * dianggap "cocok" secara keliru.
               */
              baselineContentVersion: item.matchedMembershipId
                ? (baselineById.get(item.matchedMembershipId)?.contentVersion ??
                  null)
                : null,
            })),
          },
        },
      }),
  );
  return {
    previewId: preview.id,
    sourceFileHash: parsed.hash,
    sourceSheet: parsed.sourceSheet,
    expiresAt: preview.expiresAt,
    ...counts,
    mappings: [],
    /**
     * Keputusan pemetaan yang harus diambil operator sebelum batch dapat
     * disimpan. Kosong berarti tidak ada yang menghalangi.
     */
    mappingDecisions: planImportMappingDecisions({
      rows: assessments.map((item) => ({
        rawValue: item.rawDivision,
        rowNumber: item.row.rowNumber,
      })),
      catalog,
      aliases,
      mappings: [],
    }),
    divisions: catalog,
    rows: assessments.map((item) => ({
      rowNumber: item.row.rowNumber,
      classification: item.classification,
      errors: item.problems,
      problems: item.problems.map((problem) => ({
        code: problem,
        message: importRowProblemMessage(problem),
      })),
      rawValues: item.row.rawValues,
      normalizedValues: item.row.normalized,
      rawDivision: item.rawDivision,
      matchedMembershipId: item.matchedMembershipId,
      mappedDivisionId: item.divisionId,
      mappedDivisionName: item.divisionName,
      divisionVia: item.divisionVia,
    })),
  };
};

/**
 * Pratinjau DIREKTORI PUBLIK untuk satu batch impor.
 *
 * Sekretaris umum harus meninjau DUA hal sebelum menyimpan: perubahan datanya,
 * dan bagaimana direktori publik akan terlihat. Yang kedua tidak dapat
 * disimpulkan dari tabel input mentah — ia harus disusun memakai komposisi yang
 * SAMA dengan halaman publik, kalau tidak bentuk pratinjaunya bisa berbeda dari
 * hasil akhirnya.
 *
 * Karena itu fungsi ini tidak menyusun ulang apa pun: ia menyerahkan pekerjaan
 * ke `readMembershipDirectoryPreview` milik T07 (yang memang satu-satunya
 * komposisi direktori prospektif) dengan ID usulan yang lahir dari baris batch
 * ini. Yang ditambahkan hanyalah penanda batch, supaya layar dapat menjelaskan
 * bahwa angka ini milik batch tertentu.
 *
 * Baris BARU dari batch ini belum terbit (barisnya DRAFT), jadi T07
 * melaporkannya di `pendingRows` beserta alasannya — bukan disamarkan seolah
 * sudah tampil. Itu memang keadaan yang benar: batch yang belum disetujui tidak
 * mengubah direktori publik.
 *
 * Membaca saja: tidak ada klaim dan tidak ada penerbitan.
 */
export const readMembershipImportDirectoryPreview = async (
  session: CmsSession,
  previewId: string,
) => {
  const preview = await prisma.membershipImportPreview.findUnique({
    where: { id: previewId },
    include: { rows: { select: { id: true }, orderBy: { rowNumber: "asc" } } },
  });
  if (!preview)
    throw new ApiError("NOT_FOUND", "Import preview not found.", 404);
  if (session.cmsAccount.role !== "ADMIN_GLOBAL") {
    if (preview.cmsAccountId !== session.cmsAccount.id)
      throw new ApiError("FORBIDDEN", "Preview belongs to another account.", 403);
    assertImportScopeAccess(session, {
      commissariatId: preview.commissariatId,
      periodId: preview.periodId,
    });
  }
  const changes = await prisma.membershipChange.findMany({
    where: { sourceImportRowId: { in: preview.rows.map((row) => row.id) } },
    select: { id: true },
    orderBy: { createdAt: "asc" },
  });
  const composed = await readMembershipDirectoryPreview(session, {
    periodId: preview.periodId,
    changeIds: changes.length ? changes.map((change) => change.id) : undefined,
  });
  const mappings = await readPreviewMappings(preview.id);
  return {
    batch: {
      id: preview.id,
      status: preview.status,
      sourceFilename: preview.sourceFilename,
      /** Usulan yang ikut di-overlay; nol berarti batch belum mengubah apa pun. */
      proposedChangeCount: changes.length,
      /** Pemetaan yang dipakai batch ini, supaya hasilnya dapat ditelusuri. */
      mappings,
      /** Batch tanpa usulan (semua baris UNCHANGED) tidak mengubah direktori. */
      changesPublicDirectory: changes.length > 0,
    },
    ...composed,
  };
};

/* ------------------------------------------------------------------ *
 * Pemetaan Divisi pada pratinjau
 * ------------------------------------------------------------------ */

/**
 * Satu pilihan pemetaan yang dikirim operator.
 *
 * `rawValue` adalah nilai apa adanya dari berkas; pencocokannya memakai kunci
 * normalisasi yang sama dengan resolusi baris, jadi variasi spasi/kapitalisasi
 * tidak membuat operator harus memilih dua kali.
 */
export type ImportMappingInput = { rawValue: unknown; divisionId: unknown };

/** Ringkasan pratinjau lengkap untuk halaman admin. */
export type MembershipImportDetail = {
  preview: {
    id: string;
    status: ImportPreviewStatus;
    sourceFilename: string;
    commissariatId: string;
    periodId: string;
    periodLabel: string;
    commissariatName: string;
    expiresAt: string;
    committedAt: string | null;
    createdAt: string;
    counts: ImportRowCounts;
    rejectionReason: string | null;
  };
  /** Pemetaan yang tersimpan pada pratinjau ini. */
  mappings: ImportPreviewMapping[];
  /** Nilai yang MASIH belum dipetakan; kosong berarti siap disimpan. */
  mappingDecisions: ReturnType<typeof planImportMappingDecisions>;
  divisions: ImportDivisionCatalogEntry[];
  /**
   * Gerbang aksi yang dihitung SERVER.
   *
   * UI memakai nilai yang sama untuk mengaktifkan tombol, tetapi server tetap
   * memanggilnya lagi di dalam transaksinya — tombol yang tampak aktif tidak
   * pernah ditolak dengan alasan yang tidak terlihat pengguna.
   */
  gate: ReturnType<typeof planImportBatchGate>;
  rows: Array<{
    rowNumber: number;
    classification: ImportRowClassification;
    problems: Array<{ code: string; message: string }>;
    rawValues: unknown;
    normalizedValues: unknown;
    rawDivision: string;
    matchedMembershipId: string | null;
    matchedMembershipName: string | null;
    mappedDivisionId: string | null;
    mappedDivisionName: string | null;
    divisionVia: string | null;
    baselineContentVersion: number | null;
    /** Isi live sekarang, untuk membandingkan "sebelum" secara jujur. */
    live: {
      name: string;
      position: string;
      studyProgram: string;
      divisionName: string | null;
    } | null;
    /** Field yang benar-benar berbeda dari baris live. */
    changedFields: string[];
  }>;
};

/**
 * Baca pratinjau lengkap dengan pemetaan dan penilaian ulang.
 *
 * Penilaian ulang sengaja dilakukan SETIAP KALI dibaca, bukan disimpan sebagai
 * angka beku: baris live dapat berubah (koreksi Admin) dan pemetaan dapat
 * ditambahkan, dan halaman yang menampilkan angka basi akan menyesatkan
 * reviewer. Angka yang tersimpan tetap diperbarui oleh jalur tulis.
 */
export const readMembershipImportDetail = async (
  session: CmsSession,
  previewId: string,
): Promise<MembershipImportDetail> => {
  const preview = await prisma.membershipImportPreview.findUnique({
    where: { id: previewId },
    include: { rows: { orderBy: { rowNumber: "asc" } } },
  });
  if (!preview)
    throw new ApiError("NOT_FOUND", "Import preview not found.", 404);
  /*
   * Non-admin hanya boleh membaca pratinjau scope-nya sendiri. Admin Global
   * boleh membaca lintas scope (ia memang mengelola antrean), tetapi tetap
   * hanya membaca: tidak ada tulis di jalur ini.
   */
  if (session.cmsAccount.role !== "ADMIN_GLOBAL") {
    if (preview.cmsAccountId !== session.cmsAccount.id)
      throw new ApiError("FORBIDDEN", "Preview belongs to another account.", 403);
    assertImportScopeAccess(session, {
      commissariatId: preview.commissariatId,
      periodId: preview.periodId,
    });
  }

  const { commissariat, period, catalog, aliases } = await readPreviewContext({
    id: preview.id,
    commissariatId: preview.commissariatId,
    periodId: preview.periodId,
  });
  const mappings = await readPreviewMappings(preview.id);
  const existing = await prisma.membership.findMany({
    where: {
      commissariatId: preview.commissariatId,
      periodId: preview.periodId,
    },
    select: {
      id: true,
      name: true,
      position: true,
      studyProgram: true,
      divisionId: true,
      contentVersion: true,
      updatedAt: true,
    },
  });
  const commissariatAliasValues = (
    await prisma.membershipImportAlias.findMany({
      where: {
        kind: "COMMISSARIAT",
        approved: true,
        OR: [
          {
            commissariatId: preview.commissariatId,
            periodId: preview.periodId,
          },
          { commissariatId: null, periodId: null },
        ],
      },
      select: { rawValue: true },
    })
  ).map((alias) => alias.rawValue);
  const assessments = assessImportRows({
    rows: preview.rows.map(toParsedRow),
    catalog,
    aliases,
    mappings,
    commissariat,
    commissariatAliasValues,
    existing,
  });
  const counts = tallyImportRowCounts(assessments);
  const liveById = new Map(existing.map((item) => [item.id, item]));
  const divisionNameById = new Map(catalog.map((item) => [item.id, item.name]));
  const unresolved = collectUnresolvedDivisionValues({
    rawValues: preview.rows.map((row) => rawDivisionOfRow(row.rawValues)),
    catalog,
    aliases,
    mappings,
  });
  const now = new Date();
  const rejectionReason = readRejectionReason(preview.finalReport);

  return {
    preview: {
      id: preview.id,
      status: preview.status,
      sourceFilename: preview.sourceFilename,
      commissariatId: preview.commissariatId,
      periodId: preview.periodId,
      periodLabel: period.label,
      commissariatName: commissariat.name,
      expiresAt: preview.expiresAt.toISOString(),
      committedAt: preview.committedAt?.toISOString() ?? null,
      createdAt: preview.createdAt.toISOString(),
      counts,
      rejectionReason,
    },
    mappings,
    mappingDecisions: planImportMappingDecisions({
      rows: preview.rows.map((row) => ({
        rawValue: rawDivisionOfRow(row.rawValues),
        rowNumber: row.rowNumber,
      })),
      catalog,
      aliases,
      mappings,
    }),
    divisions: catalog,
    gate: planImportBatchGate({
      status: preview.status,
      expiresAt: preview.expiresAt,
      counts,
      unresolvedDivisionValues: unresolved,
      now,
    }),
    rows: assessments.map((item) => {
      const live = item.matchedMembershipId
        ? (liveById.get(item.matchedMembershipId) ?? null)
        : null;
      return {
        rowNumber: item.row.rowNumber,
        classification: item.classification,
        problems: item.problems.map((problem) => ({
          code: problem,
          message: importRowProblemMessage(problem),
        })),
        rawValues: item.row.rawValues,
        normalizedValues: item.row.normalized,
        rawDivision: item.rawDivision,
        matchedMembershipId: item.matchedMembershipId,
        matchedMembershipName: live?.name ?? null,
        mappedDivisionId: item.divisionId,
        mappedDivisionName: item.divisionName,
        divisionVia: item.divisionVia,
        baselineContentVersion: live?.contentVersion ?? null,
        live: live
          ? {
              name: live.name,
              position: live.position,
              studyProgram: live.studyProgram,
              divisionName: live.divisionId
                ? (divisionNameById.get(live.divisionId) ?? null)
                : null,
            }
          : null,
        changedFields: item.changedFields,
      };
    }),
  };
};

/** Catatan penolakan batch dari `finalReport`; bentuk lama tetap terbaca. */
const readRejectionReason = (finalReport: unknown): string | null => {
  if (!finalReport || typeof finalReport !== "object") return null;
  const value = (finalReport as { rejectionReason?: unknown }).rejectionReason;
  return typeof value === "string" && value.trim() ? value : null;
};

/**
 * Simpan pilihan pemetaan Divisi pada pratinjau, lalu nilai ulang berkasnya.
 *
 * MENGAPA DI SINI, BUKAN DI ALIAS:
 * keputusan koordinator menetapkan bahwa validasi dan simpan-draft harus selesai
 * TANPA ronde persetujuan alias terselubung. Karena itu pilihan hidup di dalam
 * scope pratinjau. Alias reusable baru lahir saat batch DISETUJUI
 * (`promoteImportMappingsTx`), dan pilihan draft/ditolak tidak pernah menjadi
 * tepercaya untuk impor berikutnya maupun scope lain.
 *
 * Penilaian ulang memakai BERKAS YANG SUDAH TERSIMPAN, jadi operator tidak
 * perlu mengunggah ulang dan angka yang dilihatnya tidak dapat berbeda dari
 * yang akan disimpan.
 */
export const updateMembershipImportMappings = async (
  session: CmsSession,
  previewId: string,
  input: { mappings: readonly ImportMappingInput[] },
) => {
  if (!Array.isArray(input.mappings))
    throw new ApiError(
      "VALIDATION_ERROR",
      "Daftar pemetaan tidak valid.",
      400,
      { mappings: ["INVALID"] },
    );
  const preview = await prisma.membershipImportPreview.findUnique({
    where: { id: previewId },
    include: { rows: { orderBy: { rowNumber: "asc" } } },
  });
  if (!preview) throw new ApiError("NOT_FOUND", "Import preview not found.", 404);
  if (preview.cmsAccountId !== session.cmsAccount.id)
    throw new ApiError("FORBIDDEN", "Preview belongs to another account.", 403);
  if (
    preview.status !== ImportPreviewStatus.PREVIEW_READY &&
    preview.status !== ImportPreviewStatus.REJECTED
  )
    throw new ApiError(
      "CONFLICT",
      "Pemetaan hanya dapat diubah selama pratinjau belum disimpan. Buat pratinjau baru untuk perubahan berikutnya.",
      409,
      { preview: ["INVALID_STATUS"] },
    );
  const { commissariat, period, catalog, aliases } = await readPreviewContext({
    id: preview.id,
    commissariatId: preview.commissariatId,
    periodId: preview.periodId,
  });
  if (catalog.length === 0)
    throw new ApiError(
      "VALIDATION_ERROR",
      `Periode ${period.label} belum memiliki Divisi. Lengkapi Divisi lebih dulu.`,
      400,
      { scope: ["PERIOD_NOT_READY"] },
    );

  /*
   * Validasi target SEBELUM menulis apa pun. Target harus Divisi di
   * Komisariat–Periode pratinjau ini; pilihan yang menunjuk scope lain ditolak
   * dengan pesan yang dapat ditindaklanjuti, bukan disimpan lalu gagal saat
   * commit.
   */
  const catalogById = new Map(catalog.map((item) => [item.id, item]));
  const rawValuesInFile = new Map(
    preview.rows.map((row) => [
      importRawValueKey(rawDivisionOfRow(row.rawValues)),
      rawDivisionOfRow(row.rawValues),
    ]),
  );
  const normalized: ImportPreviewMapping[] = [];
  const seenKeys = new Set<string>();
  for (const entry of input.mappings) {
    const key = importRawValueKey(entry.rawValue);
    if (!key) continue;
    const divisionId =
      typeof entry.divisionId === "string" ? entry.divisionId.trim() : "";
    if (!divisionId) continue;
    const target = catalogById.get(divisionId);
    if (!target)
      throw new ApiError(
        "VALIDATION_ERROR",
        "Divisi tujuan pemetaan tidak termasuk Komisariat–Periode pratinjau ini.",
        400,
        { divisionId: ["INVALID_SCOPE"] },
      );
    if (!rawValuesInFile.has(key))
      throw new ApiError(
        "VALIDATION_ERROR",
        `Nilai "${normalizeImportRawValue(entry.rawValue)}" tidak ada di berkas ini, jadi tidak dapat dipetakan.`,
        400,
        { rawValue: ["NOT_IN_FILE"] },
      );
    if (seenKeys.has(key)) continue;
    seenKeys.add(key);
    normalized.push({
      rawValue: rawValuesInFile.get(key)!,
      divisionId: target.id,
      divisionName: target.name,
    });
  }

  await withPeriodMutation(
    session,
    { commissariatId: preview.commissariatId, periodId: preview.periodId },
    async (tx) => {
      /*
       * Ganti-himpunan, bukan tambal-sulam: pilihan yang dihapus operator harus
       * benar-benar hilang, kalau tidak sebuah nilai akan tetap terpetakan ke
       * Divisi yang sudah ia batalkan.
       */
      await tx.membershipImportMapping.deleteMany({
        where: { previewId: preview.id },
      });
      if (normalized.length)
        await tx.membershipImportMapping.createMany({
          data: normalized.map((mapping) => ({
            previewId: preview.id,
            kind: "DIVISION",
            rawValue: mapping.rawValue,
            rawValueKey: importRawValueKey(mapping.rawValue),
            divisionId: mapping.divisionId,
            divisionName: mapping.divisionName,
            commissariatId: preview.commissariatId,
            periodId: preview.periodId,
          })),
        });

      /*
       * Nilai ulang baris DAN counter di dalam transaksi yang sama dengan
       * penulisan pemetaan.
       *
       * Gerbang commit membaca `classification` baris yang TERSIMPAN plus counter
       * ringkasan pratinjau, sedangkan halaman detail menghitung ulang dari
       * pemetaan. Tanpa langkah ini keduanya berbeda: operator menyimpan pemetaan,
       * layar menyatakan batch siap, lalu commit ditolak `BLOCKING_ROWS` karena
       * barisnya masih menyimpan klasifikasi lama (F2).
       *
       * Keadaan turunan disegarkan DI SINI, bukan dihitung ulang di gerbang
       * commit: menghitung ulang di gerbang akan mengubah makna gerbang dan
       * membuat baris yang benar-benar memblokir ikut lolos.
       */
      const existingMemberships = await tx.membership.findMany({
        where: {
          commissariatId: preview.commissariatId,
          periodId: preview.periodId,
        },
        select: {
          id: true,
          name: true,
          position: true,
          studyProgram: true,
          divisionId: true,
        },
      });
      const commissariatAliasValues = (
        await tx.membershipImportAlias.findMany({
          where: {
            kind: "COMMISSARIAT",
            approved: true,
            OR: [
              {
                commissariatId: preview.commissariatId,
                periodId: preview.periodId,
              },
              { commissariatId: null, periodId: null },
            ],
          },
          select: { rawValue: true },
        })
      ).map((alias) => alias.rawValue);
      const reassessed = assessImportRows({
        rows: preview.rows.map(toParsedRow),
        catalog,
        aliases,
        mappings: normalized,
        commissariat,
        commissariatAliasValues,
        existing: existingMemberships,
      });
      const reassessedCounts = tallyImportRowCounts(reassessed);
      const storedByRowNumber = new Map(
        preview.rows.map((row) => [row.rowNumber, row]),
      );
      for (const assessment of reassessed) {
        const stored = storedByRowNumber.get(assessment.row.rowNumber);
        const next = {
          classification: assessment.classification,
          errorCode: assessment.problems[0] ?? null,
          errorMessage: assessment.problems
            .map((problem) => importRowProblemMessage(problem))
            .join(" "),
          matchedMembershipId: assessment.matchedMembershipId ?? null,
          mappedDivisionId: assessment.divisionId ?? null,
        };
        if (
          stored &&
          stored.classification === next.classification &&
          (stored.errorCode ?? null) === next.errorCode &&
          (stored.errorMessage ?? "") === next.errorMessage &&
          (stored.matchedMembershipId ?? null) === next.matchedMembershipId &&
          (stored.mappedDivisionId ?? null) === next.mappedDivisionId
        )
          continue;
        await tx.membershipImportRow.update({
          where: {
            previewId_rowNumber: {
              previewId: preview.id,
              rowNumber: assessment.row.rowNumber,
            },
          },
          data: next,
        });
      }
      await tx.membershipImportPreview.update({
        where: { id: preview.id },
        data: {
          totalRows: reassessedCounts.totalRows,
          ...toCountColumns(reassessedCounts),
        },
      });
      await tx.auditEvent.create({
        data: {
          cmsAccountId: session.cmsAccount.id,
          action: "IMPORT_MAPPING_SAVED",
          entity: "MEMBERSHIP_IMPORT",
          entityId: preview.id,
          commissariatId: preview.commissariatId,
          periodId: preview.periodId,
          metadata: {
            mappings: normalized.map((mapping) => ({
              rawValue: mapping.rawValue,
              divisionName: mapping.divisionName,
            })),
          },
        },
      });
    },
  );

  return readMembershipImportDetail(session, preview.id);
};

/**
 * Tandai pratinjau yang sudah lewat masa berlakunya.
 *
 * Dipanggil berkala; sebuah pratinjau kedaluwarsa tetap dapat dibaca operator
 * (riwayatnya berguna), tetapi commit-nya ditolak dan ia harus diunggah ulang.
 */
export const expireMembershipImportPreviews = async (now = new Date()) => {
  const expired = await prisma.membershipImportPreview.findMany({
    where: { status: "PREVIEW_READY", expiresAt: { lt: now } },
    select: { id: true, cmsAccountId: true },
  });
  if (!expired.length) return 0;
  await prisma.$transaction(async (tx) => {
    await tx.membershipImportPreview.updateMany({
      where: { id: { in: expired.map((item) => item.id) } },
      data: { status: "EXPIRED" },
    });
    await tx.auditEvent.createMany({
      data: expired.map((item) => ({
        cmsAccountId: item.cmsAccountId,
        action: "IMPORT_EXPIRED",
        entity: "MEMBERSHIP_IMPORT",
        entityId: item.id,
        newStatus: "EXPIRED",
      })),
    });
  });
  return expired.length;
};

/**
 * Status batch yang laporannya boleh dibuang setelah masa retensi.
 *
 * Nilainya milik domain (`domain/membership-import`) dan diekspor ulang di sini
 * supaya aturannya dapat diuji tanpa database sekaligus tetap dapat dibaca dari
 * modul service.
 */
export const PURGEABLE_IMPORT_PREVIEW_STATUSES =
  DOMAIN_PURGEABLE_IMPORT_PREVIEW_STATUSES;

/** Status batch yang laporannya TIDAK PERNAH dibuang. */
export const RETAINED_IMPORT_PREVIEW_STATUSES =
  DOMAIN_RETAINED_IMPORT_PREVIEW_STATUSES;

export type PurgeMembershipImportReportsResult = {
  /** Batch yang benar-benar dihapus. */
  purged: number;
  /**
   * Batch yang DILEWATI karena masih menyimpan riwayat keputusan: masih ada
   * usulan `MembershipChange` yang menunjuk barisnya.
   */
  retainedByProposal: number;
  /** Batch tua yang dilewati karena statusnya memang tidak pernah dibuang. */
  retainedByStatus: number;
};

/**
 * Buang laporan pratinjau batch yang sudah tua.
 *
 * PERUBAHAN DARI PERILAKU LAMA — dan alasannya.
 *
 * Sebelumnya fungsi ini menghapus SETIAP batch berstatus
 * EXPIRED/FAILED/APPROVED/REJECTED/COMMITTED/SUBMITTED yang lebih tua dari
 * cutoff. `MembershipImportRow` bercascade dari `MembershipImportPreview`, dan
 * `MembershipChange.sourceImportRowId` menunjuk baris impor itu. Akibatnya
 * purge dapat:
 *
 *   1. menghapus baris impor yang menjadi SATU-SATUNYA jejak asal sebuah
 *      usulan Awardee, sehingga keputusan batch kehilangan bukti berkasnya;
 *   2. memutus rantai "berkas → baris → usulan → keputusan" yang dibutuhkan
 *      saat histori dipertanyakan; dan
 *   3. MENGHAPUS batch yang masih memuat pekerjaan hidup (COMMITTED baru
 *      membuat usulan DRAFT, SUBMITTED menunggu keputusan Admin), sehingga
 *      usulan itu tercabut dari antrean review tanpa jejak.
 *
 * Aturan sekarang, dan aturannya hidup di `purgeRetentionDecision` supaya dapat
 * diuji tanpa database:
 *
 *   - batch yang masih punya usulan `MembershipChange` (lewat barisnya) TIDAK
 *     PERNAH dihapus, apa pun statusnya. Riwayat keputusan menang atas retensi;
 *   - `COMMITTED`, `SUBMITTED`, `PREVIEW_READY`, dan `STALE` tidak pernah
 *     dihapus: keempatnya masih memuat pekerjaan hidup atau keputusan yang
 *     belum final;
 *   - hanya `EXPIRED`, `FAILED`, `APPROVED`, dan `REJECTED` yang dibuang, dan
 *     hanya bila tidak ada usulan yang menunjuknya.
 *
 * Hasilnya berupa hitungan terpisah, bukan satu angka: operator dan uji harus
 * dapat membedakan "dibuang" dari "sengaja dipertahankan", sehingga retensi
 * tidak pernah tampil sebagai kegagalan senyap.
 */
export const purgeMembershipImportReports = async (
  cutoff = new Date(Date.now() - 90 * 24 * 60 * 60 * 1000),
): Promise<PurgeMembershipImportReportsResult> => {
  const candidates = await prisma.membershipImportPreview.findMany({
    where: { updatedAt: { lt: cutoff } },
    select: { id: true, status: true },
  });
  if (!candidates.length)
    return { purged: 0, retainedByProposal: 0, retainedByStatus: 0 };

  /*
   * Kandidat yang lolos saringan STATUS saja; saringan usulan diperiksa
   * sesudahnya, dan `purgeRetentionDecision` yang memutuskan akhirnya.
   */
  const statusEligible = candidates.filter(
    (preview) =>
      purgeRetentionDecision({
        status: preview.status,
        hasLinkedProposal: false,
      }) === "PURGE",
  );
  const retainedByStatus = candidates.length - statusEligible.length;
  if (!statusEligible.length)
    return { purged: 0, retainedByProposal: 0, retainedByStatus };

  /*
   * Satu query untuk seluruh kandidat: usulan yang menunjuk baris mana pun milik
   * batch ini. Batch yang punya usulan dikeluarkan dari daftar hapus, bukan
   * dihapus lalu diperiksa — urutan itu yang membuat riwayat keputusan aman
   * bahkan bila pemeriksaan di masa depan salah.
   *
   * `MembershipChange.sourceImportRowId` adalah kolom biasa tanpa foreign key
   * (model itu disegel; hubungannya sengaja tidak ditambahkan), jadi pencarian
   * dilakukan lewat ID baris, bukan lewat relasi Prisma.
   */
  const candidateRows = await prisma.membershipImportRow.findMany({
    where: { previewId: { in: statusEligible.map((item) => item.id) } },
    select: { id: true, previewId: true },
  });
  const retainedByProposalIds = new Set<string>();
  if (candidateRows.length) {
    const linkedChanges = await prisma.membershipChange.findMany({
      where: {
        sourceImportRowId: { in: candidateRows.map((row) => row.id) },
      },
      select: { sourceImportRowId: true },
    });
    const linkedRowIds = new Set(
      linkedChanges
        .map((change) => change.sourceImportRowId)
        .filter((value): value is string => Boolean(value)),
    );
    for (const row of candidateRows) {
      if (linkedRowIds.has(row.id)) retainedByProposalIds.add(row.previewId);
    }
  }
  /*
   * Putusan akhir dijalankan lewat fungsi domain yang sama dengan yang diuji,
   * sehingga daftar status dan urutan prioritasnya tidak dapat berbeda antara
   * uji dan produksi.
   */
  const toDelete = statusEligible
    .filter(
      (preview) =>
        purgeRetentionDecision({
          status: preview.status,
          hasLinkedProposal: retainedByProposalIds.has(preview.id),
        }) === "PURGE",
    )
    .map((item) => item.id);

  /*
   * Penghapusan tetap memakai status yang diizinkan di `where`, sehingga batch
   * yang berpindah ke COMMITTED/SUBMITTED di antara pembacaan dan penghapusan
   * tidak ikut terhapus.
   */
  const result = toDelete.length
    ? await prisma.membershipImportPreview.deleteMany({
        where: {
          id: { in: toDelete },
          status: { in: [...PURGEABLE_IMPORT_PREVIEW_STATUSES] },
        },
      })
    : { count: 0 };

  return {
    purged: result.count,
    retainedByProposal: retainedByProposalIds.size,
    retainedByStatus,
  };
};

const getCommittedPreviewStatus = async (
  previewId: string,
): Promise<typeof ImportPreviewStatus.COMMITTED | typeof ImportPreviewStatus.SUBMITTED | null> => {
  const current = await prisma.membershipImportPreview.findUnique({
    where: { id: previewId },
    select: { status: true },
  });
  return current?.status === ImportPreviewStatus.COMMITTED ||
    current?.status === ImportPreviewStatus.SUBMITTED
    ? current.status
    : null;
};

/**
 * Commit batch: buat USULAN, jangan sentuh baris live.
 *
 * Urutan pemeriksaan mengikat, dan setiap langkah menjelaskan MENGAPA:
 *
 * 1. kedaluwarsa → pratinjau mati, harus diunggah ulang;
 * 2. konfirmasi batch besar;
 * 3. baris bermasalah (counter DAN baris, dua lapis) → tidak ada simpan sebagian;
 * 4. pemetaan Divisi yang belum diputuskan → tidak ada nilai nonempty yang
 *    berubah menjadi kosong;
 * 5. baseline usang memakai `contentVersion` → pekerjaan yang lebih baru tidak
 *    pernah ditimpa;
 * 6. klaim compare-and-set atas status pratinjau → commit kedua tidak menulis
 *    usulan ganda.
 *
 * Seluruh pemeriksaan di atas dijalankan SEKALI LAGI di dalam transaksi, memakai
 * baris yang dibaca saat itu: antara pemeriksaan awal dan transaksi, pemetaan
 * atau isi live dapat berubah, dan memakai hasil bacaan lama akan membuat
 * jaminannya ilusi.
 */
export const commitMembershipPreview = async (
  session: CmsSession,
  previewId: string,
  options: { confirmLargeImport?: boolean; backupEvidenceId?: string } = {},
) => {
  const preview = await prisma.membershipImportPreview.findUnique({
    where: { id: previewId },
    include: { rows: true },
  });
  if (!preview)
    throw new ApiError("NOT_FOUND", "Import preview not found.", 404);
  if (preview.cmsAccountId !== session.cmsAccount.id)
    throw new ApiError("FORBIDDEN", "Preview belongs to another account.", 403);
  await withPeriodMutation(session, { commissariatId: preview.commissariatId, periodId: preview.periodId }, async () => undefined);
  if (preview.status === "COMMITTED" || preview.status === "SUBMITTED")
    return { previewId, status: preview.status, idempotent: true };
  if (preview.status === "APPROVED")
    throw new ApiError("CONFLICT", "Import batch is already approved.", 409);
  if (preview.status !== "PREVIEW_READY" && preview.status !== "REJECTED")
    throw new ApiError("CONFLICT", "Import preview cannot be committed.", 409);
  if (preview.expiresAt <= new Date()) {
    const alreadyCommitted = await getCommittedPreviewStatus(preview.id);
    if (alreadyCommitted)
      return { previewId, status: alreadyCommitted, idempotent: true };
    throw new ApiError("CONFLICT", "Import preview has expired.", 409, {
      preview: ["PREVIEW_EXPIRED"],
    });
  }
  if (
    preview.totalRows > LARGE_IMPORT_ROW_THRESHOLD &&
    (!options.confirmLargeImport || !options.backupEvidenceId?.trim())
  )
    throw new ApiError(
      "VALIDATION_ERROR",
      "Imports above 100 rows require explicit confirmation and backup evidence.",
      400,
      {
        backupEvidenceId: ["REQUIRED_FOR_LARGE_IMPORT"],
        confirmLargeImport: ["REQUIRED_FOR_LARGE_IMPORT"],
      },
    );
  if (previewHasBlockingRows(preview))
    throw new ApiError(
      "VALIDATION_ERROR",
      "Preview contains invalid rows.",
      400,
      { preview: ["BLOCKING_ROWS"] },
    );

  /*
   * Pemetaan Divisi: pilihan operator yang tersimpan pada pratinjau ini dipakai
   * untuk membangun kembali tujuan setiap baris. Nilai yang masih belum
   * dipetakan MENGHALANGI commit — tetapi TIDAK mengosongkan Divisi orang.
   */
  const context = await readPreviewContext({
    id: preview.id,
    commissariatId: preview.commissariatId,
    periodId: preview.periodId,
  });
  const mappings = await readPreviewMappings(preview.id);
  const unresolved = collectUnresolvedDivisionValues({
    rawValues: preview.rows.map((row) => rawDivisionOfRow(row.rawValues)),
    catalog: context.catalog,
    aliases: context.aliases,
    mappings,
  });
  if (unresolved.length)
    throw new ApiError(
      "VALIDATION_ERROR",
      `${unresolved.length} nilai Divisi belum dipetakan: ${unresolved
        .slice(0, 5)
        .join(", ")}${unresolved.length > 5 ? ", …" : ""}. Pilih Divisi resminya sebelum menyimpan; nilai yang tidak dikenal tidak pernah menjadi kosong otomatis.`,
      400,
      { preview: ["UNMAPPED_DIVISION"] },
    );

  const matchedIds = preview.rows
    .map((row) => row.matchedMembershipId)
    .filter((id): id is string => Boolean(id));
  if (matchedIds.length) {
    /*
     * Baseline memakai `contentVersion`, BUKAN `updatedAt`. Setiap simpan draft
     * dan setiap penulisan lain menaikkan `updatedAt` tanpa mengubah isi terbit,
     * jadi memakai `updatedAt` akan menandai batch yang sehat sebagai usang.
     */
    const current = await prisma.membership.findMany({
      where: { id: { in: matchedIds } },
      select: { id: true, contentVersion: true },
    });
    const versionById = new Map(
      current.map((item) => [item.id, item.contentVersion]),
    );
    const stale = preview.rows.some((row) => {
      if (!row.matchedMembershipId) return false;
      const currentVersion = versionById.get(row.matchedMembershipId);
      if (currentVersion === undefined) return true;
      const baseline = readBaselineContentVersion(row.baselineContentVersion);
      return baseline === null || currentVersion !== baseline;
    });
    if (stale) {
      const alreadyCommitted = await getCommittedPreviewStatus(preview.id);
      if (alreadyCommitted)
        return { previewId, status: alreadyCommitted, idempotent: true };
      const staleUpdate = await withPeriodMutation(session, { commissariatId: preview.commissariatId, periodId: preview.periodId }, (tx) => tx.membershipImportPreview.updateMany({
        where: { id: preview.id, status: preview.status },
        data: { status: ImportPreviewStatus.STALE },
      }));
      if (staleUpdate.count === 0) {
        const committedAfterRace = await getCommittedPreviewStatus(preview.id);
        if (committedAfterRace)
          return { previewId, status: committedAfterRace, idempotent: true };
      }
      throw new ApiError(
        "CONFLICT",
        "Data Awardee berubah sejak pratinjau dibuat, jadi batch ini ditandai usang. Buat pratinjau baru dari berkas yang sudah diperbarui.",
        409,
        { preview: ["PREVIEW_STALE"] },
      );
    }
  }
  const expectedStatus =
    preview.status === ImportPreviewStatus.REJECTED
      ? ImportPreviewStatus.REJECTED
      : ImportPreviewStatus.PREVIEW_READY;
  const result = await prisma.$transaction(async (tx) => {
    await assertPeriodMutationAccess(session, { commissariatId: preview.commissariatId, periodId: preview.periodId }, tx);
    const now = new Date();
    const claim = await tx.membershipImportPreview.updateMany(
      buildMembershipPreviewCommitClaim({
        previewId: preview.id,
        expectedStatus,
        now,
        backupEvidenceId: options.backupEvidenceId,
        confirmLargeImport: options.confirmLargeImport,
      }),
    );
    if (claim.count !== 1) return null;

    /*
     * Pemetaan dibaca ULANG di dalam transaksi: operator dapat menyimpan pilihan
     * baru di antara pemeriksaan di atas dan transaksi ini, dan memakai daftar
     * lama akan menulis tujuan yang sudah ia batalkan.
     */
    const txMappings = await readPreviewMappingsTx(tx, preview.id);
    const txUnresolved = collectUnresolvedDivisionValues({
      rawValues: preview.rows.map((row) => rawDivisionOfRow(row.rawValues)),
      catalog: context.catalog,
      aliases: context.aliases,
      mappings: txMappings,
    });
    if (txUnresolved.length)
      throw new ApiError(
        "VALIDATION_ERROR",
        "Pemetaan Divisi berubah saat batch disimpan. Muat ulang halaman lalu simpan lagi.",
        409,
        { preview: ["UNMAPPED_DIVISION"] },
      );

    for (const row of preview.rows) {
      const parsed = toParsedRow(row);
      const normalized = parsed.normalized;
      const division = resolveImportDivision({
        rawValue: rawDivisionOfRow(row.rawValues),
        catalog: context.catalog,
        aliases: context.aliases,
        mappings: txMappings,
      });
      const mappedDivisionId = division.divisionId;

      if (row.classification === "NEW") {
        /*
         * Entri baru tetap dibuat sebagai baris `Membership` DRAFT: ia belum
         * pernah terbit, jadi tidak ada versi publik yang perlu dilindungi.
         *
         * TAPI usulannya WAJIB dibuat di sini juga. Persetujuan batch hanya
         * mempromosikan baris yang punya `MembershipChange` bersumber IMPORT;
         * tanpa usulan, baris baru tetap `DRAFT` selamanya sementara batch
         * dilaporkan `APPROVED` dan `finalReport.committed = true` — peninjau
         * melihat sukses padahal direktori publik tidak berubah. Dua penguji
         * independen menemukan ini.
         *
         * Seam `saveMembershipChangeTx` memang dirancang untuk menerima shell
         * baris NEW (lihat parameter `membershipId`), jadi jalur impor memakai
         * primitif T07 yang sama dengan jalur manual — bukan jalur tulis kedua.
         */
        const created = await tx.membership.create({
          data: {
            commissariatId: preview.commissariatId,
            periodId: preview.periodId,
            divisionId: mappedDivisionId,
            name: normalized.nama,
            position: normalized.jabatan,
            studyProgram: normalized.prodi,
            publicationStatus: PublicationStatus.DRAFT,
            membershipStatus: MembershipStatus.ACTIVE,
          },
        });
        await saveMembershipChangeTx(tx, session, {
          source: MembershipChangeSource.IMPORT,
          sourceImportRowId: row.id,
          kind: MembershipChangeKind.CREATE,
          membershipId: created.id,
          fields: {
            name: normalized.nama,
            position: normalized.jabatan,
            studyProgram: normalized.prodi,
            divisionId: mappedDivisionId ?? null,
          },
        });
        await tx.membershipImportRow.update({
          where: { id: row.id },
          data: {
            createdMembershipId: created.id,
            mappedDivisionId: mappedDivisionId ?? null,
          },
        });
      }
      if (row.classification === "UPDATED" && row.matchedMembershipId) {
        /*
         * Commit batch TIDAK menulis ke baris live. Perubahan disimpan sebagai
         * usulan (`source: IMPORT`) sehingga Awardee yang sudah TERBIT tetap
         * tampil di halaman publik selama pengajuan dan peninjauan; hanya
         * persetujuan batch yang mempromosikannya.
         */
        const live = await tx.membership.findUnique({
          where: { id: row.matchedMembershipId },
          select: {
            id: true,
            name: true,
            position: true,
            studyProgram: true,
            divisionId: true,
          },
        });
        if (!live)
          throw new ApiError(
            "CONFLICT",
            "Awardee yang dipetakan sudah tidak ada. Buat ulang pratinjau impor.",
            409,
            { preview: ["PREVIEW_STALE"] },
          );
        await saveMembershipChangeTx(tx, session, {
          source: MembershipChangeSource.IMPORT,
          sourceImportRowId: row.id,
          kind: MembershipChangeKind.UPDATE,
          membershipId: live.id,
          fields: {
            name: normalized.nama,
            position: normalized.jabatan,
            studyProgram: normalized.prodi,
            divisionId: mappedDivisionId ?? null,
          },
        });
        await tx.membershipImportRow.update({
          where: { id: row.id },
          data: { mappedDivisionId: mappedDivisionId ?? null },
        });
      }
      if (row.classification === "UNCHANGED")
        await tx.membershipImportRow.update({
          where: { id: row.id },
          data: { mappedDivisionId: mappedDivisionId ?? null },
        });
    }
    await tx.auditEvent.create({
      data: {
        cmsAccountId: session.cmsAccount.id,
        action: "IMPORT_COMMITTED",
        entity: "MEMBERSHIP_IMPORT",
        entityId: preview.id,
        newStatus: ImportPreviewStatus.COMMITTED,
        metadata: {
          mappings: txMappings.map((mapping) => ({
            rawValue: mapping.rawValue,
            divisionName: mapping.divisionName,
          })),
          proposedChanges: preview.rows.filter(
            (row) => row.classification === "UPDATED" && row.matchedMembershipId,
          ).length,
          newMemberships: preview.rows.filter(
            (row) => row.classification === "NEW",
          ).length,
        },
      },
    });
    return { id: preview.id, status: ImportPreviewStatus.COMMITTED };
  });
  if (!result) {
    const currentStatus = await getCommittedPreviewStatus(preview.id);
    if (currentStatus)
      return { previewId, status: currentStatus, idempotent: true };
    throw new ApiError(
      "CONFLICT",
      "Import preview changed while being committed.",
      409,
    );
  }
  return { previewId: result.id, status: result.status, idempotent: false };
};

/**
 * Versi konten yang dibaca saat pratinjau dibuat.
 *
 * Kolomnya sengaja bukan foreign key dan boleh kosong pada baris warisan; nilai
 * yang tidak terbaca dianggap TIDAK DIKETAHUI, dan baseline yang tidak diketahui
 * diperlakukan sebagai usang (fail closed) alih-alih "cocok".
 */
export const readBaselineContentVersion = (value: unknown): number | null =>
  typeof value === "number" && Number.isInteger(value) && value >= 0
    ? value
    : null;

/**
 * Klaim transisi batch impor.
 *
 * `where` memuat status yang diharapkan sehingga transisi bersifat
 * compare-and-set: pengguna kedua yang membaca status lama menghasilkan
 * count 0 (konflik), bukan approval ganda. Diekspor agar kontraknya dapat
 * diuji tanpa database.
 */
export const buildImportTransitionClaim = (input: {
  previewId: string;
  expectedStatus: ImportPreviewStatus;
  nextStatus: "SUBMITTED" | "APPROVED" | "REJECTED";
  rejectionReason?: string;
}) => ({
  where: { id: input.previewId, status: input.expectedStatus },
  data: {
    status: input.nextStatus as ImportPreviewStatus,
    ...(input.nextStatus === "REJECTED"
      ? { finalReport: { rejectionReason: input.rejectionReason } }
      : {}),
  },
});

export const transitionMembershipImport = async (
  session: CmsSession,
  previewId: string,
  target: "SUBMITTED" | "APPROVED" | "REJECTED",
  reason?: string,
) => {
  if (session.cmsAccount.role !== "ADMIN_GLOBAL" && target === "APPROVED")
    throw new ApiError(
      "FORBIDDEN",
      "Only ADMIN_GLOBAL can approve imports.",
      403,
    );
  const preview = await prisma.membershipImportPreview.findUnique({
    where: { id: previewId },
    include: { rows: true },
  });
  if (!preview) throw new ApiError("NOT_FOUND", "Import batch not found.", 404);
  if (session.cmsAccount.role !== "ADMIN_GLOBAL") {
    if (preview.cmsAccountId !== session.cmsAccount.id)
      throw new ApiError(
        "FORBIDDEN",
        "Import batch belongs to another CMS account.",
        403,
      );
    assertScopeAccess(
      session,
      { commissariatId: preview.commissariatId, periodId: preview.periodId },
      "write",
    );
  }
  if (target === "SUBMITTED" && preview.status !== "COMMITTED")
    throw new ApiError(
      "CONFLICT",
      "Only committed imports can be submitted.",
      409,
    );
  if (target === "REJECTED" && (!reason || !reason.trim()))
    throw new ApiError(
      "VALIDATION_ERROR",
      "Rejection reason is required.",
      400,
    );
  if (target === "APPROVED" && preview.status !== "SUBMITTED")
    throw new ApiError(
      "CONFLICT",
      "Only submitted imports can be approved.",
      409,
    );
  const updated = await prisma.$transaction(async (tx) => {
    await assertPeriodMutationAccess(session, { commissariatId: preview.commissariatId, periodId: preview.periodId }, tx);
    if (target === "APPROVED") {
      /*
       * Pemeriksaan usang memakai `contentVersion`, jam yang sama dengan commit.
       * Memakai `updatedAt` akan menandai batch sehat sebagai usang setiap kali
       * ada simpan draft, sehingga approval yang sah gagal tanpa sebab yang
       * dapat dipahami Admin.
       */
      const matchedRows = preview.rows.filter((row) => row.matchedMembershipId);
      if (matchedRows.length) {
        const current = await tx.membership.findMany({
          where: {
            id: { in: matchedRows.map((row) => row.matchedMembershipId!) },
          },
          select: { id: true, contentVersion: true },
        });
        const versionById = new Map(
          current.map((item) => [item.id, item.contentVersion]),
        );
        const stale = matchedRows.some((row) => {
          const currentVersion = versionById.get(row.matchedMembershipId!);
          if (currentVersion === undefined) return true;
          const baseline = readBaselineContentVersion(
            row.baselineContentVersion,
          );
          return baseline === null || currentVersion !== baseline;
        });
        if (stale) {
          await tx.membershipImportPreview.update({
            where: { id: preview.id },
            data: { status: ImportPreviewStatus.STALE },
          });
          throw new ApiError(
            "CONFLICT",
            "Data Awardee berubah sejak pratinjau dibuat, jadi batch ini ditandai usang. Buat pratinjau baru dari berkas yang sudah diperbarui.",
            409,
            { preview: ["PREVIEW_STALE"] },
          );
        }
      }
    }
    /*
     * Klaim transisi memakai `updateMany` dengan status harapan supaya dua
     * admin yang menyetujui batch bersamaan tidak sama-sama menang: klaim
     * kedua membaca status yang sudah berubah dan menghasilkan count 0
     * (konflik), bukan penerbitan membership ganda. Diekspor agar kontraknya
     * dapat diuji tanpa database.
     */
    const claim = buildImportTransitionClaim({
      previewId: preview.id,
      expectedStatus: preview.status,
      nextStatus: target,
      rejectionReason: target === "REJECTED" ? reason : undefined,
    });
    const claimResult = await tx.membershipImportPreview.updateMany(claim);
    if (claimResult.count !== 1) {
      const current = await tx.membershipImportPreview.findUnique({
        where: { id: preview.id },
        select: { status: true },
      });
      throw new ApiError(
        "CONFLICT",
        `Transisi impor ke ${target} dibatalkan: batch sudah diproses pengguna lain (status terbaru ${current?.status ?? "tidak diketahui"}). Muat ulang antrean persetujuan.`,
        409,
      );
    }
    /*
     * Usulan batch lahir sebagai DRAFT saat commit; pengajuan batch-lah yang
     * memindahkannya ke SUBMITTED supaya jalur review batch tetap satu pintu
     * dan promosi di bawah menemukan status yang diharapkan.
     */
    const batchRowIds = preview.rows.map((row) => row.id);
    if (target === "SUBMITTED") {
      const drafts = await tx.membershipChange.findMany({
        where: {
          sourceImportRowId: { in: batchRowIds },
          status: MembershipChangeStatus.DRAFT,
        },
        select: { id: true },
      });
      if (drafts.length)
        await submitMembershipChangesTx(tx, session, {
          changeIds: drafts.map((change) => change.id),
        });
    }
    if (target === "APPROVED") {
      /*
       * Promosi batch memakai seam T07 yang sama dengan jalur manual: field +
       * PUBLISHED + `contentVersion` naik + keputusan + audit dalam SATU
       * transaksi, sehingga usulan yang menunggu menjadi stale secara benar.
       * Hanya baris yang punya usulan batch yang dipromosikan; baris UNCHANGED
       * tidak diubah sama sekali.
       */
      const changes = await tx.membershipChange.findMany({
        where: {
          sourceImportRowId: { in: batchRowIds },
          status: MembershipChangeStatus.SUBMITTED,
        },
        select: { id: true },
      });
      if (changes.length)
        await approveMembershipChangesTx(tx, session, {
          changeIds: changes.map((change) => change.id),
        });

      /*
       * PROMOSI ALIAS — hanya di sini, dan hanya setelah promosi usulan berhasil.
       *
       * Pilihan operator yang ikut disetujui menjadi alias scope yang dapat
       * dipakai impor berikutnya. Pilihan pada batch draft/ditolak TIDAK PERNAH
       * melewati jalur ini, sehingga tidak dapat menjadi tepercaya untuk impor
       * lain maupun untuk scope lain — keputusan koordinator yang eksplisit.
       */
      const promotions = await promoteImportMappingsTx(tx, session, {
        commissariatId: preview.commissariatId,
        periodId: preview.periodId,
        mappings: await readPreviewMappingsTx(tx, preview.id),
        catalog: await readDivisionCatalogTx(tx, {
          commissariatId: preview.commissariatId,
          periodId: preview.periodId,
        }),
      });
      await markImportMappingsPromotedTx(tx, preview.id, new Date());
      if (promotions.skipped.length)
        console.warn(
          "[membership-import] pemetaan di luar scope tidak dipromosikan",
          { previewId: preview.id, skipped: promotions.skipped },
        );
    }
    if (target === "REJECTED") {
      /*
       * Batch ditolak: usulan anaknya DIBATALKAN, bukan dibiarkan menggantung.
       *
       * Usulan yang tertinggal akan terus memegang klaim aktif atas Membership
       * (satu usulan aktif per baris), sehingga pengunggah tidak dapat
       * mengajukan perbaikan atas baris yang sama. Histori tetap utuh: baris
       * usulan tidak dihapus, hanya ditandai batal beralasan.
       */
      const active = await tx.membershipChange.findMany({
        where: {
          sourceImportRowId: { in: batchRowIds },
          status: {
            in: [
              MembershipChangeStatus.DRAFT,
              MembershipChangeStatus.SUBMITTED,
            ],
          },
        },
        select: { id: true },
      });
      if (active.length)
        await cancelMembershipChangesTx(tx, session, {
          changeIds: active.map((change) => change.id),
          reason: `Batch impor ditolak: ${reason!.trim()}`,
        });
    }
    const next = await tx.membershipImportPreview.findUniqueOrThrow({
      where: { id: preview.id },
    });
    /*
     * Audit masuk transaksi yang sama: kalau promosi di atas gagal, tidak ada
     * catatan "IMPORT_APPROVED" yang tertinggal untuk batch yang batal.
     */
    await tx.auditEvent.create({
      data: {
        cmsAccountId: session.cmsAccount.id,
        action: `IMPORT_${target}`,
        entity: "MEMBERSHIP_IMPORT",
        entityId: preview.id,
        oldStatus: preview.status,
        newStatus: next.status,
      },
    });
    return next;
  });
  return updated;
};

/**
 * Katalog Divisi dari `tx`, dipakai promosi alias di dalam transaksi approval.
 *
 * Katalog dibaca di dalam transaksi yang sama dengan penulisan alias supaya
 * targetnya tidak dapat berpindah scope di antara pemeriksaan dan penulisan.
 */
const readDivisionCatalogTx = async (
  tx: Prisma.TransactionClient,
  input: { commissariatId: string; periodId: string },
): Promise<ImportDivisionCatalogEntry[]> =>
  (
    await tx.division.findMany({
      where: {
        commissariatId: input.commissariatId,
        periodId: input.periodId,
      },
      orderBy: { name: "asc" },
      select: { id: true, name: true },
    })
  ).map((division) => ({ id: division.id, name: division.name }));

/* ------------------------------------------------------------------ *
 * Integrasi inventaris & resolusi penutupan Periode
 * ------------------------------------------------------------------ */

/**
 * Kind inventaris & resolver untuk batch impor yang belum diputuskan.
 *
 * KENAPA INI DITAMBAHKAN, padahal `periodClosureInventory` sudah menghitung
 * `imports` dan `previews` sebagai built-in:
 *
 *  - hitungan built-in hanya MELIHAT (`count`), ia tidak memberi Admin cara
 *    menyelesaikan batch terbengkalai dari layar penutupan. Provider ini
 *    menambahkan `kind` + rincian sehingga setiap batch muncul sebagai pekerjaan
 *    yang dapat diarsipkan secara eksplisit dengan alasan;
 *  - `key`-nya sengaja BERBEDA dari key built-in (`imports`/`previews`), karena
 *    `periodClosureInventory` menolak key ganda dan key built-in sudah dipakai.
 *
 * INVARIAN count/records dipenuhi dengan menghitung keduanya dari SATU pembacaan
 * yang sama: `periodClosureInventory` menolak (fail closed) provider yang
 * melaporkan jumlah berbeda dari rinciannya.
 *
 * Yang dihitung adalah batch yang MASIH menunggu keputusan manusia: `COMMITTED`
 * (belum diajukan) dan `SUBMITTED` (menunggu Admin). `PREVIEW_READY` sudah
 * terwakili built-in `previews` dan akan kedaluwarsa sendiri, jadi
 * menghitungnya lagi akan menggandakan pekerjaan yang sama.
 */
export const IMPORT_WORK_KIND = "importBatch";

export const membershipImportClosureInventory = async (
  db: Prisma.TransactionClient,
  periodId: string,
): Promise<
  Array<{
    key: string;
    label: string;
    count: number;
    kind: string;
    records: Array<{ id: string; label: string; status: string }>;
  }>
> => {
  const batches = await db.membershipImportPreview.findMany({
    where: {
      periodId,
      status: { in: ["COMMITTED", "SUBMITTED"] },
    },
    select: { id: true, sourceFilename: true, status: true },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });
  return [
    {
      key: "importBatchesAwaitingDecision",
      label: "Batch impor Awardee yang belum diputuskan",
      count: batches.length,
      kind: IMPORT_WORK_KIND,
      records: batches.map((batch) => ({
        id: batch.id,
        label: batch.sourceFilename,
        status: batch.status,
      })),
    },
  ];
};

/**
 * Resolver pengarsipan batch impor terbengkalai.
 *
 * HANYA mengubah status batch: baris `Membership` yang sudah dibuat batch itu
 * TIDAK PERNAH dihapus, diarsipkan, atau diubah. Usulan anak yang masih aktif
 * ikut dibatalkan dengan alasan yang sama, karena usulan yang menggantung akan
 * terus memegang klaim aktifnya dan memblokir perbaikan berikutnya — persis
 * seperti penolakan batch biasa.
 */
export const membershipImportWorkResolver: PeriodWorkResolver = {
  statuses: ["COMMITTED", "SUBMITTED"],
  entity: "MEMBERSHIP_IMPORT",
  async resolve(input) {
    const before = await input.db.membershipImportPreview.findFirst({
      where: { id: input.id, periodId: input.periodId },
      select: { status: true, sourceFilename: true },
    });
    if (!before) return { changed: 0 };
    const changed = (
      await input.db.membershipImportPreview.updateMany({
        where: {
          id: input.id,
          periodId: input.periodId,
          status: { in: ["COMMITTED", "SUBMITTED"] },
        },
        data: {
          status: "EXPIRED",
          finalReport: { abandonedReason: input.reason },
        },
      })
    ).count;
    return {
      changed,
      before,
      after: { status: "EXPIRED" },
      nextStatus: "EXPIRED",
    };
  },
};

/*
 * Pendaftaran dijalankan saat modul dimuat, mengikuti pola T05/T07. Penjaga
 * `periodIntegrationRegistered` membuatnya aman terhadap pemuatan ulang modul;
 * `register*` sendiri menolak duplikat, jadi pendaftaran ganda akan melempar
 * alih-alih menimpa diam-diam.
 */
let periodIntegrationRegistered = false;
const registerPeriodIntegration = () => {
  if (periodIntegrationRegistered) return;
  periodIntegrationRegistered = true;
  registerPeriodInventoryProvider(
    "awardee-import-batches",
    membershipImportClosureInventory,
  );
  registerPeriodWorkResolver(IMPORT_WORK_KIND, membershipImportWorkResolver);
};
registerPeriodIntegration();

