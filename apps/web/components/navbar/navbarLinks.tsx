"use client";

import Link from "next/link";
import { cn } from "@/lib/utils";
import { useContactModal } from "@/components/contact/ContactModalProvider";
import type { NavDropdown, NavItem } from "@/config/site";

/**
 * NavbarLinks Component
 * * Purpose: Renders the primary desktop navigation interface and megamenu systems.
 * Architecture:
 * - Dropdown System: hover-triggered megamenu that lists the public periods
 *   (Profil). Komisariat deliberately renders as a plain link so visitors see
 *   the /commissariat page first instead of jumping to a campus detail.
 * - State Management: synchronizes active styling from the current `pathname`.
 *
 * Skala tipografi dibuat bertingkat: 15px di md, 17px di lg ke atas. Pada 768px
 * enam label dengan huruf 17px tidak muat satu baris, jadi ukuran penuh baru
 * dipakai mulai lg. Jarak antar menu juga mengikuti: rapat di md, lega di lg.
 */

type PeriodLink = { name: string; href: string };

type NavbarLinksProps = {
  pathname: string;
  navItems: NavItem[];
  periodLinks: PeriodLink[];
};

const EMPTY_LABEL: Record<NavDropdown, string> = {
  profil: "Belum ada periode",
};

/** Kelas bersama untuk setiap item navigasi: ukuran, padding, dan area klik. */
const ITEM_BASE =
  "px-1.5 py-2 lg:px-3 text-[15px] lg:text-[17px] transition-colors flex items-center gap-1.5";

export function NavbarLinks({
  pathname,
  navItems,
  periodLinks,
}: NavbarLinksProps) {
  const { openContact } = useContactModal();

  return (
    <div className="hidden lg:flex items-center gap-3 lg:gap-7 xl:gap-9">
      <div className="flex items-center gap-3 lg:gap-7 xl:gap-9">
        {navItems.map((link) => {
          if (link.dropdown) {
            const items = periodLinks.map((item) => ({
              key: item.href,
              name: item.name,
              href: item.href,
            }));
            const isDropdownActive = pathname.startsWith(link.href);
            return (
              <div
                key={link.href}
                className="relative group h-full flex items-center"
              >
                <Link
                  href={link.href}
                  className={cn(
                    ITEM_BASE,
                    "font-medium relative after:absolute after:bottom-1 after:left-0 after:right-0 after:h-0.5",
                    isDropdownActive
                      ? cn("font-bold", "text-genbi-blue after:bg-current")
                      : "text-slate-900 hover:text-genbi-blue",
                  )}
                >
                  {link.label}
                  <svg
                    className="h-3.5 w-3.5 opacity-90 transition-transform group-hover:rotate-180 lg:h-4 lg:w-4"
                    fill="none"
                    viewBox="0 0 24 24"
                    stroke="currentColor"
                  >
                    <path
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      strokeWidth={2}
                      d="M19 9l-7 7-7-7"
                    />
                  </svg>
                </Link>

                {/* --- MEGAMENU OVERLAY INTERFACE --- */}
                {/*
                 * Jarak `pt-8` (32px) bukan nilai bebas: panel ini digantung
                 * dari `top-full` KOTAK LINK Profil, bukan dari tepi bawah bar.
                 * Link 17px dengan `py-2` berakhir ~27px di atas tepi bar 96px,
                 * jadi `pt-4` yang lama (16px) akan membuat panel menyelip KE
                 * DALAM navbar. 32px menaruh tepi atas panel tepat di bawah bar
                 * (sisa ~5px, sama seperti sebelum revisi tinggi).
                 * Ikut ditinjau bila tinggi navbar berubah.
                 */}
                <div className="absolute right-0 top-full pt-8 opacity-0 invisible translate-y-2 group-hover:opacity-100 group-hover:visible group-hover:translate-y-0 transition-all duration-300 w-72 z-50">
                  <div className="bg-white/95 backdrop-blur-xl border border-slate-100 rounded-2xl overflow-hidden shadow-xl p-2 flex flex-col gap-1">
                    <div className="max-h-[300px] overflow-y-auto custom-scrollbar">
                      {items.length > 0 ? (
                        items.map((item) => (
                          <Link
                            key={item.key}
                            href={item.href}
                            className="block px-4 py-2.5 text-[15px] text-slate-900 hover:bg-genbi-blue hover:text-white rounded-full transition-colors"
                          >
                            {item.name}
                          </Link>
                        ))
                      ) : (
                        <span className="block px-4 py-2.5 text-[15px] text-slate-400">
                          {EMPTY_LABEL[link.dropdown]}
                        </span>
                      )}
                    </div>
                    <div className="h-px bg-slate-100 my-1"></div>
                    <Link
                      href={link.href}
                      className="block px-4 py-2 text-xs text-center text-genbi-blue hover:bg-genbi-blue hover:text-white rounded-full font-bold uppercase tracking-wider transition-colors"
                    >
                      Lihat Semua
                    </Link>
                  </div>
                </div>
              </div>
            );
          }

          {
            /* --- STANDARD NAVIGATION INTERFACE --- */
          }
          const itemClass = cn(
            ITEM_BASE,
            "font-medium relative after:absolute after:bottom-1 after:left-0 after:right-0 after:h-0.5 after:transition-opacity",
            pathname === link.href
              ? cn(
                  "font-bold after:opacity-100",
                  "text-genbi-blue after:bg-genbi-blue",
                )
              : "text-slate-900 hover:text-genbi-blue after:opacity-0",
          );

          /*
           * Item yang punya `modal` tidak bernavigasi: ia tombol yang membuka
           * popup kontak, jadi pengunjung tetap berada di halaman yang sedang
           * dibaca (mis. halaman profil).
           */
          if (link.modal === "contact") {
            return (
              <button
                key={link.href}
                type="button"
                onClick={openContact}
                className={cn(itemClass, "cursor-pointer")}
              >
                {link.label}
              </button>
            );
          }

          return (
            <Link key={link.href} href={link.href} className={itemClass}>
              {link.label}
            </Link>
          );
        })}
      </div>
    </div>
  );
}
