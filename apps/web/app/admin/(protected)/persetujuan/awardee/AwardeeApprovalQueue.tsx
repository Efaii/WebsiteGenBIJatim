"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle, Loader2, RotateCcw } from "lucide-react";
import {
  approveCmsAwardee,
  approveCmsImportBatch,
  getCmsImportBatchDetail,
  rejectCmsAwardee,
  rejectCmsImportBatch,
  type CmsImportBatch,
  type CmsImportDetail,
  type CmsMembershipReviewItem,
} from "@/lib/services/cms-membership.service";
import {
  ADMIN_BADGE,
  BTN_CLEAN_SMALL,
  FIELD_CLEAN,
  LABEL_CLEAN,
  SURFACE,
  SURFACE_MUTED,
  TABLE_HEAD,
  TABLE_ROW,
} from "../../../ui";
import {
  AWARDEE_MEMBERSHIP_LABEL,
  AWARDEE_STATUS_LABEL,
  CHANGE_STATUS_LABEL,
  awardeeStatusClass,
} from "../../awardee/status";
import {
  ReviewWorkspace,
  type ReviewWorkspaceItem,
  type ReviewWorkspaceKind,
} from "../ReviewWorkspace";

const BATCH_PREFIX = "batch:";
/*
 * Awalan antrean manual kini menandai USULAN, bukan Membership. Kunci review
 * harus mengidentifikasi usulan supaya klik yang tertinggal tidak memutuskan
 * pengajuan berikutnya atas Awardee yang sama.
 */
const MANUAL_PREFIX = "change:";

const batchKey = (id: string) => `${BATCH_PREFIX}${id}`;
const manualKey = (id: string) => `${MANUAL_PREFIX}${id}`;

const KIND_LABEL: Record<ReviewWorkspaceKind, string> = {
  BATCH: "Batch impor",
  MANUAL: "Manual",
};

const CLASSIFICATION_LABEL: Record<string, string> = {
  NEW: "Baru",
  UPDATED: "Diperbarui",
  UNCHANGED: "Tidak berubah",
  INVALID: "Tidak valid",
  AMBIGUOUS_MATCH: "Perlu tinjauan",
  DUPLICATE_IN_FILE: "Duplikat",
};

const CLASSIFICATION_CLASS: Record<string, string> = {
  NEW: "border-emerald-200 bg-emerald-50 text-emerald-700",
  UPDATED: "border-genbi-haze bg-genbi-light text-genbi-blue",
  UNCHANGED: "border-slate-200 bg-slate-100 text-slate-600",
  INVALID: "border-red-200 bg-red-50 text-red-700",
  AMBIGUOUS_MATCH: "border-amber-200 bg-amber-50 text-amber-800",
  DUPLICATE_IN_FILE: "border-red-200 bg-red-50 text-red-700",
};

const extractMessage = (error: unknown): string => {
  if (typeof error === "object" && error !== null) {
    const message = (
      error as { response?: { data?: { error?: { message?: string } } } }
    ).response?.data?.error?.message;
    if (typeof message === "string" && message.length > 0) return message;
  }
  return "Gagal memuat isi batch. Periksa koneksi ke API lalu coba lagi.";
};

const text = (value: unknown): string =>
  typeof value === "string" && value.length > 0 ? value : "-";

const formatMoment = (value: string): string => {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString("id-ID");
};

const statusLabelOf = (status: string): string =>
  CHANGE_STATUS_LABEL[status] ?? status;

/**
 * Ringkasan hitungan baris satu batch dalam satu kalimat.
 *
 * Dipakai di antrean (context) dan di detail supaya reviewer membaca angka
 * yang sama di kedua tempat.
 */
const batchSummary = (batch: {
  totalRows: number;
  newCount: number;
  updatedCount: number;
  unchangedCount: number;
}): string =>
  `${batch.totalRows} baris: ${batch.newCount} baru, ${batch.updatedCount} diperbarui, ${batch.unchangedCount} tidak berubah`;

/**
 * Detail batch impor: ringkasan keputusan utuh + tabel anggota.
 *
 * Isi batch dimuat saat item benar-benar dibuka (`getCmsImportBatchDetail`),
 * bukan saat antrean dimuat. Kegagalan muat tidak diisi data karangan: tabel
 * hanya tampil setelah respons server; error menyediakan tombol coba lagi.
 */
