"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Check,
  Clipboard,
  Download,
  KeyRound,
  Loader2,
  ShieldAlert,
  X,
} from "lucide-react";
import {
  finishCmsCredentialDisclosure,
  openCmsCredentialDisclosure,
  type CmsCredentialDisclosure,
} from "@/lib/services/cms-account.service";
import {
  ADMIN_BADGE,
  BTN_CLEAN_PRIMARY,
  BTN_CLEAN_SECONDARY,
  BTN_CLEAN_SMALL,
  SURFACE,
} from "../../../ui";

/*
 * Dialog penampilan kredensial sekali-tampil.
 *
 * Satu sesi penampilan menyediakan: salin username, salin password, unduh
 * Markdown, dan selesai. Peringatan ditampilkan SEBELUM penampilan dibuka, dan
 * membuka halaman/daftar akun tidak pernah mengonsumsi penampilan.
 *
 * Batasan yang disengaja:
 *  - berkas Markdown dibuat di browser sebagai Blob; tidak ada berkas plaintext
 *    di server dan tidak ada path publik;
 *  - rahasia hanya hidup di memori komponen, tidak pernah ke localStorage,
 *    sessionStorage, URL, atau query;
 *  - penerimaan manusia tidak pernah diklaim: aplikasi hanya mencatat bahwa
 *    sesi ditutup.
 */

const extractMessage = (error: unknown): string => {
  if (typeof error === "object" && error !== null) {
    const response = (
      error as {
        response?: { data?: { error?: { message?: string; code?: string } } };
      }
    ).response;
    const message = response?.data?.error?.message;
    if (typeof message === "string" && message.length > 0) return message;
  }
  return "Gagal membuka kredensial. Periksa koneksi ke API lalu coba lagi.";
};

const roleLabel = (role: string): string =>
  role === "SEKRETARIS_UMUM"
    ? "Sekretaris umum"
    : role === "SEKRETARIS_DIVISI"
      ? "Sekretaris divisi"
      : "Admin global";

/** Markdown serah-terima dibuat lokal; tidak ada endpoint yang menghasilkannya. */
export const buildCredentialMarkdown = (input: {
  loginUrl: string;
  username: string;
  password: string;
  roleLabel: string;
  scopeLine: string;
  deadline: string | null;
  generatedAt: string;
}): string => {
  const deadlineLine = input.deadline
    ? `- Jendela penampilan berakhir: ${input.deadline}`
    : "- Jendela penampilan berakhir: ikuti batas waktu di layar";
  return [
    "# Kredensial sementara akun CMS GenBI Jatim",
    "",
    "## Cara masuk",
    `1. Buka ${input.loginUrl}`,
    `2. Masuk dengan username \`${input.username}\` dan password sementara di bawah.`,
    "3. Ganti password saat diminta. Password sementara tidak dapat dipakai untuk operasi CMS lain.",
    "",
    "## Detail akun",
    `- URL login: ${input.loginUrl}`,
    `- Username: \`${input.username}\``,
    `- Password sementara: \`${input.password}\``,
    `- Peran: ${input.roleLabel}`,
    `- Scope: ${input.scopeLine}`,
    deadlineLine,
    `- Berkas dibuat: ${input.generatedAt}`,
    "",
    "## Peringatan kerahasiaan",
    "- Password ini hanya ditampilkan pada satu sesi penampilan dan tidak dapat dilihat lagi setelah sesi ditutup.",
    "- Simpan berkas ini di tempat aman, lalu HAPUS berkas dan clipboard setelah password diganti.",
    "- Jangan kirim password lewat kanal yang tidak aman dan jangan simpan di catatan bersama.",
    "- Bila berkas ini hilang atau jendela penampilan berakhir, buat kredensial baru lewat aksi reset; password lama tidak dapat dipulihkan.",
    "- Aplikasi tidak dapat membuktikan bahwa berkas ini benar-benar disimpan; simpan sebelum menutup sesi.",
    "",
  ].join("\n");
};

