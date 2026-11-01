"use client";

import {
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  AlertTriangle,
  CheckCircle2,
  ChevronLeft,
  Inbox,
  Loader2,
  RotateCcw,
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
} from "@/app/admin/ui";

export type ReviewWorkspaceKind = "BATCH" | "MANUAL";

export type ReviewWorkspaceItem = {
  id: string;
  title: string;
  subtitle: string;
  context: string;
  submittedAt: string;
  statusLabel?: string;
  statusClass?: string;
  kind?: ReviewWorkspaceKind;
};

/**
 * Kata-kata aksi persetujuan. Antrean yang BUKAN publikasi konten (mis. akun
 * dan kredensial) memakai salinan sendiri supaya "menyetujui" tidak pernah
 * terbaca sebagai "menerbitkan ke publik"; antrean konten tetap memakai kata
 * baku yang sama seperti sebelumnya.
 */
export type ReviewWorkspaceApproveCopy = {
  /** Label tombol keputusan utama. */
  actionLabel: string;
  /** Label tombol saat permintaan berjalan. */
  busyLabel: string;
  /** Kalimat konfirmasi; menerima item supaya judulnya tetap disebut. */
  confirm: (item: ReviewWorkspaceItem) => ReactNode;
  /** Label tombol pada langkah konfirmasi. */
  confirmLabel: string;
  /** Pesan sukses yang diumumkan after aksi selesai. */
  success: (item: ReviewWorkspaceItem) => string;
};

/**
 * Salinan baku untuk antrean publikasi konten. Nilai-nilai ini identik dengan
 * teks yang dipakai sebelum salinan dapat dikonfigurasi, sehingga antrean
 * Program Kerja/Berita/Awardee tidak berubah perilakunya.
 */
export const REVIEW_PUBLISH_COPY: ReviewWorkspaceApproveCopy = {
  actionLabel: "Setujui & terbitkan",
  busyLabel: "Menerbitkan...",
  confirm: (item) => (
    <>
      Setujui &amp; terbitkan{" "}
      <span className="font-semibold text-slate-900">&ldquo;{item.title}&rdquo;</span>?
      Tindakan ini menayangkannya ke publik.
    </>
  ),
  confirmLabel: "Ya, setujui & terbitkan",
  success: (item) => `"${item.title}" berhasil diterbitkan.`,
};

export type ReviewWorkspaceProps = {
  items: ReviewWorkspaceItem[];
  /** Kata-kata aksi persetujuan; default = salinan publikasi konten. */
  approveCopy?: ReviewWorkspaceApproveCopy;
  kindLabel?: string;
  kindOptions?: Array<{ value: ReviewWorkspaceKind; label: string }>;
  searchPlaceholder?: string;
  emptyTitle: string;
  emptyBody: string;
  /**
   * Slot filter tambahan milik halaman (komisariat/periode dan sejenisnya).
   * Halaman tetap memegang state-nya; pakai `filterPredicate` bila filter itu
   * juga harus mempersempit antrean di dalam workspace.
   */
  filters?: ReactNode;
  /** Predikat filter ekstra yang ikut menentukan isi antrean aktif. */
  filterPredicate?: (item: ReviewWorkspaceItem) => boolean;
  /** True bila filter ekstra milik halaman sedang aktif (akurasi "filter habis"). */
  filtersActive?: boolean;
  /** Status muat data dari halaman induk (dibedakan dari antrean kosong). */
  loading?: boolean;
  /** Pesan gagal memuat data dari halaman induk. */
  error?: string | null;
  /** Coba lagi memuat data; tombol muncul bersama `error`. */
  onRetry?: () => void;
  /** Selaraskan ulang antrean dengan server (biasanya `router.refresh`). */
  onRefresh?: () => void | Promise<void>;
  /** Dipanggil saat pengguna menekan "Hapus filter & pencarian". */
  onResetFilters?: () => void;
  renderDetail: (item: ReviewWorkspaceItem) => ReactNode;
  onApprove: (item: ReviewWorkspaceItem) => Promise<void>;
  onReject: (item: ReviewWorkspaceItem, reason: string) => Promise<void>;
  onConflict?: (message: string) => void;
};

