"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  CheckCircle2,
  History,
  Inbox,
  Loader2,
  Lock,
  Search,
  ShieldAlert,
} from "lucide-react";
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
  TABLE_HEAD,
  TABLE_ROW,
} from "@/app/admin/ui";
import type { CmsMasterCommissariat } from "@/lib/services/cms-master.service";
import {
  CMS_CORRECTION_OUTCOME_LABEL,
  cmsCorrectionCanCancel,
  cmsCorrectionCanCommit,
  cmsCorrectionDiffSummary,
  cmsCorrectionIsOpen,
  cmsCorrectionTimeline,
  cancelCmsAdminCorrection,
  commitCmsAdminCorrection,
  listCmsAdminCorrectionTargets,
  saveCmsAdminCorrection,
  startCmsAdminCorrection,
  type CmsAdminCorrection,
  type CmsAdminCorrectionList,
} from "@/lib/services/cms-admin-correction.service";

/*
 * ============================================================================
 * Layar Koreksi Admin Global (T14 / issue #128)
 * ============================================================================
 *
 * Layar ini SENGAJA terlihat BERBEDA dari kartu review biasa. Review memutuskan
 * pekerjaan yang sedang berjalan; koreksi memperbaiki catatan yang sudah menjadi
 * sejarah. Kalau keduanya tampak sama, Admin dapat menekan "Terapkan" dengan
 * perasaan sedang menyetujui sesuatu yang rutin — dan justru itu yang berbahaya.
 *
 * Perbedaan yang ditegakkan di sini:
 *
 *  1. Banner tetap yang MENYEBUT Periode tertutupnya dan menyatakan wewenang
 *     Admin Global, bukan sekadar lencana warna.
 *  2. Alasan WAJIB diisi pada setiap langkah (mulai, simpan, terapkan, batalkan)
 *     dan divalidasi sebelum permintaan dikirim.
 *  3. Perbandingan sebelum/sesudah selalu terlihat, bukan disembunyikan di balik
 *     tombol "detail".
 *  4. Menerapkan menuntut konfirmasi eksplisit yang menyebut akibatnya.
 *  5. Keadaan memuat/galat/kosong/saringan-kosong dibedakan; daftar kosong tidak
 *     pernah ditampilkan sebagai "tidak ada koreksi" ketika API gagal.
 *
 * Tidak ada aksi borongan di layar ini: setiap koreksi menamai satu target, dan
 * tidak ada tombol yang menyentuh banyak catatan sekaligus.
 */

type Props = {
  initial: CmsAdminCorrectionList | null;
  commissariats: CmsMasterCommissariat[] | null;
  initialError: string | null;
};

const REASON_MIN = 8;
const REASON_MAX = 2000;

/*
 * Kredensial yang TIDAK BOLEH masuk alasan koreksi.
 *
 * Alasan disimpan di audit, dan audit dibaca luas saat investigasi. Operator
 * yang buru-buru dapat menempelkan kata sandi sementara ke dalam alasan, jadi
 * bentuknya dikenali di layar sebagai peringatan; server tetap MENOLAKNYA, dan
 * itulah batas yang sebenarnya. Pemeriksaan di sini hanya supaya operator tidak
 * menuliskan sesuatu yang akan ditolak setelah ia menekan tombol.
 */
const SECRET_REASON_SHAPES: RegExp[] = [
  /(password|passwd|pwd|kata\s*sandi|sandi|token|secret|otp|api[-_ ]?key|private[-_ ]?key|bearer|authorization)\s*[:=]\s*\S{4,}/i,
  /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/,
  /\b[0-9a-fA-F]{32,}\b/,
  /\bgenbi_cms_session\b/,
];

const KIND_LABEL: Record<CmsAdminCorrection["kind"], string> = {
  AWARDEE: "Awardee",
  PROGRAM: "Program Kerja",
};

/*
 * Field yang boleh dikoreksi, beserta batas panjangnya.
 *
 * Daftar ini SENGAJA mencerminkan `AWARDEE_CORRECTABLE_FIELDS` dan
 * `PROGRAM_CORRECTABLE_FIELDS` di `admin-correction.service.ts`. Server menolak
 * field yang tidak dikenal, jadi layar tidak boleh menawarkan field yang tidak
 * ada di sini — dan tidak boleh mengirim field di luar daftar ini.
 */
type CorrectionField = {
  name: string;
  label: string;
  control: "text" | "textarea" | "date" | "list" | "schedule";
  maxLength: number;
  hint?: string;
};

const SCHEDULE_MODES = ["SINGLE", "RANGE", "TEXT"] as const;

