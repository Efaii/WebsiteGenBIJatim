"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Eye,
  FileSpreadsheet,
  Info,
  Loader2,
  Save,
  Send,
  Upload,
} from "lucide-react";
import {
  commitCmsAwardeeImport,
  getCmsAwardeeImportDetail,
  getCmsAwardeePeriodOptions,
  previewCmsAwardeeImport,
  saveCmsAwardeeImportMappings,
  submitCmsAwardeeImport,
  type AwardeeImportPreviewResult,
  type AwardeeImportRowClassification,
  type CmsAwardeeOptions,
  type CmsImportDetail,
} from "@/lib/services/cms-membership.service";
import {
  ADMIN_BADGE,
  BTN_CLEAN_PRIMARY,
  BTN_CLEAN_SECONDARY,
  BTN_CLEAN_SMALL,
  FIELD_CLEAN,
  LABEL_CLEAN,
  SURFACE,
  SURFACE_MUTED,
  TABLE_HEAD,
  TABLE_ROW,
} from "../../../ui";
import {
  canStartPreview,
  canUsePreviewForScope,
  commissariatOptionsFromPeriods,
  countBlockingRows,
  filterPeriodsByCommissariat,
  isCompleteImportScope,
  isImportPeriodReady,
  planScopeChange,
  type ImportPeriodOption,
  type ImportScope,
} from "./import-scope";

type ImportRole = "SEKRETARIS_UMUM" | "ADMIN_GLOBAL";

const PER_PAGE_OPTIONS = [5, 10, 15, 20];
const DEFAULT_PER_PAGE = 10;
const LARGE_IMPORT_THRESHOLD = 100;
const MAX_FILE_BYTES = 10 * 1024 * 1024;

/**
 * Pilihan filter klasifikasi.
 *
 * "Tidak valid" mencakup baris dengan masalah apa pun, jadi tidak perlu entri
 * terpisah per kode masalah: operator menyaring masalah, bukan kode internal.
 */
const FILTER_OPTIONS: Array<{
  value: AwardeeImportRowClassification | "ALL";
  label: string;
}> = [
  { value: "ALL", label: "Semua klasifikasi" },
  { value: "NEW", label: "Baru" },
  { value: "UPDATED", label: "Diperbarui" },
  { value: "UNCHANGED", label: "Tidak berubah" },
  { value: "INVALID", label: "Tidak valid" },
  { value: "AMBIGUOUS_MATCH", label: "Perlu tinjauan" },
  { value: "DUPLICATE_IN_FILE", label: "Duplikat" },
];

const CLASSIFICATION_LABEL: Record<AwardeeImportRowClassification, string> = {
  NEW: "Baru",
  UPDATED: "Diperbarui",
  UNCHANGED: "Tidak berubah",
  INVALID: "Tidak valid",
  AMBIGUOUS_MATCH: "Perlu tinjauan",
  DUPLICATE_IN_FILE: "Duplikat",
};

const CLASSIFICATION_CLASS: Record<AwardeeImportRowClassification, string> = {
  NEW: "border-emerald-200 bg-emerald-50 text-emerald-700",
  UPDATED: "border-genbi-haze bg-genbi-light text-genbi-blue",
  UNCHANGED: "border-slate-200 bg-slate-100 text-slate-600",
  INVALID: "border-red-200 bg-red-50 text-red-700",
  AMBIGUOUS_MATCH: "border-amber-200 bg-amber-50 text-amber-800",
  DUPLICATE_IN_FILE: "border-red-200 bg-red-50 text-red-700",
};

const FILE_INPUT_CLEAN =
  "block w-full text-sm text-slate-500 file:mr-3 file:cursor-pointer file:rounded-[6px] file:border file:border-slate-300 file:bg-white file:px-3 file:py-1.5 file:text-sm file:font-semibold file:text-slate-700 file:transition-colors hover:file:border-slate-400 hover:file:bg-slate-50 disabled:pointer-events-none disabled:opacity-60";

/** Label field yang berubah, memakai istilah yang dipakai operator. */
const FIELD_LABEL: Record<string, string> = {
  name: "Nama",
  position: "Jabatan",
  studyProgram: "Prodi",
  division: "Divisi",
};

const ERROR_LABEL: Record<string, string> = {
  INVALID_COMMISSARIAT: "Nama komisariat tidak dikenali untuk scope ini.",
  INVALID_ROW: "Nama, jabatan, atau program studi kosong.",
  UNMAPPED_DIVISION:
    "Nilai Divisi belum dikenali di periode ini dan belum dipetakan.",
  DUPLICATE_IN_FILE: "Sama dengan baris lain di berkas ini.",
  AMBIGUOUS_MATCH:
    "Nama dan prodi cocok dengan lebih dari satu entri Awardee, jadi baris ini tidak dapat digabungkan tanpa keputusan operator.",
};

/**
 * Kode masalah pada baris pratinjau.
 *
 * Pesan datang dari server bersama barisnya, jadi penjelasan yang dibaca
 * pengunggah sama dengan yang dibaca reviewer. Label di sini hanya cadangan
 * untuk kode yang belum dikenal klien.
 */
const errorText = (code: string): string => ERROR_LABEL[code] ?? code;

const extractMessage = (error: unknown): string => {
  if (typeof error === "object" && error !== null) {
    const message = (
      error as { response?: { data?: { error?: { message?: string } } } }
    ).response?.data?.error?.message;
    if (typeof message === "string" && message.length > 0) return message;
  }
  return "Gagal memproses impor. Periksa koneksi ke API lalu coba lagi.";
};

type PreviewStatus = "idle" | "previewed" | "committed" | "submitted";

type BusyState = "preview" | "commit" | "submit" | null;

type PendingScopeChange = {
  kind: "commissariat" | "period";
  commissariatId: string;
  periodId: string;
  label: string;
};

const rowName = (raw: Record<string, unknown>, normalized?: Record<string, unknown> | null): string =>
  String(normalized?.nama ?? raw.nama ?? "-");

const formatFileSize = (bytes: number): string => {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
};

