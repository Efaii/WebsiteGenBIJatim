"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle, KeyRound, RefreshCw, ShieldAlert } from "lucide-react";
import {
  approveCredentialReset,
  listCredentialResetQueue,
  rejectCredentialReset,
  type CmsAccountRequestStatus,
  type CmsResetRequestQueue,
  type CmsResetRequestView,
} from "@/lib/services/cms-account.service";
import {
  ReviewWorkspace,
  type ReviewWorkspaceApproveCopy,
  type ReviewWorkspaceItem,
} from "../../../persetujuan/ReviewWorkspace";
import {
  ADMIN_BADGE,
  BTN_CLEAN_SMALL,
  FIELD_CLEAN,
  LABEL_CLEAN,
  SURFACE,
  SURFACE_MUTED,
  TABLE_HEAD,
} from "../../../../ui";

/*
 * Antrean review permintaan RESET kredensial (T06 / #120) untuk Admin Global.
 *
 * Memakai permukaan review bersama (`ReviewWorkspace`) APA ADANYA — kontrak
 * `ReviewWorkspaceItem` tidak diubah — sehingga perilaku antrean (urut paling
 * lama, konfirmasi sebelum keputusan, alasan tolak wajib, konflik 409,
 * pemulihan setelah jaringan putus, state muat/gagal/kosong/filter habis) tetap
 * satu implementasi dengan antrean konten lain. Tidak ada bulk approve.
 *
 * Yang KHUSUS di sini:
 *  - "menyetujui" BUKAN "menerbitkan konten" dan BUKAN "membuat akun": ia
 *    menerbitkan kredensial sementara BARU untuk akun yang sudah ada, dan
 *    peringatannya menyatakan bahwa password lama langsung tidak berlaku;
 *  - permintaan pada periode tertutup tidak dapat disetujui di sini (server
 *    menolak 403 dengan pesan yang menyebut jalur administratif); penolakan dan
 *    pembatalan lewat inventaris penutupan tetap tersedia;
 *  - tiga fakta tetap terpisah: keputusan, ketersediaan kredensial, dan
 *    kewajiban ganti password pada login pertama.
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

const CREDENTIAL_LABEL: Record<string, string> = {
  NONE: "belum tersedia",
  AVAILABLE: "siap diserahkan",
  DISCLOSING: "sesi penyerahan terbuka",
  COMPLETED: "sudah ditutup",
  EXPIRED: "kedaluwarsa",
  REVOKED: "dibatalkan",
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
  return "Antrean permintaan reset tidak dapat dimuat.";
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
 * Salinan aksi KHUSUS antrean reset kredensial. Menyetujui di sini mengganti
 * password akun operator yang SUDAH ada — tidak menerbitkan konten dan tidak
 * membuat akun. Kata "terbitkan"/"tayang publik" sengaja tidak dipakai
 * (defect B1).
 */
const RESET_APPROVE_COPY: ReviewWorkspaceApproveCopy = {
  actionLabel: "Setujui reset kredensial",
  busyLabel: "Menyetujui...",
  confirm: (item) => (
    <>
      Setujui{" "}
      <span className="font-semibold text-slate-900">&ldquo;{item.title}&rdquo;</span>?
      Tindakan ini <strong>mengganti password akun yang sudah ada</strong>:
      password lama langsung tidak berlaku dan sesi lama dicabut. Tidak ada akun
      baru dan tidak ada konten yang diterbitkan.
    </>
  ),
  confirmLabel: "Ya, setujui reset kredensial",
  success: (item) => `Permintaan "${item.title}" disetujui; kredensial sementara baru sudah dibuat.`,
};

