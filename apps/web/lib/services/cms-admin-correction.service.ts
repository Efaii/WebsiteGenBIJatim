/*
 * Kontrak klien + pembacaan browser untuk koreksi Admin pada Periode tertutup
 * (T14 / issue #128).
 */
import { API_URL } from "@/lib/api";

/*
 * Kontrak klien koreksi Admin pada periode tertutup (T14 / issue #128).
 *
 * Bentuknya adalah bentuk yang DIKEMBALIKAN server, bukan bentuk ketiga yang
 * disusun ulang di browser: `before`/`after`/`diff` sudah dihitung dan
 * disimpan server pada jejak audit, sehingga layar koreksi dan jejak audit
 * tidak dapat menampilkan perbedaan yang berbeda.
 */

export type CmsCorrectionOutcome =
  | "PREVIEW_READY"
  | "SAVED"
  | "APPLIED"
  | "CANCELLED";

export type CmsCorrectionAction =
  | "ADMIN_CORRECTION_STARTED"
  | "ADMIN_CORRECTION_SAVED"
  | "ADMIN_CORRECTION_APPLIED"
  | "ADMIN_CORRECTION_CANCELLED";

export type CmsCorrectionDiffRow = {
  field: string;
  label: string;
  before: string;
  after: string;
  changed: boolean;
};

export type CmsCorrectionEventSummary = {
  action: CmsCorrectionAction;
  at: string;
  actorAccountId: string;
};

export type CmsAdminCorrection = {
  correctionId: string;
  kind: "AWARDEE" | "PROGRAM";
  outcome: CmsCorrectionOutcome;
  reason: string;
  accountId: string;
  accountName: string | null;
  authority: "ADMIN_GLOBAL";
  scope: {
    commissariatId: string | null;
    commissariatName: string | null;
    periodId: string | null;
    periodLabel: string | null;
    lifecycleStatus: string | null;
    divisionId: string | null;
  };
  target: { entity: string; id: string; label: string };
  baselineVersion: string;
  staged: {
    proposalId: string | null;
    revisionId: string | null;
    editVersion: number | null;
    stagedVersion: string;
    publicationStatus: string | null;
  };
  before: Record<string, unknown>;
  after: Record<string, unknown>;
  diff: CmsCorrectionDiffRow[];
  applied: Record<string, unknown> | null;
  startedAt: string;
  updatedAt: string;
  appliedAt: string | null;
  cancelledAt: string | null;
  events: CmsCorrectionEventSummary[];
};

export type CmsAdminCorrectionList = {
  items: CmsAdminCorrection[];
  filters: { commissariatId: string | null; periodId: string | null };
};

/** Label yang dapat dibaca operator untuk setiap outcome. */
export const CMS_CORRECTION_OUTCOME_LABEL: Record<CmsCorrectionOutcome, string> = {
  PREVIEW_READY: "Belum ada perubahan",
  /*
   * `SAVED` dibedakan dari `PREVIEW_READY`: yang pertama berarti perubahan sudah
   * tersusun sebagai usulan/revisi dan siap diterapkan, yang kedua berarti
   * koreksi baru dibuka dan belum menyentuh apa pun.
   */
  SAVED: "Perubahan tersimpan, belum diterapkan",
  APPLIED: "Sudah diterapkan",
  CANCELLED: "Dibatalkan",
};

/**
 * Koreksi sudah punya perubahan tersimpan yang menunggu diterapkan.
 *
 * Diperiksa dari `SAVED` — bukan dari `stagedVersion` — karena server hanya
 * menulis `SAVED` setelah usulan/revisi benar-benar tersimpan, sedangkan
 * `commit` menolak koreksi yang belum sampai keadaan itu.
 */
export const cmsCorrectionHasStagedChange = (correction: CmsAdminCorrection): boolean =>
  correction.outcome === "SAVED";

export const cmsCorrectionCanCommit = (correction: CmsAdminCorrection): boolean =>
  cmsCorrectionHasStagedChange(correction) &&
  (correction.kind === "AWARDEE"
    ? Boolean(correction.staged.proposalId)
    : Boolean(correction.staged.revisionId));

export const cmsCorrectionCanCancel = (correction: CmsAdminCorrection): boolean =>
  correction.outcome === "PREVIEW_READY" || correction.outcome === "SAVED";

/** Koreksi ini masih dapat disunting isinya (belum diterapkan/dibatalkan). */
export const cmsCorrectionIsOpen = (correction: CmsAdminCorrection): boolean =>
  correction.outcome === "PREVIEW_READY" || correction.outcome === "SAVED";