const CORRECTION_FIELDS: Record<CmsAdminCorrection["kind"], CorrectionField[]> = {
  AWARDEE: [
    { name: "name", label: "Nama", control: "text", maxLength: 160 },
    { name: "position", label: "Jabatan", control: "text", maxLength: 120 },
    { name: "studyProgram", label: "Program Studi", control: "text", maxLength: 160 },
    {
      name: "divisionId",
      label: "ID Divisi",
      control: "text",
      maxLength: 64,
      hint: "Kosongkan untuk membuat anggota tanpa Divisi. Nilai ini adalah ID Divisi, bukan namanya.",
    },
  ],
  PROGRAM: [
    { name: "title", label: "Judul", control: "text", maxLength: 200 },
    { name: "description", label: "Deskripsi", control: "textarea", maxLength: 8000 },
    {
      name: "objectives",
      label: "Tujuan",
      control: "list",
      maxLength: 4000,
      hint: "Satu butir per baris, maksimal 20 butir.",
    },
    { name: "format", label: "Format pelaksanaan", control: "text", maxLength: 60 },
    {
      name: "scheduleMode",
      label: "Mode jadwal",
      control: "schedule",
      maxLength: 10,
      hint: "SINGLE, RANGE, atau TEXT.",
    },
    { name: "startDate", label: "Tanggal mulai", control: "date", maxLength: 10 },
    { name: "endDate", label: "Tanggal selesai", control: "date", maxLength: 10 },
    { name: "dateLabel", label: "Label jadwal", control: "text", maxLength: 200 },
    { name: "kpiTukTarget", label: "KPI/Target", control: "textarea", maxLength: 4000 },
    { name: "dampak", label: "Dampak", control: "textarea", maxLength: 4000 },
    { name: "evaluasi", label: "Evaluasi", control: "textarea", maxLength: 4000 },
  ],
};

/** Nilai `before` sebagai teks yang dapat disunting. Daftar menjadi satu butir per baris. */
const fieldAsText = (raw: unknown): string => {
  if (raw === null || raw === undefined) return "";
  if (Array.isArray(raw)) return raw.map((item) => String(item)).join("\n");
  return String(raw);
};

const seedDraft = (correction: CmsAdminCorrection): Record<string, string> =>
  Object.fromEntries(
    CORRECTION_FIELDS[correction.kind].map((field) => [
      field.name,
      fieldAsText(correction.before[field.name]),
    ]),
  );

/**
 * Payload koreksi: HANYA field yang nilainya berbeda dari versi terbit.
 *
 * Mengirim seluruh field akan membuat server menolak "tidak ada perubahan" pada
 * field yang memang tidak diubah, dan mengirim field di luar daftar yang boleh
 * dikoreksi ditolak sebagai field tak dikenal.
 */
const draftPayload = (
  correction: CmsAdminCorrection,
  values: Record<string, string>,
): Record<string, unknown> => {
  const payload: Record<string, unknown> = {};
  for (const field of CORRECTION_FIELDS[correction.kind]) {
    const baseline = fieldAsText(correction.before[field.name]);
    const next = values[field.name] ?? baseline;
    if (next === baseline) continue;
    if (field.control === "list")
      payload[field.name] = next
        .split("\n")
        .map((line) => line.trim())
        .filter(Boolean);
    else if (field.name === "divisionId") payload[field.name] = next.trim() ? next.trim() : null;
    else payload[field.name] = next;
  }
  return payload;
};

/** Field yang berubah dibanding versi terbit — untuk ditampilkan sebelum disimpan. */
const changedFields = (
  correction: CmsAdminCorrection,
  values: Record<string, string>,
): CorrectionField[] =>
  CORRECTION_FIELDS[correction.kind].filter(
    (field) => (values[field.name] ?? fieldAsText(correction.before[field.name])) !== fieldAsText(correction.before[field.name]),
  );

/** Keadaan record dibedakan supaya "belum tersimpan" tidak tampak "siap". */
const OUTCOME_CLASS: Record<string, string> = {
  PREVIEW_READY: "border-slate-200 bg-slate-50 text-slate-600",
  SAVED: "border-amber-200 bg-amber-50 text-amber-800",
  APPLIED: "border-emerald-200 bg-emerald-50 text-emerald-700",
  CANCELLED: "border-slate-200 bg-slate-50 text-slate-500",
};