/**
 * Dialog konfirmasi perubahan scope: pratinjau lama dibatalkan setelah
 * pengguna menyetujui, sehingga hasil review tidak hilang tanpa sadar.
 */
function ScopeChangeDialog({
  change,
  onCancel,
  onConfirm,
}: {
  change: PendingScopeChange;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onCancel();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onCancel]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4"
      role="presentation"
      onClick={onCancel}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="scope-change-title"
        className={`${SURFACE} w-full max-w-md p-5`}
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-start gap-2">
          <AlertTriangle
            className="mt-0.5 h-4 w-4 shrink-0 text-amber-600"
            aria-hidden
          />
          <div>
            <h2
              id="scope-change-title"
              className="text-sm font-semibold text-slate-900"
            >
              Batalkan hasil pratinjau?
            </h2>
            <p className="mt-1 text-sm leading-relaxed text-slate-600">
              Mengganti{" "}
              {change.kind === "commissariat" ? "komisariat" : "periode"} ke{" "}
              <span className="font-semibold text-slate-800">
                {change.label}
              </span>{" "}
              akan membatalkan pratinjau lama. Berkas yang dipilih tetap
              tersimpan; unggah ulang untuk membuat pratinjau baru pada scope
              ini.
            </p>
          </div>
        </div>
        <div className="mt-5 flex flex-wrap justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            className={BTN_CLEAN_SECONDARY}
          >
            Batal
          </button>
          <button
            type="button"
            onClick={onConfirm}
            className={BTN_CLEAN_PRIMARY}
            autoFocus
          >
            Ganti dan batalkan pratinjau
          </button>
        </div>
      </div>
    </div>
  );
}

/**
 * Alur impor batch Awardee: pilih komisariat dan periode secara terpisah,
 * unggah berkas, tinjau pratinjau per baris, tinjau pemetaan divisi (admin
 * global), simpan batch, lalu ajukan.
 *
 * Admin Global mulai tanpa scope terpilih; Sekretaris umum melihat kedua
 * field terkunci sesuai penugasan akun. Pratinjau berlaku 30 menit. Baris
 * Baru dan Diperbarui tersimpan sebagai Draft sampai batch disetujui admin
 * global di halaman Persetujuan Awardee.
 */
