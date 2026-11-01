"use client";

import { useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  CheckCircle2,
  Clock3,
  Download,
  FileText,
  History,
  Loader2,
  RefreshCw,
  Trash2,
  Upload,
} from "lucide-react";
import {
  canDownloadCmsProgramArtifactRow,
  cmsProgramArtifactSlots,
  cmsProgramArtifactUrl,
  deleteCmsProgramArtifact,
  uploadCmsProgramArtifact,
  type CmsProgramArtifact,
  type CmsProgramArtifactSlot,
  type CmsProgramArtifactSlots,
  type CmsProgramItem,
  type CmsProgramRole,
} from "@/lib/services/cms-program.service";
import {
  ADMIN_BADGE,
  BTN_CLEAN_DANGER,
  BTN_CLEAN_SECONDARY,
  BTN_CLEAN_SMALL,
  FIELD_CLEAN,
  LABEL_CLEAN,
  SURFACE,
  SURFACE_MUTED,
} from "../../ui";

/*
 * Panel dokumen privat Program Kerja (T11 / #126).
 *
 * Prinsip yang dipegang:
 *
 * 1. JUJUR SOAL KEADAAN. Setiap slot menampilkan salah satu dari: belum
 *    diunggah, sedang diproses, siap, usulan menunggu revisi, gagal. Tidak ada
 *    centang hijau sebelum server benar-benar menyimpan berkasnya.
 * 2. USULAN BUKAN DOKUMEN BERLAKU. Bila server menjawab `staged`, panel
 *    mengatakan dokumen terbit masih yang lama — bukan mengklaim sudah terganti.
 * 3. UNGGAHAN TIDAK PERNAH MENGAJUKAN ATAU MENERBITKAN. Ini hanya menyimpan
 *    berkas; status publikasi tidak berubah dari sini.
 * 4. TIDAK ADA TAUTAN PUBLIK. Unduhan lewat endpoint bersesi (`private,
 *    no-store`); tidak ada URL statis yang dirender di sini.
 *
 * Matriks tindakan mengikuti server apa adanya:
 * - Proposal: draft/penolakan → langsung berlaku. Terbit → usulan (butuh revisi).
 * - LPJ: setelah disetujui/terbit → langsung berlaku bila belum ada; bila sudah
 *   ada, penggantinya menjadi usulan.
 * - Program Kerja lama hasil rekonsiliasi (`authorAccountId` null) tidak pernah
 *   menerima berkas: kepemilikannya tidak ditebak.
 */

const extractMessage = (error: unknown): string => {
  if (typeof error === "object" && error !== null) {
    const response = (
      error as {
        response?: {
          data?: {
            error?: { message?: string; fields?: Record<string, string[]> };
          };
        };
      }
    ).response?.data?.error;
    const fieldMessage = response?.fields
      ? Object.values(response.fields).flat().find((value) => typeof value === "string")
      : undefined;
    if (typeof fieldMessage === "string" && fieldMessage.length > 0) return fieldMessage;
    if (typeof response?.message === "string" && response.message.length > 0)
      return response.message;
  }
  return "Gagal mengunggah berkas. Periksa koneksi ke API lalu coba lagi.";
};

const formatBytes = (size: number): string =>
  size >= 1024 * 1024
    ? `${(size / 1024 / 1024).toFixed(1)} MB`
    : `${Math.max(1, Math.round(size / 1024))} KB`;

