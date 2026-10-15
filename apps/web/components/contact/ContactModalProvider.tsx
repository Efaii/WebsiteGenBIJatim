"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { ContactModal } from "./ContactModal";
import { CONTACT_HASH } from "@/config/contact";

/**
 * ContactModalProvider
 *
 * Menyediakan popup "Hubungi Kami" untuk seluruh halaman. Provider dipasang
 * sekali di `app/layout.tsx`, jadi navbar, menu mobile, dan footer cukup
 * memanggil `useContactModal().openContact()` — tidak perlu navigasi ke
 * halaman terpisah.
 *
 * Fragmen `#hubungi-kami` dipakai sebagai tautan dalam (deep link): rute lama
 * `/contact` dialihkan ke `/#hubungi-kami` sehingga tautan lama tetap
 * menampilkan informasi kontak. Saat popup ditutup, fragmennya dibersihkan
 * agar tidak terbuka lagi setelah halaman dimuat ulang.
 */

type ContactModalContextValue = {
  isContactOpen: boolean;
  openContact: () => void;
  closeContact: () => void;
};

const ContactModalContext = createContext<ContactModalContextValue | null>(null);

export function ContactModalProvider({ children }: { children: ReactNode }) {
  const [isContactOpen, setIsContactOpen] = useState(false);

  const openContact = useCallback(() => setIsContactOpen(true), []);

  const closeContact = useCallback(() => {
    setIsContactOpen(false);
    if (window.location.hash === CONTACT_HASH) {
      window.history.replaceState(
        null,
        "",
        `${window.location.pathname}${window.location.search}`,
      );
    }
  }, []);

  useEffect(() => {
    const syncFromHash = () => {
      if (window.location.hash === CONTACT_HASH) setIsContactOpen(true);
    };
    syncFromHash();
    window.addEventListener("hashchange", syncFromHash);
    return () => window.removeEventListener("hashchange", syncFromHash);
  }, []);

  const value = useMemo(
    () => ({ isContactOpen, openContact, closeContact }),
    [isContactOpen, openContact, closeContact],
  );

  return (
    <ContactModalContext.Provider value={value}>
      {children}
      <ContactModal isOpen={isContactOpen} onClose={closeContact} />
    </ContactModalContext.Provider>
  );
}

export function useContactModal() {
  const context = useContext(ContactModalContext);
  if (!context) {
    throw new Error(
      "useContactModal harus dipakai di dalam ContactModalProvider",
    );
  }
  return context;
}