const HTTP_STATUS = (error: unknown): number | null => {
  if (typeof error !== "object" || error === null) return null;
  const status = (error as { response?: { status?: unknown } }).response?.status;
  return typeof status === "number" ? status : null;
};

const ERROR_MESSAGE = (error: unknown): string | null => {
  if (typeof error !== "object" || error === null) return null;
  const message = (
    error as { response?: { data?: { error?: { message?: string } } } }
  ).response?.data?.error?.message;
  if (typeof message === "string" && message.trim()) return message;
  if (error instanceof Error && error.message.trim()) return error.message;
  return null;
};

const IS_NETWORK_FAILURE = (error: unknown): boolean => {
  if (typeof error !== "object" || error === null) return false;
  const response = (error as { response?: unknown }).response;
  const code = (error as { code?: unknown }).code;
  return (
    response === undefined ||
    code === "ECONNABORTED" ||
    code === "ERR_NETWORK"
  );
};

const formatMoment = (value: string): string => {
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

const matchesQuery = (item: ReviewWorkspaceItem, query: string): boolean => {
  const needle = query.trim().toLowerCase();
  if (!needle) return true;
  return [item.title, item.subtitle, item.context]
    .join(" ")
    .toLowerCase()
    .includes(needle);
};

/**
 * Permukaan review bersama untuk halaman Persetujuan (Program Kerja, Berita,
 * Awardee). Menyatukan perilaku yang sama di semua antrean:
 *
 * - urut pengajuan paling lama lebih dulu (`submittedAt` menaik);
 * - pencarian + filter kategori (dan filter tambahan milik halaman);
 * - desktop: antrean kiri, detail kanan; mobile: detail penuh + tombol kembali;
 * - konfirmasi sebelum "Setujui & terbitkan" dan catatan penolakan wajib;
 * - tombol terkunci selama proses supaya klik ganda tidak mengirim dua kali;
 * - setelah sukses, otomatis lanjut ke item berikutnya pada filter aktif;
 * - "antrean kosong" dibedakan dari "filter habis";
 * - state muat/gagal/kosong dibedakan, gagal menyediakan tombol coba lagi;
 * - konflik reviewer (409) memanggil `onConflict` dan menyinkronkan antrean,
 *   tidak pernah diklaim sukses;
 * - gagal jaringan menyegarkan antrean lebih dulu agar status terbaru dari
 *   server yang dipakai, bukan asumsi klien.
 *
 * Aksi approve/reject disediakan halaman (`onApprove`/`onReject`): workspace
 * hanya mengurus alur, bukan pemanggilan API spesifik domain.
 */
export function ReviewWorkspace({
  items,
  kindLabel = "Jenis",
  kindOptions,
  searchPlaceholder = "Cari pengajuan...",
  emptyTitle,
  emptyBody,
  filters,
  filterPredicate,
  filtersActive: pageFiltersActive = false,
  loading = false,
  error = null,
  onRetry,
  onRefresh,
  onResetFilters,
  renderDetail,
  onApprove,
  onReject,
  onConflict,
  approveCopy = REVIEW_PUBLISH_COPY,
}: ReviewWorkspaceProps) {
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState<ReviewWorkspaceKind | "ALL">("ALL");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  /*
   * Di mobile antrean dan detail tidak muat berdampingan. `showDetail`
   * mengendalikan tampilan mana yang aktif; tombol kembali menampilkan
   * antrean lagi tanpa kehilangan filter dan posisi.
   */
  const [showDetail, setShowDetail] = useState(false);
  const [processedIds, setProcessedIds] = useState<string[]>([]);
  const [busy, setBusy] = useState<"approve" | "reject" | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [conflictMessage, setConflictMessage] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState("");
  const [reasonError, setReasonError] = useState<string | null>(null);
  const busyRef = useRef(false);

  /*
   * Antrean aktif: buang item yang baru diproses di sesi ini, urut paling lama
   * dulu, lalu saring kategori/pencarian/filter halaman.
   */
  const visible = useMemo(() => {
    const processed = new Set(processedIds);
    return [...items]
      .filter((item) => !processed.has(item.id))
      .sort(
        (left, right) =>
          new Date(left.submittedAt).getTime() -
          new Date(right.submittedAt).getTime(),
      )
      .filter((item) => (kind === "ALL" ? true : item.kind === kind))
      .filter((item) => (filterPredicate ? filterPredicate(item) : true))
      .filter((item) => matchesQuery(item, query));
  }, [items, processedIds, kind, filterPredicate, query]);

  const selected =
    visible.find((item) => item.id === selectedId) ?? visible[0] ?? null;

  const filtersActive =
    query.trim().length > 0 ||
    kind !== "ALL" ||
    pageFiltersActive ||
    Boolean(filterPredicate);

  const resetFilters = () => {
    setQuery("");
    setKind("ALL");
    setNotice(null);
    onResetFilters?.();
  };

  const focusNext = (currentId: string) => {
    const index = visible.findIndex((item) => item.id === currentId);
    const remaining = visible.filter((item) => item.id !== currentId);
    const next =
      remaining[index] ?? remaining[index - 1] ?? remaining[0] ?? null;
    setSelectedId(next?.id ?? null);
    setShowDetail(Boolean(next));
  };

  const runApprove = async (item: ReviewWorkspaceItem) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy("approve");
    setErrorMessage(null);
    setNotice(null);
    setConflictMessage(null);
    setConfirming(false);
    try {
      await onApprove(item);
      setProcessedIds((ids) => [...ids, item.id]);
      focusNext(item.id);
      setNotice(approveCopy.success(item));
      void onRefresh?.();
    } catch (err) {
      const status = HTTP_STATUS(err);
      if (status === 409) {
        /*
         * Konflik reviewer ATAU gerbang server menolak keputusan sementara
         * pengajuan masih ada. Item TIDAK dikeluarkan dari antrean di sini:
         * keputusan item adalah hak server, dan antrean yang disegarkan
         * (`onRefresh`) akan menghapusnya bila memang sudah diputuskan, atau
         * mempertahankannya bila masih PENDING. Mengeluarkannya sekarang akan
         * menyembunyikan pengajuan yang masih menunggu hanya karena pesan
         * konflik — persis cacat B4.
         */
        const message =
          ERROR_MESSAGE(err) ?? "Pengajuan sudah diproses reviewer lain.";
        setConflictMessage(message);
        onConflict?.(message);
      } else if (IS_NETWORK_FAILURE(err)) {
        setErrorMessage(
          "Tidak dapat memastikan hasilnya karena jaringan terputus. Antrean disegarkan; periksa status terbaru sebelum mengulang.",
        );
      } else {
        setErrorMessage(
          ERROR_MESSAGE(err) ?? "Gagal menjalankan aksi persetujuan.",
        );
      }
      void onRefresh?.();
    } finally {
      busyRef.current = false;
      setBusy(null);
    }
  };

  const runReject = async (item: ReviewWorkspaceItem) => {
    if (busyRef.current) return;
    const trimmed = reason.trim();
    if (!trimmed) {
      setReasonError("Catatan penolakan wajib diisi.");
      return;
    }
    busyRef.current = true;
    setBusy("reject");
    setErrorMessage(null);
    setNotice(null);
    setConflictMessage(null);
    setReasonError(null);
    try {
      await onReject(item, trimmed);
      setProcessedIds((ids) => [...ids, item.id]);
      focusNext(item.id);
      setNotice(`"${item.title}" ditolak dengan catatan.`);
      setRejecting(false);
      setReason("");
      void onRefresh?.();
    } catch (err) {
      const status = HTTP_STATUS(err);
      if (status === 409) {
        // Sama seperti approve: konflik TIDAK mengeluarkan item dari antrean.
        const message =
          ERROR_MESSAGE(err) ?? "Pengajuan sudah diproses reviewer lain.";
        setConflictMessage(message);
        onConflict?.(message);
      } else if (IS_NETWORK_FAILURE(err)) {
        setErrorMessage(
          "Penolakan belum dapat dipastikan karena jaringan terputus. Antrean disegarkan; periksa status terbaru sebelum mengulang.",
        );
      } else {
        setErrorMessage(
          ERROR_MESSAGE(err) ?? "Gagal mengirim penolakan.",
        );
      }
      void onRefresh?.();
    } finally {
      busyRef.current = false;
      setBusy(null);
    }
  };

  const detailActions = selected ? (
    <div className={`${SURFACE_MUTED} p-4`}>
      {!rejecting ? (
        confirming ? (
          <div className="space-y-3">
            <p className="flex items-start gap-2 text-sm text-slate-700">
              <ShieldAlert
                className="mt-0.5 h-4 w-4 shrink-0 text-genbi-blue"
                aria-hidden
              />
              <span>
                {approveCopy.confirm(selected)}
              </span>
            </p>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={busy !== null}
                onClick={() => void runApprove(selected)}
                className={BTN_CLEAN_PRIMARY}
              >
                {busy === "approve" && (
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
                )}
                {busy === "approve" ? approveCopy.busyLabel : approveCopy.confirmLabel}
              </button>
              <button
                type="button"
                disabled={busy !== null}
                onClick={() => setConfirming(false)}
                className={BTN_CLEAN_SECONDARY}
              >
                Batal
              </button>
            </div>
          </div>
        ) : (
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={busy !== null}
              onClick={() => {
                setConfirming(true);
                setRejecting(false);
                setErrorMessage(null);
                setConflictMessage(null);
              }}
              className={BTN_CLEAN_PRIMARY}
            >
              {approveCopy.actionLabel}
            </button>
            <button
              type="button"
              disabled={busy !== null}
              onClick={() => {
                setRejecting(true);
                setConfirming(false);
                setErrorMessage(null);
                setConflictMessage(null);
              }}
              className={BTN_CLEAN_SECONDARY}
            >
              Tolak
            </button>
          </div>
        )
      ) : (
        <div className="space-y-2">
          <label className={LABEL_CLEAN} htmlFor="review-reject-reason">
            Catatan penolakan (wajib)
          </label>
          <textarea
            id="review-reject-reason"
            value={reason}
            rows={3}
            maxLength={2000}
            disabled={busy !== null}
            onChange={(event) => {
              setReason(event.target.value);
              if (event.target.value.trim()) setReasonError(null);
            }}
            placeholder="Jelaskan bagian yang perlu diperbaiki pengaju."
            className={FIELD_CLEAN}
          />
          {reasonError ? (
            <p className="text-xs font-medium text-red-600" role="alert">
              {reasonError}
            </p>
          ) : null}
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={busy !== null}
              onClick={() => void runReject(selected)}
              className={BTN_CLEAN_DANGER}
            >
              {busy === "reject" && (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
              )}
              {busy === "reject" ? "Mengirim..." : "Kirim penolakan"}
            </button>
            <button
              type="button"
              disabled={busy !== null}
              onClick={() => {
                setRejecting(false);
                setReason("");
                setReasonError(null);
              }}
              className={BTN_CLEAN_SECONDARY}
            >
              Batal
            </button>
          </div>
        </div>
      )}

      {notice && !errorMessage && !conflictMessage ? (
        <p className="mt-3 flex items-start gap-2 rounded-[6px] border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs leading-relaxed text-emerald-700">
          <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
          {notice}
        </p>
      ) : null}
      {errorMessage ? (
        <p
          className="mt-3 flex items-start gap-2 rounded-[6px] border border-red-200 bg-red-50 px-3 py-2 text-xs leading-relaxed text-red-700"
          role="alert"
        >
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
          {errorMessage}
        </p>
      ) : null}
    </div>
  ) : null;

  const queue = (
    <ol className="space-y-2">
      {visible.map((item) => {
        const isActive = selected?.id === item.id;
        return (
          <li key={item.id}>
            <button
              type="button"
              onClick={() => {
                setSelectedId(item.id);
                setShowDetail(true);
                setConfirming(false);
                setRejecting(false);
                setErrorMessage(null);
                setNotice(null);
                /*
                 * `conflictMessage` sengaja TIDAK dihapus di sini: pemberitahuan
                 * konflik milik level halaman dan hanya boleh hilang ketika
                 * pengguna menutupnya atau aksi baru benar-benar berhasil.
                 */
              }}
              aria-current={isActive ? "true" : undefined}
              className={`w-full rounded-[8px] border px-3.5 py-3 text-left transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-genbi-blue/40 ${
                isActive
                  ? "border-genbi-blue/40 bg-genbi-light/60"
                  : "border-genbi-line bg-white hover:bg-genbi-soft/60"
              }`}
            >
              <div className="flex flex-wrap items-center gap-2">
                {item.statusLabel ? (
                  <span
                    className={`${ADMIN_BADGE} ${
                      item.statusClass ??
                      "border-amber-200 bg-amber-50 text-amber-700"
                    }`}
                  >
                    {item.statusLabel}
                  </span>
                ) : null}
                <span className="min-w-0 flex-1 truncate text-sm font-semibold text-slate-900">
                  {item.title}
                </span>
              </div>
              <p className="mt-1 truncate text-xs text-slate-500">
                {item.subtitle}
              </p>
              <div className="mt-1 flex flex-wrap items-center justify-between gap-x-3 gap-y-0.5 text-[11px] text-slate-400">
                <span className="min-w-0 truncate">{item.context}</span>
                <span className="whitespace-nowrap">
                  {formatMoment(item.submittedAt)}
                </span>
              </div>
            </button>
          </li>
        );
      })}
    </ol>
  );

  return (
    <div className="space-y-4">
      <section className={`${SURFACE} p-3`}>
        <div className="flex flex-wrap items-end gap-2">
          <div className="relative min-w-[200px] flex-1">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
              aria-hidden
            />
            <input
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={searchPlaceholder}
              aria-label={searchPlaceholder}
              className={`${FIELD_CLEAN} pl-9`}
            />
          </div>
          {kindOptions && kindOptions.length > 0 ? (
            <div className="min-w-[160px]">
              <label className={LABEL_CLEAN} htmlFor="review-kind-filter">
                {kindLabel}
              </label>
              <select
                id="review-kind-filter"
                value={kind}
                onChange={(event) =>
                  setKind(event.target.value as ReviewWorkspaceKind | "ALL")
                }
                className={FIELD_CLEAN}
              >
                <option value="ALL">Semua</option>
                {kindOptions.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </div>
          ) : null}
          {filters}
        </div>
        <p className="mt-2 text-[11px] text-slate-400">
          {visible.length} dari {items.length} pengajuan · urut paling lama
          lebih dulu
        </p>
      </section>

      {/*
       * Konflik keputusan (409) diumumkan di level HALAMAN, bukan hanya di
       * dalam panel detail. Panel detail ikut ter-unmount begitu item terakhir
       * keluar dari filter, dan pesan yang hanya hidup di sana akan hilang
       * bersama itemnya — persis cacat B4. Banner ini tidak bergantung pada
       * item mana pun yang terpilih.
       */}
      {conflictMessage ? (
        <section
          role="alert"
          className="flex flex-wrap items-start gap-2 rounded-[10px] border border-amber-200 bg-amber-50 px-4 py-3 text-sm leading-relaxed text-amber-900"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          <span className="flex-1">{conflictMessage}</span>
          <button
            type="button"
            onClick={() => setConflictMessage(null)}
            className={BTN_CLEAN_SMALL}
          >
            Tutup pemberitahuan
          </button>
        </section>
      ) : null}

      {loading ? (
        <section className={`${SURFACE} space-y-3 p-6`} aria-busy="true">
          <span className="sr-only">Memuat antrean pengajuan...</span>
          <div className="h-5 w-48 animate-pulse rounded bg-slate-100" />
          <div className="h-16 animate-pulse rounded bg-slate-100" />
          <div className="h-16 animate-pulse rounded bg-slate-100" />
        </section>
      ) : error ? (
        <section
          className={`${SURFACE} flex flex-col items-center px-6 py-12 text-center`}
          role="alert"
        >
          <span className="flex h-11 w-11 items-center justify-center rounded-full bg-red-50 text-red-600">
            <AlertTriangle className="h-5 w-5" aria-hidden />
          </span>
          <p className="mt-3 text-sm font-semibold text-slate-900">
            Gagal memuat antrean pengajuan
          </p>
          <p className="mt-1 max-w-md text-sm leading-relaxed text-slate-500">
            {error}
          </p>
          {onRetry ? (
            <button
              type="button"
              onClick={onRetry}
              className={`${BTN_CLEAN_SECONDARY} mt-4`}
            >
              <RotateCcw className="h-4 w-4" aria-hidden />
              Coba lagi
            </button>
          ) : null}
        </section>
      ) : items.length === 0 ? (
        <section
          className={`${SURFACE} flex flex-col items-center px-6 py-14 text-center`}
        >
          <span className="flex h-11 w-11 items-center justify-center rounded-full bg-genbi-light text-genbi-blue">
            <Inbox className="h-5 w-5" aria-hidden />
          </span>
          <p className="mt-3 text-sm font-semibold text-slate-900">
            {emptyTitle}
          </p>
          <p className="mt-1 max-w-md text-sm leading-relaxed text-slate-500">
            {emptyBody}
          </p>
        </section>
      ) : visible.length === 0 ? (
        <section className={`${SURFACE} px-6 py-12`} role="status">
          <div className="flex flex-col items-center text-center">
            <span className="flex h-11 w-11 items-center justify-center rounded-full bg-amber-50 text-amber-600">
              <Inbox className="h-5 w-5" aria-hidden />
            </span>
            <p className="mt-3 text-sm font-semibold text-slate-900">
              Filter habis
            </p>
            <p className="mt-1 max-w-md text-sm leading-relaxed text-slate-500">
              {filtersActive
                ? "Tidak ada pengajuan yang cocok dengan pencarian atau filter aktif. Antrean keseluruhan tetap ada."
                : "Semua pengajuan sudah selesai diproses pada tampilan ini."}
            </p>
            {filtersActive ? (
              <button
                type="button"
                onClick={resetFilters}
                className={`${BTN_CLEAN_SMALL} mt-4`}
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden />
                Hapus filter &amp; pencarian
              </button>
            ) : null}
          </div>
        </section>
      ) : (
        <div className="grid gap-4 lg:grid-cols-[minmax(260px,320px)_minmax(0,1fr)]">
          <section
            className={`${SURFACE} p-3 ${showDetail ? "hidden lg:block" : "block"}`}
            aria-label="Antrean pengajuan"
          >
            {queue}
          </section>

          <section
            className={`${SURFACE} ${showDetail ? "block" : "hidden lg:block"}`}
            aria-label="Detail pengajuan"
          >
            {selected ? (
              <div className="p-4 sm:p-5">
                <button
                  type="button"
                  onClick={() => setShowDetail(false)}
                  className={`${BTN_CLEAN_SMALL} mb-3 lg:hidden`}
                >
                  <ChevronLeft className="h-3.5 w-3.5" aria-hidden />
                  Kembali ke antrean
                </button>

                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      {selected.statusLabel ? (
                        <span
                          className={`${ADMIN_BADGE} ${
                            selected.statusClass ??
                            "border-amber-200 bg-amber-50 text-amber-700"
                          }`}
                        >
                          {selected.statusLabel}
                        </span>
                      ) : null}
                      <h2 className="min-w-0 font-heading text-lg font-bold tracking-tight text-slate-900">
                        {selected.title}
                      </h2>
                    </div>
                    <p className="mt-1 text-xs text-slate-500">
                      {selected.subtitle}
                    </p>
                    <p className="mt-0.5 text-xs text-slate-400">
                      {selected.context} · Diajukan{" "}
                      {formatMoment(selected.submittedAt)}
                    </p>
                  </div>
                </div>

                <div className="mt-4">
                  {renderDetail(selected)}
                </div>

                <div className="mt-4">{detailActions}</div>
              </div>
            ) : (
              <div className="px-6 py-14 text-center">
                <p className="text-sm text-slate-500">
                  Pilih satu pengajuan dari antrean untuk melihat detailnya.
                </p>
              </div>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
