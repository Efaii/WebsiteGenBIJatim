"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import {
  ArrowUpRight,
  Check,
  Copy,
  Instagram,
  Mail,
  MapPin,
  MessageCircle,
  Send,
  X,
  type LucideIcon,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { useScrollLock } from "@/hooks/useScrollLock";
import {
  contactChannels,
  contactCopy,
  type ContactChannel,
  type ContactChannelKind,
} from "@/config/contact";

/**
 * ContactModal
 *
 * Popup "Hubungi Kami" yang dipakai di seluruh situs (lihat
 * ContactModalProvider). Menggantikan halaman `/contact` lama.
 *
 * Keputusan UI:
 * - Kartu persegi panjang ke bawah (maks 432px, lebih tinggi daripada lebar)
 *   di tengah layar, dengan latar gelap yang diredupkan.
 * - Satu baris per kanal; kanal yang belum tersedia tidak diklik dan diberi
 *   lencana "Segera".
 * - Ikon memakai keluarga Lucide yang sama dengan navbar/footer, dengan satu
 *   aksen biru GenBI (hover: tile jadi `genbi-blue`) — bukan emoji.
 *
 * Aksesibilitas: `role="dialog"` + `aria-modal`, Escape menutup, fokus
 * terkunci di dalam kartu lalu dikembalikan ke pemicu, klik latar menutup,
 * scroll halaman dikunci, dan animasi dimatikan bila pengguna memilih
 * `prefers-reduced-motion`.
 */

const CHANNEL_ICON: Record<ContactChannelKind, LucideIcon> = {
  instagram: Instagram,
  email: Mail,
  whatsapp: MessageCircle,
};

const FOCUS_RING =
  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-genbi-blue/40 focus-visible:ring-offset-2 focus-visible:ring-offset-white";

/** Salinan cadangan untuk konteks non-secure (mis. diakses lewat IP LAN). */
function fallbackCopy(text: string) {
  const area = document.createElement("textarea");
  area.value = text;
  area.setAttribute("readonly", "");
  area.style.position = "fixed";
  area.style.opacity = "0";
  document.body.appendChild(area);
  area.select();
  const copied = document.execCommand("copy");
  document.body.removeChild(area);
  return copied;
}

type ContactModalProps = {
  isOpen: boolean;
  onClose: () => void;
};