/**
 * Ringkasan perubahan untuk daftar.
 *
 * Dihitung dari `diff` yang dikirim server; bila kosong, dikembalikan kalimat
 * yang menyatakan belum ada perubahan — bukan string kosong yang membuat baris
 * tampak rusak.
 */
export const cmsCorrectionDiffSummary = (correction: CmsAdminCorrection): string => {
  const changed = correction.diff.filter((row) => row.changed);
  if (!changed.length) return "Belum ada perubahan tersimpan.";
  return `${changed.length} dari ${correction.diff.length} bagian berubah: ${changed
    .map((row) => row.label)
    .join(", ")}.`;
};

/** Jejak peristiwa yang dapat dibaca operator, terbaru lebih dulu. */
export const cmsCorrectionTimeline = (
  correction: CmsAdminCorrection,
): Array<{ label: string; at: string }> => {
  const LABELS: Record<CmsCorrectionAction, string> = {
    ADMIN_CORRECTION_STARTED: "Koreksi dimulai",
    ADMIN_CORRECTION_SAVED: "Perubahan disimpan (belum diterapkan)",
    ADMIN_CORRECTION_APPLIED: "Diterapkan",
    ADMIN_CORRECTION_CANCELLED: "Dibatalkan",
  };
  return [...correction.events]
    .reverse()
    .map((event) => ({ label: LABELS[event.action] ?? event.action, at: event.at }));
};

/*
 * Pesan galat dari envelope API `{ error: { code, message, fields }, meta }`.
 *
 * Sebelumnya pemanggil memakai `payload.message ?? payload.error`. Karena
 * `payload.error` adalah OBJEK, nilai itu diteruskan sebagai "pesan" lalu
 * dirender React sebagai child, yang melempar
 * "Objects are not valid as a React child" dan menjatuhkan seluruh halaman
 * admin ke shell publik. Helper ini SELALU mengembalikan string.
 */
export const readApiErrorMessage = (payload: unknown, fallback: string): string => {
  if (!payload || typeof payload !== "object") return fallback;
  const envelope = payload as { message?: unknown; error?: unknown };
  if (typeof envelope.error === "string" && envelope.error.trim()) return envelope.error;
  if (envelope.error && typeof envelope.error === "object") {
    const nested = (envelope.error as { message?: unknown }).message;
    if (typeof nested === "string" && nested.trim()) return nested;
  }
  if (typeof envelope.message === "string" && envelope.message.trim()) return envelope.message;
  return fallback;
};

/*
 * Pembacaan dari BROWSER.
 *
 * Fungsi baca di bawah TIDAK memakai `cmsApiGet` dari `@/lib/cms-api`:
 * helper itu membaca cookie lewat `next/headers`, sehingga hanya sah di server
 * component. Berkas ini dipakai `CorrectionManager` yang ber-`"use client"`,
 * dan mengimpor helper server dari client component membuat `next build` gagal
 * dengan "You're importing a module that depends on next/headers".
 *
 * Di browser cookie sesi terkirim otomatis (`credentials: "include"`), jadi
 * tidak ada token yang dibaca atau ditempelkan di sini — dan memang tidak
 * boleh: cookie sesi tidak pernah disentuh JavaScript. `null` dipertahankan
 * sebagai arti "tidak dapat dibaca", supaya layar dapat membedakan kegagalan
 * dari daftar kosong.
 */
const API_READ_URL = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:5000/api";

const cmsCorrectionRead = async <T>(path: string): Promise<T | null> => {
  try {
    const response = await fetch(`${API_READ_URL}${path}`, {
      credentials: "include",
      cache: "no-store",
      headers: { Accept: "application/json" },
    });
    if (!response.ok) return null;
    const payload = (await response.json().catch(() => null)) as { data?: T } | null;
    return payload?.data ?? null;
  } catch {
    return null;
  }
};

export const listCmsAdminCorrections = (
  filters: { commissariatId?: string; periodId?: string } = {},
): Promise<CmsAdminCorrectionList | null> => {
  const params = new URLSearchParams();
  if (filters.commissariatId) params.set("commissariatId", filters.commissariatId);
  if (filters.periodId) params.set("periodId", filters.periodId);
  const query = params.toString();
  return cmsCorrectionRead<CmsAdminCorrectionList>(
    `/v1/cms-admin-corrections${query ? `?${query}` : ""}`,
  );
};

export const getCmsAdminCorrection = (
  correctionId: string,
): Promise<CmsAdminCorrection | null> =>
  cmsCorrectionRead<CmsAdminCorrection>(`/v1/cms-admin-corrections/${correctionId}`);

