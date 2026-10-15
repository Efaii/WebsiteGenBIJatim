"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle, Loader2 } from "lucide-react";
import { transitionNews } from "@/lib/services/cms-news.service";
import {
  BTN_CLEAN_DANGER,
  BTN_CLEAN_PRIMARY,
  BTN_CLEAN_SECONDARY,
  FIELD_CLEAN,
  LABEL_CLEAN,
} from "../../ui";

const HTTP_STATUS = (error: unknown): number | null => {
  if (typeof error !== "object" || error === null) return null;
  const status = (error as { response?: { status?: unknown } }).response?.status;
  return typeof status === "number" ? status : null;
};

const extractMessage = (error: unknown): string => {
  if (typeof error === "object" && error !== null) {
    const message = (
      error as { response?: { data?: { error?: { message?: string } } } }
    ).response?.data?.error?.message;
    if (typeof message === "string" && message.length > 0) return message;
  }
  return "Gagal menjalankan aksi persetujuan.";
};

/**
 * Aksi persetujuan Berita untuk admin global: Setujui & terbitkan (dua tahap
 * APPROVED lalu PUBLISHED), atau Tolak dengan catatan wajib. Dipakai di kartu
 * status halaman kelola berita.
 *
 * Tombol terkunci selama proses, dan konflik reviewer lain (409) ditampilkan
 * sebagai pemberitahuan yang berbeda dari kegagalan biasa — server memakai
 * conditional update sehingga klik ganda tidak pernah menerbitkan dua kali.
 *
 * Setelah aksi berhasil, sinyal `admin:approvals-changed` dikirim agar badge
 * jumlah menunggu di sidebar menyegar.
 */
export function NewsApprovalButtons({ newsId }: { newsId: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [conflict, setConflict] = useState<string | null>(null);
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState("");

  const notify = () =>
    window.dispatchEvent(new Event("admin:approvals-changed"));

  const approve = async () => {
    setBusy(true);
    setError(null);
    setConflict(null);
    try {
      await transitionNews(newsId, "APPROVED");
      await transitionNews(newsId, "PUBLISHED");
      notify();
      router.refresh();
    } catch (err) {
      if (HTTP_STATUS(err) === 409) {
        setConflict(extractMessage(err));
      } else {
        setError(extractMessage(err));
      }
      // Hasil mungkin sudah berubah di server; tampilkan keadaan terbaru.
      router.refresh();
    } finally {
      setBusy(false);
    }
  };

  const reject = async () => {
    if (!reason.trim()) {
      setError("Catatan penolakan wajib diisi.");
      return;
    }
    setBusy(true);
    setError(null);
    setConflict(null);
    try {
      await transitionNews(newsId, "REJECTED", reason.trim());
      notify();
      setRejecting(false);
      setReason("");
      router.refresh();
    } catch (err) {
      if (HTTP_STATUS(err) === 409) {
        setConflict(extractMessage(err));
      } else {
        setError(extractMessage(err));
      }
      router.refresh();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-2">
      {!rejecting ? (
        <>
          <button
            type="button"
            disabled={busy}
            onClick={() => void approve()}
            className={`${BTN_CLEAN_PRIMARY} w-full`}
          >
            {busy && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
            {busy ? "Memproses..." : "Setujui & terbitkan"}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              setRejecting(true);
              setError(null);
              setConflict(null);
            }}
            className={`${BTN_CLEAN_SECONDARY} w-full`}
          >
            Tolak
          </button>
        </>
      ) : (
        <>
          <label className={LABEL_CLEAN} htmlFor={`tolak-${newsId}`}>
            Catatan penolakan (wajib)
          </label>
          <textarea
            id={`tolak-${newsId}`}
            value={reason}
            rows={3}
            maxLength={2000}
            disabled={busy}
            onChange={(event) => setReason(event.target.value)}
            placeholder="Jelaskan bagian yang perlu diperbaiki pengaju."
            className={FIELD_CLEAN}
          />
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => void reject()}
              className={BTN_CLEAN_DANGER}
            >
              {busy && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
              {busy ? "Mengirim..." : "Kirim penolakan"}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                setRejecting(false);
                setReason("");
                setError(null);
                setConflict(null);
              }}
              className={BTN_CLEAN_SECONDARY}
            >
              Batal
            </button>
          </div>
        </>
      )}

      {conflict && (
        <p
          className="flex items-start gap-2 rounded-[6px] border border-amber-200 bg-amber-50 px-3 py-2 text-xs leading-relaxed text-amber-800"
          role="alert"
        >
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
          {conflict}
        </p>
      )}

      {error && (
        <p
          className="flex items-start gap-2 rounded-[6px] border border-red-200 bg-red-50 px-3 py-2 text-xs leading-relaxed text-red-700"
          role="alert"
        >
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
          {error}
        </p>
      )}
    </div>
  );
}