export function ContactModal({ isOpen, onClose }: ContactModalProps) {
  const panelRef = useRef<HTMLDivElement>(null);
  const restoreFocusRef = useRef<HTMLElement | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const reduceMotion = useReducedMotion();

  /*
   * Kunci scroll harus bertahan sampai animasi keluar SELESAI, bukan berhenti
   * saat `isOpen` menjadi false. AnimatePresence masih menampilkan panel
   * selama animasi keluar; bila kunci dilepas lebih awal, scrollbar 12 px
   * kembali dan panel yang masih terlihat menyentak 6 px — itulah "kedipan"
   * yang terlihat saat popup ditutup.
   *
   * `exitLocked` dinyalakan saat popup dibuka dan baru dimatikan oleh
   * `onExitComplete`, sehingga kunci tetap terpasang sepanjang animasi keluar.
   * Penyesuaian state saat render ini aman: React mengulang render sebelum
   * commit, dan kondisinya konvergen (tidak bisa berputar).
   */
  const [exitLocked, setExitLocked] = useState(false);
  if (isOpen && !exitLocked) setExitLocked(true);

  /*
   * Kunci scroll sekaligus mengembalikan lebar scrollbar yang hilang, supaya
   * wadah popup bisa menyisakan ruang yang sama dan kartu tidak bergeser
   * 6 px saat dibuka. Lihat `hooks/useScrollLock.ts` untuk penjelasannya.
   */
  const scrollbarOffset = useScrollLock(isOpen || exitLocked);

  useEffect(() => {
    if (!isOpen) return;
    const panel = panelRef.current;
    restoreFocusRef.current = document.activeElement as HTMLElement | null;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
        return;
      }
      if (event.key !== "Tab" || !panel) return;

      const focusable = panel.querySelectorAll<HTMLElement>(
        'a[href], button:not([disabled]), [tabindex]:not([tabindex="-1"])',
      );
      if (focusable.length === 0) return;

      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      const active = document.activeElement;

      if (event.shiftKey && (active === first || active === panel)) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && active === last) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener("keydown", handleKeyDown);
    panel?.focus();

    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      restoreFocusRef.current?.focus?.();
    };
  }, [isOpen, onClose]);

  useEffect(() => {
    if (!copiedId) return;
    const timer = window.setTimeout(() => setCopiedId(null), 2000);
    return () => window.clearTimeout(timer);
  }, [copiedId]);

  const handleCopy = useCallback(async (channel: ContactChannel) => {
    if (!channel.copyValue) return;
    try {
      await navigator.clipboard.writeText(channel.copyValue);
      setCopiedId(channel.id);
    } catch {
      if (fallbackCopy(channel.copyValue)) setCopiedId(channel.id);
    }
  }, []);

  return (
    <AnimatePresence onExitComplete={() => setExitLocked(false)}>
      {isOpen && (
        <>
          <motion.div
            key="contact-backdrop"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: reduceMotion ? 0 : 0.2 }}
            onClick={onClose}
            className="fixed inset-0 z-[200] bg-slate-900/45 backdrop-blur-[3px]"
          />

          {/*
            `right: scrollbarOffset` menutup celah 6 px: saat scrollbar hilang,
            lebar pandang bertambah selebar scrollbar (12 px), sehingga isi yang
            terpusat bergeser 6 px ke kanan. Dengan menyisakan ruang selebar
            scrollbar di sisi kanan, titik tengah wadah kembali ke posisi semula
            dan panel tidak lagi melompat. Backdrop tetap `inset-0` agar gelap
            membentang penuh.
          */}
          <div
            key="contact-viewport"
            style={scrollbarOffset > 0 ? { right: scrollbarOffset } : undefined}
            className="pointer-events-none fixed inset-0 z-[201] flex items-center justify-center p-4 sm:p-6"
          >
            <motion.div
              ref={panelRef}
              tabIndex={-1}
              role="dialog"
              aria-modal="true"
              aria-labelledby="contact-modal-title"
              aria-describedby="contact-modal-description"
              initial={
                reduceMotion ? { opacity: 0 } : { opacity: 0, y: 18, scale: 0.97 }
              }
              animate={
                reduceMotion ? { opacity: 1 } : { opacity: 1, y: 0, scale: 1 }
              }
              exit={
                reduceMotion
                  ? { opacity: 0 }
                  : { opacity: 0, y: 12, scale: 0.98 }
              }
              transition={{ type: "spring", damping: 26, stiffness: 320, mass: 0.9 }}
              onMouseDown={(event) => event.stopPropagation()}
              className="pointer-events-auto relative flex max-h-[calc(100dvh-2rem)] w-full max-w-[27rem] flex-col overflow-hidden rounded-xl border border-white bg-white shadow-[0_36px_90px_-32px_rgba(16,42,92,0.55)] focus:outline-none"
            >
              {/* --- HEADER --- */}
              <header className="relative shrink-0 overflow-hidden border-b border-genbi-line/80 bg-gradient-to-b from-genbi-soft to-white px-6 pt-6 pb-5">
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute -top-16 -right-12 h-44 w-44 rounded-full bg-genbi-light blur-2xl"
                />
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute -top-20 -left-16 h-40 w-40 rounded-full bg-genbi-haze/60 blur-3xl"
                />

                <button
                  type="button"
                  onClick={onClose}
                  aria-label="Tutup popup Hubungi Kami"
                  className={cn(
                    "absolute top-4 right-4 z-10 flex h-10 w-10 cursor-pointer items-center justify-center rounded-lg text-slate-500 transition-colors hover:bg-white hover:text-genbi-ink",
                    FOCUS_RING,
                  )}
                >
                  <X size={18} />
                </button>

                <span className="relative inline-flex items-center gap-1.5 rounded-md bg-white/80 px-2.5 py-1 text-[10px] font-bold tracking-[0.14em] text-genbi-blue uppercase ring-1 ring-genbi-line">
                  <span
                    aria-hidden="true"
                    className="h-1.5 w-1.5 rounded-full bg-genbi-bright"
                  />
                  {contactCopy.eyebrow}
                </span>

                <h2
                  id="contact-modal-title"
                  className="relative mt-3 text-[26px] leading-[1.15] font-bold tracking-tight text-genbi-ink"
                >
                  {contactCopy.title}
                </h2>
                <p
                  id="contact-modal-description"
                  className="relative mt-2 text-[13.5px] leading-relaxed text-slate-500"
                >
                  {contactCopy.description}
                </p>
              </header>

              {/* --- DAFTAR KANAL --- */}
              <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5">
                <p className="text-[11px] font-bold tracking-[0.16em] text-slate-500 uppercase">
                  {contactCopy.listLabel}
                </p>

                <ul className="mt-3 overflow-hidden rounded-xl border border-genbi-line bg-white">
                  {contactChannels.map((channel, index) => {
                    const Icon = CHANNEL_ICON[channel.kind];
                    const isCopied = copiedId === channel.id;

                    const tile = (
                      <span
                        className={cn(
                          "flex h-11 w-11 shrink-0 items-center justify-center rounded-lg ring-1 transition-colors duration-200",
                          channel.pending
                            ? "bg-slate-100 text-slate-500 ring-slate-200"
                            : "bg-genbi-soft text-genbi-blue ring-genbi-line group-hover:bg-genbi-blue group-hover:text-white group-hover:ring-genbi-blue",
                        )}
                      >
                        <Icon size={19} strokeWidth={2.1} aria-hidden="true" />
                      </span>
                    );

                    const text = (
                      <span className="min-w-0 flex-1">
                        <span
                          className={cn(
                            "block text-[14px] font-bold",
                            channel.pending ? "text-slate-600" : "text-genbi-ink",
                          )}
                        >
                          {channel.label}
                        </span>
                        <span className="block break-words text-[12.5px] text-slate-500">
                          {channel.value}
                        </span>
                      </span>
                    );

                    return (
                      <li
                        key={channel.id}
                        className={cn(
                          "relative",
                          index > 0 && "border-t border-genbi-line/80",
                        )}
                      >
                        {channel.pending ? (
                          <div className="flex cursor-default items-center gap-3.5 px-3.5 py-3">
                            {tile}
                            {text}
                            <span className="shrink-0 rounded-md bg-slate-100 px-2.5 py-1 text-[10px] font-bold tracking-wide text-slate-500 uppercase">
                              Segera
                            </span>
                          </div>
                        ) : (
                          <div className="group flex items-center gap-3.5 px-3.5 py-3 transition-colors hover:bg-genbi-soft">
                            <a
                              href={channel.href}
                              target={
                                channel.href?.startsWith("http")
                                  ? "_blank"
                                  : undefined
                              }
                              rel={
                                channel.href?.startsWith("http")
                                  ? "noopener noreferrer"
                                  : undefined
                              }
                              className={cn(
                                "flex min-w-0 flex-1 items-center gap-3.5 rounded-xl",
                                FOCUS_RING,
                              )}
                            >
                              {tile}
                              {text}
                            </a>

                            {channel.copyValue ? (
                              <button
                                type="button"
                                onClick={() => handleCopy(channel)}
                                className={cn(
                                  "inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-[11px] font-semibold transition-colors",
                                  isCopied
                                    ? "border-genbi-blue bg-genbi-light text-genbi-blue"
                                    : "border-genbi-line bg-white text-slate-500 hover:border-genbi-blue hover:text-genbi-blue",
                                  FOCUS_RING,
                                )}
                              >
                                {isCopied ? (
                                  <Check size={12} aria-hidden="true" />
                                ) : (
                                  <Copy size={12} aria-hidden="true" />
                                )}
                                {isCopied ? "Tersalin" : "Salin"}
                              </button>
                            ) : (
                              <ArrowUpRight
                                size={16}
                                aria-hidden="true"
                                className="shrink-0 text-slate-300 transition-all duration-200 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-genbi-blue"
                              />
                            )}
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ul>

                <p className="mt-4 flex items-center gap-1.5 text-[11.5px] text-slate-500">
                  <MapPin size={13} aria-hidden="true" className="shrink-0" />
                  {contactCopy.footerNote}
                </p>
              </div>

              {/* --- FOOTER --- */}
              <footer className="flex shrink-0 items-center justify-end gap-2.5 border-t border-genbi-line/80 bg-genbi-soft/70 px-6 py-4">
                <button
                  type="button"
                  onClick={onClose}
                  className={cn(
                    "inline-flex h-10 cursor-pointer items-center justify-center rounded-lg border border-genbi-line bg-white px-4 text-[13px] font-semibold text-genbi-ink transition-colors hover:bg-genbi-light",
                    FOCUS_RING,
                  )}
                >
                  {contactCopy.closeLabel}
                </button>
                <a
                  href={contactCopy.primaryCta.href}
                  /*
                   * Tautan luar (Gmail compose) dibuka di tab baru supaya
                   * pengunjung tidak meninggalkan halaman yang sedang dibaca.
                   */
                  target={
                    contactCopy.primaryCta.href.startsWith("http")
                      ? "_blank"
                      : undefined
                  }
                  rel={
                    contactCopy.primaryCta.href.startsWith("http")
                      ? "noopener noreferrer"
                      : undefined
                  }
                  className={cn(
                    "inline-flex h-10 items-center justify-center gap-2 rounded-lg bg-genbi-blue px-4 text-[13px] font-semibold text-white shadow-sm transition-colors hover:bg-genbi-blue-hover",
                    FOCUS_RING,
                  )}
                >
                  <Send size={15} aria-hidden="true" />
                  {contactCopy.primaryCta.label}
                </a>
              </footer>
            </motion.div>
          </div>
        </>
      )}
    </AnimatePresence>
  );
}