const downloadMarkdown = (filename: string, content: string): void => {
  const blob = new Blob([content], { type: "text/markdown;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  try {
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = filename;
    anchor.rel = "noopener";
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
  } finally {
    // Objek URL segera dilepas; tidak ada berkas yang tertinggal di server.
    URL.revokeObjectURL(url);
  }
};

type CopyState = "idle" | "copied" | "failed";

export function CredentialDisclosureDialog({
  deliveryId,
  username,
  trustedLoginUrl,
  onClose,
  onFinished,
}: {
  deliveryId: string;
  username: string;
  /** URL login dari konfigurasi API; cadangan ke origin halaman bila null. */
  trustedLoginUrl?: string | null;
  onClose: () => void;
  onFinished?: () => void;
}) {
  const [phase, setPhase] = useState<"warning" | "opening" | "shown" | "error" | "finished">(
    "warning",
  );
  const [disclosure, setDisclosure] = useState<CmsCredentialDisclosure | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [usernameCopy, setUsernameCopy] = useState<CopyState>("idle");
  const [passwordCopy, setPasswordCopy] = useState<CopyState>("idle");
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const headingRef = useRef<HTMLHeadingElement | null>(null);
  const restoreFocusRef = useRef<HTMLElement | null>(null);

  const clearSecret = useCallback(() => setDisclosure(null), []);

  /*
   * Escape harus membaca fase terkini tanpa memasang ulang listener: memasang
   * ulang akan menjalankan pemulihan fokus di tengah dialog dan merampas fokus
   * pengguna. Ref ini menjaga handler tetap stabil.
   *
   * Sinkronisasinya dilakukan di dalam EFEK, bukan saat render. Menulis
   * `ref.current` selama render adalah pelanggaran React (render harus murni dan
   * dapat dipanggil ulang atau dibatalkan), dan itulah yang ditandai
   * `react-hooks/refs`. Efek ini sengaja diletakkan SEBELUM efek handler di
   * bawah, sehingga nilainya sudah terisi saat handler dipasang.
   */
  const phaseRef = useRef(phase);
  const closeRef = useRef(onClose);
  useEffect(() => {
    phaseRef.current = phase;
    closeRef.current = onClose;
  });

  // Fokus awal + trap fokus + Escape + pemulihan fokus sekali saat ditutup.
  useEffect(() => {
    restoreFocusRef.current = document.activeElement as HTMLElement | null;
    const node = dialogRef.current;
    headingRef.current?.focus();
    if (!node) return;

    const focusable = () =>
      Array.from(
        node.querySelectorAll<HTMLElement>(
          'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ),
      ).filter((element) => element.offsetParent !== null);

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        // Selama permintaan pembukaan berjalan, jangan tinggalkan dialog dalam
        // keadaan setengah jadi.
        if (phaseRef.current === "opening") return;
        setDisclosure(null);
        closeRef.current();
        return;
      }
      if (event.key !== "Tab") return;
      const items = focusable();
      if (items.length === 0) return;
      const first = items[0];
      const last = items[items.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };

    node.addEventListener("keydown", onKeyDown);
    return () => {
      node.removeEventListener("keydown", onKeyDown);
      restoreFocusRef.current?.focus?.();
    };
  }, []);

  // Rahasia dibuang saat halaman ditinggalkan atau dikembalikan dari BFCache.
  useEffect(() => {
    const discard = () => clearSecret();
    const onVisibility = () => {
      if (document.visibilityState === "hidden") discard();
    };
    window.addEventListener("pagehide", discard);
    window.addEventListener("beforeunload", discard);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener("pagehide", discard);
      window.removeEventListener("beforeunload", discard);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [clearSecret]);

  const openDisclosure = async () => {
    setPhase("opening");
    setBusy(true);
    setError(null);
    try {
      const result = await openCmsCredentialDisclosure(deliveryId);
      setDisclosure(result);
      setPhase("shown");
    } catch (err) {
      setDisclosure(null);
      setError(extractMessage(err));
      setPhase("error");
    } finally {
      setBusy(false);
    }
  };

  const finish = async () => {
    // Rahasia disembunyikan lebih dulu: kegagalan penutupan tidak pernah
    // memunculkannya kembali.
    clearSecret();
    setBusy(true);
    setError(null);
    try {
      await finishCmsCredentialDisclosure(deliveryId);
      setPhase("finished");
      onFinished?.();
    } catch (err) {
      // Jendela penampilan tetap berakhir di server; jangan pulihkan rahasia.
      setError(
        `${extractMessage(err)} Sesi penampilan tetap berakhir pada batas waktunya; bila kredensial hilang, gunakan reset.`,
      );
      setPhase("finished");
    } finally {
      setBusy(false);
    }
  };

  const copy = async (value: string, setState: (state: CopyState) => void) => {
    try {
      if (!navigator.clipboard?.writeText) throw new Error("Clipboard tidak tersedia.");
      await navigator.clipboard.writeText(value);
      setState("copied");
    } catch {
      setState("failed");
    }
  };

  const scopeLine = useMemo(() => {
    const scope = disclosure?.credential.scope;
    if (!scope) return "-";
    return [scope.commissariat, scope.period, scope.division]
      .filter((part): part is string => Boolean(part))
      .join(" - ") || "-";
  }, [disclosure]);

  const deadlineText = disclosure?.deadline
    ? new Date(disclosure.deadline).toLocaleTimeString("id-ID", {
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
      })
    : null;

  const credential = disclosure?.credential ?? null;

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-slate-900/50 p-4 md:items-center">
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="kredensial-judul"
        className={`${SURFACE} w-full max-w-xl p-4 md:p-6`}
      >
        <div className="flex items-start justify-between gap-3">
          <h2
            id="kredensial-judul"
            ref={headingRef}
            tabIndex={-1}
            className="font-heading text-lg font-bold tracking-tight text-slate-900 outline-none"
          >
            Kredensial sementara {username}
          </h2>
          <button
            type="button"
            onClick={() => {
              clearSecret();
              onClose();
            }}
            disabled={busy && phase === "opening"}
            className={BTN_CLEAN_SMALL}
            aria-label="Tutup dialog kredensial"
          >
            <X className="h-3.5 w-3.5" aria-hidden />
          </button>
        </div>

        {phase === "warning" ? (
          <div className="mt-4 space-y-3">
            <p className="flex items-start gap-2 rounded-[6px] border border-amber-200 bg-amber-50 px-3 py-2.5 text-sm leading-relaxed text-amber-900">
              <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
              <span>
                Password sementara hanya ditampilkan <strong>satu sesi penampilan</strong>.
                Siapkan tempat penyimpanan sebelum membuka, lalu salin atau unduh sekarang.
                Setelah sesi ditutup, password tidak dapat dilihat lagi — bila hilang,
                gunakan reset untuk membuat yang baru.
              </span>
            </p>
            <ul className="list-disc space-y-1 pl-5 text-sm leading-relaxed text-slate-600">
              <li>Salin username dan password, atau unduh berkas Markdown serah-terima.</li>
              <li>Tekan Selesai setelah selesai menyalin; material kredensial dihapus di server.</li>
              <li>Login pertama hanya dapat mengganti password sampai password baru disimpan.</li>
            </ul>
            <div className="flex flex-wrap gap-2 pt-1">
              <button
                type="button"
                onClick={() => void openDisclosure()}
                disabled={busy}
                className={BTN_CLEAN_PRIMARY}
              >
                {busy ? (
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
                ) : (
                  <KeyRound className="h-4 w-4" aria-hidden />
                )}
                Saya siap, tampilkan kredensial
              </button>
              <button type="button" onClick={onClose} disabled={busy} className={BTN_CLEAN_SECONDARY}>
                Batal
              </button>
            </div>
          </div>
        ) : null}

        {phase === "opening" ? (
          <p role="status" className="mt-4 flex items-center gap-2 text-sm text-slate-600">
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
            Membuka sesi penampilan...
          </p>
        ) : null}

        {phase === "shown" && credential ? (
          <div className="mt-4 space-y-4">
            <dl className="space-y-3">
              <div>
                <dt className="text-xs font-semibold text-slate-600">Username</dt>
                <dd className="mt-1 flex flex-wrap items-center gap-2">
                  <code className="rounded-[4px] border border-genbi-line bg-genbi-soft/60 px-2 py-1 text-sm text-slate-900">
                    {credential.username}
                  </code>
                  <button
                    type="button"
                    className={BTN_CLEAN_SMALL}
                    onClick={() => void copy(credential.username, setUsernameCopy)}
                  >
                    {usernameCopy === "copied" ? (
                      <Check className="h-3.5 w-3.5" aria-hidden />
                    ) : (
                      <Clipboard className="h-3.5 w-3.5" aria-hidden />
                    )}
                    {usernameCopy === "copied"
                      ? "Username tersalin"
                      : usernameCopy === "failed"
                        ? "Gagal menyalin"
                        : "Salin username"}
                  </button>
                </dd>
              </div>

              <div>
                <dt className="text-xs font-semibold text-slate-600">Password sementara</dt>
                <dd className="mt-1 flex flex-wrap items-center gap-2">
                  <code className="rounded-[4px] border border-genbi-line bg-genbi-soft/60 px-2 py-1 text-sm text-slate-900">
                    {credential.temporaryPassword}
                  </code>
                  <button
                    type="button"
                    className={BTN_CLEAN_SMALL}
                    onClick={() => void copy(credential.temporaryPassword, setPasswordCopy)}
                  >
                    {passwordCopy === "copied" ? (
                      <Check className="h-3.5 w-3.5" aria-hidden />
                    ) : (
                      <Clipboard className="h-3.5 w-3.5" aria-hidden />
                    )}
                    {passwordCopy === "copied"
                      ? "Password tersalin"
                      : passwordCopy === "failed"
                        ? "Gagal menyalin"
                        : "Salin password"}
                  </button>
                </dd>
              </div>

              <div>
                <dt className="text-xs font-semibold text-slate-600">Peran dan scope</dt>
                <dd className="mt-1 flex flex-wrap items-center gap-2 text-sm text-slate-700">
                  <span className={`${ADMIN_BADGE} border-genbi-line bg-genbi-soft/60 text-slate-700`}>
                    {roleLabel(credential.role)}
                  </span>
                  <span>{scopeLine}</span>
                </dd>
              </div>
            </dl>

            <p className="rounded-[6px] border border-genbi-line bg-genbi-soft/50 px-3 py-2 text-xs leading-relaxed text-slate-600">
              {disclosure?.warning}
              {deadlineText ? ` Jendela penampilan berakhir sekitar pukul ${deadlineText}.` : ""}
              {typeof disclosure?.retriesRemaining === "number"
                ? ` Sisa penampilan ulang pada sesi ini: ${disclosure.retriesRemaining}.`
                : ""}
            </p>

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                className={BTN_CLEAN_SECONDARY}
                onClick={() =>
                  downloadMarkdown(
                    `kredensial-${credential.username}.md`,
                    buildCredentialMarkdown({
                      loginUrl:
                        credential.loginUrl ??
                        trustedLoginUrl ??
                        `${window.location.origin}/admin/login`,
                      username: credential.username,
                      password: credential.temporaryPassword,
                      roleLabel: roleLabel(credential.role),
                      scopeLine,
                      deadline: deadlineText,
                      generatedAt: new Date().toLocaleString("id-ID"),
                    }),
                  )
                }
              >
                <Download className="h-4 w-4" aria-hidden />
                Unduh kredensial (.md)
              </button>
              <button
                type="button"
                onClick={() => void finish()}
                disabled={busy}
                className={BTN_CLEAN_PRIMARY}
              >
                {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : null}
                Selesai dan hapus dari server
              </button>
            </div>
            <p className="text-xs leading-relaxed text-slate-500">
              Aplikasi tidak dapat memastikan berkas sudah benar-benar disimpan. Pastikan
              unduhan/clipboard berhasil sebelum menekan Selesai.
            </p>
          </div>
        ) : null}

        {phase === "finished" ? (
          <div className="mt-4 space-y-3">
            <p className="flex items-start gap-2 rounded-[6px] border border-emerald-200 bg-emerald-50 px-3 py-2.5 text-sm leading-relaxed text-emerald-800">
              <Check className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
              <span>
                Sesi penampilan ditutup dan material kredensial dihapus dari server. Kredensial
                tidak dapat ditampilkan lagi; bila hilang, gunakan reset untuk membuat yang baru.
              </span>
            </p>
            <button type="button" onClick={onClose} className={BTN_CLEAN_SECONDARY}>
              Tutup
            </button>
          </div>
        ) : null}

        {phase === "error" && error ? (
          <div className="mt-4 space-y-3">
            <p
              role="alert"
              className="flex items-start gap-2 rounded-[6px] border border-red-200 bg-red-50 px-3 py-2.5 text-sm leading-relaxed text-red-700"
            >
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
              <span>{error}</span>
            </p>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => void openDisclosure()}
                disabled={busy}
                className={BTN_CLEAN_PRIMARY}
              >
                Coba tampilkan lagi
              </button>
              <button type="button" onClick={onClose} className={BTN_CLEAN_SECONDARY}>
                Tutup
              </button>
            </div>
          </div>
        ) : null}

        {error && phase === "shown" ? (
          <p role="alert" className="mt-3 text-sm text-red-700">
            {error}
          </p>
        ) : null}
      </div>
    </div>
  );
}
