"use client";

import { useRef, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { CircleAlert, Loader2 } from "lucide-react";
import { changeCmsPassword } from "@/lib/services/cms-auth.service";
import {
  BTN_CLEAN_PRIMARY,
  BTN_CLEAN_SECONDARY,
  FIELD_CLEAN,
  LABEL_CLEAN,
  SURFACE,
} from "../../ui";

const MIN_PASSWORD_LENGTH = 8;
/**
 * bcrypt memotong input setelah 72 byte; server menolak input yang lebih
 * panjang supaya password tidak "sama" karena pemotongan.
 */
const MAX_PASSWORD_BYTES = 72;

const byteLength = (value: string): number => new TextEncoder().encode(value).length;

const extractMessage = (error: unknown): string => {
  if (typeof error === "object" && error !== null) {
    const message = (
      error as { response?: { data?: { error?: { message?: string } } } }
    ).response?.data?.error?.message;
    if (typeof message === "string" && message.length > 0) return message;
  }
  return "Gagal menyimpan password. Periksa koneksi ke API lalu coba lagi.";
};

type FieldErrors = Record<string, string[]>;

/**
 * Form ganti password mandiri: password lama, password baru, dan konfirmasi.
 *
 * Password sementara dari admin hanya dapat dipakai untuk mengganti password:
 * selama `mustChangePassword` bernilai true, guard mengalihkan ke halaman ini
 * dan API menolak operasi CMS lain. Menempel dari password manager didukung
 * (tidak ada pemblokiran paste); server menolak password baru yang secara bcrypt
 * sama dengan password lama.
 *
 * Setelah berhasil, pengguna diarahkan ke ringkasan admin dan guard akan
 * berhenti mengalihkan karena `mustChangePassword` sudah bersih.
 */
export function ChangePasswordForm({ username }: { username: string }) {
  const router = useRouter();
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const summaryRef = useRef<HTMLParagraphElement | null>(null);

  const fail = (message: string, fields: FieldErrors = {}) => {
    setError(message);
    setFieldErrors(fields);
    window.requestAnimationFrame(() => summaryRef.current?.focus());
  };

  const onSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setFieldErrors({});
    setError(null);

    if (newPassword.length < MIN_PASSWORD_LENGTH) {
      fail("Password baru minimal 8 karakter.", { newPassword: ["MIN_LENGTH"] });
      return;
    }
    if (byteLength(newPassword) > MAX_PASSWORD_BYTES) {
      fail(
        `Password baru terlalu panjang (maksimal ${MAX_PASSWORD_BYTES} byte) agar tidak dipotong oleh penyimpanan hash.`,
        { newPassword: ["TOO_LONG"] },
      );
      return;
    }
    if (newPassword !== confirmPassword) {
      fail("Konfirmasi password baru belum sama.", { confirmPassword: ["MISMATCH"] });
      return;
    }

    setBusy(true);
    try {
      await changeCmsPassword(currentPassword, newPassword);
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      router.replace("/admin");
      router.refresh();
    } catch (err) {
      const fields = (
        err as { response?: { data?: { error?: { fields?: FieldErrors } } } }
      ).response?.data?.error?.fields;
      fail(extractMessage(err), fields ?? {});
    } finally {
      setBusy(false);
    }
  };

  const describedBy = (field: string) =>
    fieldErrors[field] ? `password-${field}-error` : undefined;

  return (
    <form onSubmit={onSubmit} className={`${SURFACE} mt-6 p-6 md:p-8`} noValidate>
      <p className="text-sm text-slate-500">
        Masuk sebagai <span className="font-semibold text-slate-700">{username}</span>
      </p>

      {error ? (
        <p
          ref={summaryRef}
          tabIndex={-1}
          role="alert"
          className="mt-4 flex items-start gap-2 rounded-[6px] border border-red-200 bg-red-50 px-3.5 py-3 text-sm leading-relaxed text-red-700 outline-none"
        >
          <CircleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          <span>{error}</span>
        </p>
      ) : null}

      <label className={`${LABEL_CLEAN} mt-6 block`} htmlFor="password-lama">
        Password saat ini
      </label>
      <input
        id="password-lama"
        type="password"
        className={`${FIELD_CLEAN} mt-1`}
        value={currentPassword}
        onChange={(event) => setCurrentPassword(event.target.value)}
        autoComplete="current-password"
        aria-invalid={fieldErrors.currentPassword ? true : undefined}
        aria-describedby={describedBy("currentPassword")}
        required
      />
      {fieldErrors.currentPassword ? (
        <p id="password-currentPassword-error" className="mt-1 text-xs text-red-700">
          {fieldErrors.currentPassword.join(" ")}
        </p>
      ) : null}

      <label className={`${LABEL_CLEAN} mt-4 block`} htmlFor="password-baru">
        Password baru
      </label>
      <input
        id="password-baru"
        type="password"
        className={`${FIELD_CLEAN} mt-1`}
        value={newPassword}
        onChange={(event) => setNewPassword(event.target.value)}
        autoComplete="new-password"
        aria-invalid={fieldErrors.newPassword ? true : undefined}
        aria-describedby={
          fieldErrors.newPassword ? "password-newPassword-error" : "password-baru-hint"
        }
        required
      />
      <p id="password-baru-hint" className="mt-1 text-xs text-slate-500">
        Minimal {MIN_PASSWORD_LENGTH} karakter. Password sementara dari admin tidak dapat dipakai
        sebagai password permanen; menempel dari password manager diperbolehkan.
      </p>
      {fieldErrors.newPassword ? (
        <p id="password-newPassword-error" className="mt-1 text-xs text-red-700">
          {fieldErrors.newPassword.join(" ")}
        </p>
      ) : null}

      <label className={`${LABEL_CLEAN} mt-4 block`} htmlFor="password-konfirmasi">
        Konfirmasi password baru
      </label>
      <input
        id="password-konfirmasi"
        type="password"
        className={`${FIELD_CLEAN} mt-1`}
        value={confirmPassword}
        onChange={(event) => setConfirmPassword(event.target.value)}
        autoComplete="new-password"
        aria-invalid={fieldErrors.confirmPassword ? true : undefined}
        aria-describedby={describedBy("confirmPassword")}
        required
      />
      {fieldErrors.confirmPassword ? (
        <p id="password-confirmPassword-error" className="mt-1 text-xs text-red-700">
          {fieldErrors.confirmPassword.join(" ")}
        </p>
      ) : null}

      <p className="mt-4 rounded-[6px] border border-genbi-line bg-genbi-soft/50 px-3 py-2 text-xs leading-relaxed text-slate-600">
        Menyimpan password baru akan menghentikan sesi lain akun ini dan membatalkan kredensial
        sementara yang belum ditampilkan. Sesi yang sedang Anda pakai tetap aktif.
      </p>

      <div className="mt-6 flex flex-wrap gap-3">
        <button type="submit" disabled={busy} className={BTN_CLEAN_PRIMARY}>
          {busy && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
          {busy ? "Menyimpan..." : "Simpan password baru"}
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => {
            setCurrentPassword("");
            setNewPassword("");
            setConfirmPassword("");
            setFieldErrors({});
            setError(null);
          }}
          className={BTN_CLEAN_SECONDARY}
        >
          Bersihkan
        </button>
      </div>
    </form>
  );
}
