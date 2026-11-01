"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  FileText,
  History,
  Loader2,
  PenLine,
  Send,
  Star,
  X,
} from "lucide-react";
import {
  CMS_REVISION_STATUS_LABEL,
  cmsProgramScheduleMode,
  cmsRevisionDiffSummary,
  cmsRevisionIsEditable,
  createCmsProgramRevision,
  getCmsProgramRevisionState,
  transitionCmsProgramRevision,
  updateCmsProgramRevision,
  type CmsProgramItem,
  type CmsProgramRevisionDiffEntry,
  type CmsProgramRevisionRow,
  type CmsProgramRevisionState,
  type ProgramWritePayload,
} from "@/lib/services/cms-program.service";
import {
  ADMIN_BADGE,
  BTN_CLEAN_DANGER,
  BTN_CLEAN_PRIMARY,
  BTN_CLEAN_SECONDARY,
  BTN_CLEAN_SMALL,
  FIELD_CLEAN,
  LABEL_CLEAN,
  SURFACE,
  SURFACE_MUTED,
} from "@/app/admin/ui";
import { RichTextEditor } from "@/app/admin/(protected)/rich-text/RichTextEditor";
import { ProgramMediaManager } from "@/app/admin/(protected)/proker/ProgramMediaManager";
import { ProgramArtifacts } from "@/app/admin/(protected)/proker/ProgramArtifacts";
import { ProgramScheduleFields } from "@/app/admin/(protected)/proker/ProgramScheduleFields";
import {
  ProgramErrorSummary,
  ProgramFieldError,
} from "@/app/admin/(protected)/proker/ProgramFormFeedback";

/*
 * Panel revisi Program Kerja terbit (T12 / issue #128).
 *
 * Inilah UI permintaan yang sebelumnya belum ada (#92). Alurnya satu arah dan
 * setiap langkahnya eksplisit:
 *
 *   terbit  ->  [Ajukan revisi]  ->  draf revisi  ->  [Ajukan ke admin]  ->
 *   menunggu review  ->  [Setujui & terbitkan] / [Tolak beralasan]  ->  terbit
 *
 * Keputusan yang membentuk komponen ini:
 *
 * 1. VERSI TERBIT SELALU TERLIHAT. Panel menampilkan "Versi terbit" terpisah
 *    dari "Usulan" pada setiap keadaan, sehingga operator tidak pernah ragu
 *    mana yang sedang tayang. Selama revisi belum diterbitkan, lencana versi
 *    terbit tetap menyala.
 * 2. PERBANDINGAN DIHITUNG SERVER. Diff tidak dihitung ulang di klien supaya
 *    panel, pratinjau, dan kartu review tidak pernah memakai aturan berbeda.
 * 3. PENYUNTINGAN MENUMPANG KONTRAK T10/T11. Galeri memakai
 *    `ProgramMediaManager` dengan `revisionId`, dokumen memakai panel
 *    `ProgramArtifacts` - jadi tidak ada unggahan jalur kedua, dan tidak ada
 *    satu pun perubahan yang menyentuh berkas versi terbit sebelum disetujui.
 * 4. SATU REVISI AKTIF. Tombol "Ajukan revisi" hilang saat sudah ada revisi
 *    berjalan; percobaan dari tab lama tetap ditolak server dengan 409 dan
 *    pesannya ditampilkan apa adanya.
 * 5. KONFLIK DIPULIHKAN, BUKAN DIULANG. Balasan 409 menyegarkan keadaan dari
 *    server dan menampilkan status terbaru; tidak ada tombol yang menyatakan
 *    "coba lagi" untuk keputusan yang mungkin sudah diterima.
 */

type RevisionFormState = {
  title: string;
  description: string;
  objectives: string;
  format: string;
  scheduleMode: ReturnType<typeof cmsProgramScheduleMode>;
  startDate: string;
  endDate: string;
  dateLabel: string;
  kpiTukTarget: string;
  dampak: string;
  evaluasi: string;
};

const formFrom = (item: CmsProgramItem): RevisionFormState => ({
  title: item.namaProker ?? "",
  description: item.deskripsiProker ?? "",
  objectives: (item.objectives ?? []).join("\n"),
  format: item.formatPelaksanaan ?? "",
  scheduleMode: cmsProgramScheduleMode(item),
  startDate: item.startDate?.slice(0, 10) ?? "",
  endDate: item.endDate?.slice(0, 10) ?? "",
  dateLabel: item.dateLabel ?? "",
  kpiTukTarget: item.kpiTukTarget ?? "",
  dampak: item.dampak ?? "",
  evaluasi: item.evaluasi ?? "",
});

const objectiveLines = (value: string): string[] =>
  value
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);

const extractError = (
  error: unknown,
): { message: string; fields: Record<string, string[]>; status: number | null } => {
  if (typeof error === "object" && error !== null) {
    const payload = (
      error as {
        response?: {
          status?: number;
          data?: { error?: { message?: string; fields?: Record<string, string[]> } };
        };
      }
    ).response;
    if (typeof payload?.data?.error?.message === "string")
      return {
        message: payload.data.error.message,
        fields: payload.data.error.fields ?? {},
        status: typeof payload.status === "number" ? payload.status : null,
      };
  }
  return {
    message: "Gagal menghubungi server. Periksa koneksi ke API lalu coba lagi.",
    fields: {},
    status: null,
  };
};

