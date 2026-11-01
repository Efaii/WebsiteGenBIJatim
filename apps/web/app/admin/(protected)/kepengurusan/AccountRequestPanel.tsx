"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  CheckCircle2,
  KeyRound,
  Loader2,
  RefreshCw,
  Send,
  ShieldAlert,
} from "lucide-react";
import {
  listOwnAccountRequests,
  newOperationKey,
  submitDivisionAccountRequest,
  type CmsAccountRequestFact,
  type CmsAccountRequestStatus,
  type CmsOwnAccountRequestList,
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
import { notifyDivisionReadinessChanged } from "./division-readiness-signal";

/*
 * Panel pengajuan akun Sekretaris divisi (tiket #119 / T05).
 *
 * Dipakai Sekretaris umum pada halaman Divisi Kepengurusan (dibuat T03) dan
 * TIDAK merestrukturisasi pengelolaan Divisi: komponen ini berdiri sendiri dan
 * hanya membaca `divisionsWithoutAccount` dari server sebagai fakta pendamping.
 *
 * Fakta yang ditampilkan terpisah dan tidak pernah disimpulkan satu dari yang
 * lain, sesuai spec §4/#19:
 *   1. keputusan pengajuan   -> "Menunggu keputusan" / "Disetujui" / "Ditolak";
 *   2. ketersediaan kredensial -> "Kredensial siap diserahkan" / "sudah ditutup";
 *   3. kewajiban ganti password pertama -> "wajib ganti password saat login".
 * Akun yang disetujui belum tentu kredensialnya sudah diserahkan, dan kredensial
 * yang sudah ditutup belum tentu pemiliknya sudah login.
 *
 * Enam Divisi menghasilkan enam baris independen: satu pengajuan per Divisi,
 * bukan satu formulir yang menimpa Divisi sebelumnya.
 */

const STATUS_BADGE: Record<CmsAccountRequestStatus, string> = {
  PENDING: `${ADMIN_BADGE} border-amber-200 bg-amber-50 text-amber-800`,
  APPROVED: `${ADMIN_BADGE} border-emerald-200 bg-emerald-50 text-emerald-700`,
  REJECTED: `${ADMIN_BADGE} border-red-200 bg-red-50 text-red-700`,
  CANCELLED: `${ADMIN_BADGE} border-slate-200 bg-slate-100 text-slate-600`,
};

const STATUS_TEXT: Record<CmsAccountRequestStatus, string> = {
  PENDING: "Menunggu keputusan Admin",
  APPROVED: "Disetujui · akun dibuat",
  REJECTED: "Ditolak · ajukan ulang setelah diperbaiki",
  CANCELLED: "Dibatalkan saat penutupan periode",
};

const CREDENTIAL_TEXT: Record<string, string> = {
  NONE: "Kredensial belum tersedia",
  AVAILABLE: "Kredensial siap diserahkan",
  DISCLOSING: "Sesi penyerahan sedang terbuka",
  COMPLETED: "Kredensial sudah ditutup",
  EXPIRED: "Kredensial kedaluwarsa · ajukan reset",
  REVOKED: "Kredensial dibatalkan · ajukan reset",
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
  return "Pengajuan akun gagal diproses. Periksa koneksi ke API lalu coba lagi.";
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

/** Dua fakta yang berdampingan dengan keputusan, tidak pernah digabung. */
function FactBadges({ fact }: { fact: CmsAccountRequestFact }) {
  return (
    <span className="flex flex-wrap gap-1.5">
      <span className={STATUS_BADGE[fact.status]}>{STATUS_TEXT[fact.status]}</span>
      {fact.status === "APPROVED" && fact.resultingAccount ? (
        <span className={`${ADMIN_BADGE} border-genbi-haze bg-genbi-light text-genbi-blue`}>
          {CREDENTIAL_TEXT[fact.credentialStatus] ?? fact.credentialStatus}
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
      {fact.resultingAccount?.status === "DISABLED" ? (
        <span className={`${ADMIN_BADGE} border-slate-200 bg-slate-100 text-slate-600`}>
          Akun sedang nonaktif
        </span>
      ) : null}
    </span>
  );
}

export function AccountRequestPanel() {
  const router = useRouter();
  const [data, setData] = useState<CmsOwnAccountRequestList | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyDivisionId, setBusyDivisionId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [disclosure, setDisclosure] = useState<{ deliveryId: string; username: string } | null>(
    null,
  );
  /**
   * Satu kunci operasi per Divisi, dibuat saat pengguna pertama menekan tombol
   * dan dipertahankan sampai berhasil. Percobaan ulang setelah koneksi ambigu
   * karena itu mengembalikan pengajuan yang sama, bukan pengajuan kedua.
   */
  const operationKeys = useRef<Map<string, string>>(new Map());
  const summaryRef = useRef<HTMLDivElement | null>(null);
  const [filter, setFilter] = useState<"ALL" | "NEEDS_ACTION" | "APPROVED">("ALL");

  const load = useCallback(async () => {
    setLoadError(null);
    try {
      setData(await listOwnAccountRequests());
    } catch (err) {
      // Gagal memuat bukan "belum ada pengajuan": daftar dibuang agar tidak ada
      // status lama yang terbaca seolah masih benar.
      setData(null);
      setLoadError(extractMessage(err));
    } finally {
      setLoading(false);
    }
  }, []);

  /*
   * Muat awal daftar pengajuan.
   *
   * `setLoading(true)` berada di dalam IIFE async, bukan langsung di badan efek:
   * memanggil setState secara sinkron saat efek berjalan memicu render berantai
   * dan ditolak `react-hooks/set-state-in-effect`. Pola ini sama dengan halaman
   * admin lain di repo ini, dan penanda `cancelled` mencegah hasil permintaan
   * yang sudah usang menimpa keadaan terbaru.
   */
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      setLoading(true);
      setLoadError(null);
      try {
        const fresh = await listOwnAccountRequests();
        if (!cancelled) setData(fresh);
      } catch (err) {
        // Gagal memuat bukan "belum ada pengajuan": daftar dibuang agar tidak ada
        // status lama yang terbaca seolah masih benar.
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
    async (divisionId: string, divisionName: string) => {
      const key = operationKeys.current.get(divisionId) ?? newOperationKey();
      operationKeys.current.set(divisionId, key);
      setBusyDivisionId(divisionId);
      setError(null);
      setNotice(null);
      try {
        const result = await submitDivisionAccountRequest({ divisionId, operationKey: key });
        operationKeys.current.delete(divisionId);
        setNotice(
          result.replayed
            ? `Pengajuan untuk Divisi "${divisionName}" sudah pernah dikirim dan tidak dibuat dua kali.`
            : `Pengajuan akun untuk Divisi "${divisionName}" terkirim dan menunggu keputusan Admin Global.`,
        );
        await load();
        // Kartu kesiapan Divisi di halaman yang sama membaca angkanya dari
        // server; beri tahu supaya tidak menampilkan "0 pengajuan" yang basi.
        notifyDivisionReadinessChanged();
        router.refresh();
      } catch (err) {
        setError(extractMessage(err));
        focusSummary();
        // Muat ulang termasuk saat gagal: status sebenarnya mungkin sudah berubah.
        await load();
      } finally {
        setBusyDivisionId(null);
      }
    },
    [focusSummary, load, router],
  );

  const rows = useMemo(() => {
    const all = data?.rows ?? [];
    if (filter === "NEEDS_ACTION")
      return all.filter(
        (row) =>
          !row.request ||
          row.request.status === "REJECTED" ||
          row.request.status === "CANCELLED",
      );
    if (filter === "APPROVED")
      return all.filter((row) => row.history.some((item) => item.status === "APPROVED"));
    return all;
  }, [data, filter]);

  if (loading)
    return (
      <div className="space-y-3" aria-busy="true" aria-live="polite">
        <div className={`${SURFACE} h-24 animate-pulse`} />
        <div className={`${SURFACE} h-56 animate-pulse`} />
        <span className="sr-only">Memuat status pengajuan akun…</span>
      </div>
    );

  if (loadError || !data)
    return (
      <section className={`${SURFACE} px-6 py-12 text-center`}>
        <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-red-50 text-red-600">
          <AlertTriangle className="h-6 w-6" aria-hidden />
        </span>
        <h2 className="mt-4 text-sm font-semibold text-slate-900">
          Status pengajuan akun gagal dimuat
        </h2>
        <p className="mx-auto mt-1 max-w-md text-sm leading-relaxed text-slate-500">
          {loadError ?? "Respons tidak berisi data."} Daftar ini belum dapat
          dinyatakan kosong; muat ulang sebelum mengajukan akun.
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

      {/* Konteks dan larangan selalu terlihat sebelum tombol apa pun. */}
      <section className={`${SURFACE} p-5`} aria-label="Konteks pengajuan akun">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              Pengajuan akun Sekretaris divisi
            </h2>
            <p className="mt-1 max-w-2xl text-xs leading-relaxed text-slate-500">
              Satu akun per Divisi pada {data.scope.commissariat.name} periode{" "}
              {data.scope.period.label}. Pengajuan hanya untuk Divisi yang sudah
              ada pada Komisariat–Periode penugasan ini, dan tidak dapat meminta
              peran Admin Global, Komisariat lain, atau akun untuk diri sendiri.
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
        <dl className="mt-4 grid gap-3 sm:grid-cols-4">
          {[
            { label: "Divisi", value: String(data.summary.total) },
            { label: "Belum diajukan", value: String(data.summary.withoutRequest) },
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
          <div className="min-w-[200px]">
            <label className={LABEL_CLEAN} htmlFor="request-filter">
              Tampilkan
            </label>
            <select
              id="request-filter"
              value={filter}
              onChange={(event) =>
                setFilter(event.target.value as "ALL" | "NEEDS_ACTION" | "APPROVED")
              }
              className={`${FIELD_CLEAN} mt-1.5`}
            >
              <option value="ALL">Semua Divisi</option>
              <option value="NEEDS_ACTION">Perlu tindakan (belum diajukan/ditolak)</option>
              <option value="APPROVED">Sudah punya akun disetujui</option>
            </select>
          </div>
          <p className="text-[11px] text-slate-400">
            {rows.length} dari {data.rows.length} Divisi ditampilkan.
          </p>
        </div>
      </section>

      {data.rows.length === 0 ? (
        <section className={`${SURFACE} px-6 py-14 text-center`}>
          <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-genbi-light text-genbi-blue">
            <KeyRound className="h-6 w-6" aria-hidden />
          </span>
          <h2 className="mt-4 text-sm font-semibold text-slate-900">
            Belum ada Divisi pada periode ini
          </h2>
          <p className="mx-auto mt-1 max-w-md text-sm leading-relaxed text-slate-500">
            Akun Sekretaris divisi hanya dapat diajukan untuk Divisi yang sudah
            ada. Siapkan Divisi lebih dulu pada panel pengelolaan Divisi di atas.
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
              Tidak ada Divisi yang cocok dengan filter aktif. Daftar keseluruhan
              tetap ada.
            </p>
            <button
              type="button"
              onClick={() => setFilter("ALL")}
              className={`${BTN_CLEAN_SMALL} mt-4`}
            >
              Tampilkan semua Divisi
            </button>
          </div>
        </section>
      ) : (
        <>
          {/* Desktop: tabel per Divisi. Enam Divisi = enam baris independen. */}
          <section className={`${SURFACE} hidden overflow-hidden md:block`}>
            <table className="w-full border-collapse text-left text-sm">
              <caption className="sr-only">
                Status pengajuan akun per Divisi pada {data.scope.commissariat.name} periode{" "}
                {data.scope.period.label}
              </caption>
              <thead className={TABLE_HEAD}>
                <tr>
                  <th scope="col" className="px-4 py-3 font-semibold">Divisi</th>
                  <th scope="col" className="px-4 py-3 font-semibold">Status pengajuan</th>
                  <th scope="col" className="px-4 py-3 font-semibold">Kredensial &amp; login</th>
                  <th scope="col" className="px-4 py-3 text-right font-semibold">Tindakan</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-genbi-line">
                {rows.map((row) => {
                  const fact = row.request ?? row.history[0] ?? null;
                  const pending = row.request?.status === "PENDING";
                  return (
                    <tr key={row.division.id} className={`${TABLE_ROW} align-top`}>
                      <td className="px-4 py-3">
                        <span className="font-medium text-slate-900">{row.division.name}</span>
                        {fact ? (
                          <span className="mt-0.5 block text-[11px] text-slate-400">
                            Diajukan {formatMoment(fact.submittedAt)}
                          </span>
                        ) : (
                          <span className="mt-0.5 block text-[11px] text-slate-400">
                            Belum pernah diajukan
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        {fact ? (
                          <FactBadges fact={fact} />
                        ) : (
                          <span className={`${ADMIN_BADGE} border-slate-200 bg-slate-50 text-slate-600`}>
                            Belum diajukan
                          </span>
                        )}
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
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-600">
                        {fact?.resultingAccount ? (
                          <>
                            <span className="block font-medium text-slate-800">
                              {fact.resultingAccount.username}
                            </span>
                            <span className="block text-slate-500">
                              {CREDENTIAL_TEXT[fact.credentialStatus] ?? fact.credentialStatus}
                            </span>
                            {fact.deliveryExpiresAt ? (
                              <span className="block text-slate-400">
                                Berlaku sampai {formatMoment(fact.deliveryExpiresAt)}
                              </span>
                            ) : null}
                          </>
                        ) : (
                          <span className="text-slate-400">Belum ada akun</span>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex flex-wrap justify-end gap-2">
                          {fact?.status === "APPROVED" && fact.deliveryId && fact.disclosable ? (
                            <button
                              type="button"
                              className={BTN_CLEAN_PRIMARY}
                              onClick={() =>
                                setDisclosure({
                                  deliveryId: fact.deliveryId as string,
                                  username: fact.resultingAccount?.username ?? "akun divisi",
                                })
                              }
                            >
                              <KeyRound className="h-3.5 w-3.5" aria-hidden />
                              Serahkan kredensial
                            </button>
                          ) : null}
                          <button
                            type="button"
                            disabled={!data.canRequest || pending || busyDivisionId !== null}
                            onClick={() => void request(row.division.id, row.division.name)}
                            className={BTN_CLEAN_SECONDARY}
                            title={
                              !data.canRequest
                                ? data.blockedReason ?? "Pengajuan tidak tersedia."
                                : pending
                                  ? "Sudah ada pengajuan yang menunggu keputusan untuk Divisi ini."
                                  : "Ajukan akun Sekretaris divisi untuk Divisi ini."
                            }
                          >
                            {busyDivisionId === row.division.id ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
                            ) : (
                              <Send className="h-3.5 w-3.5" aria-hidden />
                            )}
                            {pending
                              ? "Menunggu keputusan"
                              : row.history.length > 0
                                ? "Ajukan ulang"
                                : "Ajukan akun"}
                          </button>
                        </div>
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
              const fact = row.request ?? row.history[0] ?? null;
              const pending = row.request?.status === "PENDING";
              return (
                <li key={row.division.id} className={`${SURFACE} p-4`}>
                  <p className="font-semibold text-slate-900">{row.division.name}</p>
                  <p className="mt-0.5 text-[11px] text-slate-400">
                    {fact ? `Diajukan ${formatMoment(fact.submittedAt)}` : "Belum pernah diajukan"}
                  </p>
                  <div className="mt-2">
                    {fact ? (
                      <FactBadges fact={fact} />
                    ) : (
                      <span className={`${ADMIN_BADGE} border-slate-200 bg-slate-50 text-slate-600`}>
                        Belum diajukan
                      </span>
                    )}
                  </div>
                  {fact?.rejectionReason ? (
                    <p className="mt-2 text-xs leading-relaxed text-red-700">
                      Alasan penolakan: {fact.rejectionReason}
                    </p>
                  ) : null}
                  {fact?.resultingAccount ? (
                    <p className="mt-2 text-xs text-slate-600">
                      Akun: <span className="font-medium text-slate-800">{fact.resultingAccount.username}</span>
                      {" · "}
                      {CREDENTIAL_TEXT[fact.credentialStatus] ?? fact.credentialStatus}
                    </p>
                  ) : null}
                  <div className="mt-3 flex flex-wrap gap-2">
                    {fact?.status === "APPROVED" && fact.deliveryId && fact.disclosable ? (
                      <button
                        type="button"
                        className={BTN_CLEAN_PRIMARY}
                        onClick={() =>
                          setDisclosure({
                            deliveryId: fact.deliveryId as string,
                            username: fact.resultingAccount?.username ?? "akun divisi",
                          })
                        }
                      >
                        <KeyRound className="h-4 w-4" aria-hidden />
                        Serahkan kredensial
                      </button>
                    ) : null}
                    <button
                      type="button"
                      disabled={!data.canRequest || pending || busyDivisionId !== null}
                      onClick={() => void request(row.division.id, row.division.name)}
                      className={BTN_CLEAN_SECONDARY}
                    >
                      {busyDivisionId === row.division.id ? (
                        <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
                      ) : (
                        <Send className="h-4 w-4" aria-hidden />
                      )}
                      {pending ? "Menunggu keputusan" : row.history.length > 0 ? "Ajukan ulang" : "Ajukan akun"}
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        </>
      )}

      {/*
       * Penyerahan memakai dialog T04 apa adanya: peringatan "hanya satu sesi",
       * salin username/password, unduh .md, dan selesai. Tidak ada endpoint
       * pembaca password baru, dan rahasia tetap hanya di memori komponen.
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