/** Satu data yang boleh dikoreksi, beserta token baseline dari server. */
export type CmsCorrectionTarget = {
  id: string;
  label: string;
  subtitle: string;
  baselineVersion: string;
  publicationStatus: string;
  executionStatus?: string;
  activeProposal?: { id: string; status: string; source: string } | null;
  activeRevision?: { id: string; publicationStatus: string } | null;
};

export type CmsCorrectionTargets = {
  period: {
    id: string;
    label: string;
    lifecycleStatus: string;
    closedAt: string | null;
    commissariatId: string;
    commissariatName: string;
    commissariatSlug: string;
  };
  awardees: CmsCorrectionTarget[];
  programs: CmsCorrectionTarget[];
};

/**
 * Data yang boleh dikoreksi pada satu Komisariat–Periode tertutup.
 *
 * Token baseline dihitung server; layar hanya meneruskannya. Karena itu
 * pemanggil TIDAK PERNAH menyusun token sendiri — kalau ia menyusunnya, koreksi
 * dapat dimulai dari baseline yang tidak pernah ada.
 */
export const listCmsAdminCorrectionTargets = async (
  periodId: string,
  kind?: "AWARDEE" | "PROGRAM",
): Promise<
  { ok: true; data: CmsCorrectionTargets } | { ok: false; message: string; status: number }
> => {
  const query = kind ? `?kind=${kind}` : "";
  try {
    const response = await fetch(
      `${API_URL}/v1/cms-admin-corrections/periods/${periodId}/targets${query}`,
      { credentials: "include", cache: "no-store" },
    );
    const payload = (await response.json().catch(() => null)) as
      | { data?: CmsCorrectionTargets }
      | null;
    if (!response.ok)
      return {
        ok: false,
        status: response.status,
        message: readApiErrorMessage(
          payload,
          `Daftar data yang dapat dikoreksi gagal dimuat (HTTP ${response.status}).`,
        ),
      };
    if (!payload?.data)
      return {
        ok: false,
        status: response.status,
        message: 'Respons daftar data koreksi tidak memuat data yang dapat dibaca.',
      };
    return { ok: true, data: payload.data };
  } catch (error) {
    return {
      ok: false,
      status: 0,
      message: `Tidak dapat menghubungi API: ${error instanceof Error ? error.message : String(error)}`,
    };
  }
};

/**
 * Pemanggil mutasi koreksi.
 *
 * Memakai `fetch` langsung, bukan `cmsApiGet`, karena koreksi adalah penulisan
 * yang harus membawa kredensial sesi dan wajib TIDAK di-cache. Kegagalan
 * dikembalikan sebagai pesan yang dapat ditampilkan; pemanggil tidak boleh
 * menyimpulkan "berhasil" dari respons yang tidak dapat dibaca.
 */
const mutate = async <T>(
  path: string,
  method: "POST" | "PATCH",
  body?: unknown,
): Promise<{ ok: true; data: T } | { ok: false; message: string; status: number }> => {
  try {
    const response = await fetch(`${API_URL}${path}`, {
      method,
      credentials: "include",
      cache: "no-store",
      headers: { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const payload = (await response.json().catch(() => null)) as
      | { data?: T }
      | null;
    if (!response.ok)
      return {
        ok: false,
        status: response.status,
        message: readApiErrorMessage(payload, `Permintaan koreksi gagal (HTTP ${response.status}).`),
      };
    return { ok: true, data: (payload?.data ?? (payload as unknown)) as T };
  } catch (error) {
    return {
      ok: false,
      status: 0,
      message: `Tidak dapat menghubungi API: ${error instanceof Error ? error.message : String(error)}`,
    };
  }
};

export const startCmsAdminCorrection = (input: {
  kind: "AWARDEE" | "PROGRAM";
  commissariatId: string;
  periodId: string;
  targetId: string;
  baselineVersion: string;
  reason: string;
}) => mutate<CmsAdminCorrection>("/v1/cms-admin-corrections", "POST", input);

export const saveCmsAdminCorrection = (
  correctionId: string,
  input: { payload: Record<string, unknown>; baselineVersion?: string; reason?: string },
) => mutate<CmsAdminCorrection>(`/v1/cms-admin-corrections/${correctionId}`, "PATCH", input);

export const commitCmsAdminCorrection = (correctionId: string) =>
  mutate<CmsAdminCorrection>(`/v1/cms-admin-corrections/${correctionId}/commit`, "POST", {});

export const cancelCmsAdminCorrection = (correctionId: string, reason: string) =>
  mutate<CmsAdminCorrection>(`/v1/cms-admin-corrections/${correctionId}/cancel`, "POST", {
    reason,
  });