export function AwardeeImportManager({
  role,
  options,
}: {
  role: ImportRole;
  options: CmsAwardeeOptions;
}) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [adminCommissariatId, setAdminCommissariatId] = useState("");
  const [adminPeriodId, setAdminPeriodId] = useState("");
  const [periodState, setPeriodState] = useState<{
    commissariatId: string;
    periods: ImportPeriodOption[];
    error: string | null;
  } | null>(null);
  const [pendingScopeChange, setPendingScopeChange] =
    useState<PendingScopeChange | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [preview, setPreview] = useState<AwardeeImportPreviewResult | null>(
    null,
  );
  const [previewScope, setPreviewScope] = useState<ImportScope | null>(null);
  const [status, setStatus] = useState<PreviewStatus>("idle");
  const [busy, setBusy] = useState<BusyState>(null);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [backupConfirmed, setBackupConfirmed] = useState(false);
  const [backupEvidence, setBackupEvidence] = useState("");
  const [filter, setFilter] = useState<AwardeeImportRowClassification | "ALL">(
    "ALL",
  );
  const [page, setPage] = useState(1);
  const [perPage, setPerPage] = useState(DEFAULT_PER_PAGE);
  /*
   * Pilihan pemetaan operator, disimpan PADA PRATINJAU (bukan sebagai alias).
   *
   * Keputusan koordinator: validasi dan simpan-draft selesai tanpa ronde
   * persetujuan alias terselubung. Karena itu pilihan ini dikirim ke endpoint
   * pratinjau, dinilai ulang oleh server, dan baru menjadi alias tepercaya
   * ketika batch disetujui Admin.
   */
  const [mappingSelections, setMappingSelections] = useState<
    Record<string, string>
  >({});
  const [mappingBusy, setMappingBusy] = useState(false);
  const [detail, setDetail] = useState<CmsImportDetail | null>(null);
  const [detailError, setDetailError] = useState<string | null>(null);

  const isSecretary = role === "SEKRETARIS_UMUM";

  const lockedScope: ImportScope | null = useMemo(
    () =>
      options.commissariat?.id && options.period?.id
        ? {
            commissariatId: options.commissariat.id,
            periodId: options.period.id,
          }
        : null,
    [options.commissariat, options.period],
  );

  const adminScope: Partial<ImportScope> = useMemo(
    () => ({ commissariatId: adminCommissariatId, periodId: adminPeriodId }),
    [adminCommissariatId, adminPeriodId],
  );

  const activeScope: ImportScope | null = isSecretary
    ? lockedScope
    : isCompleteImportScope(adminScope)
      ? adminScope
      : null;

  const periodsReady =
    !adminCommissariatId || periodState?.commissariatId === adminCommissariatId;
  const periodsLoading = Boolean(adminCommissariatId) && !periodsReady;
  const adminPeriods = useMemo(
    () => (periodsReady ? (periodState?.periods ?? []) : []),
    [periodsReady, periodState],
  );
  const periodError = periodsReady ? (periodState?.error ?? null) : null;

  const selectedCommissariatName = useMemo(() => {
    if (isSecretary) return options.commissariat?.name ?? null;
    const list =
      options.commissariats ??
      commissariatOptionsFromPeriods(options.periods ?? []);
    return (
      list.find((item) => item.id === adminCommissariatId)?.name ?? null
    );
  }, [
    isSecretary,
    options.commissariat,
    options.commissariats,
    options.periods,
    adminCommissariatId,
  ]);

  const selectedPeriodLabel = useMemo(() => {
    if (isSecretary) return options.period?.label ?? null;
    return adminPeriods.find((item) => item.id === adminPeriodId)?.label ?? null;
  }, [isSecretary, options.period, adminPeriods, adminPeriodId]);

  const activeScopeLabel = useMemo(() => {
    if (!activeScope) return null;
    return `${selectedCommissariatName ?? "Komisariat"} - ${
      selectedPeriodLabel ?? "Periode"
    }`;
  }, [activeScope, selectedCommissariatName, selectedPeriodLabel]);

  // Daftar komisariat berasal dari endpoint options (scope nyata), tidak dikarang.
  const commissariatOptions = useMemo(
    () =>
      isSecretary
        ? lockedScope
          ? [{ id: lockedScope.commissariatId, name: selectedCommissariatName ?? "Komisariat" }]
          : []
        : (options.commissariats ??
          commissariatOptionsFromPeriods(options.periods ?? [])),
    [
      isSecretary,
      lockedScope,
      selectedCommissariatName,
      options.commissariats,
      options.periods,
    ],
  );

  useEffect(() => {
    if (isSecretary || !adminCommissariatId) return;
    let cancelled = false;
    void (async () => {
      try {
        const scoped = await getCmsAwardeePeriodOptions(adminCommissariatId);
        if (cancelled) return;
        setPeriodState({
          commissariatId: adminCommissariatId,
          periods: filterPeriodsByCommissariat(
            scoped.periods ?? [],
            adminCommissariatId,
          ),
          error: null,
        });
      } catch {
        if (!cancelled)
          setPeriodState({
            commissariatId: adminCommissariatId,
            periods: [],
            error: "Gagal memuat daftar periode komisariat ini.",
          });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [isSecretary, adminCommissariatId]);

  const hasPreview = preview !== null;

  /**
   * Jumlah baris bermasalah yang menghalangi commit.
   *
   * Sumbernya adalah detail TERBARU dari server (`detail.rows`), bukan respons
   * unggah: respons unggah tidak pernah disegarkan, sehingga setelah pemetaan
   * disimpan ia masih melaporkan klasifikasi lama dan tombol simpan tetap mati
   * walaupun server sudah menyatakan batch siap (F2b). Respons unggah hanya
   * dipakai sebagai cadangan selagi detail belum termuat.
   */
  const problemCount = countBlockingRows(detail?.rows ?? preview?.rows ?? []);

  /**
   * Nilai Divisi yang masih harus diputuskan operator.
   *
   * Sumbernya adalah `mappingDecisions` dari server (dihitung dari berkas yang
   * tersimpan), bukan disimpulkan ulang di klien: kalau disimpulkan ulang,
   * layar dan server dapat berbeda pendapat tentang apa yang sudah terpetakan.
   */
  const mappingDecisions = detail?.mappingDecisions ?? [];
  const unresolvedCount = mappingDecisions.length;

  const filteredRows = useMemo(() => {
    if (!preview) return [] as AwardeeImportPreviewResult["rows"];
    if (filter === "ALL") return preview.rows;
    return preview.rows.filter((row) => row.classification === filter);
  }, [preview, filter]);

  const totalPages = Math.max(1, Math.ceil(filteredRows.length / perPage));
  const currentPage = Math.min(page, totalPages);
  const startIndex = (currentPage - 1) * perPage;
  const pageRows = filteredRows.slice(startIndex, startIndex + perPage);

  const largeNeedsConfirm = Boolean(
    preview && preview.totalRows > LARGE_IMPORT_THRESHOLD,
  );
  const previewScopeMatches = canUsePreviewForScope({
    hasPreview,
    previewScope,
    selectedScope: activeScope,
    busy: busy !== null,
  });
  const commitDisabled =
    busy !== null ||
    !hasPreview ||
    !previewScopeMatches ||
    problemCount > 0 ||
    unresolvedCount > 0 ||
    (largeNeedsConfirm && !(backupConfirmed && backupEvidence.trim()));

  const resetPreviewState = () => {
    setPreview(null);
    setPreviewScope(null);
    setStatus("idle");
    setBackupConfirmed(false);
    setBackupEvidence("");
    setFilter("ALL");
    setPage(1);
    setMappingSelections({});
    setMappingBusy(false);
    setDetail(null);
    setDetailError(null);
  };

  const applyCommissariatChange = (commissariatId: string) => {
    setAdminCommissariatId(commissariatId);
    // Ganti komisariat selalu mereset periode; periode milik komisariat lama
    // tidak pernah dibawa ke scope baru.
    setAdminPeriodId("");
    setPeriodState(null);
    resetPreviewState();
    setError(null);
    setMessage(null);
  };

  const applyPeriodChange = (periodId: string) => {
    setAdminPeriodId(periodId);
    resetPreviewState();
    setError(null);
    setMessage(null);
  };

  const requestCommissariatChange = (commissariatId: string) => {
    if (commissariatId === adminCommissariatId) return;
    const plan = planScopeChange("commissariat", hasPreview);
    const target =
      commissariatOptions.find((item) => item.id === commissariatId)?.name ??
      "komisariat lain";
    if (plan.requiresConfirmation) {
      setPendingScopeChange({
        kind: "commissariat",
        commissariatId,
        periodId: "",
        label: target,
      });
      return;
    }
    applyCommissariatChange(commissariatId);
  };

  const requestPeriodChange = (periodId: string) => {
    if (periodId === adminPeriodId) return;
    const plan = planScopeChange("period", hasPreview);
    const target =
      adminPeriods.find((item) => item.id === periodId)?.label ??
      "periode lain";
    if (plan.requiresConfirmation) {
      setPendingScopeChange({
        kind: "period",
        commissariatId: adminCommissariatId,
        periodId,
        label: target,
      });
      return;
    }
    applyPeriodChange(periodId);
  };

  const confirmScopeChange = () => {
    if (!pendingScopeChange) return;
    if (pendingScopeChange.kind === "commissariat")
      applyCommissariatChange(pendingScopeChange.commissariatId);
    else applyPeriodChange(pendingScopeChange.periodId);
    setPendingScopeChange(null);
  };

  const handleFileChange = (selected: File | null) => {
    setError(null);
    setFileError(null);
    if (!selected) {
      setFile(null);
      return;
    }
    if (!selected.name.toLowerCase().endsWith(".xlsx")) {
      setFile(null);
      setFileError("Berkas harus berformat .xlsx.");
      if (fileInputRef.current) fileInputRef.current.value = "";
      return;
    }
    if (selected.size > MAX_FILE_BYTES) {
      setFile(null);
      setFileError("Ukuran berkas melebihi batas 10 MB.");
      if (fileInputRef.current) fileInputRef.current.value = "";
      return;
    }
    setFile(selected);
  };

  const handlePreview = async () => {
    if (!file || !activeScope) return;
    setBusy("preview");
    setError(null);
    setMessage(null);
    try {
      const result = await previewCmsAwardeeImport(
        file,
        activeScope.commissariatId,
        activeScope.periodId,
      );
      setPreview(result);
      setPreviewScope({ ...activeScope });
      setStatus("previewed");
      setFilter("ALL");
      setPage(1);
      setBackupConfirmed(false);
      setBackupEvidence("");
      setMappingSelections({});
      setDetail(null);
      setDetailError(null);
      /*
       * Ringkasan lengkap (pemetaan, masalah per baris, gerbang aksi) dibaca
       * setelah pratinjau dibuat. Kegagalannya TIDAK dikarang: layar menyatakan
       * bahwa rinciannya belum termuat, dan simpan batch tetap terkunci sampai
       * server menyatakan batch siap.
       */
      void (async () => {
        try {
          setDetail(await getCmsAwardeeImportDetail(result.previewId));
        } catch (err) {
          setDetail(null);
          setDetailError(extractMessage(err));
        }
      })();
    } catch (err) {
      setError(extractMessage(err));
    } finally {
      setBusy(null);
    }
  };

  const handleCommit = async () => {
    if (!preview || !previewScopeMatches) {
      if (preview && !previewScopeMatches)
        setError(
          "Pratinjau ini dibuat untuk scope lain. Buat pratinjau baru pada scope yang aktif.",
        );
      return;
    }
    setBusy("commit");
    setError(null);
    setMessage(null);
    try {
      await commitCmsAwardeeImport(preview.previewId, {
        confirmLargeImport: largeNeedsConfirm ? backupConfirmed : undefined,
        backupEvidenceId: largeNeedsConfirm ? backupEvidence.trim() : undefined,
      });
      setStatus("committed");
      setMessage(
        "Batch tersimpan sebagai usulan. Baris Awardee yang sudah terbit belum berubah; ajukan untuk disetujui admin global.",
      );
      void (async () => {
        try {
          setDetail(await getCmsAwardeeImportDetail(preview.previewId));
        } catch {
          /* Ringkasan gagal dimuat: status batch tetap dinyatakan di atas. */
        }
      })();
    } catch (err) {
      setError(extractMessage(err));
    } finally {
      setBusy(null);
    }
  };

  const handleSubmit = async () => {
    if (!preview || !previewScopeMatches) {
      if (preview && !previewScopeMatches)
        setError(
          "Pratinjau ini dibuat untuk scope lain. Buat pratinjau baru pada scope yang aktif.",
        );
      return;
    }
    setBusy("submit");
    setError(null);
    setMessage(null);
    try {
      await submitCmsAwardeeImport(preview.previewId);
      setStatus("submitted");
      setMessage(
        "Batch diajukan. Setelah disetujui admin global, seluruh baris batch ini terbit di halaman Awardee.",
      );
    } catch (err) {
      setError(extractMessage(err));
    } finally {
      setBusy(null);
    }
  };

  const resetImport = () => {
    setFile(null);
    if (fileInputRef.current) fileInputRef.current.value = "";
    resetPreviewState();
    setFileError(null);
    setError(null);
    setMessage(null);
  };

  /**
   * Simpan seluruh pilihan pemetaan pada pratinjau ini.
   *
   * Server MENGGANTI seluruh himpunan pemetaan, jadi pilihan yang dihapus
   * operator benar-benar hilang — bukan tertinggal sebagai pemetaan hantu yang
   * masih menunjuk Divisi yang sudah ia batalkan. Respons server yang sudah
   * dinilai ulang dipakai apa adanya: angka di layar tidak pernah ditebak klien.
   */
  const saveMappings = async () => {
    if (!preview) return;
    const rows = Object.entries(mappingSelections)
      .filter(([, divisionId]) => Boolean(divisionId))
      .map(([rawValue, divisionId]) => ({ rawValue, divisionId }));
    if (!rows.length) {
      setError("Pilih Divisi tujuan untuk setiap nilai sebelum menyimpan.");
      return;
    }
    setMappingBusy(true);
    setError(null);
    setMessage(null);
    try {
      const updated = await saveCmsAwardeeImportMappings(
        preview.previewId,
        rows,
      );
      setDetail(updated);
      setMessage(
        updated.mappingDecisions.length === 0
          ? "Pemetaan tersimpan. Semua nilai Divisi sudah dikenali; batch siap disimpan."
          : `Pemetaan tersimpan. Masih ada ${updated.mappingDecisions.length} nilai yang belum dipetakan.`,
      );
    } catch (err) {
      setError(extractMessage(err));
    } finally {
      setMappingBusy(false);
    }
  };

  const stats = preview
    ? [
        {
          label: "Total baris",
          value: preview.totalRows,
          className: "border-slate-200 bg-white text-slate-700",
        },
        {
          label: "Baru",
          value: preview.newCount,
          className: "border-emerald-200 bg-emerald-50 text-emerald-700",
        },
        {
          label: "Diperbarui",
          value: preview.updatedCount,
          className: "border-genbi-haze bg-genbi-light text-genbi-blue",
        },
        {
          label: "Tidak berubah",
          value: preview.unchangedCount,
          className: "border-slate-200 bg-slate-50 text-slate-600",
        },
        {
          label: "Tidak valid",
          value: preview.invalidCount,
          className: "border-red-200 bg-red-50 text-red-700",
        },
        {
          label: "Perlu tinjauan",
          value: preview.ambiguousCount,
          className: "border-amber-200 bg-amber-50 text-amber-800",
        },
        {
          label: "Duplikat",
          value: preview.duplicateCount,
          className: "border-red-200 bg-red-50 text-red-700",
        },
      ]
    : [];

  const previewDisabled =
    !canStartPreview({ hasFile: Boolean(file), selectedScope: activeScope, busy: busy !== null }) ||
    periodsLoading;

  return (
    <div className="space-y-4">
      <section className={`${SURFACE} p-4 md:p-5`}>
        <h2 className="font-heading text-base font-bold tracking-tight text-slate-900">
          Unggah berkas
        </h2>
        <p className="mt-1 text-sm leading-relaxed text-slate-600">
          Format kolom: Komisariat, Nama Lengkap, Jabatan, Divisi, Prodi. Satu
          sheet data, berkas .xlsx maksimal 10 MB. Periode dipilih di sini,
          bukan lewat kolom berkas.
        </p>

        <div className="mt-4 grid gap-4 md:grid-cols-2">
          <div>
            <label className={LABEL_CLEAN} htmlFor="impor-komisariat">
              Komisariat
            </label>
            {isSecretary ? (
              <p
                id="impor-komisariat"
                aria-readonly="true"
                className={`${FIELD_CLEAN} mt-1 border-slate-200 bg-slate-50 text-slate-700`}
              >
                {selectedCommissariatName ?? "Komisariat penugasan"}
              </p>
            ) : (
              <select
                id="impor-komisariat"
                value={adminCommissariatId}
                onChange={(event) =>
                  requestCommissariatChange(event.target.value)
                }
                className={`${FIELD_CLEAN} mt-1`}
              >
                <option value="">Pilih komisariat</option>
                {commissariatOptions.map((commissariat) => (
                  <option key={commissariat.id} value={commissariat.id}>
                    {commissariat.name}
                  </option>
                ))}
              </select>
            )}
          </div>

          <div>
            <label className={LABEL_CLEAN} htmlFor="impor-periode">
              Periode
            </label>
            {isSecretary ? (
              <p
                id="impor-periode"
                aria-readonly="true"
                className={`${FIELD_CLEAN} mt-1 border-slate-200 bg-slate-50 text-slate-700`}
              >
                {selectedPeriodLabel ?? "Periode penugasan"}
              </p>
            ) : (
              <select
                id="impor-periode"
                value={adminPeriodId}
                onChange={(event) => requestPeriodChange(event.target.value)}
                disabled={!adminCommissariatId || periodsLoading}
                className={`${FIELD_CLEAN} mt-1 disabled:cursor-not-allowed disabled:bg-slate-50 disabled:text-slate-400`}
              >
                <option value="">
                  {!adminCommissariatId
                    ? "Pilih komisariat lebih dulu"
                    : periodsLoading
                      ? "Memuat periode…"
                      : "Pilih periode"}
                </option>
                {adminPeriods.map((period) => {
                  const ready = isImportPeriodReady(period);
                  return (
                    <option key={period.id} value={period.id} disabled={!ready}>
                      {ready
                        ? period.label
                        : `${period.label} — belum siap (belum ada Divisi)`}
                    </option>
                  );
                })}
              </select>
            )}
            {!isSecretary && periodError ? (
              <p className="mt-1 text-xs text-red-700">{periodError}</p>
            ) : null}
            {!isSecretary &&
            !periodError &&
            adminCommissariatId &&
            !periodsLoading &&
            adminPeriods.length > 0 &&
            adminPeriods.every((period) => !isImportPeriodReady(period)) ? (
              <p className="mt-1 text-xs leading-relaxed text-amber-700">
                Semua Periode komisariat ini belum punya Divisi. Impor Awardee
                memetakan kolom &quot;Divisi&quot; dari berkas ke Divisi periode
                tersebut, jadi lengkapi Divisi lebih dulu. Sementara itu, impor
                dapat dijalankan pada Periode yang divisinya sudah ada.
              </p>
            ) : null}
            {!isSecretary && !periodError && adminCommissariatId && !periodsLoading && adminPeriods.length === 0 ? (
              <p className="mt-1 text-xs text-amber-700">
                Belum ada Periode terdaftar untuk komisariat ini.
              </p>
            ) : null}
          </div>

          <div className="md:col-span-2">
            <label className={LABEL_CLEAN} htmlFor="impor-file">
              Berkas Excel
            </label>
            <input
              ref={fileInputRef}
              id="impor-file"
              type="file"
              accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
              onChange={(event) => handleFileChange(event.target.files?.[0] ?? null)}
              className={`${FILE_INPUT_CLEAN} mt-1`}
            />
            {fileError ? (
              <p className="mt-1 text-xs text-red-700">{fileError}</p>
            ) : file ? (
              <p className="mt-1 text-xs text-slate-500">
                {file.name} ({formatFileSize(file.size)})
              </p>
            ) : (
              <p className="mt-1 text-xs text-slate-500">
                Belum ada berkas dipilih.
              </p>
            )}
          </div>
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={handlePreview}
            disabled={previewDisabled}
            className={BTN_CLEAN_PRIMARY}
          >
            {busy === "preview" ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
            ) : (
              <Upload className="h-4 w-4" aria-hidden />
            )}
            Unggah dan pratinjau
          </button>
          {preview ? (
            <button
              type="button"
              onClick={resetImport}
              disabled={busy !== null}
              className={BTN_CLEAN_SECONDARY}
            >
              Bersihkan
            </button>
          ) : null}
          {!activeScope ? (
            <p className="text-xs leading-relaxed text-slate-500">
              Pilih komisariat dan periode sebelum mengunggah.
            </p>
          ) : (
            <p className="text-xs leading-relaxed text-slate-500">
              Scope aktif:{" "}
              <span className="font-semibold text-slate-700">
                {activeScopeLabel}
              </span>
            </p>
          )}
        </div>
      </section>

      {error ? (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-[8px] border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          <p className="leading-relaxed">{error}</p>
        </div>
      ) : null}

      {message ? (
        <div
          role="status"
          className="flex items-start gap-2 rounded-[8px] border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800"
        >
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          <p className="leading-relaxed">{message}</p>
        </div>
      ) : null}

      {preview ? (
        <section className={`${SURFACE} p-4 md:p-5`}>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="font-heading text-base font-bold tracking-tight text-slate-900">
                Hasil pratinjau
              </h2>
              <p className="mt-1 text-sm text-slate-600">
                Sheet {preview.sourceSheet} -{" "}
                {previewScope
                  ? `${selectedCommissariatName ?? "Komisariat"} - ${
                      selectedPeriodLabel ?? "Periode"
                    }`
                  : "scope terpilih"}
              </p>
            </div>
            <span className="text-xs text-slate-500">
              Pratinjau berlaku 30 menit sejak diunggah.
            </span>
          </div>

          <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-7">
            {stats.map((stat) => (
              <div
                key={stat.label}
                className={`rounded-[8px] border px-3 py-2.5 ${stat.className}`}
              >
                <p className="text-[11px] font-semibold uppercase tracking-wider opacity-80">
                  {stat.label}
                </p>
                <p className="mt-1 text-xl font-bold">{stat.value}</p>
              </div>
            ))}
          </div>

          {problemCount > 0 ? (
            <div className="mt-4 flex items-start gap-2 rounded-[8px] border border-red-200 bg-red-50 px-4 py-3">
              <AlertTriangle
                className="mt-0.5 h-4 w-4 shrink-0 text-red-700"
                aria-hidden
              />
              <div className="text-sm leading-relaxed text-red-700">
                <p className="font-semibold">
                  {problemCount} baris bermasalah. Batch disimpan seluruhnya
                  atau tidak sama sekali, jadi perbaiki berkasnya lalu unggah
                  ulang.
                </p>
                <p className="mt-1 text-xs">
                  Rincian per baris ada di tabel &quot;Pratinjau per baris&quot;
                  di bawah; gunakan filter klasifikasi untuk menyaringnya.
                </p>
              </div>
            </div>
          ) : null}

          {detailError ? (
            <div className="mt-4 flex items-start gap-2 rounded-[8px] border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
              <div className="leading-relaxed">
                <p className="font-semibold">
                  Rincian pemetaan belum termuat.
                </p>
                <p className="mt-1 text-xs">{detailError}</p>
                <p className="mt-1 text-xs">
                  Penyimpanan batch terkunci sampai rincian ini terbaca, supaya
                  nilai Divisi tidak pernah tersimpan tanpa keputusan Anda.
                </p>
              </div>
            </div>
          ) : null}

          {problemCount === 0 && largeNeedsConfirm ? (
            <div className="mt-4 rounded-[8px] border border-genbi-haze bg-genbi-soft px-4 py-3">
              <div className="flex items-start gap-2 text-sm leading-relaxed text-slate-700">
                <Info
                  className="mt-0.5 h-4 w-4 shrink-0 text-genbi-blue"
                  aria-hidden
                />
                <p>
                  Batch ini berisi {preview.totalRows} baris, di atas{" "}
                  {LARGE_IMPORT_THRESHOLD} baris. Sesuai kebijakan impor,
                  penyimpanan memerlukan konfirmasi backup database.
                </p>
              </div>
              <div className="mt-3 grid gap-3 md:grid-cols-2">
                <label className="flex items-start gap-2 text-sm text-slate-700">
                  <input
                    type="checkbox"
                    checked={backupConfirmed}
                    onChange={(event) =>
                      setBackupConfirmed(event.target.checked)
                    }
                    className="mt-0.5 h-4 w-4 rounded border-slate-300 text-genbi-blue focus:ring-genbi-blue/40"
                  />
                  Saya sudah mem-backup database sebelum menyimpan batch ini.
                </label>
                <div>
                  <label className={LABEL_CLEAN} htmlFor="impor-backup">
                    Bukti backup
                  </label>
                  <input
                    id="impor-backup"
                    type="text"
                    value={backupEvidence}
                    onChange={(event) => setBackupEvidence(event.target.value)}
                    placeholder="Nama berkas atau lokasi backup"
                    className={`${FIELD_CLEAN} mt-1`}
                  />
                </div>
              </div>
            </div>
          ) : null}

          {/*
            * Pemetaan Divisi EKSPLISIT.
            *
            * Nilai yang tidak dikenali tidak pernah menjadi kosong dengan
            * sendirinya, dan tidak pernah ditebak. Operator memilih targetnya di
            * sini; pilihan tersimpan pada pratinjau ini sehingga validasi dan
            * simpan-draft selesai tanpa menunggu persetujuan alias.
            */}
          {mappingDecisions.length > 0 ? (
            <div className="mt-4 rounded-[8px] border border-amber-200 bg-amber-50/60 p-4">
              <div className="flex items-start gap-2">
                <AlertTriangle
                  className="mt-0.5 h-4 w-4 shrink-0 text-amber-700"
                  aria-hidden
                />
                <div>
                  <p className="text-sm font-semibold text-amber-900">
                    {mappingDecisions.length} nilai Divisi perlu dipetakan
                  </p>
                  <p className="mt-1 text-xs leading-relaxed text-amber-800">
                    Nilai berikut ada di berkas tetapi bukan nama Divisi resmi
                    periode ini. Pilih Divisi tujuannya; nilai yang tidak
                    dipetakan tidak akan pernah disimpan sebagai Divisi kosong.
                  </p>
                </div>
              </div>
              {detailError ? (
                <p className="mt-2 text-xs text-red-700">{detailError}</p>
              ) : null}
              <ul className="mt-3 space-y-3">
                {mappingDecisions.map((decision, index) => (
                  <li
                    key={decision.rawValueKey}
                    className="flex flex-wrap items-end gap-3 rounded-[8px] border border-amber-200 bg-white p-3"
                  >
                    <div className="min-w-[160px] flex-1">
                      <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                        Nilai di berkas
                      </p>
                      <p className="mt-0.5 text-sm font-medium text-slate-900">
                        {decision.rawValue}
                      </p>
                      <p className="mt-0.5 text-xs text-slate-500">
                        {decision.rowNumbers.length} baris:{" "}
                        {decision.rowNumbers
                          .slice(0, 6)
                          .map((rowNumber) => `#${rowNumber}`)
                          .join(", ")}
                        {decision.rowNumbers.length > 6 ? ", …" : ""}
                      </p>
                    </div>
                    <div className="min-w-[200px] flex-1">
                      <label
                        className={LABEL_CLEAN}
                        htmlFor={`impor-mapping-${index}`}
                      >
                        Divisi tujuan
                      </label>
                      <select
                        id={`impor-mapping-${index}`}
                        value={mappingSelections[decision.rawValue] ?? ""}
                        onChange={(event) =>
                          setMappingSelections((prev) => ({
                            ...prev,
                            [decision.rawValue]: event.target.value,
                          }))
                        }
                        className={`${FIELD_CLEAN} mt-1`}
                      >
                        <option value="">Pilih Divisi</option>
                        {decision.choices.map((division) => (
                          <option key={division.id} value={division.id}>
                            {division.name}
                          </option>
                        ))}
                      </select>
                    </div>
                  </li>
                ))}
              </ul>
              <div className="mt-3 flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={saveMappings}
                  disabled={
                    mappingBusy ||
                    !mappingDecisions.every(
                      (decision) => mappingSelections[decision.rawValue],
                    )
                  }
                  className={BTN_CLEAN_SMALL}
                >
                  {mappingBusy ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
                  ) : (
                    <Save className="h-3.5 w-3.5" aria-hidden />
                  )}
                  Simpan pemetaan
                </button>
                <p className="text-xs leading-relaxed text-amber-800">
                  Pilihan disimpan pada pratinjau ini saja. Ia menjadi pemetaan
                  tepercaya untuk impor berikutnya hanya setelah batch disetujui
                  admin global.
                </p>
              </div>
            </div>
          ) : null}

          {mappingDecisions.length === 0 && detail?.mappings.length ? (
            <div className="mt-4 rounded-[8px] border border-genbi-line bg-white p-4">
              <p className="text-sm font-semibold text-slate-900">
                Pemetaan Divisi yang dipakai batch ini
              </p>
              <ul className="mt-2 space-y-1 text-sm text-slate-600">
                {detail.mappings.map((mapping) => (
                  <li key={mapping.rawValue}>
                    <span className="font-medium text-slate-800">
                      {mapping.rawValue}
                    </span>{" "}
                    → {mapping.divisionName}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          <div className="mt-4 flex flex-wrap items-center gap-3 border-t border-genbi-line pt-4">
            {status === "previewed" ? (
              <button
                type="button"
                onClick={handleCommit}
                disabled={commitDisabled}
                className={BTN_CLEAN_PRIMARY}
              >
                {busy === "commit" ? (
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
                ) : (
                  <Save className="h-4 w-4" aria-hidden />
                )}
                Simpan batch
              </button>
            ) : null}
            {/*
              * Pratinjau direktori publik: operator melihat HASIL AKHIR, bukan
              * tabel input. Susunannya memakai komposisi yang sama dengan
              * halaman publik, dan dibuka di tab baru supaya pekerjaan di sini
              * tidak hilang.
              */}
            {preview ? (
              <Link
                href={`/admin/awardee/pratinjau/import/${preview.previewId}`}
                target="_blank"
                rel="noreferrer"
                className={BTN_CLEAN_SECONDARY}
              >
                <Eye className="h-4 w-4" aria-hidden />
                Pratinjau direktori publik
              </Link>
            ) : null}
            {status === "committed" ? (
              <button
                type="button"
                onClick={handleSubmit}
                disabled={busy !== null || !previewScopeMatches}
                className={BTN_CLEAN_PRIMARY}
              >
                {busy === "submit" ? (
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
                ) : (
                  <Send className="h-4 w-4" aria-hidden />
                )}
                Ajukan untuk persetujuan
              </button>
            ) : null}
            {status === "submitted" ? (
              <button
                type="button"
                onClick={resetImport}
                disabled={busy !== null}
                className={BTN_CLEAN_SECONDARY}
              >
                Unggah berkas lain
              </button>
            ) : null}
            {!previewScopeMatches && status !== "idle" ? (
              <p className="text-xs leading-relaxed text-amber-700">
                Pratinjau ini berasal dari scope lain. Buat pratinjau baru pada
                scope yang aktif sebelum menyimpan.
              </p>
            ) : (
              <p className="text-xs leading-relaxed text-slate-500">
                {status === "previewed" && problemCount === 0
                  ? "Baris Baru dan Diperbarui tersimpan sebagai Draft setelah batch disimpan."
                  : null}
                {status === "committed"
                  ? "Batch tersimpan. Langkah terakhir: ajukan agar admin global menilai."
                  : null}
                {status === "submitted"
                  ? "Menunggu persetujuan admin global di halaman Persetujuan Awardee."
                  : null}
              </p>
            )}
          </div>
        </section>
      ) : null}

      {/*
        * Tabel per baris.
        *
        * Sumbernya adalah rincian dari server bila sudah termuat (masalah
        * lengkap beserta kalimat tindakan, nilai mentah Divisi, dan tujuan
        * pemetaannya), dan hasil pratinjau sebagai cadangan. Kolom "Catatan"
        * menyebut MASALAH per baris, bukan satu kode gabungan, supaya operator
        * tahu persis apa yang harus diperbaiki.
        */}
      {preview ? (
        <section className={`${SURFACE} p-4 md:p-5`}>
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <h2 className="font-heading text-base font-bold tracking-tight text-slate-900">
                Pratinjau per baris
              </h2>
              <p className="mt-1 text-sm text-slate-600">
                {problemCount > 0
                  ? "Baris bermasalah harus diperbaiki di berkas; batch disimpan seluruhnya atau tidak sama sekali."
                  : "Periksa perubahan sebelum menyimpan batch."}
              </p>
            </div>
            <div className="flex items-end gap-2">
              <div>
                <label className={LABEL_CLEAN} htmlFor="impor-filter">
                  Klasifikasi
                </label>
                <select
                  id="impor-filter"
                  value={filter}
                  onChange={(event) => {
                    setFilter(
                      event.target.value as
                        | AwardeeImportRowClassification
                        | "ALL",
                    );
                    setPage(1);
                  }}
                  className={`${FIELD_CLEAN} mt-1 block w-auto`}
                >
                  {FILTER_OPTIONS.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </div>

          <div className="mt-4 overflow-x-auto">
            <table className="w-full min-w-[860px] text-left text-sm">
              <thead className={`${TABLE_HEAD} text-[11px]`}>
                <tr>
                  <th className="px-4 py-3 font-semibold">Baris</th>
                  <th className="px-4 py-3 font-semibold">Nama</th>
                  <th className="px-4 py-3 font-semibold">Jabatan</th>
                  <th className="px-4 py-3 font-semibold">Divisi</th>
                  <th className="px-4 py-3 font-semibold">Prodi</th>
                  <th className="px-4 py-3 font-semibold">Klasifikasi</th>
                  <th className="px-4 py-3 font-semibold">Catatan</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-genbi-line">
                {pageRows.map((row) => {
                  const detailRow =
                    detail?.rows.find(
                      (item) => item.rowNumber === row.rowNumber,
                    ) ?? null;
                  /*
                   * Masalah ditampilkan per baris. Bila rincian server belum
                   * termuat, kode mentah dari pratinjau tetap ditampilkan —
                   * lebih baik kode daripada kolom kosong yang menyembunyikan
                   * masalah nyata.
                   */
                  const problems =
                    detailRow?.problems.map((problem) => problem.message) ??
                    row.errors.map((code) => errorText(code));
                  const rawDivision =
                    detailRow?.rawDivision ??
                    String(row.rawValues.divisi ?? "");
                  return (
                    <tr key={row.rowNumber} className={TABLE_ROW}>
                      <td className="px-4 py-3 text-slate-500">
                        #{row.rowNumber}
                      </td>
                      <td className="max-w-[220px] px-4 py-3 font-medium text-slate-900">
                        {rowName(row.rawValues, row.normalizedValues)}
                      </td>
                      <td className="px-4 py-3 text-slate-600">
                        {String(
                          row.normalizedValues?.jabatan ??
                            row.rawValues.jabatan ??
                            "-",
                        )}
                      </td>
                      <td className="px-4 py-3 text-slate-600">
                        {rawDivision ? (
                          <>
                            <span className="text-slate-500">
                              {rawDivision}
                            </span>
                            {detailRow?.mappedDivisionName &&
                            detailRow.divisionVia !== "EXACT_OFFICIAL_NAME" ? (
                              <span className="block text-xs text-genbi-blue">
                                → {detailRow.mappedDivisionName}
                              </span>
                            ) : null}
                          </>
                        ) : (
                          /* Kosong memang sah: anggota tanpa Divisi. */
                          <span className="text-slate-400">
                            tanpa Divisi
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-slate-600">
                        {String(
                          row.normalizedValues?.prodi ??
                            row.rawValues.prodi ??
                            "-",
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <span
                          className={`${ADMIN_BADGE} ${
                            CLASSIFICATION_CLASS[row.classification]
                          }`}
                        >
                          {CLASSIFICATION_LABEL[row.classification]}
                        </span>
                      </td>
                      <td className="max-w-[280px] px-4 py-3 text-xs leading-relaxed text-slate-500">
                        {problems.length === 0 ? (
                          detailRow && detailRow.changedFields.length > 0 ? (
                            <span>
                              Mengubah:{" "}
                              {detailRow.changedFields
                                .map((field) => FIELD_LABEL[field] ?? field)
                                .join(", ")}
                            </span>
                          ) : (
                            "-"
                          )
                        ) : (
                          <ul className="list-disc space-y-0.5 pl-4">
                            {problems.map((problem) => (
                              <li key={problem}>{problem}</li>
                            ))}
                          </ul>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-genbi-line pt-4">
            <p className="text-xs text-slate-500">
              {filteredRows.length === 0
                ? "Tidak ada baris pada klasifikasi ini."
                : `Menampilkan ${startIndex + 1}-${Math.min(
                    startIndex + perPage,
                    filteredRows.length,
                  )} dari ${filteredRows.length} baris`}
            </p>

            <div className="flex items-center gap-2">
              <span className="text-xs text-slate-500">Per halaman</span>
              <select
                value={perPage}
                onChange={(event) => {
                  setPerPage(Number(event.target.value));
                  setPage(1);
                }}
                aria-label="Jumlah per halaman"
                className={`${FIELD_CLEAN} w-auto px-2 py-1 text-xs`}
              >
                {PER_PAGE_OPTIONS.map((value) => (
                  <option key={value} value={value}>
                    {value}
                  </option>
                ))}
              </select>
            </div>

            <nav
              className="flex items-center gap-1"
              aria-label="Navigasi halaman"
            >
              <button
                type="button"
                onClick={() => setPage(Math.max(1, currentPage - 1))}
                disabled={currentPage === 1}
                className={BTN_CLEAN_SMALL}
              >
                Sebelumnya
              </button>
              <span className="px-1 text-xs text-slate-500">
                {currentPage} / {totalPages}
              </span>
              <button
                type="button"
                onClick={() => setPage(Math.min(totalPages, currentPage + 1))}
                disabled={currentPage === totalPages}
                className={BTN_CLEAN_SMALL}
              >
                Berikutnya
              </button>
            </nav>
          </div>
        </section>
      ) : null}

      {!preview ? (
        <div
          className={`${SURFACE_MUTED} flex flex-col items-center px-6 py-12 text-center`}
        >
          <span className="flex h-11 w-11 items-center justify-center rounded-[8px] border border-genbi-line bg-white text-genbi-blue">
            <FileSpreadsheet className="h-5 w-5" aria-hidden />
          </span>
          <p className="mt-4 text-sm font-semibold text-slate-900">
            Belum ada pratinjau
          </p>
          <p className="mt-1 max-w-md text-sm leading-relaxed text-slate-500">
            Pilih komisariat dan periode, pilih berkas Excel, lalu unggah untuk
            melihat klasifikasi tiap baris: Baru, Diperbarui, Tidak berubah,
            atau baris bermasalah yang perlu diperbaiki.
          </p>
        </div>
      ) : null}

      {pendingScopeChange ? (
        <ScopeChangeDialog
          change={pendingScopeChange}
          onCancel={() => setPendingScopeChange(null)}
          onConfirm={confirmScopeChange}
        />
      ) : null}
    </div>
  );
}
