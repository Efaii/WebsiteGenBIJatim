"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import Image from "next/image";
import { cn } from "@/lib/utils";
import { AnimatePresence, motion } from "framer-motion";
import {
  X,
  ChevronRight,
  ChevronDown,
  ArrowUpRight,
  Home,
  Users2,
  MapPin,
  Medal,
  Newspaper,
  PhoneCall,
  LayoutGrid,
} from "lucide-react";
import { siteConfig, type NavDropdown } from "@/config/site";
import { useContactModal } from "@/components/contact/ContactModalProvider";

/**
 * MobileMenu Component
 * * Purpose: Renders a high-performance, full-screen navigation overlay for mobile viewports.
 * Architecture:
 * - Animation Engine: Orchestrated via Framer Motion with spring-physics and stagger effects.
 * - State Management: Implements local accordion logic for collapsible sub-menu systems.
 * - Logic: Features a route-to-icon resolution system for enhanced visual navigation.
 */

type PeriodLink = {
  name: string;
  href: string;
};

type MobileMenuProps = {
  isOpen: boolean;
  onClose: () => void;
  pathname: string;
  periodLinks: PeriodLink[];
};

export function MobileMenu({
  isOpen,
  onClose,
  pathname,
  periodLinks,
}: MobileMenuProps) {
  const [openDropdown, setOpenDropdown] = useState<NavDropdown | null>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const { openContact } = useContactModal();

  /** Tutup drawer dulu, lalu tampilkan popup kontak di tengah layar. */
  const handleOpenContact = () => {
    onClose();
    openContact();
  };

  /**
   * Drawer accessibility: Escape menutup panel dan fokus tetap terkunci di
   * dalamnya selama terbuka. Ditulis tanpa dependency tambahan.
   */
  useEffect(() => {
    if (!isOpen) return;
    const panel = panelRef.current;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
        return;
      }
      if (event.key !== "Tab" || !panel) return;

      const focusable = panel.querySelectorAll<HTMLElement>(
        'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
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

    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [isOpen, onClose]);

  return (
    <AnimatePresence>
      {isOpen && (
        <>
          {/* --- INTERACTION BACKDROP LAYER --- */}
          {/*
           * TANPA `backdrop-blur`.
           *
           * Diagnosa (Chrome, 390x844 @2x, CPU 4x, profil CPU saat drawer
           * dibuka): 72% waktu di paint/composite, hanya ~4% di JavaScript dan
           * ~0,4% di style/layout. Jadi yang berat saat menu dibuka memang
           * compositing, bukan React/framer-motion — mengoptimalkan JS di sini
           * akan salah sasaran.
           *
           * Blur 8px pada lapisan seluas viewport memaksa compositor mem-blur
           * ulang latar setiap frame selama panel meluncur, sementara di
           * belakangnya halaman + video hero masih dilukis. Ablasi CSS dengan
           * rasterisasi software (proxy GPU mobile kelas bawah): mematikan blur
           * ini memotong blocking saat buka dari 377 ms ke 95 ms.
           *
           * Batas kejujuran pengukuran: pada GPU desktop yang kuat (Intel Iris
           * Xe, uji berpasangan di build produksi) efeknya jauh lebih kecil dan
           * sebagian masuk noise. Justru itu alasan perbaikan ini diambil:
           * biayanya nyata di GPU lemah seperti ponsel, dan menghapus satu
           * backdrop-filter seluas layar tidak merugikan perangkat kuat.
           *
           * Karena blur dihapus, peredupnya dinaikkan dari 40% ke 55% supaya
           * pemisahan visual panel dari halaman tidak ikut hilang — inilah
           * penggantinya, bukan sekadar penghapusan efek.
           */}
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={onClose}
            className="fixed inset-0 z-[120] bg-slate-900/55 lg:hidden"
          />

          {/* --- NAVIGATION PANEL ARCHITECTURE --- */}
          <motion.div
            ref={panelRef}
            tabIndex={-1}
            role="dialog"
            aria-modal="true"
            aria-label="Menu navigasi"
            initial={{ x: "100%" }}
            animate={{ x: 0 }}
            exit={{ x: "100%" }}
            transition={{ type: "spring", damping: 25, stiffness: 200 }}
            /*
             * Panel meluncur dengan `transform` (framer-motion menulisnya
             * inline). `will-change: transform` menaikkannya ke compositor
             * layer sendiri, sehingga isi panel tidak ikut dilukis ulang tiap
             * frame selama geseran. Uji ablasi CSS: hanya dengan promosi
             * layer ini, frame terburuk saat membuka turun ~117 -> ~50 ms.
             *
             * `will-change` sengaja HANYA di sini, bukan di elemen yang selalu
             * tampil: layer yang dipromosikan permanen memakan memori GPU dan
             * membuat teks bisa terlihat buram. Di sini elemennya cuma hidup
             * selama drawer terbuka, jadi tidak ada biaya saat diam.
             */
            className="fixed top-0 right-0 bottom-0 z-[130] w-[85vw] max-w-sm bg-slate-50 lg:hidden flex flex-col shadow-2xl focus:outline-none [will-change:transform] [backface-visibility:hidden]"
          >
            {/* --- BRANDING & HEADER SECTION --- */}
            <div className="relative p-6 px-6 overflow-hidden shrink-0 bg-white border-b border-slate-100">
              <div className="absolute top-0 right-0 w-32 h-32 bg-genbi-light rounded-full blur-3xl -translate-y-1/2 translate-x-1/2 opacity-60" />
              <div className="relative flex items-center justify-between mb-4">
                <div className="flex items-center gap-2">
                  <div className="w-8 h-8 relative">
                    <Image
                      src="/assets/logos/genbi.svg"
                      alt="GenBI Logo"
                      fill
                      sizes="32px"
                      className="object-contain"
                    />
                  </div>
                  <span className="text-sm font-bold text-slate-900 tracking-tight">
                    Menu Utama
                  </span>
                </div>
                <button
                  onClick={onClose}
                  aria-label="Tutup menu"
                  className="w-8 h-8 flex items-center justify-center rounded-full bg-slate-100 text-slate-900 hover:bg-red-50 hover:text-red-500 transition-colors"
                >
                  <X size={18} />
                </button>
              </div>
              <p className="text-[11px] font-semibold text-slate-900 uppercase tracking-widest leading-none">
                GenBI Jawa Timur
              </p>
            </div>

            {/* --- PRIMARY NAVIGATION ENGINE --- */}
            <div className="flex-1 overflow-y-auto px-4 py-6 no-scrollbar">
              <div className="flex flex-col gap-3">
                {siteConfig.navItems.map((link, i) => {
                  const isActive = pathname === link.href;
                  const dropdown = link.dropdown;
                  const isAccordion = Boolean(dropdown);
                  const isAccordionOpen =
                    dropdown != null && openDropdown === dropdown;
                  const submenu = periodLinks.map((item) => ({
                    key: item.href,
                    label: item.name,
                    href: item.href,
                  }));

                  {
                    /* --- DYNAMIC ICON RESOLVER --- */
                  }
                  let IconComponent = <LayoutGrid size={18} />;
                  if (link.href === "/") IconComponent = <Home size={18} />;
                  else if (link.href === "/profil")
                    IconComponent = <Users2 size={18} />;
                  else if (link.href === "/commissariat")
                    IconComponent = <MapPin size={18} />;
                  else if (link.href === "/awardee")
                    IconComponent = <Medal size={18} />;
                  else if (link.href === "/news")
                    IconComponent = <Newspaper size={18} />;
                  else if (link.href === "/contact")
                    IconComponent = <PhoneCall size={18} />;

                  /*
                   * Isi dan gaya baris dipakai bersama oleh tautan biasa dan
                   * tombol popup, supaya "Hubungi Kami" tampil identik walau
                   * perannya berubah jadi pemicu popup.
                   */
                  const rowClass = cn(
                    "w-full flex items-center gap-4 p-4 rounded-2xl transition-all duration-200 border cursor-pointer",
                    isActive
                      ? "bg-white border-genbi-haze text-genbi-blue-hover shadow-md ring-1 ring-genbi-light"
                      : "bg-white border-slate-200/60 text-slate-900 shadow-sm",
                  );
                  const rowContent = (
                    <>
                      <div
                        className={cn(
                          "w-10 h-10 rounded-xl flex items-center justify-center shrink-0 transition-colors",
                          isActive
                            ? "bg-genbi-blue text-white shadow-lg shadow-genbi-blue/20"
                            : "bg-slate-50 text-genbi-blue",
                        )}
                      >
                        {IconComponent}
                      </div>
                      <span className="font-semibold text-base flex-1 text-left">
                        {link.label}
                      </span>
                      <ArrowUpRight
                        size={16}
                        className={cn(
                          "transition-all duration-300",
                          isActive
                            ? "opacity-100 translate-x-0.5 -translate-y-0.5 text-genbi-bright"
                            : "opacity-70 text-slate-900",
                        )}
                      />
                    </>
                  );

                  return (
                    <div key={link.href} className="flex flex-col">
                      <motion.div
                        initial={{ opacity: 0, x: 10 }}
                        animate={{ opacity: 1, x: 0 }}
                        transition={{ delay: i * 0.05 }}
                      >
                        {isAccordion ? (
                          <button
                            onClick={() =>
                              setOpenDropdown(
                                isAccordionOpen ? null : dropdown!,
                              )
                            }
                            className={cn(
                              "w-full flex items-center gap-4 p-4 rounded-2xl transition-all duration-200 border",
                              isAccordionOpen || isActive
                                ? "bg-white border-genbi-haze text-genbi-blue-hover shadow-md ring-1 ring-genbi-light"
                                : "bg-white border-slate-200/60 text-slate-900 shadow-sm",
                            )}
                          >
                            <div
                              className={cn(
                                "w-10 h-10 rounded-xl flex items-center justify-center shrink-0 transition-colors",
                                isAccordionOpen || isActive
                                  ? "bg-genbi-blue text-white shadow-lg"
                                  : "bg-slate-50 text-genbi-blue",
                              )}
                            >
                              {IconComponent}
                            </div>
                            <span className="font-semibold text-base flex-1 text-left">
                              {link.label}
                            </span>
                            <ChevronDown
                              size={18}
                              className={cn(
                                "transition-transform duration-300",
                                isAccordionOpen
                                  ? "rotate-180 text-genbi-blue"
                                  : "text-slate-900",
                              )}
                            />
                          </button>
                        ) : (
                          <>
                            {link.modal === "contact" ? (
                              <button
                                type="button"
                                onClick={handleOpenContact}
                                className={rowClass}
                              >
                                {rowContent}
                              </button>
                            ) : (
                              <Link
                                href={link.href}
                                onClick={onClose}
                                className={rowClass}
                              >
                                {rowContent}
                              </Link>
                            )}
                          </>
                        )}
                      </motion.div>

                      {/* --- COLLAPSIBLE SUB-MENU ARCHITECTURE --- */}
                      {isAccordion && (
                        <AnimatePresence>
                          {isAccordionOpen && (
                            <motion.div
                              initial={{ height: 0, opacity: 0 }}
                              animate={{ height: "auto", opacity: 1 }}
                              exit={{ height: 0, opacity: 0 }}
                              transition={{ duration: 0.3, ease: "easeInOut" }}
                              className="overflow-hidden"
                            >
                              <div className="grid grid-cols-2 gap-2 mt-3 px-2">
                                {submenu.length > 0 ? (
                                  submenu.map((item, index) => (
                                    <Link
                                      key={item.key}
                                      href={item.href}
                                      onClick={onClose}
                                      className={cn(
                                        "px-3 py-3 text-[11px] font-semibold bg-white border border-slate-200 rounded-xl text-slate-900 shadow-sm active:bg-genbi-light active:border-genbi-haze transition-all text-center flex items-center justify-center leading-tight",
                                        index === submenu.length - 1 &&
                                          submenu.length % 2 !== 0
                                          ? "col-span-2"
                                          : "",
                                      )}
                                    >
                                      {item.label}
                                    </Link>
                                  ))
                                ) : (
                                  <span className="col-span-2 px-3 py-3 text-[11px] text-slate-400 text-center">
                                    Belum ada data
                                  </span>
                                )}
                              </div>
                            </motion.div>
                          )}
                        </AnimatePresence>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>

            {/* --- FOOTER CONVERSION SECTION --- */}
            <div className="p-6 bg-white border-t border-slate-100 mt-auto">
              <button
                type="button"
                onClick={handleOpenContact}
                className="w-full flex items-center justify-between p-4 bg-slate-50 border border-slate-200 rounded-2xl group transition-all active:scale-[0.98] cursor-pointer"
              >
                <div className="flex flex-col text-left">
                  <span className="text-xs font-bold text-slate-900">
                    Butuh Bantuan?
                  </span>
                  <span className="text-[10px] text-slate-900 font-semibold">
                    Layanan Aspirasi Pengurus
                  </span>
                </div>
                <div className="w-8 h-8 rounded-full bg-white border border-slate-200 text-genbi-blue flex items-center justify-center shadow-sm group-hover:bg-genbi-blue group-hover:text-white transition-colors">
                  <ChevronRight size={16} />
                </div>
              </button>
            </div>
          </motion.div>
        </>
      )}
    </AnimatePresence>
  );
}