function BatchReviewDetail({ batch }: { batch: CmsImportBatch }) {
  const [detail, setDetail] = useState<CmsImportDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reloadToken, setReloadToken] = useState(0);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const data = await getCmsImportBatchDetail(batch.id);
        if (cancelled) return;
        setDetail(data);
      } catch (err) {
        if (cancelled) return;
        setError(extractMessage(err));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [batch.id, reloadToken]);

  const retry = () => {
    setDetail(null);
    setError(null);
    setReloadToken((token) => token + 1);
  };

  /*
   * Ringkasan dari antrean dipakai sampai rincian tiba. Keduanya memuat angka
   * yang sama (server menghitungnya dengan cara yang sama), jadi tidak ada
   * lompatan angka saat detail termuat.
   */
  const summary = detail
    ? {
        ...batch,
        ...detail.preview,
        uploaderName: batch.uploaderName,
        mappings: detail.mappings,
      }
    : batch;
  const loading = detail === null && error === null;

  return (
    <div className="space-y-4">
      <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-2">
        <div>
          <dt className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            Sumber berkas
          </dt>
          <dd className="mt-0.5 text-sm text-slate-800">
            {summary.sourceFilename}
          </dd>
        </div>
        <div>
          <dt className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            Scope
          </dt>
          <dd className="mt-0.5 text-sm text-slate-800">
            {summary.commissariatName} - {summary.periodLabel}
          </dd>
        </div>
        <div>
          <dt className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            Pengunggah
          </dt>
          <dd className="mt-0.5 text-sm text-slate-800">
            {summary.uploaderName} ·{" "}
            {formatMoment(summary.committedAt ?? summary.createdAt)}
          </dd>
        </div>
        <div>
          <dt className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            Ringkasan
          </dt>
          <dd className="mt-0.5 text-sm text-slate-800">
            {batchSummary(summary)}
          </dd>
        </div>
      </dl>

      {/*
        * Pemetaan Divisi ditampilkan BERDAMPINGAN dengan datanya.
        *
        * Admin harus dapat menilai apakah "Medkom" memang layak menjadi "Media
        * Komunikasi" TANPA berpindah layar: pemetaan yang tersembunyi di tempat
        * lain adalah pemetaan yang disetujui tanpa dibaca.
        */}
      {summary.mappings.length > 0 ? (
        <div className="rounded-[6px] border border-genbi-line bg-white px-3.5 py-3">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            Pemetaan Divisi yang ikut batch ini
          </p>
          <ul className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1 text-sm text-slate-700">
            {summary.mappings.map((mapping) => (
              <li key={mapping.rawValue}>
                <span className="font-medium text-slate-900">
                  {mapping.rawValue}
                </span>{" "}
                → {mapping.divisionName}
              </li>
            ))}
          </ul>
          <p className="mt-1.5 text-xs leading-relaxed text-slate-500">
            Pemetaan ini menjadi acuan impor berikutnya pada periode yang sama
            hanya setelah batch disetujui.
          </p>
        </div>
      ) : null}

      {summary.invalidCount > 0 ||
      summary.ambiguousCount > 0 ||
      summary.duplicateCount > 0 ? (
        <p className="flex items-start gap-2 rounded-[6px] border border-amber-200 bg-amber-50 px-3 py-2 text-xs leading-relaxed text-amber-800">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
          <span>
            {summary.invalidCount} baris tidak valid, {summary.ambiguousCount}{" "}
            perlu tinjauan, {summary.duplicateCount} duplikat. Batch diputuskan
            utuh; baris bermasalah tidak diterbitkan sebagian.
          </span>
        </p>
      ) : null}

      {loading ? (
        <p className="flex items-center gap-2 text-sm text-slate-500">
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
          Memuat isi batch...
        </p>
      ) : error ? (
        <div className="flex flex-col items-start gap-2 rounded-[6px] border border-red-200 bg-red-50 px-3.5 py-2.5">
          <p className="text-xs leading-relaxed text-red-700" role="alert">
            {error}
          </p>
          <button
            type="button"
            onClick={retry}
            className={BTN_CLEAN_SMALL}
          >
            <RotateCcw className="h-3.5 w-3.5" aria-hidden />
            Coba lagi
          </button>
        </div>
      ) : detail ? (
        <div className={`${SURFACE} overflow-x-auto`}>
          <table className="w-full min-w-[880px] text-left text-sm">
            <thead className={TABLE_HEAD}>
              <tr>
                <th className="px-4 py-2.5 font-semibold">Baris</th>
                <th className="px-4 py-2.5 font-semibold">Nama</th>
                <th className="px-4 py-2.5 font-semibold">Jabatan</th>
                <th className="px-4 py-2.5 font-semibold">Divisi</th>
                <th className="px-4 py-2.5 font-semibold">Prodi</th>
                <th className="px-4 py-2.5 font-semibold">Klasifikasi</th>
                <th className="px-4 py-2.5 font-semibold">Catatan</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-genbi-line">
              {detail.rows.map((row) => (
                <tr key={row.rowNumber} className={TABLE_ROW}>
                  <td className="px-4 py-2.5 text-slate-500">
                    #{row.rowNumber}
                  </td>
                  <td className="px-4 py-2.5 font-medium text-slate-900">
                    {text(row.normalizedValues?.nama ?? row.rawValues.nama)}
                  </td>
                  <td className="px-4 py-2.5 text-slate-600">
                    {text(
                      row.normalizedValues?.jabatan ?? row.rawValues.jabatan,
                    )}
                  </td>
                  <td className="px-4 py-2.5 text-slate-600">
                    {/*
                      * Divisi ditampilkan sebagai nilai MENTAH berkas dengan
                      * tujuan pemetaannya di bawahnya: Admin harus dapat menilai
                      * pemetaan itu sendiri, bukan hanya hasil akhirnya.
                      */}
                    {row.rawDivision ? (
                      <>
                        <span className="text-slate-500">
                          {row.rawDivision}
                        </span>
                        {row.mappedDivisionName &&
                        row.divisionVia !== "EXACT_OFFICIAL_NAME" ? (
                          <span className="block text-xs text-genbi-blue">
                            → {row.mappedDivisionName}
                          </span>
                        ) : null}
                      </>
                    ) : (
                      <span className="text-slate-400">tanpa Divisi</span>
                    )}
                  </td>
                  <td className="px-4 py-2.5 text-slate-600">
                    {text(row.normalizedValues?.prodi ?? row.rawValues.prodi)}
                  </td>
                  <td className="px-4 py-2.5">
                    <span
                      className={`${ADMIN_BADGE} ${
                        CLASSIFICATION_CLASS[row.classification] ??
                        CLASSIFICATION_CLASS.UNCHANGED
                      }`}
                    >
                      {CLASSIFICATION_LABEL[row.classification] ??
                        row.classification}
                    </span>
                  </td>
                  <td className="max-w-[280px] px-4 py-2.5 text-xs leading-relaxed text-slate-500">
                    {row.problems.length > 0 ? (
                      <ul className="list-disc space-y-0.5 pl-4">
                        {row.problems.map((problem) => (
                          <li key={problem.code}>{problem.message}</li>
                        ))}
                      </ul>
                    ) : (
                      "-"
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {detail.rows.length === 0 ? (
            <p className="px-4 py-3 text-sm text-slate-500">
              Batch ini tidak memiliki baris anggota.
            </p>
          ) : null}
        </div>
      ) : null}

      {/*
        * Gerbang aksi dari server. Tombol persetujuan di panel kanan tidak
        * menyembunyikan alasan penolakan server: kalau batch belum dapat
        * disetujui, alasannya dinyatakan di sini.
        */}
      {detail && !detail.gate.canApprove ? (
        <p className="flex items-start gap-2 rounded-[6px] border border-genbi-line bg-genbi-soft px-3 py-2 text-xs leading-relaxed text-slate-600">
          <AlertTriangle
            className="mt-0.5 h-3.5 w-3.5 shrink-0 text-genbi-blue"
            aria-hidden
          />
          <span>
            {detail.gate.message ??
              "Batch ini belum berada pada keadaan yang dapat diputuskan."}
          </span>
        </p>
      ) : null}

      <p className={`${SURFACE_MUTED} p-3 text-xs leading-relaxed text-slate-500`}>
        Batch diputuskan utuh: persetujuan menerbitkan seluruh baris konsisten,
        penolakan mempertahankan data dan riwayat, dan perbaikan diajukan ulang
        lewat berkas pengganti. Tidak ada aksi edit atau pemilihan per baris di
        mode review.
      </p>
    </div>
  );
}

/**
 * Detail pengajuan manual: SEBELUM vs SESUDAH, scope, dan status.
 *
 * Reviewer melihat perbandingan terhadap versi terbit (`baselineSnapshot` yang
 * beku saat usulan dibuat) supaya keputusan diambil dengan informasi lengkap.
 * Bila baris live sudah berubah sejak usulan dibuat, itu dinyatakan lebih dulu:
 * persetujuan akan ditolak 409 dan pengaju perlu memperbaiki usulannya.
 * Mode review tidak menyediakan penyuntingan.
 */
function ManualReviewDetail({ item }: { item: CmsMembershipReviewItem }) {
  const context: Array<{ label: string; value: string }> = [
    { label: "Jenis usulan", value: item.kindLabel },
    { label: "Komisariat", value: item.membership.commissariatName ?? "-" },
    { label: "Periode", value: item.membership.periodLabel ?? "-" },
    {
      label: "Status entri terbit",
      value:
        item.membership.publicationStatus === "PUBLISHED"
          ? "Terbit"
          : (AWARDEE_STATUS_LABEL[item.membership.publicationStatus] ??
            item.membership.publicationStatus),
    },
    {
      label: "Status keanggotaan",
      value: AWARDEE_MEMBERSHIP_LABEL[item.membership.membershipStatus] ?? "-",
    },
    {
      label: "Diajukan",
      value: item.submittedAt ? formatMoment(item.submittedAt) : "-",
    },
  ];

  const changedRows = item.diff.filter((row) => row.changed);
  const unchangedRows = item.diff.filter((row) => !row.changed);

  return (
    <div className="space-y-4">
      {item.baselineStale ? (
        <p
          className="flex items-start gap-2 rounded-[6px] border border-amber-200 bg-amber-50 px-3 py-2 text-xs leading-relaxed text-amber-800"
          role="alert"
        >
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
          <span>
            <span className="font-semibold">
              Data Awardee sudah berubah sejak usulan ini dibuat.
            </span>{" "}
            Persetujuan akan ditolak sebagai konflik; minta pengaju memuat ulang
            dan memperbaiki usulannya lebih dulu.
          </span>
        </p>
      ) : null}

      <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-2">
        {context.map((field) => (
          <div key={field.label}>
            <dt className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              {field.label}
            </dt>
            <dd className="mt-0.5 text-sm text-slate-800">{field.value}</dd>
          </div>
        ))}
      </dl>

      <div className={`${SURFACE} overflow-x-auto`}>
        <table className="w-full min-w-[420px] text-left text-sm">
          <thead className={TABLE_HEAD}>
            <tr>
              <th className="px-4 py-2.5 font-semibold">Kolom</th>
              <th className="px-4 py-2.5 font-semibold">Sebelum</th>
              <th className="px-4 py-2.5 font-semibold">Sesudah</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-genbi-line">
            {changedRows.map((row) => (
              <tr key={row.field} className={TABLE_ROW}>
                <td className="px-4 py-2.5 font-medium text-slate-700">
                  {row.label}
                </td>
                <td className="px-4 py-2.5 text-slate-500">{row.before}</td>
                <td className="px-4 py-2.5 font-semibold text-genbi-ink">
                  {row.after}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {changedRows.length === 0 ? (
          <p className="px-4 py-3 text-sm text-slate-500">
            Tidak ada kolom yang berbeda dari versi terbit.
          </p>
        ) : null}
      </div>

      {unchangedRows.length > 0 ? (
        <p className="text-xs leading-relaxed text-slate-500">
          Tidak berubah:{" "}
          {unchangedRows
            .map((row) => `${row.label} (${row.after || "-"})`)
            .join(", ")}
          .
        </p>
      ) : null}

      <p className={`${SURFACE_MUTED} p-3 text-xs leading-relaxed text-slate-500`}>
        Mode review: data Awardee tidak dapat diedit di sini. Perbaikan
        dikembalikan ke pengaju lewat penolakan bercatatan; pengajuan ulang
        memakai alur usulan yang sama. Menolak tidak mengubah atau menghapus
        entri yang sudah terbit.
      </p>
    </div>
  );
}

/**
 * Antrean Persetujuan Awardee (#112).
 *
 * Menggabungkan dua jenis pengajuan ke satu permukaan review:
 * - `BATCH`: satu batch impor Excel dengan scope dan hitungan baris; detailnya
 *   (tabel anggota) dimuat saat item dibuka;
 * - `MANUAL`: satu Membership berstatus SUBMITTED.
 *
 * Keputusan selalu utuh per item (tanpa pilihan per baris). Konflik reviewer
 * (409) ditangani `ReviewWorkspace`; handler di sini memberitahukannya dan
 * menyinkronkan antrean lewat `router.refresh()`.
 */
export function AwardeeApprovalQueue({
  memberships,
  batches,
  loadError,
}: {
  memberships: CmsMembershipReviewItem[];
  batches: CmsImportBatch[];
  loadError: string | null;
}) {
  const router = useRouter();
  const [komisariat, setKomisariat] = useState("");
  const [periode, setPeriode] = useState("");
  const [conflictNotice, setConflictNotice] = useState<string | null>(null);

  /*
   * Indeks berdasarkan KUNCI REVIEW (bukan ID mentah), supaya renderDetail dan
   * handler keputusan selalu menunjuk usulan/batch yang sama dengan yang
   * terlihat di antrean.
   */
  const manualById = useMemo(
    () =>
      new Map(memberships.map((item) => [manualKey(item.id), item])),
    [memberships],
  );

  const batchById = useMemo(
    () => new Map(batches.map((batch) => [batchKey(batch.id), batch])),
    [batches],
  );

  const komisariatOptions = useMemo(() => {
    const names = new Set<string>();
    for (const batch of batches) {
      if (batch.commissariatName) names.add(batch.commissariatName);
    }
    for (const item of memberships) {
      const name = item.membership.commissariatName;
      if (name) names.add(name);
    }
    return [...names].sort((left, right) => left.localeCompare(right, "id"));
  }, [batches, memberships]);

  const periodeOptions = useMemo(() => {
    const labels = new Set<string>();
    for (const batch of batches) {
      if (komisariat && batch.commissariatName !== komisariat) continue;
      if (batch.periodLabel) labels.add(batch.periodLabel);
    }
    for (const item of memberships) {
      if (komisariat && item.membership.commissariatName !== komisariat) continue;
      const label = item.membership.periodLabel;
      if (label) labels.add(label);
    }
    return [...labels].sort((left, right) => left.localeCompare(right, "id"));
  }, [batches, memberships, komisariat]);

  const filterPredicate = useCallback(
    (item: ReviewWorkspaceItem): boolean => {
      if (!komisariat && !periode) return true;
      if (item.kind === "BATCH") {
        const batch = batchById.get(item.id);
        if (!batch) return false;
        if (komisariat && batch.commissariatName !== komisariat) return false;
        if (periode && batch.periodLabel !== periode) return false;
        return true;
      }
      const proposal = manualById.get(item.id);
      if (!proposal) return false;
      if (
        komisariat &&
        proposal.membership.commissariatName !== komisariat
      )
        return false;
      if (periode && proposal.membership.periodLabel !== periode) return false;
      return true;
    },
    [batchById, manualById, komisariat, periode],
  );

  const resetFilters = useCallback(() => {
    setKomisariat("");
    setPeriode("");
  }, []);

  const notifyQueueChanged = () => {
    window.dispatchEvent(new Event("admin:approvals-changed"));
  };

  /*
   * Kunci antrean memakai ID USULAN (`change:<id>`). `submittedAt` usulan
   * dipakai untuk urutan "paling lama lebih dulu" supaya antrean manual dan
   * batch dapat diurutkan bersama.
   */
  const items: ReviewWorkspaceItem[] = [
    ...batches.map((batch) => ({
      id: batchKey(batch.id),
      title: `${batch.sourceFilename} (${batch.totalRows} anggota)`,
      subtitle: `${batch.commissariatName} - ${batch.periodLabel}`,
      context: `Diunggah ${batch.uploaderName} · ${batchSummary(batch)}`,
      submittedAt: batch.committedAt ?? batch.createdAt,
      statusLabel: statusLabelOf(batch.status),
      statusClass: awardeeStatusClass(batch.status),
      kind: "BATCH" as const,
    })),
    ...memberships.map((item) => ({
      id: manualKey(item.id),
      title: item.name || item.membership.name,
      subtitle: `${item.kindLabel} · ${
        item.proposedDivisionName ?? "tanpa divisi"
      }`,
      context: `${item.membership.commissariatName ?? "-"} · ${
        item.membership.periodLabel ?? "-"
      } · entri ${
        item.membership.publicationStatus === "PUBLISHED"
          ? "sudah terbit"
          : "belum terbit"
      }`,
      submittedAt:
        item.submittedAt ?? item.reviewedAt ?? item.createdAt,
      statusLabel: statusLabelOf(item.status),
      statusClass: awardeeStatusClass("SUBMITTED"),
      kind: "MANUAL" as const,
    })),
  ];

  return (
    <div className="space-y-4">
      {conflictNotice ? (
        <div
          className={`${SURFACE} flex items-start gap-2 border-amber-200 bg-amber-50 px-4 py-3 text-sm leading-relaxed text-amber-800`}
          role="alert"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          <span>
            <span className="font-semibold">Pengajuan sudah diproses.</span>{" "}
            {conflictNotice}
          </span>
        </div>
      ) : null}

      <ReviewWorkspace
        items={items}
        kindLabel="Jenis pengajuan"
        kindOptions={[
          { value: "BATCH", label: KIND_LABEL.BATCH },
          { value: "MANUAL", label: KIND_LABEL.MANUAL },
        ]}
        searchPlaceholder="Cari berkas, nama, komisariat, atau periode..."
        emptyTitle="Tidak ada pengajuan Awardee menunggu persetujuan"
        emptyBody="Batch impor dan pengajuan manual dari sekretaris umum akan muncul di sini."
        error={loadError}
        onRetry={() => router.refresh()}
        onRefresh={() => router.refresh()}
        onResetFilters={resetFilters}
        filtersActive={komisariat !== "" || periode !== ""}
        filters={
          <>
            <div className="min-w-[160px]">
              <label
                className={LABEL_CLEAN}
                htmlFor="review-awardee-komisariat"
              >
                Komisariat
              </label>
              <select
                id="review-awardee-komisariat"
                value={komisariat}
                onChange={(event) => {
                  setKomisariat(event.target.value);
                  setPeriode("");
                }}
                className={FIELD_CLEAN}
              >
                <option value="">Semua komisariat</option>
                {komisariatOptions.map((name) => (
                  <option key={name} value={name}>
                    {name}
                  </option>
                ))}
              </select>
            </div>
            <div className="min-w-[140px]">
              <label className={LABEL_CLEAN} htmlFor="review-awardee-periode">
                Periode
              </label>
              <select
                id="review-awardee-periode"
                value={periode}
                onChange={(event) => setPeriode(event.target.value)}
                className={FIELD_CLEAN}
              >
                <option value="">Semua periode</option>
                {periodeOptions.map((label) => (
                  <option key={label} value={label}>
                    {label}
                  </option>
                ))}
              </select>
            </div>
          </>
        }
        filterPredicate={filterPredicate}
        renderDetail={(item) => {
          if (item.kind === "BATCH") {
            const batch = batchById.get(item.id);
            return batch ? (
              <BatchReviewDetail key={batch.id} batch={batch} />
            ) : null;
          }
          const proposal = manualById.get(item.id);
          return proposal ? (
            <ManualReviewDetail key={proposal.id} item={proposal} />
          ) : null;
        }}
        onApprove={async (item) => {
          if (item.kind === "BATCH") {
            await approveCmsImportBatch(item.id.slice(BATCH_PREFIX.length));
          } else {
            /*
             * `editVersion` dikirim bersama keputusan: klik ganda dan reviewer
             * kedua menghasilkan 409 yang dapat dipulihkan, bukan penerbitan
             * kedua. ReviewWorkspace sudah menangani 409 dan menyegarkan antrean.
             */
            const proposal = manualById.get(item.id);
            await approveCmsAwardee(
              item.id.slice(MANUAL_PREFIX.length),
              proposal?.editVersion,
            );
          }
          notifyQueueChanged();
        }}
        onReject={async (item, reason) => {
          if (item.kind === "BATCH") {
            await rejectCmsImportBatch(
              item.id.slice(BATCH_PREFIX.length),
              reason,
            );
          } else {
            const proposal = manualById.get(item.id);
            await rejectCmsAwardee(
              item.id.slice(MANUAL_PREFIX.length),
              reason,
              proposal?.editVersion,
            );
          }
          notifyQueueChanged();
        }}
        onConflict={(message) => {
          setConflictNotice(message);
          router.refresh();
        }}
      />
    </div>
  );
}
