"use client";

import { AlertCircle, CheckCircle2, Info, Loader2, X } from "lucide-react";

export type ToastState = {
  tone: "loading" | "success" | "error" | "info";
  title: string;
  detail?: string;
} | null;

/**
 * Notifikasi mengambang di pojok kanan bawah editor CMS agar status Simpan,
 * unggahan, dan galat selalu terlihat walau pengguna sedang menggulir jauh ke
 * bawah pada section mana pun.
 */
export function EditorToast({
  toast,
  onDismiss,
}: {
  toast: ToastState;
  onDismiss: () => void;
}) {
  if (!toast) return null;

  const styles =
    toast.tone === "success"
      ? "border-emerald-200 bg-emerald-50 text-emerald-950"
      : toast.tone === "error"
        ? "border-red-200 bg-red-50 text-red-950"
        : toast.tone === "loading"
          ? "border-genbi-haze bg-white text-genbi-ink"
          : "border-genbi-haze bg-genbi-light text-genbi-ink";

  return (
    <div
      role={toast.tone === "error" ? "alert" : "status"}
      aria-live={toast.tone === "error" ? "assertive" : "polite"}
      className={`fixed bottom-5 right-5 z-50 flex max-w-md items-start gap-3 rounded-2xl border px-4 py-3.5 shadow-[0_18px_40px_-16px_rgba(16,42,92,0.35)] ${styles}`}
    >
      <span className="mt-0.5 shrink-0" aria-hidden="true">
        {toast.tone === "loading" ? (
          <Loader2 className="h-5 w-5 animate-spin text-genbi-blue" />
        ) : toast.tone === "success" ? (
          <CheckCircle2 className="h-5 w-5 text-emerald-600" />
        ) : toast.tone === "error" ? (
          <AlertCircle className="h-5 w-5 text-red-600" />
        ) : (
          <Info className="h-5 w-5 text-genbi-blue" />
        )}
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-semibold leading-snug">{toast.title}</p>
        {toast.detail && (
          <p className="mt-0.5 text-xs leading-relaxed opacity-85">
            {toast.detail}
          </p>
        )}
      </div>
      {toast.tone !== "loading" && (
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Tutup notifikasi"
          className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-current opacity-60 transition-opacity hover:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-genbi-blue"
        >
          <X className="h-4 w-4" aria-hidden />
        </button>
      )}
    </div>
  );
}
