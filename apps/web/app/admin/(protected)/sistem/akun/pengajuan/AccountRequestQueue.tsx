"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle, KeyRound, RefreshCw } from "lucide-react";
import {
  approveAccountRequest,
  listAccountRequestQueue,
  rejectAccountRequest,
  type CmsAccountRequestStatus,
  type CmsAccountRequestView,
  type CmsAccountRequestQueue,
} from "@/lib/services/cms-account.service";
import {
  ReviewWorkspace,
  type ReviewWorkspaceApproveCopy,
  type ReviewWorkspaceItem,
} from "../../../persetujuan/ReviewWorkspace";
import {
  ADMIN_BADGE,
  BTN_CLEAN_PRIMARY,
  BTN_CLEAN_SMALL,
  FIELD_CLEAN,
  LABEL_CLEAN,
  SURFACE,
  SURFACE_MUTED,
  TABLE_HEAD,
} from "../../../../ui";
import { CredentialDisclosureDialog } from "../CredentialDisclosureDialog";

/*
 * Antrean review pengajuan akun (T05 / #119) untuk Admin Global.
 *
 * Memakai permukaan review bersama (`ReviewWorkspace`) APA ADANYA: kontrak
 * `ReviewWorkspaceItem` tidak diubah, sehingga perilaku antrean (urut paling
 * lama, konfirmasi setujui, alasan tolak wajib, konflik 409, pemulihan setelah
 * jaringan putus) tetap satu implementasi dengan antrean konten lain.
 *
 * Yang KHUSUS di sini dan karena itu ditangani sendiri:
 *  - "menyetujui" TIDAK berarti "menerbitkan": label dan konfirmasi tidak
 *    memakai kata terbit, dan tidak ada bulk approve;
 *  - setelah persetujuan, Admin dapat langsung membuka kredensial sementara
 *    (Admin Global yang menyetujui adalah penerima yang sah menurut spec);
 *  - tiga fakta ditampilkan terpisah: keputusan, ketersediaan kredensial, dan
 *    kewajiban ganti password pertama.
 */

const STATUS_CLASS: Record<CmsAccountRequestStatus, string> = {
  PENDING: "border-amber-200 bg-amber-50 text-amber-800",
  APPROVED: "border-emerald-200 bg-emerald-50 text-emerald-700",
  REJECTED: "border-red-200 bg-red-50 text-red-700",
  CANCELLED: "border-slate-200 bg-slate-100 text-slate-600",
};