export function CredentialResetQueue({
  initial,
  initialError,
}: {
  initial: CmsResetRequestQueue | null;
  initialError: string | null;
}) {
  const router = useRouter();
  const [data, setData] = useState<CmsResetRequestQueue | null>(initial);
  const [loadError, setLoadError] = useState<string | null>(initialError);
  const [loading, setLoading] = useState(false);
  const [status, setStatus] = useState<CmsAccountRequestStatus | "ALL">("PENDING");
  const [commissariatId, setCommissariatId] = useState("");
  const [periodId, setPeriodId] = useState("");
  const [notice, setNotice] = useState<string | null>(null);

  /*
   * Pengambilan data dipakai dua jalur: efek saat filter berubah, dan tombol
   * "muat ulang"/setelah keputusan. Keduanya memanggil fungsi yang SAMA supaya
   * angka ringkasan dan isi antrean tidak dapat berbeda.
   *
   * Ia TIDAK menyalakan `loading` sendiri: efek yang melakukannya sebelum
   * memanggil. Seluruh setState berada di dalam IIFE async dengan penanda
   * `cancelled`, karena memanggilnya secara sinkron di badan efek ditolak
   * `react-hooks/set-state-in-effect` dan hasil filter lama dapat menimpa
   * filter yang sedang aktif.
   */
  const fetchQueue = useCallback(async () => {
    const fresh = await listCredentialResetQueue({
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

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      setLoading(true);
      setLoadError(null);
      try {
        const fresh = await listCredentialResetQueue({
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
    for (const item of data?.items ?? [])
      map.set(item.scope.commissariat.id, item.scope.commissariat.name);
    return [...map.entries()].map(([id, name]) => ({ id, name }));
  }, [data]);

  const periodOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const item of data?.items ?? [])
      map.set(item.scope.period.id, `${item.scope.period.label} · ${item.scope.commissariat.name}`);
    return [...map.entries()].map(([id, label]) => ({ id, label }));
  }, [data]);

  const byId = useMemo(() => {
    const map = new Map<string, CmsResetRequestView>();
    for (const item of data?.items ?? []) map.set(item.requestId, item);
    return map;
  }, [data]);

  const items: ReviewWorkspaceItem[] = useMemo(
    () =>
      (data?.items ?? []).map((item) => ({
        id: item.requestId,
        title: `Reset kredensial ${item.targetAccount?.username ?? item.targetDivision?.name ?? "akun Divisi"}`,
        subtitle: `${item.scope.commissariat.name} · Periode ${item.scope.period.label} · ${
          item.targetDivision?.name ?? item.scope.division.name
        }`,
        context: `Diminta: ${item.requester?.name ?? "akun tidak ditemukan"} · umur ${ageLabel(item.ageHours)}`,
        submittedAt: item.submittedAt,
        statusLabel: STATUS_LABEL[item.status],
        statusClass: STATUS_CLASS[item.status],
      })),
    [data],
  );

  const runApprove = async (item: ReviewWorkspaceItem) => {
    setNotice(null);
    const result = await approveCredentialReset(item.id);
    if (result.replayed)
      setNotice(
        `Permintaan "${item.title}" sudah diputuskan sebelumnya. Tidak ada kredensial kedua yang diterbitkan.`,
      );
    else
      setNotice(
        `Permintaan "${item.title}" disetujui. Password lama akun ${
          result.reset?.username ?? ""
        } tidak berlaku lagi; kredensial sementara baru hanya dapat dibuka pengaju satu sesi, dan wajib diganti pada login pertama. ${
          result.reset ? `${result.reset.revokedSessions} sesi lama dicabut.` : ""
        }`,
      );
    await reload();
    router.refresh();
  };

  const runReject = async (item: ReviewWorkspaceItem, reason: string) => {
    setNotice(null);
    await rejectCredentialReset(item.id, reason);
    setNotice(
      `Permintaan "${item.title}" ditolak dengan alasan. Histori keputusan lama tetap tersimpan; pengaju harus mengajukan permintaan baru bila sudah diperbaiki. Kredensial akun tidak diubah oleh penolakan.`,
    );
    await reload();
    router.refresh();
  };

  /*
   * Kegagalan aksi (termasuk 409 "sudah diputuskan" dan 403 periode tertutup)
   * dibiarkan dilempar ke `ReviewWorkspace`: permukaan itu sudah membedakan
   * konflik reviewer, kegagalan jaringan, dan galat lain, lalu menyegarkan
   * antrean. Menangkapnya di sini akan menggandakan penanganan yang sama.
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
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} aria-hidden />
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
        approveCopy={RESET_APPROVE_COPY}
        kindLabel="Status"
        searchPlaceholder="Cari akun, Divisi, Komisariat, atau pengaju..."
        emptyTitle="Belum ada permintaan reset"
        emptyBody="Sekretaris umum belum meminta reset kredensial untuk filter ini. Permintaan muncul di sini setelah dikirim."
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
              <label className={LABEL_CLEAN} htmlFor="reset-status">
                Status
              </label>
              <select
                id="reset-status"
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
              <label className={LABEL_CLEAN} htmlFor="reset-kom">
                Komisariat
              </label>
              <select
                id="reset-kom"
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
              <label className={LABEL_CLEAN} htmlFor="reset-periode">
                Periode
              </label>
              <select
                id="reset-periode"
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
          void reload();
        }}
        renderDetail={(item) => {
          const request = byId.get(item.id);
          if (!request)
            return (
              <p className="text-sm text-slate-500">
                Rincian permintaan ini tidak lagi termuat. Muat ulang antrean.
              </p>
            );
          const disabled = request.targetAccount?.status === "DISABLED";
          const closed = request.scope.period.lifecycleStatus === "CLOSED";
          const blocked =
            request.status === "PENDING" && (disabled || closed);
          return (
            <div className="space-y-4">
              <dl className="grid gap-3 sm:grid-cols-2">
                {[
                  {
                    label: "Akun target (username)",
                    value: request.targetAccount?.username ?? "akun tidak ditemukan",
                  },
                  {
                    label: "Divisi akun target",
                    value:
                      request.targetDivision?.name ?? request.scope.division.name,
                  },
                  { label: "Komisariat", value: request.scope.commissariat.name },
                  {
                    label: "Periode",
                    value: `${request.scope.period.label}${closed ? " (ditutup)" : ""}`,
                  },
                  {
                    label: "Status akun target",
                    value: disabled ? "Nonaktif" : "Aktif",
                  },
                  {
                    label: "Pengaju",
                    value: request.requester?.name ?? "akun tidak ditemukan",
                  },
                  { label: "Diajukan", value: formatMoment(request.submittedAt) },
                  { label: "Umur permintaan", value: ageLabel(request.ageHours) },
                  { label: "Diputuskan", value: formatMoment(request.reviewedAt) },
                  {
                    label: "Reviewer",
                    value: request.reviewer?.name ?? "belum diputuskan",
                  },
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
                  Catatan pengaju
                </p>
                <p className="mt-1.5 text-sm leading-relaxed text-slate-700">
                  {request.requestNote ?? "Pengaju tidak menuliskan catatan."}
                </p>
              </div>

              {/*
               * Peringatan eksplisit sebelum Admin menekan setujui: inilah satu-
               * satunya tempat efek destruktif reset dijelaskan ke reviewer.
               */}
              <p className="flex items-start gap-2 rounded-[6px] border border-amber-200 bg-amber-50 px-3 py-2.5 text-xs leading-relaxed text-amber-900">
                <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
                <span>
                  Menyetujui permintaan ini <strong>mengganti password akun yang sudah ada</strong>:
                  password lama langsung tidak berlaku, seluruh sesi login lama dicabut, dan
                  material kredensial sementara yang belum ditampilkan dihapus. Akun, username,
                  peran, dan scope <strong>tidak</strong> berubah dan tidak ada akun baru yang
                  dibuat. Password sementara baru hanya dapat dibuka pengaju satu sesi lalu wajib
                  diganti pada login pertama. Password lama tidak dapat ditampilkan kembali.
                </span>
              </p>

              <div className={`${SURFACE_MUTED} p-3`}>
                <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  Fakta terpisah
                </p>
                <p className="mt-1.5 flex flex-wrap gap-1.5">
                  <span className={`${ADMIN_BADGE} ${STATUS_CLASS[request.status]}`}>
                    Keputusan: {STATUS_LABEL[request.status]}
                  </span>
                  <span className={`${ADMIN_BADGE} border-genbi-haze bg-genbi-light text-genbi-blue`}>
                    Kredensial: {CREDENTIAL_LABEL[request.credentialStatus] ?? request.credentialStatus}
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
                      : "Akun target tidak ditemukan"}
                  </span>
                </p>
                <p className="mt-2 text-xs leading-relaxed text-slate-500">
                  Persetujuan tidak sama dengan kredensial tersedia, dan kredensial tersedia tidak
                  sama dengan password sudah diganti pemiliknya.
                </p>
              </div>

              {blocked ? (
                <p
                  role="status"
                  className="flex items-start gap-2 rounded-[6px] border border-amber-200 bg-amber-50 px-3 py-2 text-xs leading-relaxed text-amber-800"
                >
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
                  <span>
                    {disabled
                      ? "Akun target sedang nonaktif. Reset tidak mengaktifkan akun kembali — aktifkan akun lebih dulu lewat halaman Akun Operator, lalu mintakan reset baru."
                      : "Periode akun target sudah ditutup. Persetujuan reset tidak dijalankan pada periode tertutup karena menerbitkan kredensial baru; gunakan reset langsung dari halaman Akun Operator, atau batalikan permintaan ini lewat inventaris penutupan Periode dengan alasan."}
                  </span>
                </p>
              ) : null}

              {request.status === "APPROVED" ? (
                <div className={`${SURFACE} overflow-hidden`}>
                  <table className="w-full text-left text-sm">
                    <thead className={TABLE_HEAD}>
                      <tr>
                        <th className="px-3 py-2 font-semibold">Akun</th>
                        <th className="px-3 py-2 font-semibold">Kredensial berlaku sampai</th>
                        <th className="px-3 py-2 font-semibold">Penerima penyerahan</th>
                      </tr>
                    </thead>
                    <tbody>
                      <tr>
                        <td className="px-3 py-2 font-medium text-slate-800">
                          {request.targetAccount?.username ?? "-"}
                        </td>
                        <td className="px-3 py-2 text-slate-600">
                          {formatMoment(request.deliveryExpiresAt)}
                        </td>
                        <td className="px-3 py-2 text-slate-600">
                          {request.requester?.name ?? "akun pengaju"}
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

              {/*
               * Penampilan oleh Admin TIDAK ditawarkan di sini: kredensial
               * sengaja hanya untuk pengaju (pemulihan ini milik Sekretaris
               * umum), dan T04 menolak penerima lain dengan WRONG_RECIPIENT.
               * Admin yang membutuhkan pemulihan memakai reset langsung pada
               * halaman Akun Operator, yang penerimanya adalah Admin itu sendiri.
               */}
              {request.status === "APPROVED" && request.deliveryId && request.disclosable ? (
                <p className="text-xs leading-relaxed text-slate-500">
                  Kredensial sementara baru diserahkan ke akun pengaju (
                  {request.requester?.name ?? "Sekretaris umum"}) melalui satu sesi penampilan.
                  Bila kredensial itu hilang, pengaju dapat meminta reset baru setelah permintaan
                  ini diputuskan.
                </p>
              ) : null}
              {request.status === "APPROVED" && closed ? (
                <p className="text-xs leading-relaxed text-slate-500">
                  Periode sudah ditutup. Penutupan tidak mencabut akun dan tidak menghentikan
                  penyerahan kredensial yang sudah diterbitkan; pemulihan berikutnya memakai reset
                  langsung dari halaman Akun Operator.
                </p>
              ) : null}
            </div>
          );
        }}
      />
    </div>
  );
}