const formatDateTime = (value: string | null): string => {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat("id-ID", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(date);
};

/** Nilai `before`/`after` ditampilkan apa adanya; objek dijadikan JSON ringkas. */
const cellText = (value: unknown): string => {
  if (value === null || value === undefined) return "—";
  if (typeof value === "string") return value.length > 0 ? value : "—";
  if (Array.isArray(value)) return value.map(cellText).join(" | ") || "—";
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
};

export function CorrectionManager({
  initial,
  commissariats,
  initialError,
}: Props) {
  const router = useRouter();

  const [items, setItems] = useState<CmsAdminCorrection[]>(initial?.items ?? []);
  const [query, setQuery] = useState("");
  const [kindFilter, setKindFilter] = useState<"ALL" | "AWARDEE" | "PROGRAM">("ALL");
  const [selectedId, setSelectedId] = useState<string | null>(
    initial?.items?.[0]?.correctionId ?? null,
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(initialError);
  const [notice, setNotice] = useState<string | null>(null);

  /* Formulir koreksi baru. */
  const [newPeriod, setNewPeriod] = useState("");
  const [newKind, setNewKind] = useState<"AWARDEE" | "PROGRAM">("AWARDEE");
  const [newTarget, setNewTarget] = useState("");
  const [startReason, setStartReason] = useState("");

  /* Alasan per langkah, supaya keputusan yang mengubah data selalu beralasan. */
  const [saveReason, setSaveReason] = useState("");
  const [commitReason, setCommitReason] = useState("");
  const [cancelReason, setCancelReason] = useState("");
  const [confirmingCommit, setConfirmingCommit] = useState(false);

  /*
   * Draf nilai "sesudah" yang disunting Admin, disimpan per koreksi.
   *
   * Sebelumnya layar ini mengirim `selected.after` apa adanya, sehingga tidak ada
   * satu pun field yang benar-benar dapat diubah: koreksi Awardee selalu ditolak
   * server sebagai "tidak ada perubahan", sedangkan koreksi Program ditolak
   * karena payload ikut membawa field yang bukan field koreksi. Draf diisi dari
   * `before` (versi terbit) dan hanya field yang benar-benar berubah yang dikirim,
   * sehingga mengoreksi satu field tidak pernah mengosongkan field lain.
   *
   * Nilainya tidak perlu disemai lewat efek: koreksi yang belum disunting tidak
   * punya entri di sini, dan pembacanya jatuh ke `seedDraft`.
   */
  const [drafts, setDrafts] = useState<Record<string, Record<string, string>>>({});

  const selected = useMemo(
    () => items.find((item) => item.correctionId === selectedId) ?? null,
    [items, selectedId],
  );

  /*
   * Draf yang sedang dibaca: suntingan lokal bila ada, selain itu nilai terbit.
   * Tidak memakai efek, sehingga berpindah koreksi tidak pernah menampilkan draf
   * milik koreksi sebelumnya.
   */
  const draft = useMemo(
    () => (selected ? (drafts[selected.correctionId] ?? seedDraft(selected)) : {}),
    [drafts, selected],
  );

  const setDraftField = (field: string, value: string) => {
    if (!selected) return;
    setDrafts((current) => ({
      ...current,
      [selected.correctionId]: {
        ...(current[selected.correctionId] ?? seedDraft(selected)),
        [field]: value,
      },
    }));
  };

  const discardDraft = () => {
    if (!selected) return;
    setDrafts((current) => {
      const next = { ...current };
      delete next[selected.correctionId];
      return next;
    });
  };

  /** Field yang saat ini berbeda dari versi terbit. */
  const draftChangedFields = useMemo(
    () => (selected ? changedFields(selected, draft) : []),
    [draft, selected],
  );

  const periods = useMemo(() => {
    const rows: Array<{
      id: string;
      label: string;
      commissariatId: string;
      commissariatName: string;
    }> = [];
    for (const commissariat of commissariats ?? []) {
      for (const period of commissariat.periods ?? []) {
        /* Hanya Periode tertutup yang boleh dipilih; server tetap menolak yang lain. */
        if (period.lifecycleStatus !== "CLOSED") continue;
        rows.push({
          id: period.id,
          label: period.label,
          commissariatId: commissariat.id,
          commissariatName: commissariat.name,
        });
      }
    }
    return rows;
  }, [commissariats]);

  const activePeriod = periods.find((period) => period.id === newPeriod) ?? null;

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return items.filter((item) => {
      if (kindFilter !== "ALL" && item.kind !== kindFilter) return false;
      if (!needle) return true;
      return [
        item.target.label,
        item.scope.periodLabel ?? "",
        item.reason,
        KIND_LABEL[item.kind],
      ]
        .join(" ")
        .toLowerCase()
        .includes(needle);
    });
  }, [items, kindFilter, query]);

  /* Alasan diperiksa sebelum dikirim, dengan aturan yang sama seperti server. */
  const reasonProblem = (value: string): string | null => {
    const trimmed = value.trim();
    if (!trimmed) return "Alasan koreksi wajib diisi.";
    if (trimmed.length < REASON_MIN)
      return `Alasan terlalu pendek (minimal ${REASON_MIN} karakter) agar dapat diperiksa kemudian.`;
    if (trimmed.length > REASON_MAX)
      return `Alasan terlalu panjang (maksimal ${REASON_MAX} karakter).`;
    if (SECRET_REASON_SHAPES.some((shape) => shape.test(trimmed)))
      return "Alasan tidak boleh memuat kata sandi, token, atau kunci rahasia. Alasan ikut tercatat di audit.";
    return null;
  };

  const refresh = useCallback(() => {
    router.refresh();
  }, [router]);

  const upsert = useCallback((record: CmsAdminCorrection) => {
    setItems((current) => {
      const index = current.findIndex((item) => item.correctionId === record.correctionId);
      if (index === -1) return [record, ...current];
      const next = [...current];
      next[index] = record;
      return next;
    });
    setSelectedId(record.correctionId);
  }, []);

  /** Satu jalur untuk semua mutasi supaya keadaan sibuk/galat tidak berbeda-beda. */
  const run = async (
    action: () => Promise<
      { ok: true; data: CmsAdminCorrection } | { ok: false; message: string; status: number }
    >,
    successMessage: string,
  ) => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const result = await action();
      if (!result.ok) {
        setError(result.message);
        return false;
      }
      upsert(result.data);
      setNotice(successMessage);
      refresh();
      return true;
    } finally {
      setBusy(false);
    }
  };

  /*
   * Target dimuat saat Periode dipilih. Daftar ini juga yang membawa token
   * baseline dari server, sehingga formulir tidak pernah mengarang baseline.
   */
  const [targets, setTargets] = useState<{
    awardees: Array<{ id: string; label: string; subtitle: string; baselineVersion: string; activeProposal?: { id: string; status: string; source: string } | null }>;
    programs: Array<{ id: string; label: string; subtitle: string; baselineVersion: string; executionStatus?: string; activeRevision?: { id: string; publicationStatus: string } | null }>;
  }>({ awardees: [], programs: [] });
  const [targetsLoading, setTargetsLoading] = useState(false);
  const [targetsError, setTargetsError] = useState<string | null>(null);

  /*
   * Muat daftar data yang dapat dikoreksi saat Periode dipilih.
   *
   * Seluruh setState berada di dalam IIFE async dengan penanda `cancelled`:
   * memanggilnya secara sinkron di badan efek ditolak
   * `react-hooks/set-state-in-effect`, dan penanda itu mencegah hasil Periode
   * sebelumnya menimpa Periode yang sedang aktif. Daftar ini juga yang membawa
   * token baseline dari server, sehingga formulir tidak pernah mengarang
   * baseline sendiri.
   */
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      if (!newPeriod) {
        setTargets({ awardees: [], programs: [] });
        setTargetsError(null);
        setTargetsLoading(false);
        return;
      }
      setTargetsLoading(true);
      setTargetsError(null);
      try {
        const result = await listCmsAdminCorrectionTargets(newPeriod);
        if (cancelled) return;
        if (!result.ok) {
          setTargetsError(result.message);
          setTargets({ awardees: [], programs: [] });
          return;
        }
        setTargets({
          awardees: result.data.awardees,
          programs: result.data.programs,
        });
      } finally {
        if (!cancelled) setTargetsLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [newPeriod]);

  const targetOptions = newKind === "AWARDEE" ? targets.awardees : targets.programs;
  const selectedTarget = targetOptions.find((option) => option.id === newTarget) ?? null;

  const handleStart = async () => {
    const problem = reasonProblem(startReason);
    if (problem) {
      setError(problem);
      return;
    }
    if (!newPeriod || !activePeriod) {
      setError("Pilih Komisariat–Periode tertutup yang akan dikoreksi.");
      return;
    }
    if (!selectedTarget) {
      setError("Pilih satu data yang akan dikoreksi.");
      return;
    }
    const done = await run(
      () =>
        startCmsAdminCorrection({
          kind: newKind,
          commissariatId: activePeriod.commissariatId,
          periodId: newPeriod,
          targetId: selectedTarget.id,
          baselineVersion: selectedTarget.baselineVersion,
          reason: startReason,
        }),
      "Koreksi dibuka. Belum ada data yang berubah; simpan perubahan lalu terapkan.",
    );
    if (done) {
      setStartReason("");
      setNewTarget("");
    }
  };

  const handleSave = async () => {
    if (!selected) return;
    const problem = reasonProblem(saveReason);
    if (problem) {
      setError(problem);
      return;
    }
    /*
     * Hanya field yang benar-benar berbeda dari versi terbit yang dikirim.
     * Menyimpan tanpa mengubah apa pun ditolak di sini dengan pesan yang dapat
     * ditindaklanjuti, bukan dibiarkan menjadi galat server yang membingungkan.
     */
    const payload = draftPayload(selected, draft);
    if (Object.keys(payload).length === 0) {
      setError(
        "Belum ada field yang diubah. Ubah minimal satu nilai sebelum menyimpan usulan — koreksi tidak mencatat penyimpanan kosong.",
      );
      return;
    }
    const done = await run(
      () =>
        saveCmsAdminCorrection(selected.correctionId, {
          payload,
          baselineVersion: selected.baselineVersion,
          reason: saveReason,
        }),
      "Perubahan tersimpan sebagai usulan. Data terbit belum berubah.",
    );
    if (done) setSaveReason("");
  };

  const handleCommit = async () => {
    if (!selected) return;
    const problem = reasonProblem(commitReason);
    if (problem) {
      setError(problem);
      return;
    }
    const done = await run(
      () => commitCmsAdminCorrection(selected.correctionId),
      "Koreksi diterapkan. Versi publik kini memakai data hasil koreksi.",
    );
    if (done) {
      setCommitReason("");
      setConfirmingCommit(false);
    }
  };

  const handleCancel = async () => {
    if (!selected) return;
    const reason = cancelReason.trim() || "Dibatalkan sebelum diterapkan.";
    const done = await run(
      () => cancelCmsAdminCorrection(selected.correctionId, reason),
      "Koreksi dibatalkan. Tidak ada data yang berubah.",
    );
    if (done) setCancelReason("");
  };

  return (
    <div className="space-y-6">
      {/* 1. Banner tetap yang menyebut Periode tertutup dan wewenangnya. */}
      <div
        role="note"
        className="rounded-[10px] border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900"
      >
        <div className="flex items-start gap-3">
          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          <div className="space-y-1">
            <p className="font-semibold">
              Koreksi data Periode tertutup — wewenang Admin Global
            </p>
            <p className="leading-relaxed">
              Tindakan di halaman ini mengubah catatan yang <strong>sudah
              diterbitkan</strong> pada Periode yang <strong>sudah ditutup</strong>.
              Periode tidak dibuka kembali, sekretaris tidak menerima hak tulis
              baru, dan tidak ada catatan yang belum pernah terbit yang menjadi
              terbit karena koreksi. Data publik hanya berubah setelah Anda
              menekan &ldquo;Terapkan&rdquo;.
            </p>
          </div>
        </div>
      </div>

      {error ? (
        <div
          role="alert"
          className="flex items-start gap-3 rounded-[10px] border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          <p>{error}</p>
        </div>
      ) : null}

      {notice ? (
        <div
          role="status"
          className="flex items-start gap-3 rounded-[10px] border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800"
        >
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          <p>{notice}</p>
        </div>
      ) : null}

      {/* 2. Membuka koreksi baru. */}
      <section className={`${SURFACE} p-5`}>
        <h2 className="font-heading text-base font-semibold text-slate-900">
          Buka koreksi baru
        </h2>
        <p className="mt-1 text-sm text-slate-600">
          Pilih Periode tertutup, lalu satu data yang sudah terbit. Membuka
          koreksi belum mengubah apa pun.
        </p>

        <div className="mt-4 grid gap-4 md:grid-cols-2">
          <div>
            <label className={LABEL_CLEAN} htmlFor="correction-period">
              Komisariat–Periode tertutup
            </label>
            <select
              id="correction-period"
              className={`${FIELD_CLEAN} mt-1`}
              value={newPeriod}
              disabled={busy || periods.length === 0}
              onChange={(event) => {
                setNewPeriod(event.target.value);
                setNewTarget("");
              }}
            >
              <option value="">
                {periods.length === 0
                  ? "Tidak ada Periode tertutup pada Komisariat Anda"
                  : "Pilih Periode…"}
              </option>
              {periods.map((period) => (
                <option key={period.id} value={period.id}>
                  {period.commissariatName} — {period.label}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className={LABEL_CLEAN} htmlFor="correction-kind">
              Jenis data
            </label>
            <select
              id="correction-kind"
              className={`${FIELD_CLEAN} mt-1`}
              value={newKind}
              disabled={busy || !newPeriod}
              onChange={(event) => {
                setNewKind(event.target.value as "AWARDEE" | "PROGRAM");
                setNewTarget("");
              }}
            >
              <option value="AWARDEE">Awardee</option>
              <option value="PROGRAM">Program Kerja</option>
            </select>
          </div>
        </div>

        <div className="mt-4">
          <label className={LABEL_CLEAN} htmlFor="correction-target">
            Data yang dikoreksi
          </label>
          {targetsLoading ? (
            <p className="mt-2 flex items-center gap-2 text-sm text-slate-500">
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
              Memuat data yang dapat dikoreksi…
            </p>
          ) : targetsError ? (
            <p className="mt-2 text-sm text-red-600">{targetsError}</p>
          ) : (
            <select
              id="correction-target"
              className={`${FIELD_CLEAN} mt-1`}
              value={newTarget}
              disabled={busy || !newPeriod || targetOptions.length === 0}
              onChange={(event) => setNewTarget(event.target.value)}
            >
              <option value="">
                {!newPeriod
                  ? "Pilih Periode lebih dulu"
                  : targetOptions.length === 0
                    ? "Tidak ada data terbit pada Periode ini"
                    : "Pilih data…"}
              </option>
              {targetOptions.map((option) => (
                <option key={option.id} value={option.id}>
                  {option.label} — {option.subtitle}
                </option>
              ))}
            </select>
          )}
        </div>

        <div className="mt-4">
          <label className={LABEL_CLEAN} htmlFor="correction-start-reason">
            Alasan koreksi (wajib)
          </label>
          <textarea
            id="correction-start-reason"
            className={`${FIELD_CLEAN} mt-1 min-h-[84px]`}
            value={startReason}
            disabled={busy}
            maxLength={REASON_MAX}
            placeholder="Contoh: Nama Awardee salah eja dibandingkan SK kepengurusan."
            onChange={(event) => setStartReason(event.target.value)}
          />
          <p className="mt-1 text-xs text-slate-500">
            Alasan ikut tercatat di audit dan menjadi dasar pemeriksaan di
            kemudian hari. Jangan menuliskan kata sandi atau token.
          </p>
        </div>

        <div className="mt-4 flex flex-wrap gap-2">
          <button
            type="button"
            className={BTN_CLEAN_PRIMARY}
            disabled={busy || !newPeriod || !selectedTarget}
            onClick={handleStart}
          >
            {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : null}
            Buka koreksi
          </button>
        </div>
      </section>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.35fr)]">
        {/* 3. Daftar koreksi. */}
        <section className={`${SURFACE} overflow-hidden`}>
          <div className="flex flex-wrap items-center gap-3 border-b border-genbi-line px-4 py-3">
            <div className="relative min-w-[12rem] flex-1">
              <Search
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
                aria-hidden
              />
              <input
                type="search"
                className={`${FIELD_CLEAN} pl-9`}
                placeholder="Cari data, periode, atau alasan…"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                aria-label="Cari koreksi"
              />
            </div>
            <select
              className={FIELD_CLEAN}
              value={kindFilter}
              onChange={(event) =>
                setKindFilter(event.target.value as "ALL" | "AWARDEE" | "PROGRAM")
              }
              aria-label="Saring menurut jenis data"
            >
              <option value="ALL">Semua jenis</option>
              <option value="AWARDEE">Awardee</option>
              <option value="PROGRAM">Program Kerja</option>
            </select>
          </div>

          {/*
            Empat keadaan dibedakan dengan sengaja: gagal memuat, belum ada
            koreksi sama sekali, dan tidak ada yang cocok dengan saringan. Yang
            terakhir TIDAK boleh tampak seperti "tidak ada koreksi".
          */}
          {initialError ? (
            <div className="px-4 py-10 text-center text-sm text-red-600">
              <AlertTriangle className="mx-auto mb-2 h-5 w-5" aria-hidden />
              <p>{initialError}</p>
            </div>
          ) : items.length === 0 ? (
            <div className="px-4 py-10 text-center text-sm text-slate-500">
              <Inbox className="mx-auto mb-2 h-5 w-5" aria-hidden />
              <p>Belum ada koreksi yang pernah dibuka.</p>
            </div>
          ) : filtered.length === 0 ? (
            <div className="px-4 py-10 text-center text-sm text-slate-500">
              <Search className="mx-auto mb-2 h-5 w-5" aria-hidden />
              <p>
                {items.length} koreksi ada, tetapi tidak ada yang cocok dengan
                pencarian atau saringan ini.
              </p>
            </div>
          ) : (
            <ul className="divide-y divide-genbi-line">
              {filtered.map((item) => (
                <li key={item.correctionId}>
                  <button
                    type="button"
                    onClick={() => setSelectedId(item.correctionId)}
                    aria-current={item.correctionId === selectedId}
                    className={`w-full px-4 py-3 text-left ${TABLE_ROW} ${
                      item.correctionId === selectedId ? "bg-genbi-soft/70" : ""
                    }`}
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <span className={`${ADMIN_BADGE} ${OUTCOME_CLASS[item.outcome] ?? ""}`}>
                        {CMS_CORRECTION_OUTCOME_LABEL[item.outcome]}
                      </span>
                      <span className="text-xs font-medium text-slate-500">
                        {KIND_LABEL[item.kind]}
                      </span>
                    </div>
                    <p className="mt-1.5 truncate text-sm font-semibold text-slate-900">
                      {item.target.label}
                    </p>
                    <p className="mt-0.5 truncate text-xs text-slate-500">
                      {item.scope.commissariatName} — {item.scope.periodLabel} ·{" "}
                      {formatDateTime(item.updatedAt)}
                    </p>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>

        {/* 4. Rincian + before/after + keputusan. */}
        <section className="space-y-6">
          {!selected ? (
            <div className={`${SURFACE} px-4 py-10 text-center text-sm text-slate-500`}>
              <History className="mx-auto mb-2 h-5 w-5" aria-hidden />
              <p>Pilih satu koreksi untuk melihat perbandingannya.</p>
            </div>
          ) : (
            <>
              <div className={`${SURFACE} p-5`}>
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h2 className="font-heading text-base font-semibold text-slate-900">
                      {selected.target.label}
                    </h2>
                    <p className="mt-1 text-sm text-slate-600">
                      {KIND_LABEL[selected.kind]} · {selected.target.entity}
                    </p>
                  </div>
                  <span className={`${ADMIN_BADGE} ${OUTCOME_CLASS[selected.outcome] ?? ""}`}>
                    {CMS_CORRECTION_OUTCOME_LABEL[selected.outcome]}
                  </span>
                </div>

                <dl className="mt-4 grid gap-x-4 gap-y-2 text-sm sm:grid-cols-2">
                  <div>
                    <dt className="text-xs uppercase tracking-wide text-slate-500">Komisariat</dt>
                    <dd className="text-slate-800">{selected.scope.commissariatName ?? "—"}</dd>
                  </div>
                  <div>
                    <dt className="text-xs uppercase tracking-wide text-slate-500">
                      Periode (tertutup)
                    </dt>
                    <dd className="flex items-center gap-1.5 text-slate-800">
                      <Lock className="h-3.5 w-3.5 text-amber-600" aria-hidden />
                      {selected.scope.periodLabel ?? "—"}
                      {selected.scope.lifecycleStatus ? (
                        <span className="text-xs text-slate-500">
                          ({selected.scope.lifecycleStatus})
                        </span>
                      ) : null}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs uppercase tracking-wide text-slate-500">Dimulai</dt>
                    <dd className="text-slate-800">{formatDateTime(selected.startedAt)}</dd>
                  </div>
                  <div>
                    <dt className="text-xs uppercase tracking-wide text-slate-500">Diterapkan</dt>
                    <dd className="text-slate-800">{formatDateTime(selected.appliedAt)}</dd>
                  </div>
                  <div className="sm:col-span-2">
                    <dt className="text-xs uppercase tracking-wide text-slate-500">Alasan</dt>
                    <dd className="text-slate-800">{selected.reason || "—"}</dd>
                  </div>
                </dl>
              </div>

              {/* 5. Perbandingan sebelum/sesudah selalu terlihat. */}
              <div className={`${SURFACE} overflow-hidden`}>
                <div className="border-b border-genbi-line px-4 py-3">
                  <h3 className="text-sm font-semibold text-slate-900">
                    Perbandingan sebelum &amp; sesudah
                  </h3>
                  <p className="mt-0.5 text-xs text-slate-500">
                    {cmsCorrectionDiffSummary(selected)}
                  </p>
                </div>
                {selected.diff.length === 0 ? (
                  <p className="px-4 py-6 text-sm text-slate-500">
                    Belum ada perubahan tersimpan: koreksi ini masih sama dengan
                    versi terbit.
                  </p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full min-w-[32rem] text-sm">
                      <thead className={TABLE_HEAD}>
                        <tr>
                          <th className="px-4 py-2 text-left font-semibold">Bagian</th>
                          <th className="px-4 py-2 text-left font-semibold">
                            Sebelum (versi publik)
                          </th>
                          <th className="px-4 py-2 text-left font-semibold">Sesudah</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-genbi-line">
                        {selected.diff.map((row) => (
                          <tr
                            key={row.field}
                            className={row.changed ? "bg-amber-50/40" : TABLE_ROW}
                          >
                            <td className="px-4 py-2 align-top font-medium text-slate-700">
                              {row.label}
                            </td>
                            <td className="px-4 py-2 align-top text-slate-600">
                              {cellText(row.before)}
                            </td>
                            <td
                              className={`px-4 py-2 align-top ${
                                row.changed ? "font-semibold text-slate-900" : "text-slate-600"
                              }`}
                            >
                              {cellText(row.after)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              {/*
                Pratinjau draf: yang BELUM disimpan. Dipisahkan dari tabel di atas
                supaya "sudah tersimpan sebagai usulan" dan "baru diketik" tidak
                pernah tertukar.
              */}
              {cmsCorrectionIsOpen(selected) && draftChangedFields.length > 0 ? (
                <div className={`${SURFACE} overflow-hidden`}>
                  <div className="border-b border-genbi-line px-4 py-3">
                    <h3 className="text-sm font-semibold text-slate-900">
                      Pratinjau perubahan yang belum disimpan
                    </h3>
                    <p className="mt-0.5 text-xs text-slate-500">
                      {draftChangedFields.length} field berbeda dari versi terbit.
                      Data publik belum berubah sampai Anda menerapkan koreksi.
                    </p>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full min-w-[32rem] text-sm">
                      <thead className={TABLE_HEAD}>
                        <tr>
                          <th className="px-4 py-2 text-left font-semibold">Bagian</th>
                          <th className="px-4 py-2 text-left font-semibold">
                            Sebelum (versi publik)
                          </th>
                          <th className="px-4 py-2 text-left font-semibold">Sesudah (draf)</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-genbi-line">
                        {draftChangedFields.map((field) => (
                          <tr key={field.name} className="bg-amber-50/40">
                            <td className="px-4 py-2 align-top font-medium text-slate-700">
                              {field.label}
                            </td>
                            <td className="px-4 py-2 align-top text-slate-600">
                              {fieldAsText(selected.before[field.name]) || "-"}
                            </td>
                            <td className="px-4 py-2 align-top font-semibold text-slate-900">
                              {(draft[field.name] ?? "").trim() || "-"}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              ) : null}

              {/* 6. Jejak peristiwa. */}
              <div className={`${SURFACE_MUTED} p-5`}>
                <h3 className="text-sm font-semibold text-slate-900">Jejak koreksi</h3>
                <ol className="mt-3 space-y-2">
                  {cmsCorrectionTimeline(selected).map((event, index) => (
                    <li key={`${event.at}-${index}`} className="flex gap-3 text-sm">
                      <span
                        className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-genbi-blue"
                        aria-hidden
                      />
                      <span className="text-slate-700">{event.label}</span>
                      <span className="ml-auto shrink-0 text-xs text-slate-500">
                        {formatDateTime(event.at)}
                      </span>
                    </li>
                  ))}
                </ol>
              </div>

              {/* 7. Keputusan eksplisit. */}
              {cmsCorrectionCanCommit(selected) || cmsCorrectionCanCancel(selected) ? (
                <div className={`${SURFACE} p-5`}>
                  <h3 className="text-sm font-semibold text-slate-900">
                    Keputusan atas koreksi ini
                  </h3>

                  {cmsCorrectionCanCommit(selected) ? (
                    <div className="mt-4 space-y-3">
                      <div>
                        <label className={LABEL_CLEAN} htmlFor="correction-commit-reason">
                          Alasan menerapkan (wajib)
                        </label>
                        <textarea
                          id="correction-commit-reason"
                          className={`${FIELD_CLEAN} mt-1 min-h-[72px]`}
                          value={commitReason}
                          disabled={busy}
                          maxLength={REASON_MAX}
                          onChange={(event) => {
                            setCommitReason(event.target.value);
                            setConfirmingCommit(false);
                          }}
                        />
                      </div>

                      {/*
                        Konfirmasi menyebut akibatnya, bukan sekadar "Yakin?".
                        Inilah satu-satunya langkah yang mengubah data publik.
                      */}
                      {confirmingCommit ? (
                        <div className="rounded-[6px] border border-amber-300 bg-amber-50 px-3 py-3 text-sm text-amber-900">
                          <p className="font-semibold">Terapkan koreksi ini?</p>
                          <p className="mt-1 leading-relaxed">
                            Versi publik <strong>{selected.target.label}</strong> akan
                            langsung memakai data hasil koreksi, dan versi lama
                            diarsipkan. Koreksi yang sudah diterapkan bersifat final —
                            perbaikan berikutnya memerlukan koreksi baru.
                          </p>
                          <div className="mt-3 flex flex-wrap gap-2">
                            <button
                              type="button"
                              className={BTN_CLEAN_PRIMARY}
                              disabled={busy}
                              onClick={handleCommit}
                            >
                              {busy ? (
                                <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
                              ) : null}
                              Ya, terapkan sekarang
                            </button>
                            <button
                              type="button"
                              className={BTN_CLEAN_SECONDARY}
                              disabled={busy}
                              onClick={() => setConfirmingCommit(false)}
                            >
                              Batal
                            </button>
                          </div>
                        </div>
                      ) : (
                        <button
                          type="button"
                          className={BTN_CLEAN_PRIMARY}
                          disabled={busy || reasonProblem(commitReason) !== null}
                          onClick={() => setConfirmingCommit(true)}
                        >
                          Terapkan koreksi…
                        </button>
                      )}
                    </div>
                  ) : null}

                  {cmsCorrectionCanCancel(selected) ? (
                    <div className="mt-5 space-y-3 border-t border-genbi-line pt-4">
                      <div>
                        <label className={LABEL_CLEAN} htmlFor="correction-cancel-reason">
                          Alasan membatalkan (opsional)
                        </label>
                        <input
                          id="correction-cancel-reason"
                          className={`${FIELD_CLEAN} mt-1`}
                          value={cancelReason}
                          disabled={busy}
                          maxLength={REASON_MAX}
                          onChange={(event) => setCancelReason(event.target.value)}
                        />
                      </div>
                      <button
                        type="button"
                        className={BTN_CLEAN_DANGER}
                        disabled={busy}
                        onClick={handleCancel}
                      >
                        Batalkan koreksi
                      </button>
                      <p className="text-xs text-slate-500">
                        Membatalkan tidak mengubah data terbit maupun riwayat yang
                        sudah ada.
                      </p>
                    </div>
                  ) : null}
                </div>
              ) : (
                <div className={`${SURFACE_MUTED} px-4 py-3 text-sm text-slate-600`}>
                  Koreksi ini sudah selesai, jadi tidak ada keputusan yang tersisa.
                  Untuk memperbaikinya lagi, buka koreksi <strong>baru</strong> agar
                  kedua keputusan tetap terbaca terpisah.
                </div>
              )}

              {/* 8. Menyimpan perubahan sebagai usulan. */}
              {selected.outcome === "PREVIEW_READY" ? (
                <div className={`${SURFACE} p-5`}>
                  <h3 className="text-sm font-semibold text-slate-900">
                    Isi perubahan, lalu simpan sebagai usulan
                  </h3>
                  <p className="mt-1 text-xs text-slate-500">
                    Nilai awal setiap field adalah versi terbit. Hanya field yang
                    Anda ubah yang dikirim, sehingga mengoreksi satu field tidak
                    mengosongkan field lain. Data terbit baru berpindah setelah
                    Anda menerapkannya.
                  </p>

                  <div className="mt-4 space-y-3">
                    {CORRECTION_FIELDS[selected.kind].map((field) => {
                      const inputId = `correction-field-${field.name}`;
                      const baseline = fieldAsText(selected.before[field.name]);
                      const changed = (draft[field.name] ?? baseline) !== baseline;
                      return (
                        <div key={field.name}>
                          <label className={LABEL_CLEAN} htmlFor={inputId}>
                            {field.label}
                            {changed ? (
                              <span className="ml-2 rounded-[4px] bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-amber-800">
                                diubah
                              </span>
                            ) : null}
                          </label>
                          {field.control === "textarea" || field.control === "list" ? (
                            <textarea
                              id={inputId}
                              className={`${FIELD_CLEAN} mt-1 min-h-[96px]`}
                              value={draft[field.name] ?? ""}
                              disabled={busy}
                              maxLength={field.maxLength}
                              onChange={(event) => setDraftField(field.name, event.target.value)}
                            />
                          ) : field.control === "schedule" ? (
                            <select
                              id={inputId}
                              className={`${FIELD_CLEAN} mt-1`}
                              value={draft[field.name] ?? ""}
                              disabled={busy}
                              onChange={(event) => setDraftField(field.name, event.target.value)}
                            >
                              <option value="">(kosongkan)</option>
                              {SCHEDULE_MODES.map((mode) => (
                                <option key={mode} value={mode}>
                                  {mode}
                                </option>
                              ))}
                            </select>
                          ) : (
                            <input
                              id={inputId}
                              type={field.control === "date" ? "date" : "text"}
                              className={`${FIELD_CLEAN} mt-1`}
                              value={draft[field.name] ?? ""}
                              disabled={busy}
                              maxLength={field.maxLength}
                              onChange={(event) => setDraftField(field.name, event.target.value)}
                            />
                          )}
                          {field.hint ? (
                            <p className="mt-1 text-[11px] leading-relaxed text-slate-400">
                              {field.hint}
                            </p>
                          ) : null}
                          <p className="mt-1 text-[11px] text-slate-400">
                            Nilai terbit:{" "}
                            <span className="font-medium">{baseline || "(kosong)"}</span>
                          </p>
                        </div>
                      );
                    })}
                  </div>

                  <div className="mt-4 flex flex-wrap items-center gap-3">
                    <p className="text-xs text-slate-500">
                      {draftChangedFields.length === 0
                        ? "Belum ada field yang diubah."
                        : `${draftChangedFields.length} field akan dikirim sebagai usulan.`}
                    </p>
                    {draftChangedFields.length > 0 ? (
                      <button
                        type="button"
                        className={BTN_CLEAN_SMALL}
                        disabled={busy}
                        onClick={discardDraft}
                      >
                        Kembalikan ke nilai terbit
                      </button>
                    ) : null}
                  </div>

                  <div className="mt-3">
                    <label className={LABEL_CLEAN} htmlFor="correction-save-reason">
                      Alasan menyimpan (wajib)
                    </label>
                    <textarea
                      id="correction-save-reason"
                      className={`${FIELD_CLEAN} mt-1 min-h-[72px]`}
                      value={saveReason}
                      disabled={busy}
                      maxLength={REASON_MAX}
                      onChange={(event) => setSaveReason(event.target.value)}
                    />
                  </div>
                  <button
                    type="button"
                    className={`${BTN_CLEAN_SECONDARY} mt-3`}
                    disabled={busy || reasonProblem(saveReason) !== null}
                    onClick={handleSave}
                  >
                    {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : null}
                    Simpan perubahan
                  </button>
                </div>
              ) : null}

              <div className="flex flex-wrap gap-2">
                <button type="button" className={BTN_CLEAN_SMALL} onClick={refresh}>
                  <History className="h-3.5 w-3.5" aria-hidden />
                  Muat ulang daftar
                </button>
              </div>
            </>
          )}
        </section>
      </div>
    </div>
  );
}
