"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  CheckCircle2,
  History,
  KeyRound,
  Loader2,
  RefreshCw,
  ShieldAlert,
  Undo2,
} from "lucide-react";
import {
  listOwnResetTargets,
  newOperationKey,
  submitCredentialReset,
  type CmsCredentialDeliveryStatus,
  type CmsOperatorStatus,
  type CmsOwnResetTargetList,
  type CmsResetRequestFact,
} from "@/lib/services/cms-account.service";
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
} from "@/app/admin/ui";
import { CredentialDisclosureDialog } from "../sistem/akun/CredentialDisclosureDialog";

/*
 * Panel pemulihan kredensial akun Divisi (T06 / #120) untuk Sekretaris umum.
 *
 * Alur yang dilayani: kredensial salah satu akun Sekretaris divisi hilang →
 * Sekretaris umum meminta reset untuk AKUN ITU → Admin Global menyetujui →
 * kredensial baru diserahkan satu sesi lewat dialog T04.
 *
 * Yang ditegaskan UI dan TIDAK boleh tersirat:
 *  - ini BUKAN pembuatan akun baru: akun, username, peran, dan scope tetap;
 *  - password LAMA tidak dapat ditampilkan kembali — hanya reset yang memulihkan;
 *  - password sementara baru WAJIB diganti pada login pertama pengguna akun itu;
 *  - satu akun hanya boleh punya satu permintaan reset yang belum diputuskan.
 *
 * Daftar akun berasal dari server dan sudah dibatasi penugasan: akun Admin
 * Global, Komisariat lain, Periode lain, dan akun pengaju sendiri tidak pernah
 * muncul, sehingga tidak ada target di luar wewenang yang dapat dinamai.
 */

const STATUS_BADGE: Record<CmsResetRequestFact["status"], string> = {
  PENDING: `${ADMIN_BADGE} border-amber-200 bg-amber-50 text-amber-800`,
  APPROVED: `${ADMIN_BADGE} border-emerald-200 bg-emerald-50 text-emerald-700`,
  REJECTED: `${ADMIN_BADGE} border-red-200 bg-red-50 text-red-700`,
  CANCELLED: `${ADMIN_BADGE} border-slate-200 bg-slate-100 text-slate-600`,
};

const STATUS_TEXT: Record<CmsResetRequestFact["status"], string> = {
  PENDING: "Menunggu keputusan Admin",
  APPROVED: "Disetujui · kredensial baru diterbitkan",
  REJECTED: "Ditolak · ajukan ulang setelah diperbaiki",
  CANCELLED: "Dibatalkan saat penutupan periode",
};

const CREDENTIAL_TEXT: Record<CmsCredentialDeliveryStatus | "NONE", string> = {
  NONE: "Belum ada kredensial sementara",
  AVAILABLE: "Kredensial siap diserahkan",
  DISCLOSING: "Sesi penyerahan sedang terbuka",
  COMPLETED: "Kredensial sudah ditutup",
  EXPIRED: "Kredensial kedaluwarsa · minta reset",
  REVOKED: "Kredensial dibatalkan · minta reset",
};

const extractMessage = (error: unknown): string => {
  if (typeof error === "object" && error !== null) {
    const response = (
      error as { response?: { data?: { error?: { message?: string } } } }
    ).response;
    const message = response?.data?.error?.message;
    if (typeof message === "string" && message.length > 0) return message;
    const generic = (error as { message?: string }).message;
    if (typeof generic === "string" && generic.length > 0) return generic;
  }
  return "Permintaan reset gagal diproses. Periksa koneksi ke API lalu coba lagi.";
};