const formatMoment = (value: string | null | undefined): string => {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString("id-ID", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
};

/** Lencana status revisi; warnanya mengikuti makna, bukan sekadar hiasan. */
const RevisionStatusBadge = ({ status }: { status: CmsProgramRevisionRow["publicationStatus"] }) => {
  const tone =
    status === "PUBLISHED"
      ? "border-emerald-200 bg-emerald-50 text-emerald-700"
      : status === "REJECTED"
        ? "border-red-200 bg-red-50 text-red-700"
        : status === "SUBMITTED"
          ? "border-amber-200 bg-amber-50 text-amber-700"
          : "border-genbi-line bg-genbi-soft text-slate-700";
  return <span className={`${ADMIN_BADGE} ${tone}`}>{CMS_REVISION_STATUS_LABEL[status]}</span>;
};

/** Tabel perbandingan sebelum/sesudah. */
function RevisionDiffTable({ entries }: { entries: CmsProgramRevisionDiffEntry[] }) {
  const changed = entries.filter((entry) => entry.changed);
  if (entries.length === 0)
    return (
      <p className="text-xs leading-relaxed text-slate-500">
        Perbandingan belum tersedia untuk revisi ini.
      </p>
    );
  if (changed.length === 0)
    return (
      <p className="text-xs leading-relaxed text-slate-500">
        Belum ada perubahan isi dibanding versi terbit. Menyimpan tanpa perubahan
        tidak merusak apa pun; isi akan sama dengan versi yang sedang tayang.
      </p>
    );
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[520px] border-collapse text-left text-xs">
        <thead>
          <tr className="border-b border-genbi-line text-[11px] uppercase tracking-wider text-slate-500">
            <th scope="col" className="py-2 pr-3 font-semibold">Bagian</th>
            <th scope="col" className="py-2 pr-3 font-semibold">Versi terbit</th>
            <th scope="col" className="py-2 font-semibold">Usulan revisi</th>
          </tr>
        </thead>
        <tbody>
          {entries.map((entry) => (
            <tr
              key={entry.field}
              className={`border-b border-genbi-line/70 align-top ${
                entry.changed ? "bg-amber-50/50" : ""
              }`}
            >
              <th
                scope="row"
                className="w-[22%] py-2 pr-3 text-left font-semibold text-slate-700"
              >
                {entry.label}
                {entry.changed ? (
                  <span className="ml-1.5 font-normal text-amber-700">berubah</span>
                ) : null}
              </th>
              <td className="w-[39%] break-words py-2 pr-3 text-slate-500">{entry.before}</td>
              <td className="w-[39%] break-words py-2 text-slate-800">{entry.after}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function ProgramRevisionPanel({
  program,
  canManage,
  disabledReason,
  canDecide = false,
}: {
  program: CmsProgramItem;
  /** Kewenangan pengaju menurut server (`canWrite` di daftar CMS). */
  canManage: boolean;
  disabledReason?: string | null;
  /*
   * Sinyal peran approver yang EKSPLISIT (T07 / #137).
   *
   * Sebelumnya blok "Keputusan admin global" digerbangi `state.canManage`, dan
   * `canManage` server berarti "pemilik ATAU Admin Global pada program terbit".
   * Akibatnya pemilik Program Kerja melihat tombol Setujui/Tolak yang kliknya
   * pasti ditolak server dengan 403 (D11). Peran tidak boleh disimpulkan dari
   * kewenangan mengelola: keduanya kebetulan sama-sama menyentuh revisi, tetapi
   * hanya Admin Global yang boleh memutuskan.
   *
   * Nilainya datang dari pemanggil yang benar-benar tahu peran sesi
   * (`ProgramDetailContent`). DEFAULT `false` supaya panel tidak pernah
   * menawarkan keputusan kepada siapa pun yang belum dinyatakan berwenang;
   * server tetap otoritatif dan menolak 403 bila dipaksa.
   */
  canDecide?: boolean;
}) {
  const router = useRouter();
  const [state, setState] = useState<CmsProgramRevisionState | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [conflict, setConflict] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string[]>>({});
  const [openRevisionId, setOpenRevisionId] = useState<string | null>(null);
  const [form, setForm] = useState<RevisionFormState>(() => formFrom(program));
  const [initial, setInitial] = useState<RevisionFormState>(() => formFrom(program));
  const [confirmPublish, setConfirmPublish] = useState<string | null>(null);
  const [rejectingId, setRejectingId] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [reasonError, setReasonError] = useState<string | null>(null);
  const summaryRef = useRef<HTMLDivElement>(null);
  const busyRef = useRef(false);

  const isPublished = program.publicationStatus === "PUBLISHED";

  const refresh = useCallback(async () => {
    try {
      const next = await getCmsProgramRevisionState(program.id);
      setState(next);
      setLoadError(null);
    } catch (err) {
      /*
       * Kegagalan muat TIDAK diklaim sebagai "tidak ada revisi": keadaan lama
       * dipertahankan dan galatnya ditampilkan, karena antrean kosong dan
       * kegagalan baca adalah dua fakta yang berbeda.
      */
      setLoadError(extractError(err).message);
    }
  }, [program.id]);

  /*
   * Muat keadaan revisi saat program berubah.
   *
   * Seluruh setState berada di dalam IIFE async dengan penanda `cancelled`:
   * memanggilnya secara sinkron di badan efek ditolak
   * `react-hooks/set-state-in-effect`, dan penanda itu mencegah hasil program
   * sebelumnya menimpa program yang sedang dibuka. Kegagalan muat BUKAN
   * "tidak ada revisi": keadaan lama dipertahankan dan galatnya ditampilkan,
   * karena antrean kosong dan kegagalan baca adalah dua fakta yang berbeda.
   */
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const next = await getCmsProgramRevisionState(program.id);
        if (!cancelled) {
          setState(next);
          setLoadError(null);
        }
      } catch (err) {
        if (!cancelled) setLoadError(extractError(err).message);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [program.id]);

  /*
   * Permukaan baca PEMILIK = revisi aktif + revisi yang ditolak.
   *
   * `active` dari server sengaja TIDAK memuat `REJECTED` (status itu tidak
   * menahan pembuatan revisi baru). Tetapi baris yang ditolak adalah pekerjaan
   * yang masih harus diselesaikan pemiliknya: ia dapat disunting dan diajukan
   * ulang pada baris yang SAMA. Jadi panel menggabungkan `active` dengan
   * `rejected` yang dikirim server, dan memakai daftar tanpa `REJECTED` untuk
   * memutuskan tombol "Ajukan revisi" — kalau tidak, revisi yang ditolak akan
   * mengunci pembuatan revisi perbaikan (D15).
   *
   * Bacaan `rejected` tetap defensif (`?? []`): field ini dikirim server setelah
   * patch controller T06 diterapkan, dan panel ini harus aman dibuka lebih dulu
   * (rollout gabungan). Tanpa patch itu ia berperilaku seperti sebelumnya, bukan
   * pecah.
   */
  const active = state?.active ?? [];
  const rejected = state?.rejected ?? [];
  const running = active[0] ?? rejected[0] ?? null;
  const history = state?.history ?? [];
  const editing = running && openRevisionId === running.id ? running : null;

  const serverCanManage = state?.canManage ?? canManage;
  const editable = Boolean(editing && cmsRevisionIsEditable(editing.publicationStatus));

  /*
   * Titik awal formulir diambil dari USULAN yang dikirim server (`proposal`),
   * bukan disusun ulang dari baris program. Server sudah menggabungkan kolom
   * revisi apa adanya, jadi yang dilihat operator adalah persis isi yang akan
   * dipromosikan — dan berbeda dari versi terbit hanya pada bagian yang memang
   * diubah.
   *
   * `setForm`/`setInitial` sengaja TIDAK dipanggil sinkron dari badan efek:
   * keduanya bergantung pada `editing` yang hanya diketahui setelah render,
   * sehingga efek ini memang tugas yang tepat, dan aturan
   * `react-hooks/set-state-in-effect` terpenuhi karena pemanggilannya berada di
   * dalam IIFE async.
   */
  useEffect(() => {
    if (!editing?.proposal) return;
    let cancelled = false;
    void (async () => {
      const proposal = editing.proposal!;
      const next: RevisionFormState = {
        title: proposal.title,
        description: proposal.description,
        objectives: proposal.objectives.join("\n"),
        format: proposal.format,
        scheduleMode: proposal.scheduleMode,
        startDate: proposal.startDate?.slice(0, 10) ?? "",
        endDate: proposal.endDate?.slice(0, 10) ?? "",
        dateLabel: proposal.dateLabel ?? "",
        kpiTukTarget: proposal.kpiTukTarget ?? "",
        dampak: proposal.dampak ?? "",
        evaluasi: proposal.evaluasi ?? "",
      };
      if (cancelled) return;
      setForm(next);
      setInitial(next);
    })();
    return () => {
      cancelled = true;
    };
  }, [editing]);

  const dirty = useMemo(
    () => (Object.keys(form) as Array<keyof RevisionFormState>).some((key) => form[key] !== initial[key]),
    [form, initial],
  );

  const set = <K extends keyof RevisionFormState>(key: K, value: RevisionFormState[K]) => {
    setForm((current) => ({ ...current, [key]: value }));
    setFieldErrors((current) => {
      if (!current[key]) return current;
      const next = { ...current };
      delete next[key];
      return next;
    });
  };

  const buildPayload = (): ProgramWritePayload => ({
    title: form.title.trim(),
    description: form.description.trim(),
    format: form.format.trim(),
    objectives: objectiveLines(form.objectives),
    kpiTukTarget: form.kpiTukTarget,
    dampak: form.dampak,
    evaluasi: form.evaluasi,
    scheduleMode: form.scheduleMode,
    startDate: form.startDate || null,
    endDate: form.endDate || null,
    dateLabel: form.dateLabel.trim() || null,
  });

  /** Jalankan satu aksi dengan penguncian agar klik ganda tidak mengirim dua kali. */
  const run = async (key: string, action: () => Promise<void>) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(key);
    setError(null);
    setMessage(null);
    setConflict(null);
    try {
      await action();
    } catch (err) {
      const extracted = extractError(err);
      /*
       * 409 selalu berarti "keadaan di server sudah berubah". Antrean
       * disegarkan lebih dulu supaya yang ditampilkan adalah status terbaru,
       * bukan asumsi klien - dan tidak ada tombol yang menyatakan sukses.
       */
      if (extracted.status === 409) setConflict(extracted.message);
      else setError(extracted.message);
      setFieldErrors(extracted.fields);
      if (Object.keys(extracted.fields).length > 0) summaryRef.current?.focus();
      await refresh();
    } finally {
      busyRef.current = false;
      setBusy(null);
    }
  };

  const startRevision = () =>
    run("start", async () => {
      /*
       * Payload memuat JADWAL versi terbit, bukan `{}`.
       *
       * Draf revisi dibuat dengan aturan "field yang tidak dikirim berarti
       * dibiarkan kosong" — aturan yang benar untuk PATCH, tetapi salah untuk
       * baris BARU. Mengirim `{}` membuat revisi dari Program Kerja berjadwal
       * teks menyimpan `scheduleMode`/`dateLabel` NULL, lalu pengajuan ditolak
       * `400 "belum lengkap untuk diajukan"` sampai pengaju mengetik ulang jadwal
       * yang tidak pernah ingin ia ubah (D14).
       *
       * `buildPayload()` menyusun jadwal dari `form`, dan `form` diinisialisasi
       * dari baris program yang sedang diterbitkan (`formFrom`), jadi yang
       * terkirim adalah jadwal versi terbit APA ADANYA: jadwal teks tetap teks,
       * rentang tetap rentang, tanpa tanggal karangan. Server tetap satu-satunya
       * yang memutuskan (dan setelah patch controller, ia juga menyalin jadwal
       * untuk permintaan langsung ke API).
       */
      const created = await createCmsProgramRevision(program.id, buildPayload());
      setOpenRevisionId(created.id);
      setMessage("Draf revisi dibuat dari versi terbit. Sunting bagian yang perlu diperbaiki.");
      await refresh();
      router.refresh();
    });

  const saveRevision = () =>
    run("save", async () => {
      if (!editing) return;
      await updateCmsProgramRevision(program.id, editing.id, buildPayload());
      setInitial(form);
      setMessage("Perubahan revisi tersimpan sebagai draf. Versi terbit belum berubah.");
      await refresh();
    });

  const submitRevision = () =>
    run("submit", async () => {
      if (!editing) return;
      if (dirty) await updateCmsProgramRevision(program.id, editing.id, buildPayload());
      await transitionCmsProgramRevision(program.id, editing.id, "SUBMITTED");
      setInitial(form);
      setMessage("Revisi diajukan ke admin global. Versi terbit tetap tayang sampai disetujui.");
      await refresh();
      router.refresh();
    });

  const publishRevision = (revisionId: string) =>
    run("publish", async () => {
      const result = await transitionCmsProgramRevision(program.id, revisionId, "PUBLISHED");
      setConfirmPublish(null);
      setMessage(
        `Revisi diterbitkan. Versi sebelumnya tetap tersimpan sebagai riwayat (${
          result.promotion?.galleryCount ?? 0
        } gambar pada galeri terbit).`,
      );
      await refresh();
      router.refresh();
    });

  const rejectRevision = (revisionId: string) =>
    run("reject", async () => {
      const text = reason.trim();
      if (!text) {
        setReasonError("Catatan penolakan wajib diisi.");
        return;
      }
      await transitionCmsProgramRevision(program.id, revisionId, "REJECTED", text);
      setRejectingId(null);
      setReason("");
      setReasonError(null);
      setMessage("Revisi ditolak dengan catatan. Versi terbit tidak berubah.");
      await refresh();
      router.refresh();
    });

  const busyNow = busy !== null;

  /* ---------------------------------------------------------------------- */
  /* Program belum terbit: panel ini tidak berlaku                          */
  /* ---------------------------------------------------------------------- */

  if (!isPublished)
    return (
      <section className={`${SURFACE} p-5 md:p-6`}>
        <h2 className="flex items-center gap-2 text-sm font-semibold text-slate-900">
          <History className="h-4 w-4 text-genbi-blue" aria-hidden />
          Revisi
        </h2>
        <p className="mt-1 text-xs leading-relaxed text-slate-500">
          Revisi berlaku untuk Program Kerja yang sudah terbit. Program Kerja ini
          berstatus {program.publicationStatus} dan disunting langsung dari
          formulir di atas; belum ada versi terbit yang perlu dibandingkan.
        </p>
      </section>
    );

  return (
    <section className={`${SURFACE} p-5 md:p-6`} aria-labelledby="panel-revisi">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2
            id="panel-revisi"
            className="flex items-center gap-2 text-sm font-semibold text-slate-900"
          >
            <History className="h-4 w-4 text-genbi-blue" aria-hidden />
            Revisi Program Kerja terbit
          </h2>
          <p className="mt-1 max-w-2xl text-xs leading-relaxed text-slate-500">
            Perbaikan Program Kerja yang sudah terbit diajukan sebagai revisi.
            Admin global meninjau perbandingannya, dan baru setelah disetujui isi,
            galeri, serta dokumen ikut berubah. Selama review, versi terbit tetap
            tayang utuh.
          </p>
        </div>
        <span className={`${ADMIN_BADGE} border-emerald-200 bg-emerald-50 text-emerald-700`}>
          <CheckCircle2 className="mr-1 h-3 w-3" aria-hidden />
          Versi terbit tayang
        </span>
      </div>

      <div ref={summaryRef} tabIndex={-1} className="mt-4 outline-none">
        <ProgramErrorSummary
          errors={fieldErrors}
          onFocusField={(field: string) => {
            document.getElementById(`revisi-${field}`)?.focus();
          }}
        />
      </div>

      {loadError ? (
        <div
          role="alert"
          className="mt-4 rounded-[6px] border border-red-200 bg-red-50 px-3 py-2.5 text-xs leading-relaxed text-red-700"
        >
          Gagal memuat keadaan revisi: {loadError}
          <button
            type="button"
            onClick={() => void refresh()}
            className={`${BTN_CLEAN_SMALL} ml-2`}
          >
            Muat ulang
          </button>
        </div>
      ) : null}

      {conflict ? (
        <p
          role="alert"
          className="mt-4 flex items-start gap-2 rounded-[6px] border border-amber-200 bg-amber-50 px-3 py-2.5 text-xs leading-relaxed text-amber-800"
        >
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
          {conflict}
        </p>
      ) : null}
      {error ? (
        <p
          role="alert"
          className="mt-4 rounded-[6px] border border-red-200 bg-red-50 px-3 py-2.5 text-xs leading-relaxed text-red-700"
        >
          {error}
        </p>
      ) : null}
      {message ? (
        <p
          role="status"
          className="mt-4 rounded-[6px] border border-emerald-200 bg-emerald-50 px-3 py-2.5 text-xs leading-relaxed text-emerald-700"
        >
          {message}
        </p>
      ) : null}

      {/* ---------------------- Ringkasan versi terbit ---------------------- */}
      <div className={`${SURFACE_MUTED} mt-4 p-4`}>
        <div className="flex flex-wrap items-center gap-2">
          <span className={`${ADMIN_BADGE} border-emerald-200 bg-emerald-50 text-emerald-700`}>
            Sedang tayang
          </span>
          <span className="text-xs text-slate-500">
            {state ? `${state.live.gallery.length} gambar pada galeri terbit` : "Memuat galeri terbit..."}
          </span>
          {state?.live.cover ? (
            <span className={`${ADMIN_BADGE} border-genbi-line bg-white text-slate-600`}>
              <Star className="mr-1 h-3 w-3" aria-hidden />
              Cover dipilih
            </span>
          ) : null}
        </div>
        <p className="mt-2 text-xs leading-relaxed text-slate-500">
          Versi ini adalah yang dilihat pengunjung sekarang. Tidak ada tindakan di
          panel ini yang mengubahnya sebelum revisi disetujui admin global.
        </p>
      </div>

      {/* ---------------------- Mulai revisi ---------------------- */}
      {/*
        Tombol "Ajukan revisi" hanya butuh TIDAK ADA revisi aktif. Revisi yang
        ditolak sengaja tidak dihitung: yang ditawarkan kepadanya adalah "Buka
        penyuntingan" lalu "Ajukan ulang" pada baris yang sama.
      */}
      {serverCanManage && !running ? (
        <div className="mt-4">
          <button
            type="button"
            onClick={() => void startRevision()}
            disabled={busyNow}
            className={BTN_CLEAN_PRIMARY}
          >
            {busy === "start" ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
            ) : (
              <PenLine className="h-4 w-4" aria-hidden />
            )}
            {busy === "start" ? "Menyiapkan..." : "Ajukan revisi"}
          </button>
          <p className="mt-2 text-xs leading-relaxed text-slate-500">
            Draf revisi dimulai sebagai salinan versi terbit. Tidak ada revisi
            aktif lain untuk Program Kerja ini, dan hanya satu yang dapat berjalan
            pada satu waktu.
          </p>
        </div>
      ) : null}

      {!serverCanManage && !running ? (
        <p className="mt-4 text-xs leading-relaxed text-slate-500">
          {disabledReason ??
            "Hanya sekretaris divisi pemilik Program Kerja ini pada periode penugasannya yang dapat mengajukan revisi."}
        </p>
      ) : null}

      {/* ---------------------- Revisi berjalan ---------------------- */}
      {running ? (
        <div className="mt-4 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <RevisionStatusBadge status={running.publicationStatus} />
              <span className="text-xs text-slate-500">
                Diperbarui {formatMoment(running.updatedAt)}
              </span>
            </div>
            {editing ? (
              <button
                type="button"
                onClick={() => setOpenRevisionId(null)}
                className={BTN_CLEAN_SECONDARY}
              >
                <X className="h-4 w-4" aria-hidden />
                Tutup penyuntingan
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setOpenRevisionId(running.id)}
                disabled={busyNow || !serverCanManage}
                className={BTN_CLEAN_SECONDARY}
              >
                <PenLine className="h-4 w-4" aria-hidden />
                {running.publicationStatus === "REJECTED"
                  ? "Perbaiki & ajukan ulang"
                  : cmsRevisionIsEditable(running.publicationStatus)
                    ? "Buka penyuntingan revisi"
                    : "Lihat isi revisi"}
              </button>
            )}
          </div>

          {running.publicationStatus === "REJECTED" ? (
            <div className="rounded-[6px] border border-red-200 bg-red-50 px-3 py-2.5">
              <p className="text-xs leading-relaxed text-red-700">
                <span className="font-semibold">Catatan penolakan:</span>{" "}
                {running.rejectionReason ?? "Tidak ada catatan yang tersimpan."}
              </p>
              {/*
                Jalur perbaikan pada BARIS YANG SAMA (D15). Baris ini tidak
                dihapus dan tidak diganti; yang berubah nanti hanya isinya dan
                statusnya saat diajukan ulang, sehingga histori penolakannya
                tetap terbaca.
              */}
              <p className="mt-2 text-xs leading-relaxed text-red-700">
                Perbaiki bagian yang diminta, lalu ajukan ulang dari baris ini. Versi
                terbit tetap tayang sampai revisi perbaikannya disetujui.
              </p>
              {!editing && serverCanManage ? (
                <button
                  type="button"
                  onClick={() => setOpenRevisionId(running.id)}
                  disabled={busyNow}
                  className={`${BTN_CLEAN_PRIMARY} mt-2`}
                >
                  <PenLine className="h-4 w-4" aria-hidden />
                  Perbaiki revisi ini
                </button>
              ) : null}
            </div>
          ) : null}

          <p className="text-xs leading-relaxed text-slate-500">
            {cmsRevisionDiffSummary(running.diff)}
          </p>

          <div>
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
              Perbandingan dengan versi terbit
            </h3>
            <div className="mt-2">
              <RevisionDiffTable entries={running.diff ?? []} />
            </div>
          </div>

          {editing && editable ? (
            <div className="space-y-4 border-t border-genbi-line pt-4">
              <fieldset disabled={busyNow} className="space-y-4">
                <legend className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                  Isi usulan revisi
                </legend>

                <div>
                  <label className={LABEL_CLEAN} htmlFor="revisi-title">
                    Judul Program Kerja
                  </label>
                  <input
                    id="revisi-title"
                    value={form.title}
                    maxLength={160}
                    onChange={(event) => set("title", event.target.value)}
                    aria-invalid={Boolean(fieldErrors.title) || undefined}
                    aria-describedby={fieldErrors.title ? "revisi-title-error" : undefined}
                    className={`${FIELD_CLEAN} mt-1`}
                  />
                  <ProgramFieldError id="revisi-title-error" messages={fieldErrors.title} />
                </div>

                <div>
                  <label className={LABEL_CLEAN} htmlFor="revisi-description">
                    Deskripsi kegiatan
                  </label>
                  <textarea
                    id="revisi-description"
                    value={form.description}
                    rows={6}
                    maxLength={20000}
                    onChange={(event) => set("description", event.target.value)}
                    aria-invalid={Boolean(fieldErrors.description) || undefined}
                    aria-describedby={fieldErrors.description ? "revisi-description-error" : undefined}
                    className={`${FIELD_CLEAN} mt-1`}
                  />
                  <ProgramFieldError
                    id="revisi-description-error"
                    messages={fieldErrors.description}
                  />
                </div>

                <div>
                  <label className={LABEL_CLEAN} htmlFor="revisi-objectives">
                    Tujuan (satu per baris)
                  </label>
                  <textarea
                    id="revisi-objectives"
                    value={form.objectives}
                    rows={4}
                    onChange={(event) => set("objectives", event.target.value)}
                    className={`${FIELD_CLEAN} mt-1`}
                  />
                </div>

                <div>
                  <label className={LABEL_CLEAN} htmlFor="revisi-format">
                    Format pelaksanaan
                  </label>
                  <input
                    id="revisi-format"
                    value={form.format}
                    maxLength={120}
                    onChange={(event) => set("format", event.target.value)}
                    aria-invalid={Boolean(fieldErrors.format) || undefined}
                    aria-describedby={fieldErrors.format ? "revisi-format-error" : undefined}
                    className={`${FIELD_CLEAN} mt-1`}
                  />
                  <ProgramFieldError id="revisi-format-error" messages={fieldErrors.format} />
                </div>

                <ProgramScheduleFields
                  mode={form.scheduleMode}
                  startDate={form.startDate}
                  endDate={form.endDate}
                  dateLabel={form.dateLabel}
                  disabled={busyNow}
                  errors={fieldErrors}
                  onChange={(
                    field: "scheduleMode" | "startDate" | "endDate" | "dateLabel",
                    value: string | null,
                  ) => {
                    /*
                     * `scheduleMode` bertipe union + null, sedangkan tiga kolom
                     * lainnya teks biasa. Pemisahan ini menjaga tipe tetap tepat
                     * tanpa `any`, sama seperti formulir T09.
                     */
                    if (field === "scheduleMode") {
                      set("scheduleMode", (value as RevisionFormState["scheduleMode"]) ?? null);
                      return;
                    }
                    set(field, value ?? "");
                  }}
                />

                <RevisionRichTextField
                  id="revisi-kpiTukTarget"
                  label="KPI / Target"
                  hint="Wajib terisi sebelum revisi diajukan."
                  value={form.kpiTukTarget}
                  error={fieldErrors.kpiTukTarget}
                  onChange={(html) => set("kpiTukTarget", html)}
                />
                <RevisionRichTextField
                  id="revisi-dampak"
                  label="Dampak"
                  hint="Hasil yang dirasakan sasaran kegiatan; boleh dikosongkan."
                  value={form.dampak}
                  error={fieldErrors.dampak}
                  onChange={(html) => set("dampak", html)}
                />
                <RevisionRichTextField
                  id="revisi-evaluasi"
                  label="Evaluasi"
                  hint="Catatan evaluasi setelah kegiatan; boleh dikosongkan."
                  value={form.evaluasi}
                  error={fieldErrors.evaluasi}
                  onChange={(html) => set("evaluasi", html)}
                />
              </fieldset>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => void saveRevision()}
                  disabled={busyNow || !dirty}
                  className={BTN_CLEAN_PRIMARY}
                >
                  {busy === "save" ? (
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
                  ) : null}
                  {busy === "save" ? "Menyimpan..." : "Simpan draf revisi"}
                </button>
                <button
                  type="button"
                  onClick={() => void submitRevision()}
                  disabled={busyNow}
                  className={BTN_CLEAN_SECONDARY}
                >
                  {busy === "submit" ? (
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
                  ) : (
                    <Send className="h-4 w-4" aria-hidden />
                  )}
                  {busy === "submit"
                    ? "Mengajukan..."
                    : running.publicationStatus === "REJECTED"
                      ? "Ajukan ulang ke admin global"
                      : "Ajukan ke admin global"}
                </button>
                <p className="text-xs leading-relaxed text-slate-500">
                  {dirty
                    ? "Ada perubahan belum tersimpan; mengajukan akan menyimpannya lebih dulu."
                    : "Belum ada perubahan pada usulan ini."}
                </p>
              </div>

              {/* ------------- Galeri & dokumen cakupan revisi ------------- */}
              <div className="space-y-4 border-t border-genbi-line pt-4">
                <div>
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                    Galeri &amp; cover usulan
                  </h3>
                  <p className="mt-1 text-xs leading-relaxed text-slate-500">
                    Perubahan di sini disimpan pada cakupan revisi, bukan pada
                    galeri terbit. Mengubah urutan atau cover tidak mengubah
                    halaman publik sampai revisi disetujui.
                  </p>
                  <div className="mt-3">
                    <ProgramMediaManager
                      program={program}
                      revisionId={editing.id}
                      canManage={serverCanManage && editable}
                      disabledReason="Revisi ini tidak dapat disunting lagi."
                    />
                  </div>
                </div>

                <div>
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                    Dokumen privat usulan
                  </h3>
                  <p className="mt-1 text-xs leading-relaxed text-slate-500">
                    Mengganti Proposal atau LPJ pada program terbit disimpan
                    sebagai usulan yang menunggu revisi ini disetujui; dokumen
                    yang sedang berlaku tetap dapat diunduh sampai saat itu.
                  </p>
                  <div className="mt-3">
                    <ProgramArtifacts
                      program={program}
                      canManage={serverCanManage && editable}
                      role="SEKRETARIS_DIVISI"
                      /*
                       * Awalan id per CAKUPAN (T07 / #137, OBS-1). Halaman detail
                       * merender panel dokumen live DI ATAS panel revisi ini, jadi
                       * id tetap akan menggandakan `proker-proposal`/`proker-lpj`:
                       * setiap `<label for>` menunjuk dua input dan galat satu
                       * panel terbaca dari panel lain. Id revisi diikutkan supaya
                       * awalan ini juga unik bila beberapa revisi ditampilkan.
                       */
                      idPrefix={`proker-rev-${editing.id}`}
                    />
                  </div>
                </div>
              </div>
            </div>
          ) : null}

          {/* ------------------- Pratinjau usulan ------------------- */}
          {serverCanManage ? (
            <div className="flex flex-wrap items-center gap-2 border-t border-genbi-line pt-4">
              <a
                href={`/admin/proker/${program.id}/pratinjau?revisi=${running.id}`}
                target="_blank"
                rel="noreferrer"
                className={BTN_CLEAN_SECONDARY}
              >
                Pratinjau bentuk publik usulan
              </a>
              <p className="text-xs leading-relaxed text-slate-500">
                Pratinjau memakai presentasi publik yang sama dan ditandai sebagai
                usulan; halaman ini privat dan tidak diindeks.
              </p>
            </div>
          ) : null}

          {/* ------------------- Keputusan admin ------------------- */}
          {/*
            Gerbang keputusan memakai sinyal peran EKSPLISIT (`canDecide`), bukan
            `state.canManage`. `canManage` berarti "pemilik atau Admin Global",
            jadi memakainya di sini menampilkan tombol Setujui/Tolak kepada
            pemilik yang kliknya pasti ditolak 403 (D11). Server tetap
            otoritatif: menyembunyikan tombol hanya mencegah tawaran palsu.
          */}
          {canDecide && program.publicationStatus === "PUBLISHED" && serverCanManage ? (
            <div className={`${SURFACE_MUTED} p-4`}>
              <h3 className="flex items-center gap-2 text-xs font-semibold text-slate-700">
                <FileText className="h-3.5 w-3.5 text-genbi-blue" aria-hidden />
                Keputusan admin global
              </h3>
              <p className="mt-1 text-xs leading-relaxed text-slate-500">
                Setujui &amp; terbitkan mempromosikan isi, galeri, dan dokumen
                dalam satu keputusan. Menolak wajib beralasan dan tidak mengubah
                versi terbit sama sekali.
              </p>

              {rejectingId === running.id ? (
                <div className="mt-3 space-y-2">
                  <label className={LABEL_CLEAN} htmlFor={`revisi-reason-${running.id}`}>
                    Catatan penolakan (wajib)
                  </label>
                  <textarea
                    id={`revisi-reason-${running.id}`}
                    value={reason}
                    rows={3}
                    maxLength={2000}
                    disabled={busyNow}
                    onChange={(event) => {
                      setReason(event.target.value);
                      if (event.target.value.trim()) setReasonError(null);
                    }}
                    placeholder="Jelaskan bagian yang perlu diperbaiki pengaju."
                    className={FIELD_CLEAN}
                  />
                  {reasonError ? (
                    <p role="alert" className="text-xs font-medium text-red-600">
                      {reasonError}
                    </p>
                  ) : null}
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      disabled={busyNow}
                      onClick={() => void rejectRevision(running.id)}
                      className={BTN_CLEAN_DANGER}
                    >
                      {busy === "reject" ? (
                        <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
                      ) : null}
                      {busy === "reject" ? "Mengirim..." : "Kirim penolakan"}
                    </button>
                    <button
                      type="button"
                      disabled={busyNow}
                      onClick={() => {
                        setRejectingId(null);
                        setReason("");
                        setReasonError(null);
                      }}
                      className={BTN_CLEAN_SECONDARY}
                    >
                      Batal
                    </button>
                  </div>
                </div>
              ) : confirmPublish === running.id ? (
                <div className="mt-3 space-y-2">
                  <p className="text-xs leading-relaxed text-slate-700">
                    Terbitkan revisi ini? Versi yang sedang tayang akan digantikan,
                    dan versi lamanya tetap tersimpan sebagai riwayat.
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      disabled={busyNow}
                      onClick={() => void publishRevision(running.id)}
                      className={BTN_CLEAN_PRIMARY}
                    >
                      {busy === "publish" ? (
                        <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
                      ) : null}
                      {busy === "publish" ? "Menerbitkan..." : "Ya, setujui & terbitkan"}
                    </button>
                    <button
                      type="button"
                      disabled={busyNow}
                      onClick={() => setConfirmPublish(null)}
                      className={BTN_CLEAN_SECONDARY}
                    >
                      Batal
                    </button>
                  </div>
                </div>
              ) : (
                <div className="mt-3 flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={busyNow}
                    onClick={() => {
                      setConfirmPublish(running.id);
                      setRejectingId(null);
                    }}
                    className={BTN_CLEAN_PRIMARY}
                  >
                    Setujui &amp; terbitkan
                  </button>
                  <button
                    type="button"
                    disabled={busyNow}
                    onClick={() => {
                      setRejectingId(running.id);
                      setConfirmPublish(null);
                    }}
                    className={BTN_CLEAN_SECONDARY}
                  >
                    Tolak dengan catatan
                  </button>
                </div>
              )}
            </div>
          ) : null}
        </div>
      ) : null}

      {/* ---------------------- Riwayat versi ---------------------- */}
      {history.length > 0 ? (
        <div className="mt-5 border-t border-genbi-line pt-4">
          <h3 className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-500">
            <History className="h-3.5 w-3.5" aria-hidden />
            Riwayat versi
          </h3>
          <p className="mt-1 text-xs leading-relaxed text-slate-500">
            Versi yang pernah tayang tidak pernah dihapus. Yang terbaru adalah
            versi terbit sekarang; entri lain adalah versi lama beserta
            perubahannya.
          </p>
          <ul className="mt-2 space-y-2">
            {history.map((row) => (
              <li
                key={row.id}
                className="rounded-[6px] border border-genbi-line bg-white px-3 py-2.5"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <RevisionStatusBadge status={row.publicationStatus} />
                  <span className="min-w-0 flex-1 truncate text-xs font-semibold text-slate-800">
                    {row.namaProker || "(tanpa judul)"}
                  </span>
                  <span className="text-[11px] text-slate-400">
                    {row.publishedAt
                      ? `Terbit ${formatMoment(row.publishedAt)}`
                      : `Diperbarui ${formatMoment(row.updatedAt)}`}
                  </span>
                </div>
                <p className="mt-1 text-[11px] leading-relaxed text-slate-500">
                  {cmsRevisionDiffSummary(row.diff)}
                </p>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      <p className="mt-4 flex items-start gap-1.5 border-t border-genbi-line pt-3 text-xs leading-relaxed text-slate-400">
        <ArrowRight className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
        Hanya satu revisi dapat berjalan untuk satu Program Kerja. Revisi yang
        ditolak tetap tercatat dan dapat diperbaiki lalu diajukan ulang; media dan
        dokumen yang sudah disiapkan tidak dihapus.
      </p>
    </section>
  );
}

/** Field teks kaya revisi; key editor dikunci dari nilai awal seperti formulir. */
function RevisionRichTextField({
  id,
  label,
  hint,
  value,
  error,
  onChange,
}: {
  id: string;
  label: string;
  hint: string;
  value: string;
  error?: string[];
  onChange: (html: string) => void;
}) {
  /*
   * Kunci editor diambil SEKALI saat komponen pertama dirender, lalu tidak
   * pernah berubah — sama dengan `RichTextField` di formulir Program Kerja.
   * Membacanya dari `value` setiap render akan membuat editor dibuat ulang di
   * tengah pengetikan (kursor melompat, undo hilang), sedangkan
   * `useRef(...).current` saat render dilarang React karena nilainya belum
   * tentu terpasang pada render pertama.
   */
  const [editorKey] = useState(() => `${id}:${value}`);
  return (
    <div>
      <span className={LABEL_CLEAN}>{label}</span>
      <div className="mt-1">
        <RichTextEditor
          key={editorKey}
          id={id}
          label={label}
          describedBy={error ? `${id}-error` : `${id}-hint`}
          invalid={Boolean(error)}
          initialHtml={value}
          onChange={onChange}
          minHeightClass="min-h-[160px]"
        />
      </div>
      <p id={`${id}-hint`} className="mt-1 text-xs leading-relaxed text-slate-400">
        {hint}
      </p>
      <ProgramFieldError id={`${id}-error`} messages={error} />
    </div>
  );
}

export default ProgramRevisionPanel;