const STATUS_LABEL: Record<CmsAccountRequestStatus, string> = {
  PENDING: "Menunggu keputusan",
  APPROVED: "Disetujui",
  REJECTED: "Ditolak",
  CANCELLED: "Dibatalkan Admin",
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
  return "Antrean pengajuan akun tidak dapat dimuat.";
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

/** Umur ditampilkan apa adanya dari server supaya tidak berbeda antar-klien. */
const ageLabel = (hours: number): string => {
  if (hours < 1) return "kurang dari 1 jam";
  if (hours < 48) return `${hours} jam`;
  return `${Math.floor(hours / 24)} hari`;
};

/**
 * Salinan aksi KHUSUS antrean akun. Menyetujui di sini membuat akun operator
 * internal dan kredensial sementara — bukan menerbitkan konten publik. Kata
 * "terbitkan"/"tayang publik" sengaja tidak dipakai supaya Admin tidak salah
 * mengira sedang mempublikasikan sesuatu (defect B1).
 */
const ACCOUNT_APPROVE_COPY: ReviewWorkspaceApproveCopy = {
  actionLabel: "Setujui pengajuan akun",
  busyLabel: "Menyetujui...",
  confirm: (item) => (
    <>
      Setujui{" "}
      <span className="font-semibold text-slate-900">&ldquo;{item.title}&rdquo;</span>?
      Tindakan ini membuat <strong>satu akun operator internal</strong> beserta
      password sementara untuk scope yang diminta. Tidak ada konten yang
      diterbitkan dan tidak ada hal yang tayang ke publik.
    </>
  ),
  confirmLabel: "Ya, setujui pengajuan akun",
  success: (item) => `Pengajuan "${item.title}" disetujui dan akun operatornya dibuat.`,
};

export function AccountRequestQueue({
  initial,
  initialError,
}: {
  initial: CmsAccountRequestQueue | null;
  initialError: string | null;
}) {
  const router = useRouter();
  const [data, setData] = useState<CmsAccountRequestQueue | null>(initial);
  const [loadError, setLoadError] = useState<string | null>(initialError);
  const [loading, setLoading] = useState(false);
  const [status, setStatus] = useState<CmsAccountRequestStatus | "ALL">("PENDING");
  const [commissariatId, setCommissariatId] = useState("");
  const [periodId, setPeriodId] = useState("");
  const [disclosure, setDisclosure] = useState<{ deliveryId: string; username: string } | null>(
    null,
  );
  const [notice, setNotice] = useState<string | null>(null);

  /*
   * Pengambilan data dipakai dua jalur: efek saat filter berubah, dan tombol
   * "muat ulang"/setelah keputusan. Keduanya memanggil fungsi yang SAMA supaya
   * angka ringkasan dan isi antrean tidak dapat berbeda antar jalur.
   *
   * Ia TIDAK menyalakan `loading` sendiri: efek yang melakukannya sebelum
   * memanggil, agar aturan `react-hooks/set-state-in-effect` tetap terpenuhi.
   */
  const fetchQueue = useCallback(async () => {
    const fresh = await listAccountRequestQueue({
      status: status === "ALL" ? undefined : status,
      commissariatId: commissariatId || undefined,
      periodId: periodId || undefined,
    });
    setData(fresh);
  }, [status, commissariatId, periodId]);

  const reload = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      await fetchQueue();
    } catch (error) {
      // Gagal memuat BUKAN antrean kosong.
      setData(null);
      setLoadError(extractMessage(error));
    } finally {
      setLoading(false);
    }
  }, [fetchQueue]);

  /*
   * Muat ulang saat filter berubah.
   *
   * `setLoading(true)` sengaja berada DI DALAM IIFE async, bukan langsung di
   * badan efek: memanggil setState secara sinkron saat efek berjalan memicu
   * render berantai (dan ditolak `react-hooks/set-state-in-effect`). Pola ini
   * sama dengan halaman admin lain di repo ini.
   */
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      setLoading(true);
      setLoadError(null);
      try {
        const fresh = await listAccountRequestQueue({
          status: status === "ALL" ? undefined : status,
          commissariatId: commissariatId || undefined,
          periodId: periodId || undefined,
        });
        if (!cancelled) setData(fresh);
      } catch (error) {
        // Gagal memuat BUKAN antrean kosong.
        if (!cancelled) {
          setData(null);
          setLoadError(extractMessage(error));
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [status, commissariatId, periodId]);
  /** Opsi filter berasal dari data yang benar-benar ada, bukan daftar karangan. */
  const commissariatOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const item of data?.items ?? []) map.set(item.scope.commissariat.id, item.scope.commissariat.name);
    return [...map.entries()].map(([id, name]) => ({ id, name }));
  }, [data]);

  const periodOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const item of data?.items ?? [])
      map.set(item.scope.period.id, `${item.scope.period.label} · ${item.scope.commissariat.name}`);
    return [...map.entries()].map(([id, label]) => ({ id, label }));
  }, [data]);

  const items: ReviewWorkspaceItem[] = useMemo(
    () =>
      (data?.items ?? []).map((item) => ({
        id: item.requestId,
        title: `Akun Sekretaris Divisi ${item.scope.division.name}`,
        subtitle: `${item.scope.commissariat.name} · Periode ${item.scope.period.label}`,
        context: `Pengaju: ${item.requester?.name ?? "akun tidak ditemukan"} · umur ${ageLabel(item.ageHours)}`,
        submittedAt: item.submittedAt,
        statusLabel: STATUS_LABEL[item.status],
        statusClass: STATUS_CLASS[item.status],
      })),
    [data],
  );

  const byId = useMemo(() => {
    const map = new Map<string, CmsAccountRequestView>();
    for (const item of data?.items ?? []) map.set(item.requestId, item);
    return map;
  }, [data]);

  const runApprove = async (item: ReviewWorkspaceItem) => {
    setNotice(null);
    const result = await approveAccountRequest(item.id);
    if (result.replayed)
      setNotice(
        `Pengajuan "${item.title}" sudah diputuskan sebelumnya. Tidak ada akun atau kredensial kedua yang dibuat.`,
      );
    else
      setNotice(
        `Pengajuan "${item.title}" disetujui. Akun ${result.account?.username ?? ""} dibuat dengan password sementara yang wajib diganti saat login pertama.`,
      );
    await reload();
    router.refresh();
    // Admin yang menyetujui adalah penerima sah kredensial menurut spec §6,
    // sehingga ia dapat langsung membuka sesi penyerahan.
    if (!result.replayed && result.request.deliveryId && result.request.disclosable)
      setDisclosure({
        deliveryId: result.request.deliveryId,
        username: result.request.resultingAccount?.username ?? "akun divisi",
      });
  };

  const runReject = async (item: ReviewWorkspaceItem, reason: string) => {
    setNotice(null);
    await rejectAccountRequest(item.id, reason);
    setNotice(
      `Pengajuan "${item.title}" ditolak dengan alasan. Histori keputusan lama tetap tersimpan; pengaju harus mengajukan permintaan baru bila sudah diperbaiki.`,
    );
    await reload();
    router.refresh();
  };

  /*
   * Kegagalan aksi (termasuk 409 "sudah diputuskan") dibiarkan dilempar ke
   * `ReviewWorkspace`: permukaan itu sudah membedakan konflik reviewer,
   * kegagalan jaringan, dan galat lain, lalu menyegarkan antrean. Menangkapnya
   * di sini akan menggandakan penanganan yang sama dengan hasil berbeda.
   */

  return (
    <div className="space-y-4">
      {loadError ? (
        <div
          role="alert"
          className="flex flex-wrap items-start gap-2 rounded-[10px] border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          <span className="flex-1 leading-relaxed">
            {loadError} Antrean ini belum dapat dinyatakan kosong.
          </span>
          <button type="button" onClick={() => void reload()} className={BTN_CLEAN_SMALL}>
            {loading ? (
              <RefreshCw className="h-3.5 w-3.5 animate-spin" aria-hidden />
            ) : (
              <RefreshCw className="h-3.5 w-3.5" aria-hidden />
            )}
            Muat ulang
          </button>
        </div>
      ) : null}

      {notice ? (
        <p
          role="status"
          className="flex items-start gap-2 rounded-[10px] border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm leading-relaxed text-emerald-800"
        >
          <KeyRound className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          <span>{notice}</span>
        </p>
      ) : null}

      <ReviewWorkspace
        items={items}
        approveCopy={ACCOUNT_APPROVE_COPY}
        kindLabel="Status"
        searchPlaceholder="Cari Divisi, Komisariat, atau pengaju..."
        emptyTitle="Belum ada pengajuan akun"
        emptyBody="Sekretaris umum belum mengajukan akun Sekretaris divisi untuk filter ini. Pengajuan muncul di sini setelah dikirim."
        loading={loading && !data}
        error={loadError}
        onRetry={() => void reload()}
        onRefresh={() => {
          void reload();
          router.refresh();
        }}
        onResetFilters={() => {
          setStatus("PENDING");
          setCommissariatId("");
          setPeriodId("");
        }}
        filters={
          <>
            <div className="min-w-[150px]">
              <label className={LABEL_CLEAN} htmlFor="req-status">
                Status
              </label>
              <select
                id="req-status"
                value={status}
                onChange={(event) =>
                  setStatus(event.target.value as CmsAccountRequestStatus | "ALL")
                }
                className={`${FIELD_CLEAN} mt-1.5`}
              >
                <option value="ALL">Semua status</option>
                <option value="PENDING">Menunggu keputusan</option>
                <option value="APPROVED">Disetujui</option>
                <option value="REJECTED">Ditolak</option>
                <option value="CANCELLED">Dibatalkan Admin</option>
              </select>
            </div>
            <div className="min-w-[160px]">
              <label className={LABEL_CLEAN} htmlFor="req-kom">
                Komisariat
              </label>
              <select
                id="req-kom"
                value={commissariatId}
                onChange={(event) => setCommissariatId(event.target.value)}
                className={`${FIELD_CLEAN} mt-1.5`}
              >
                <option value="">Semua Komisariat</option>
                {commissariatOptions.map((option) => (
                  <option key={option.id} value={option.id}>
                    {option.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="min-w-[190px]">
              <label className={LABEL_CLEAN} htmlFor="req-periode">
                Periode
              </label>
              <select
                id="req-periode"
                value={periodId}
                onChange={(event) => setPeriodId(event.target.value)}
                className={`${FIELD_CLEAN} mt-1.5`}
              >
                <option value="">Semua Periode</option>
                {periodOptions.map((option) => (
                  <option key={option.id} value={option.id}>
                    {option.label}
                  </option>
                ))}
              </select>
            </div>
          </>
        }
        filtersActive={status !== "PENDING" || Boolean(commissariatId) || Boolean(periodId)}
        onApprove={runApprove}
        onReject={runReject}
        onConflict={() => {
          // ReviewWorkspace sudah menampilkan pesan konflik dan menyegarkan
          // antrean; di sini cukup memastikan angka ringkasan ikut mutakhir.
          void reload();
        }}
        renderDetail={(item) => {
          const request = byId.get(item.id);
          if (!request)
            return (
              <p className="text-sm text-slate-500">
                Rincian pengajuan ini tidak lagi termuat. Muat ulang antrean.
              </p>
            );
          return (
            <div className="space-y-4">
              <dl className="grid gap-3 sm:grid-cols-2">
                {[
                  { label: "Divisi (nama resmi)", value: request.scope.division.name },
                  { label: "Komisariat", value: request.scope.commissariat.name },
                  {
                    label: "Periode",
                    value: `${request.scope.period.label}${
                      request.scope.period.lifecycleStatus === "CLOSED"
                        ? " (ditutup)"
                        : ""
                    }`,
                  },
                  { label: "Pengaju", value: request.requester?.name ?? "akun tidak ditemukan" },
                  { label: "Diajukan", value: formatMoment(request.submittedAt) },
                  { label: "Umur pengajuan", value: ageLabel(request.ageHours) },
                  {
                    label: "Peran yang diminta",
                    value:
                      request.requestedRole === "SEKRETARIS_DIVISI"
                        ? "Sekretaris divisi"
                        : request.requestedRole,
                  },
                  { label: "Diputuskan", value: formatMoment(request.reviewedAt) },
                ].map((row) => (
                  <div key={row.label} className={`${SURFACE_MUTED} p-3`}>
                    <dt className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                      {row.label}
                    </dt>
                    <dd className="mt-1 text-sm text-slate-800">{row.value}</dd>
                  </div>
                ))}
              </dl>

              <div className={`${SURFACE_MUTED} p-3`}>
                <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  Fakta terpisah
                </p>
                <p className="mt-1.5 flex flex-wrap gap-1.5">
                  <span className={`${ADMIN_BADGE} ${STATUS_CLASS[request.status]}`}>
                    Keputusan: {STATUS_LABEL[request.status]}
                  </span>
                  <span className={`${ADMIN_BADGE} border-genbi-haze bg-genbi-light text-genbi-blue`}>
                    Kredensial:{" "}
                    {request.credentialStatus === "NONE"
                      ? "belum tersedia"
                      : request.credentialStatus}
                  </span>
                  <span
                    className={`${ADMIN_BADGE} ${
                      request.firstLogin?.mustChangePassword
                        ? "border-amber-200 bg-amber-50 text-amber-800"
                        : "border-emerald-200 bg-emerald-50 text-emerald-700"
                    }`}
                  >
                    {request.firstLogin
                      ? request.firstLogin.mustChangePassword
                        ? "Wajib ganti password"
                        : "Password permanen aktif"
                      : "Belum ada akun"}
                  </span>
                </p>
                <p className="mt-2 text-xs leading-relaxed text-slate-500">
                  Persetujuan tidak sama dengan kredensial tersedia, dan kredensial
                  tersedia tidak sama dengan password sudah diganti pemiliknya.
                </p>
              </div>

              {request.resultingAccount ? (
                <div className={`${SURFACE} overflow-hidden`}>
                  <table className="w-full text-left text-sm">
                    <thead className={TABLE_HEAD}>
                      <tr>
                        <th className="px-3 py-2 font-semibold">Akun hasil</th>
                        <th className="px-3 py-2 font-semibold">Status akun</th>
                        <th className="px-3 py-2 font-semibold">Kredensial berlaku sampai</th>
                      </tr>
                    </thead>
                    <tbody>
                      <tr>
                        <td className="px-3 py-2 font-medium text-slate-800">
                          {request.resultingAccount.username}
                        </td>
                        <td className="px-3 py-2 text-slate-600">
                          {request.resultingAccount.status === "ACTIVE" ? "Aktif" : "Nonaktif"}
                        </td>
                        <td className="px-3 py-2 text-slate-600">
                          {formatMoment(request.deliveryExpiresAt)}
                        </td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              ) : null}

              {request.rejectionReason ? (
                <p className="rounded-[6px] border border-red-200 bg-red-50 px-3 py-2 text-xs leading-relaxed text-red-700">
                  Alasan penolakan: {request.rejectionReason}
                </p>
              ) : null}
              {request.cancellationReason ? (
                <p className="rounded-[6px] border border-slate-200 bg-slate-50 px-3 py-2 text-xs leading-relaxed text-slate-600">
                  Dibatalkan saat penutupan periode: {request.cancellationReason}
                </p>
              ) : null}

              {request.status === "APPROVED" && request.deliveryId && request.disclosable ? (
                <button
                  type="button"
                  className={BTN_CLEAN_PRIMARY}
                  onClick={() =>
                    setDisclosure({
                      deliveryId: request.deliveryId as string,
                      username: request.resultingAccount?.username ?? "akun divisi",
                    })
                  }
                >
                  <KeyRound className="h-4 w-4" aria-hidden />
                  Tampilkan kredensial sementara
                </button>
              ) : null}
              {request.status === "APPROVED" && request.scope.period.lifecycleStatus === "CLOSED" ? (
                <p className="text-xs leading-relaxed text-slate-500">
                  Periode sudah ditutup. Penutupan tidak mencabut akun dan tidak
                  menghentikan penyerahan kredensial yang sudah dibuat; pemulihan
                  password akun aktif tetap dapat dilakukan lewat reset.
                </p>
              ) : null}
            </div>
          );
        }}
      />

      {disclosure ? (
        <CredentialDisclosureDialog
          deliveryId={disclosure.deliveryId}
          username={disclosure.username}
          trustedLoginUrl={null}
          onClose={() => setDisclosure(null)}
          onFinished={() => {
            void reload();
            router.refresh();
          }}
        />
      ) : null}
    </div>
  );
}