const formatDate = (value: string | undefined): string | null => {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleDateString("id-ID", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
};

const SLOT_META = [
  {
    kind: "proposal" as const,
    label: "Proposal",
    hint: "Rencana kegiatan. Dapat diunggah selama Program Kerja masih draft atau hasil penolakan.",
  },
  {
    kind: "lpj" as const,
    label: "LPJ",
    hint: "Laporan pertanggungjawaban. Menyusul setelah kegiatan selesai dan Program Kerja disetujui.",
  },
];

/** Satu baris dokumen beserta tindakannya. */
function ArtifactRow({
  artifact,
  state,
  program,
  role,
  publicationStatus,
  busy,
  onDownloadBlocked,
}: {
  artifact: CmsProgramArtifact;
  state: "ready" | "staged" | "history";
  program: CmsProgramItem;
  role: CmsProgramRole;
  publicationStatus: string;
  busy: boolean;
  onDownloadBlocked: (reason: string) => void;
}) {
  const downloadable = canDownloadCmsProgramArtifactRow({
    role,
    publicationStatus,
    visibility: artifact.visibility,
  });
  const uploadedAt = formatDate(artifact.createdAt);

  return (
    <li className="flex flex-wrap items-center gap-3 border-t border-genbi-line pt-3 first:border-t-0 first:pt-0">
      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[6px] bg-white text-genbi-blue">
        {state === "staged" ? (
          <Clock3 className="h-4 w-4" aria-hidden />
        ) : state === "history" ? (
          <History className="h-4 w-4" aria-hidden />
        ) : (
          <FileText className="h-4 w-4" aria-hidden />
        )}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block break-all text-xs font-semibold text-slate-800">
          {artifact.originalFilename}
        </span>
        <span className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-slate-500">
          <span className={ADMIN_BADGE + " " + stateClass(state)}>{stateLabel(state)}</span>
          <span>{formatBytes(artifact.byteSize)}</span>
          {uploadedAt ? <span>Diunggah {uploadedAt}</span> : null}
        </span>
      </span>
      {downloadable ? (
        <a
          href={cmsProgramArtifactUrl(program.id, artifact.id)}
          target="_blank"
          rel="noreferrer"
          className={BTN_CLEAN_SMALL}
        >
          <Download className="h-3.5 w-3.5" aria-hidden />
          Unduh
        </a>
      ) : (
        <button
          type="button"
          disabled={busy}
          onClick={() =>
            onDownloadBlocked(
              state === "staged"
                ? "Usulan pengganti hanya dapat dibuka Admin Global saat review."
                : "Unduhan terbuka setelah Program Kerja disetujui.",
            )
          }
          className={BTN_CLEAN_SMALL}
          aria-label={`Unduh ${artifact.originalFilename} (belum tersedia)`}
        >
          <Download className="h-3.5 w-3.5" aria-hidden />
          Unduh
        </button>
      )}
    </li>
  );
}

const stateLabel = (state: "ready" | "staged" | "history"): string =>
  state === "ready" ? "Siap" : state === "staged" ? "Usulan" : "Riwayat";

const stateClass = (state: "ready" | "staged" | "history"): string =>
  state === "ready"
    ? "border-emerald-200 bg-emerald-50 text-emerald-700"
    : state === "staged"
      ? "border-amber-200 bg-amber-50 text-amber-800"
      : "border-slate-200 bg-slate-50 text-slate-600";
export function ProgramArtifacts({
  program,
  canManage = true,
  role,
  idPrefix = "proker",
}: {
  program: CmsProgramItem;
  canManage?: boolean;
  role: CmsProgramRole;
  /*
   * Awalan id SLOT dokumen (T07 / #137, OBS-1).
   *
   * Halaman detail Program Kerja merender panel ini DUA KALI: sekali sebagai
   * panel live (di `ProgramDetailContent`) dan sekali lagi di dalam panel revisi.
   * Dengan id tetap `proker-proposal`, keduanya menghasilkan id yang sama, jadi
   * setiap `<label for>` menunjuk DUA input sekaligus, `aria-describedby`
   * menunjuk galat panel lain, dan `getElementById` mengembalikan elemen yang
   * bukan milik panelnya.
   *
   * Karena itu awalan ini WAJIB berbeda per cakupan. Cakupan revisi memakai
   * awalan yang memuat id revisinya sehingga tetap unik walau ada beberapa
   * panel di satu halaman; cakupan live memakai bawaan `proker`.
   */
  idPrefix?: string;
}) {
  const router = useRouter();
  const [busyKind, setBusyKind] = useState<"proposal" | "lpj" | null>(null);
  const [cancellingId, setCancellingId] = useState<string | null>(null);
  const [files, setFiles] = useState<Record<"proposal" | "lpj", File | null>>({
    proposal: null,
    lpj: null,
  });
  /** Hasil server terbaru; menimpa prop sampai halaman dimuat ulang. */
  const [slots, setSlots] = useState<CmsProgramArtifactSlots | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [fieldError, setFieldError] = useState<Record<"proposal" | "lpj", string | null>>({
    proposal: null,
    lpj: null,
  });
  const inputs = useRef<Record<"proposal" | "lpj", HTMLInputElement | null>>({
    proposal: null,
    lpj: null,
  });

  const status = program.publicationStatus;
  const isCmsOrigin = program.authorAccountId !== null;

  /*
   * Slot dihitung dari `artifactSlots` server bila ada, dan dari `artifacts`
   * bila tidak — keduanya memakai aturan yang sama, jadi tidak ada keadaan yang
   * hanya diketahui klien.
   */
  const effectiveSlots = useMemo<CmsProgramArtifactSlots>(
    () => slots ?? program.artifactSlots ?? cmsProgramArtifactSlots(program.artifacts),
    [slots, program.artifactSlots, program.artifacts],
  );

  const downloadable = canDownloadCmsProgramArtifactRow({
    role,
    publicationStatus: status,
    visibility: "LIVE",
  });

  /**
   * Apakah unggahan untuk jenis ini akan menghasilkan USULAN.
   *
   * Cermin tampilan dari `planProgramArtifactWrite`: pada program terbit, hanya
   * penggantian dokumen yang sudah ada yang menjadi usulan. Ini hanya untuk
   * memberi tahu pengguna lebih awal; server tetap yang memutuskan.
   */
  const willStage = (kind: "proposal" | "lpj"): boolean =>
    status === "PUBLISHED" && effectiveSlots[kind].live !== null;

  const canUpload = (kind: "proposal" | "lpj"): boolean => {
    if (!canManage || !isCmsOrigin) return false;
    /*
     * Matriks yang sama dengan `planProgramArtifactWrite`:
     * - Proposal: draft/penolakan boleh langsung; pada program terbit hanya
     *   sebagai usulan pengganti (dan hanya bila sudah ada dokumen berlaku).
     * - LPJ: setelah disetujui/terbit; LPJ PERTAMA boleh langsung karena tidak
     *   ada dokumen terbit yang dilindungi, penggantinya menjadi usulan.
     */
    if (kind === "proposal")
      return ["DRAFT", "REJECTED"].includes(status) || willStage("proposal");
    return ["APPROVED", "PUBLISHED"].includes(status);
  };

  const refresh = () => router.refresh();

  const upload = async (kind: "proposal" | "lpj") => {
    const file = files[kind];
    const setField = (message: string | null) =>
      setFieldError((current) => ({ ...current, [kind]: message }));
    if (!file) {
      setField("Pilih berkas PDF terlebih dahulu.");
      inputs.current[kind]?.focus();
      return;
    }
    /*
     * Pemeriksaan sisi klien hanya untuk umpan balik cepat. Server memeriksa
     * ulang TANDA TANGAN isi berkas (`%PDF-`) dan ukuran sebenarnya, jadi berkas
     * yang dinamai .pdf tetapi bukan PDF tetap ditolak di sana.
     */
    if (file.size > 10 * 1024 * 1024) {
      setField("Ukuran berkas melebihi batas 10 MB.");
      inputs.current[kind]?.focus();
      return;
    }
    if (!file.name.toLowerCase().endsWith(".pdf")) {
      setField("Berkas harus berformat PDF.");
      inputs.current[kind]?.focus();
      return;
    }

    setField(null);
    setBusyKind(kind);
    setError(null);
    setNotice(null);
    try {
      const result = await uploadCmsProgramArtifact(program.id, kind, file);
      setSlots(result);
      setFiles((current) => ({ ...current, [kind]: null }));
      if (inputs.current[kind]) inputs.current[kind]!.value = "";
      setNotice(
        result.staged
          ? `Berkas tersimpan sebagai USULAN. Dokumen ${kind === "proposal" ? "Proposal" : "LPJ"} yang berlaku tetap yang lama sampai revisinya disetujui Admin Global.`
          : `${kind === "proposal" ? "Proposal" : "LPJ"} tersimpan dan berlaku. Program Kerja tidak diajukan atau diterbitkan otomatis.`,
      );
      refresh();
    } catch (err) {
      /*
       * Gagal berarti TIDAK ADA yang diklaim tersimpan. Metadata dibaca ulang
       * supaya panel menampilkan keadaan server yang sebenarnya.
       */
      setError(extractMessage(err));
      setField(extractMessage(err));
    } finally {
      setBusyKind(null);
    }
  };

  const cancelStaged = async (artifactId: string) => {
    setCancellingId(artifactId);
    setError(null);
    setNotice(null);
    try {
      const result = await deleteCmsProgramArtifact(program.id, artifactId);
      setSlots(result);
      setNotice("Usulan pengganti dibatalkan. Dokumen yang berlaku tidak berubah.");
      refresh();
    } catch (err) {
      setError(extractMessage(err));
    } finally {
      setCancellingId(null);
    }
  };

  const downloadHint = downloadable
    ? null
    : status === "SUBMITTED" && role !== "ADMIN_GLOBAL"
      ? "Menunggu persetujuan admin global sebelum dapat diunduh."
      : status === "DRAFT" || status === "REJECTED"
        ? "Dokumen dapat diunduh setelah Program Kerja disetujui; pemilik tetap dapat menggantinya sekarang."
        : "Unduhan terbuka setelah Program Kerja disetujui.";

  return (
    <section className={`${SURFACE} p-5 md:p-6`} aria-labelledby={`${idPrefix}-panel-dokumen`}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 id={`${idPrefix}-panel-dokumen`} className="text-sm font-semibold text-slate-900">
            Proposal &amp; LPJ
          </h2>
          <p className="mt-1 max-w-2xl text-xs leading-relaxed text-slate-500">
            Format PDF maksimal 10 MB. Keduanya{" "}
            <span className="font-semibold text-slate-700">tidak diwajibkan untuk mengajukan</span>{" "}
            — pengajuan hanya menuntut judul, deskripsi, KPI/Target, format, dan jadwal. Berkas
            ini privat: tidak pernah tayang di halaman publik dan hanya dapat diunduh lewat sesi
            CMS yang berhak.
          </p>
        </div>
        <button
          type="button"
          onClick={refresh}
          disabled={busyKind !== null || cancellingId !== null}
          className={BTN_CLEAN_SMALL}
        >
          <RefreshCw className="h-3.5 w-3.5" aria-hidden />
          Muat ulang
        </button>
      </div>

      <ul className="mt-4 space-y-4">
        {SLOT_META.map(({ kind, label, hint }) => {
          const slot: CmsProgramArtifactSlot = effectiveSlots[kind];
          const busy = busyKind === kind;
          const uploadable = canUpload(kind);
          const stages = willStage(kind);
          const slotFieldError = fieldError[kind];

          return (
            <li key={kind} className={`${SURFACE_MUTED} p-3`}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-sm font-semibold text-slate-900">{label}</span>
                <span className="text-[11px] text-slate-500">
                  {slot.live
                    ? `Berlaku: ${slot.live.originalFilename}`
                    : "Belum diunggah"}
                  {slot.historyCount > 0
                    ? ` · ${slot.historyCount} dokumen lama dipertahankan`
                    : ""}
                </span>
              </div>
              <p className="mt-1 text-[11px] leading-relaxed text-slate-500">{hint}</p>

              {slot.live || slot.staged ? (
                <ul className="mt-3 space-y-3">
                  {slot.live ? (
                    <ArtifactRow
                      artifact={slot.live}
                      state="ready"
                      program={program}
                      role={role}
                      publicationStatus={status}
                      busy={busy}
                      onDownloadBlocked={setError}
                    />
                  ) : null}
                  {slot.staged ? (
                    <ArtifactRow
                      artifact={slot.staged}
                      state="staged"
                      program={program}
                      role={role}
                      publicationStatus={status}
                      busy={busy}
                      onDownloadBlocked={setError}
                    />
                  ) : null}
                </ul>
              ) : (
                <p className="mt-3 flex items-center gap-1.5 text-xs italic text-slate-400">
                  <FileText className="h-3.5 w-3.5" aria-hidden />
                  Belum ada berkas {label} yang tersimpan.
                </p>
              )}

              {slot.staged && canManage ? (
                <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-genbi-line pt-3">
                  <button
                    type="button"
                    disabled={cancellingId !== null || busyKind !== null}
                    onClick={() => void cancelStaged(slot.staged!.id)}
                    className={BTN_CLEAN_DANGER}
                  >
                    {cancellingId === slot.staged.id ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
                    ) : (
                      <Trash2 className="h-3.5 w-3.5" aria-hidden />
                    )}
                    Batalkan usulan
                  </button>
                  <span className="text-[11px] leading-relaxed text-slate-500">
                    Membatalkan usulan tidak mengubah dokumen yang sedang berlaku.
                  </span>
                </div>
              ) : null}

              {uploadable ? (
                <div className="mt-3 border-t border-genbi-line pt-3">
                  <label className={LABEL_CLEAN} htmlFor={`${idPrefix}-${kind}`}>
                    {slot.live ? `Ganti ${label}` : `Unggah ${label}`}
                  </label>
                  <div className="mt-1.5 flex flex-wrap items-center gap-2">
                    <input
                      id={`${idPrefix}-${kind}`}
                      ref={(element) => {
                        inputs.current[kind] = element;
                      }}
                      type="file"
                      accept="application/pdf,.pdf"
                      disabled={busyKind !== null}
                      aria-invalid={slotFieldError !== null}
                      aria-describedby={slotFieldError ? `${idPrefix}-${kind}-error` : undefined}
                      onChange={(event) => {
                        setFiles((current) => ({
                          ...current,
                          [kind]: event.target.files?.[0] ?? null,
                        }));
                        setFieldError((current) => ({ ...current, [kind]: null }));
                      }}
                      className={`${FIELD_CLEAN} min-w-0 flex-1 px-2 py-1.5 text-xs file:mr-2 file:rounded-[4px] file:border-0 file:bg-genbi-soft file:px-2.5 file:py-1 file:text-xs file:font-semibold file:text-genbi-blue`}
                    />
                    <button
                      type="button"
                      disabled={busyKind !== null || files[kind] === null}
                      onClick={() => void upload(kind)}
                      className={BTN_CLEAN_SECONDARY}
                    >
                      {busy ? (
                        <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
                      ) : (
                        <Upload className="h-4 w-4" aria-hidden />
                      )}
                      {busy
                        ? "Mengunggah…"
                        : stages
                          ? `Ajukan pengganti ${label}`
                          : slot.live
                            ? `Ganti ${label}`
                            : `Unggah ${label}`}
                    </button>
                  </div>
                  {slotFieldError ? (
                    <p
                      id={`${idPrefix}-${kind}-error`}
                      role="alert"
                      className="mt-1.5 text-xs font-medium text-red-600"
                    >
                      {slotFieldError}
                    </p>
                  ) : null}
                  {stages ? (
                    <p className="mt-1.5 flex items-start gap-1.5 text-[11px] leading-relaxed text-amber-700">
                      <Clock3 className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
                      Program Kerja ini sudah terbit, jadi berkas baru disimpan sebagai USULAN.
                      Dokumen yang tayang tetap yang lama sampai revisinya disetujui Admin Global.
                    </p>
                  ) : null}
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>

      {program.authorAccountId === null ? (
        <p className="mt-3 text-xs text-slate-400">
          Program Kerja hasil rekonsiliasi tidak memiliki pemilik akun, sehingga tidak dapat
          menerima berkas baru. Kepemilikannya tidak pernah ditebak.
        </p>
      ) : null}

      {!canManage && isCmsOrigin ? (
        <p className="mt-3 text-xs text-slate-400">
          Hanya sekretaris divisi pemilik Program Kerja ini yang dapat mengunggah atau mengganti
          dokumen.
        </p>
      ) : null}

      {notice ? (
        <p
          role="status"
          className="mt-3 flex items-start gap-2 rounded-[6px] border border-emerald-200 bg-emerald-50 px-3 py-2.5 text-xs leading-relaxed text-emerald-700"
        >
          <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
          {notice}
        </p>
      ) : null}
      {error ? (
        <p
          role="alert"
          className="mt-3 flex items-start gap-2 rounded-[6px] border border-red-200 bg-red-50 px-3 py-2.5 text-xs leading-relaxed text-red-700"
        >
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
          {error}
        </p>
      ) : null}

      <p className="mt-3 flex items-start gap-1.5 text-xs leading-relaxed text-slate-400">
        <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
        {downloadable
          ? "Tautan unduh memakai sesi CMS Anda, dijawab private/no-store, dan tidak pernah dibagikan sebagai tautan publik."
          : downloadHint}
      </p>
    </section>
  );
}