const formatMoment = (value: string | null): string => {
  if (!value) return "-";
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

const accountStatusLabel = (status: CmsOperatorStatus): string =>
  status === "ACTIVE" ? "Aktif" : "Nonaktif";

/** Tiga fakta yang berdiri sendiri; tidak pernah disimpulkan satu dari yang lain. */
function ResetFactBadges({ fact }: { fact: CmsResetRequestFact }) {
  return (
    <span className="flex flex-wrap gap-1.5">
      <span className={STATUS_BADGE[fact.status]}>{STATUS_TEXT[fact.status]}</span>
      {fact.status === "APPROVED" ? (
        <span className={`${ADMIN_BADGE} border-genbi-haze bg-genbi-light text-genbi-blue`}>
          {CREDENTIAL_TEXT[fact.credentialStatus]}
        </span>
      ) : null}
      {fact.firstLogin?.mustChangePassword ? (
        <span className={`${ADMIN_BADGE} border-amber-200 bg-amber-50 text-amber-800`}>
          Wajib ganti password saat login pertama
        </span>
      ) : null}
      {fact.firstLogin && !fact.firstLogin.mustChangePassword ? (
        <span className={`${ADMIN_BADGE} border-emerald-200 bg-emerald-50 text-emerald-700`}>
          Password permanen sudah aktif
        </span>
      ) : null}
    </span>
  );
}

type Filter = "ALL" | "NEEDS_ACTION" | "HAS_ACCOUNT";

export function CredentialResetPanel() {
  const router = useRouter();
  const [data, setData] = useState<CmsOwnResetTargetList | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyAccountId, setBusyAccountId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>("ALL");
  const [disclosure, setDisclosure] = useState<{ deliveryId: string; username: string } | null>(
    null,
  );
  const [historyFor, setHistoryFor] = useState<string | null>(null);
  /** Catatan per akun; dipertahankan selama panel hidup. */
  const [notes, setNotes] = useState<Record<string, string>>({});
  /**
   * Satu kunci operasi per AKUN TARGET, dibuat saat pengguna pertama menekan
   * tombol dan dipertahankan sampai berhasil. Percobaan ulang setelah koneksi
   * ambigu karena itu mengembalikan permintaan yang sama.
   */
  const operationKeys = useRef<Map<string, string>>(new Map());
  const summaryRef = useRef<HTMLDivElement | null>(null);

  const load = useCallback(async () => {
    setLoadError(null);
    try {
      setData(await listOwnResetTargets());
    } catch (err) {
      // Gagal memuat BUKAN "tidak ada akun": daftar dibuang supaya status lama
      // tidak terbaca seolah masih benar.
      setData(null);
      setLoadError(extractMessage(err));
    } finally {
      setLoading(false);
    }
  }, []);

  /*
   * Muat awal daftar akun Divisi.
   *
   * `setLoading(true)` berada di dalam IIFE async, bukan langsung di badan efek:
   * memanggil setState secara sinkron saat efek berjalan memicu render berantai
   * dan ditolak `react-hooks/set-state-in-effect`. Penanda `cancelled` mencegah
   * hasil permintaan yang sudah usang menimpa keadaan terbaru.
   */
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      setLoading(true);
      setLoadError(null);
      try {
        const fresh = await listOwnResetTargets();
        if (!cancelled) setData(fresh);
      } catch (err) {
        // Gagal memuat BUKAN "tidak ada akun": daftar dibuang supaya status lama
        // tidak terbaca seolah masih benar.
        if (!cancelled) {
          setData(null);
          setLoadError(extractMessage(err));
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const focusSummary = useCallback(() => {
    window.requestAnimationFrame(() => summaryRef.current?.focus());
  }, []);

  const request = useCallback(
    async (accountId: string, username: string) => {
      const key = operationKeys.current.get(accountId) ?? newOperationKey();
      operationKeys.current.set(accountId, key);
      setBusyAccountId(accountId);
      setError(null);
      setNotice(null);
      try {
        const note = (notes[accountId] ?? "").trim();
        const result = await submitCredentialReset({
          targetAccountId: accountId,
          ...(note ? { note } : {}),
          operationKey: key,
        });
        operationKeys.current.delete(accountId);
        setNotes((current) => {
          const next = { ...current };
          delete next[accountId];
          return next;
        });
        setNotice(
          result.replayed
            ? `Permintaan reset untuk akun "${username}" sudah pernah dikirim dan tidak dibuat dua kali. Akun, username, dan scope tidak berubah.`
            : `Permintaan reset untuk akun "${username}" terkirim dan menunggu keputusan Admin Global. Ini bukan pembuatan akun baru; password lama tidak dapat ditampilkan lagi.`,
        );
        await load();
        router.refresh();
      } catch (err) {
        setError(extractMessage(err));
        focusSummary();
        // Muat ulang termasuk saat gagal: status sebenarnya mungkin sudah berubah.
        await load();
      } finally {
        setBusyAccountId(null);
      }
    },
    [focusSummary, load, notes, router],
  );

  const rows = useMemo(() => {
    const all = data?.rows ?? [];
    if (filter === "NEEDS_ACTION")
      return all.filter(
        (row) => !row.pending || row.pending.status === "REJECTED" || row.pending.status === "CANCELLED",
      );
    if (filter === "HAS_ACCOUNT") return all.filter((row) => row.history.length > 0);
    return all;
  }, [data, filter]);

  /** Permintaan yang paling relevan untuk ditampilkan pada satu baris akun. */
  const factOf = (row: CmsOwnResetTargetList["rows"][number]): CmsResetRequestFact | null =>
    row.pending ?? row.history[0] ?? null;

  if (loading)
    return (
      <div className="space-y-3" aria-busy="true" aria-live="polite">
        <div className={`${SURFACE} h-24 animate-pulse`} />
        <div className={`${SURFACE} h-56 animate-pulse`} />
        <span className="sr-only">Memuat akun Divisi dan status kredensialnya…</span>
      </div>
    );

  if (loadError || !data)
    return (
      <section className={`${SURFACE} px-6 py-12 text-center`}>
        <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-red-50 text-red-600">
          <AlertTriangle className="h-6 w-6" aria-hidden />
        </span>
        <h2 className="mt-4 text-sm font-semibold text-slate-900">
          Daftar akun untuk reset gagal dimuat
        </h2>
        <p className="mx-auto mt-1 max-w-md text-sm leading-relaxed text-slate-500">
          {loadError ?? "Respons tidak berisi data."} Daftar ini belum dapat dinyatakan kosong;
          muat ulang sebelum meminta reset.
        </p>
        <button
          type="button"
          className={`${BTN_CLEAN_PRIMARY} mt-5`}
          onClick={() => {
            setLoading(true);
            void load();
          }}
        >
          <RefreshCw className="h-4 w-4" aria-hidden />
          Coba lagi
        </button>
      </section>
    );

  const closed = data.scope.period.lifecycleStatus === "CLOSED";

  return (
    <div className="space-y-4">
      <div ref={summaryRef} tabIndex={-1} className="outline-none">
        {error ? (
          <div
            role="alert"
            className="mb-3 rounded-[10px] border border-red-200 bg-red-50 px-4 py-3 text-sm leading-relaxed text-red-800"
          >
            <p className="flex items-start gap-2">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
              <span>{error}</span>
            </p>
          </div>
        ) : null}
        {notice ? (
          <p
            role="status"
            className="mb-3 flex items-start gap-2 rounded-[10px] border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm leading-relaxed text-emerald-800"
          >
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
            <span>{notice}</span>
          </p>
        ) : null}
      </div>

      {/* Konteks dan batasan terlihat sebelum tombol apa pun. */}
      <section className={`${SURFACE} p-5`} aria-label="Konteks pemulihan kredensial">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              Pemulihan kredensial akun Sekretaris divisi
            </h2>
            <p className="mt-1 max-w-2xl text-xs leading-relaxed text-slate-500">
              Reset mengganti password akun yang SUDAH ada pada{" "}
              {data.scope.commissariat.name} periode {data.scope.period.label}. Akun tidak dibuat
              ulang: username, peran, dan scope tetap, begitu juga program dan berita yang sudah
              dibuat dengan akun itu. Password lama tidak dapat ditampilkan kembali — hanya reset
              yang dapat memulihkannya, dan password sementara baru wajib diganti pada login
              pertama.
            </p>
          </div>
          <span
            className={
              closed
                ? `${ADMIN_BADGE} border-amber-200 bg-amber-50 text-amber-800`
                : `${ADMIN_BADGE} border-emerald-200 bg-emerald-50 text-emerald-700`
            }
          >
            {closed ? "Periode ditutup" : "Periode terbuka"}
          </span>
        </div>

        {!data.canRequest && data.blockedReason ? (
          <p
            role="status"
            className="mt-3 flex items-start gap-2 rounded-[6px] border border-amber-200 bg-amber-50 px-3 py-2 text-xs leading-relaxed text-amber-800"
          >
            <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
            <span>{data.blockedReason}</span>
          </p>
        ) : null}

        {data.periodNotice ? (
          <p
            role="status"
            className="mt-3 flex items-start gap-2 rounded-[6px] border border-amber-200 bg-amber-50 px-3 py-2 text-xs leading-relaxed text-amber-800"
          >
            <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
            <span>{data.periodNotice}</span>
          </p>
        ) : null}

        <dl className="mt-4 grid gap-3 sm:grid-cols-4">
          {[
            { label: "Akun Divisi", value: String(data.rows.length) },
            { label: "Tanpa permintaan", value: String(data.summary.withoutPending) },
            { label: "Menunggu", value: String(data.summary.pending) },
            { label: "Disetujui", value: String(data.summary.approved) },
          ].map((item) => (
            <div key={item.label} className={`${SURFACE_MUTED} p-3`}>
              <dt className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                {item.label}
              </dt>
              <dd className="mt-1 text-lg font-bold text-slate-900">{item.value}</dd>
            </div>
          ))}
        </dl>
      </section>

      {/* Filter eksplisit supaya "filter habis" dapat dibedakan dari "kosong". */}
      <section className={`${SURFACE} p-3`}>
        <div className="flex flex-wrap items-end gap-3">
          <div className="min-w-[220px]">
            <label className={LABEL_CLEAN} htmlFor="reset-filter">
              Tampilkan
            </label>
            <select
              id="reset-filter"
              value={filter}
              onChange={(event) => setFilter(event.target.value as Filter)}
              className={`${FIELD_CLEAN} mt-1.5`}
            >
              <option value="ALL">Semua akun Divisi</option>
              <option value="NEEDS_ACTION">Perlu tindakan (belum diminta/ditolak)</option>
              <option value="HAS_ACCOUNT">Sudah pernah diminta reset</option>
            </select>
          </div>
          <p className="text-[11px] text-slate-400">
            {rows.length} dari {data.rows.length} akun ditampilkan.
          </p>
        </div>
      </section>

      {data.rows.length === 0 ? (
        <section className={`${SURFACE} px-6 py-14 text-center`}>
          <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-genbi-light text-genbi-blue">
            <KeyRound className="h-6 w-6" aria-hidden />
          </span>
          <h2 className="mt-4 text-sm font-semibold text-slate-900">
            Belum ada akun Sekretaris divisi pada periode ini
          </h2>
          <p className="mx-auto mt-1 max-w-md text-sm leading-relaxed text-slate-500">
            Reset hanya berlaku untuk akun yang sudah ada. Ajukan akun Sekretaris divisi pada panel
            pengajuan akun di atas lebih dulu; setelah disetujui, akun itu muncul di sini.
          </p>
        </section>
      ) : rows.length === 0 ? (
        <section className={`${SURFACE} px-6 py-12`} role="status">
          <div className="flex flex-col items-center text-center">
            <span className="flex h-11 w-11 items-center justify-center rounded-full bg-amber-50 text-amber-600">
              <KeyRound className="h-5 w-5" aria-hidden />
            </span>
            <p className="mt-3 text-sm font-semibold text-slate-900">Filter habis</p>
            <p className="mt-1 max-w-md text-sm leading-relaxed text-slate-500">
              Tidak ada akun yang cocok dengan filter aktif. Daftar keseluruhan tetap ada.
            </p>
            <button
              type="button"
              onClick={() => setFilter("ALL")}
              className={`${BTN_CLEAN_SMALL} mt-4`}
            >
              Tampilkan semua akun
            </button>
          </div>
        </section>
      ) : (
        <>
          {/* Desktop: satu baris per akun. */}
          <section className={`${SURFACE} hidden overflow-hidden md:block`}>
            <table className="w-full border-collapse text-left text-sm">
              <caption className="sr-only">
                Akun Sekretaris divisi pada {data.scope.commissariat.name} periode{" "}
                {data.scope.period.label} beserta status kredensial dan permintaan reset
              </caption>
              <thead className={TABLE_HEAD}>
                <tr>
                  <th scope="col" className="px-4 py-3 font-semibold">
                    Akun &amp; Divisi
                  </th>
                  <th scope="col" className="px-4 py-3 font-semibold">
                    Status kredensial
                  </th>
                  <th scope="col" className="px-4 py-3 font-semibold">
                    Permintaan reset
                  </th>
                  <th scope="col" className="px-4 py-3 font-semibold">
                    Catatan pengaju
                  </th>
                  <th scope="col" className="px-4 py-3 text-right font-semibold">
                    Tindakan
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-genbi-line">
                {rows.map((row) => {
                  const fact = factOf(row);
                  const pending = row.pending?.status === "PENDING";
                  const disabled = row.account.status === "DISABLED";
                  const noteId = `reset-note-${row.account.id}`;
                  return (
                    <tr key={row.account.id} className={`${TABLE_ROW} align-top`}>
                      <td className="px-4 py-3">
                        <span className="block font-medium text-slate-900">
                          {row.division?.name ?? "Tanpa Divisi"}
                        </span>
                        <span className="mt-0.5 block font-mono text-[11px] text-slate-500">
                          {row.account.username}
                        </span>
                        <span className="mt-0.5 block text-[11px] text-slate-400">
                          {accountStatusLabel(row.account.status)}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-600">
                        <span className="block">
                          {CREDENTIAL_TEXT[row.credentialStatus]}
                        </span>
                        {row.deliveryExpiresAt ? (
                          <span className="block text-slate-400">
                            Berlaku sampai {formatMoment(row.deliveryExpiresAt)}
                          </span>
                        ) : null}
                        {row.mustChangePassword ? (
                          <span className="mt-1 block text-amber-700">
                            Wajib ganti password saat login pertama
                          </span>
                        ) : null}
                      </td>
                      <td className="px-4 py-3">
                        {fact ? (
                          <ResetFactBadges fact={fact} />
                        ) : (
                          <span
                            className={`${ADMIN_BADGE} border-slate-200 bg-slate-50 text-slate-600`}
                          >
                            Belum pernah diminta
                          </span>
                        )}
                        {fact ? (
                          <span className="mt-1 block text-[11px] text-slate-400">
                            Diajukan {formatMoment(fact.submittedAt)}
                          </span>
                        ) : null}
                        {fact?.rejectionReason ? (
                          <p className="mt-1.5 max-w-sm text-xs leading-relaxed text-red-700">
                            Alasan penolakan: {fact.rejectionReason}
                          </p>
                        ) : null}
                        {fact?.cancellationReason ? (
                          <p className="mt-1.5 max-w-sm text-xs leading-relaxed text-slate-600">
                            Dibatalkan Admin: {fact.cancellationReason}
                          </p>
                        ) : null}
                        {fact?.status === "APPROVED" && fact.deliveryId && fact.disclosable ? (
                          <button
                            type="button"
                            className={`${BTN_CLEAN_PRIMARY} mt-2`}
                            onClick={() =>
                              setDisclosure({
                                deliveryId: fact.deliveryId as string,
                                username: row.account.username,
                              })
                            }
                          >
                            <KeyRound className="h-3.5 w-3.5" aria-hidden />
                            Serahkan kredensial baru
                          </button>
                        ) : null}
                      </td>
                      <td className="px-4 py-3">
                        <label className="sr-only" htmlFor={noteId}>
                          Catatan untuk permintaan reset akun {row.account.username}
                        </label>
                        <input
                          id={noteId}
                          type="text"
                          maxLength={500}
                          disabled={pending || disabled || busyAccountId !== null}
                          value={notes[row.account.id] ?? ""}
                          onChange={(event) =>
                            setNotes((current) => ({
                              ...current,
                              [row.account.id]: event.target.value,
                            }))
                          }
                          placeholder="Opsional, mis. kredensial hilang"
                          className={`${FIELD_CLEAN} max-w-xs text-xs`}
                        />
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex flex-wrap justify-end gap-2">
                          <button
                            type="button"
                            disabled={!data.canRequest || pending || disabled || busyAccountId !== null}
                            onClick={() => void request(row.account.id, row.account.username)}
                            className={BTN_CLEAN_SECONDARY}
                            title={
                              !data.canRequest
                                ? data.blockedReason ?? "Permintaan reset tidak tersedia."
                                : disabled
                                  ? "Akun sedang nonaktif. Reset tidak mengaktifkan akun; aktifkan lebih dulu lewat Admin."
                                  : pending
                                    ? "Sudah ada permintaan reset yang menunggu keputusan untuk akun ini."
                                    : "Minta reset kredensial untuk akun ini."
                            }
                          >
                            {busyAccountId === row.account.id ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
                            ) : (
                              <Undo2 className="h-3.5 w-3.5" aria-hidden />
                            )}
                            {pending
                              ? "Menunggu keputusan"
                              : row.history.length > 0
                                ? "Minta reset lagi"
                                : "Minta reset"}
                          </button>
                          {row.history.length > 1 ? (
                            <button
                              type="button"
                              className={BTN_CLEAN_SMALL}
                              aria-expanded={historyFor === row.account.id}
                              onClick={() =>
                                setHistoryFor((current) =>
                                  current === row.account.id ? null : row.account.id,
                                )
                              }
                            >
                              <History className="h-3.5 w-3.5" aria-hidden />
                              Riwayat ({row.history.length})
                            </button>
                          ) : null}
                        </div>
                        {historyFor === row.account.id ? (
                          <ul className="mt-2 space-y-1 text-[11px] text-slate-500">
                            {row.history.map((item) => (
                              <li key={item.requestId} className="flex flex-wrap gap-1.5">
                                <span>{STATUS_TEXT[item.status]}</span>
                                <span className="text-slate-400">
                                  {formatMoment(item.submittedAt)}
                                </span>
                                {item.reviewer ? (
                                  <span className="text-slate-400">
                                    oleh {item.reviewer.name}
                                  </span>
                                ) : null}
                              </li>
                            ))}
                          </ul>
                        ) : null}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </section>

          {/* Mobile: satu kolom, tombol tetap tombol (bukan hover). */}
          <ul className="space-y-3 md:hidden">
            {rows.map((row) => {
              const fact = factOf(row);
              const pending = row.pending?.status === "PENDING";
              const disabled = row.account.status === "DISABLED";
              const noteId = `reset-note-mobile-${row.account.id}`;
              return (
                <li key={row.account.id} className={`${SURFACE} p-4`}>
                  <p className="font-semibold text-slate-900">
                    {row.division?.name ?? "Tanpa Divisi"}
                  </p>
                  <p className="mt-0.5 font-mono text-[11px] text-slate-500">
                    {row.account.username} · {accountStatusLabel(row.account.status)}
                  </p>
                  <p className="mt-2 text-xs text-slate-600">
                    {CREDENTIAL_TEXT[row.credentialStatus]}
                  </p>
                  <div className="mt-2">
                    {fact ? (
                      <ResetFactBadges fact={fact} />
                    ) : (
                      <span
                        className={`${ADMIN_BADGE} border-slate-200 bg-slate-50 text-slate-600`}
                      >
                        Belum pernah diminta
                      </span>
                    )}
                  </div>
                  {fact?.rejectionReason ? (
                    <p className="mt-2 text-xs leading-relaxed text-red-700">
                      Alasan penolakan: {fact.rejectionReason}
                    </p>
                  ) : null}
                  {fact?.cancellationReason ? (
                    <p className="mt-2 text-xs leading-relaxed text-slate-600">
                      Dibatalkan Admin: {fact.cancellationReason}
                    </p>
                  ) : null}
                  <div className="mt-3">
                    <label className={LABEL_CLEAN} htmlFor={noteId}>
                      Catatan (opsional)
                    </label>
                    <input
                      id={noteId}
                      type="text"
                      maxLength={500}
                      disabled={pending || disabled || busyAccountId !== null}
                      value={notes[row.account.id] ?? ""}
                      onChange={(event) =>
                        setNotes((current) => ({
                          ...current,
                          [row.account.id]: event.target.value,
                        }))
                      }
                      placeholder="mis. kredensial hilang"
                      className={`${FIELD_CLEAN} mt-1`}
                    />
                  </div>
                  <div className="mt-3 flex flex-wrap gap-2">
                    {fact?.status === "APPROVED" && fact.deliveryId && fact.disclosable ? (
                      <button
                        type="button"
                        className={BTN_CLEAN_PRIMARY}
                        onClick={() =>
                          setDisclosure({
                            deliveryId: fact.deliveryId as string,
                            username: row.account.username,
                          })
                        }
                      >
                        <KeyRound className="h-4 w-4" aria-hidden />
                        Serahkan kredensial baru
                      </button>
                    ) : null}
                    <button
                      type="button"
                      disabled={!data.canRequest || pending || disabled || busyAccountId !== null}
                      onClick={() => void request(row.account.id, row.account.username)}
                      className={BTN_CLEAN_SECONDARY}
                    >
                      {busyAccountId === row.account.id ? (
                        <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
                      ) : (
                        <Undo2 className="h-4 w-4" aria-hidden />
                      )}
                      {pending
                        ? "Menunggu keputusan"
                        : row.history.length > 0
                          ? "Minta reset lagi"
                          : "Minta reset"}
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        </>
      )}

      {/*
       * Penyerahan memakai dialog T04 APA ADANYA: peringatan "hanya satu sesi",
       * salin username/password, unduh .md, dan selesai. Tidak ada endpoint
       * pembaca password baru, dan rahasia hanya hidup di memori komponen.
       */}
      {disclosure ? (
        <CredentialDisclosureDialog
          deliveryId={disclosure.deliveryId}
          username={disclosure.username}
          trustedLoginUrl={data.loginUrl}
          onClose={() => setDisclosure(null)}
          onFinished={() => {
            void load();
            router.refresh();
          }}
        />
      ) : null}
    </div>
  );
}
