"use client";

import { AlertTriangle, CheckCircle2 } from "lucide-react";

/**
 * Ringkasan galat yang dapat difokuskan (a11y).
 *
 * Kegagalan simpan TIDAK boleh hanya berupa toast: pengguna keyboard/pembaca
 * layar harus dapat melompat ke daftar galat, lalu ke kolomnya. Karena itu
 * ringkasan ini `tabIndex={-1}` + `role="alert"`, dan setiap entrinya adalah
 * tautan ke id kolom.
 *
 * `onFocusField` dipakai agar tautan menggerakkan fokus sungguhan, bukan hanya
 * menggulir halaman — `href="#id"` saja tidak memindahkan fokus pada semua
 * peramban.
 */
export function ProgramErrorSummary({
  errors,
  title = "Periksa isian berikut",
  onFocusField,
}: {
  errors: Record<string, string[]>;
  title?: string;
  onFocusField?: (field: string) => void;
}) {
  const entries = Object.entries(errors).filter(([, messages]) => messages.length > 0);
  if (entries.length === 0) return null;

  return (
    <div
      role="alert"
      tabIndex={-1}
      id="proker-error-summary"
      className="rounded-[6px] border border-red-200 bg-red-50 px-4 py-3"
    >
      <p className="flex items-center gap-2 text-sm font-semibold text-red-800">
        <AlertTriangle className="h-4 w-4" aria-hidden />
        {title}
      </p>
      <ul className="mt-2 space-y-1 pl-1">
        {entries.map(([field, messages]) => (
          <li key={field} className="text-sm leading-relaxed text-red-700">
            <a
              href={`#${field}`}
              onClick={(event) => {
                if (!onFocusField) return;
                event.preventDefault();
                onFocusField(field);
              }}
              className="font-semibold underline decoration-red-300 underline-offset-2 hover:text-red-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-400"
            >
              {messages.join(" ")}
            </a>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Galat inline satu kolom; dihubungkan lewat `aria-describedby`. */
export function ProgramFieldError({
  id,
  messages,
}: {
  id: string;
  messages?: string[];
}) {
  if (!messages || messages.length === 0) return null;
  return (
    <p id={id} className="mt-1 text-xs leading-relaxed text-red-600">
      {messages.join(" ")}
    </p>
  );
}

/** Pemberitahuan sukses yang ringkas dan tidak mengganggu fokus. */
export function ProgramSavedNotice({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <p
      role="status"
      className="flex items-center gap-2 rounded-[6px] border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm leading-relaxed text-emerald-700"
    >
      <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden />
      {message}
    </p>
  );
}
