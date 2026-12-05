export type NavDropdown = "profil";

export type NavItem = {
  label: string;
  href: string;
  dropdown?: NavDropdown;
  /**
   * Bila diisi, item ini bukan tautan: ia membuka popup terkait di halaman
   * mana pun. `href` tetap dipakai sebagai identitas item (ikon menu mobile).
   */
  modal?: "contact";
};

const navItems: NavItem[] = [
  { label: "Beranda", href: "/" },
  { label: "Profil", href: "/profil", dropdown: "profil" },
  /*
   * Komisariat sengaja tanpa dropdown: pengunjung harus melewati halaman
   * /commissariat dulu, bukan langsung melompat ke detail kampus.
   */
  { label: "Komisariat", href: "/commissariat" },
  { label: "Awardee", href: "/awardee" },
  { label: "Berita", href: "/news" },
  /*
   * Hubungi Kami tidak lagi punya halaman sendiri: item ini membuka popup
   * kontak (lihat ContactModalProvider). `href` disimpan sebagai identitas.
   */
  { label: "Hubungi Kami", href: "/contact", modal: "contact" },
];

export const siteConfig = {
  name: "GenBI Jatim",
  description: "Energi Baru untuk Indonesia",
  navItems,
  links: {
    // Akun resmi Korkom Jawa Timur. Akun `@genbijatim` (tanpa garis bawah)
    // adalah akun berbeda — jangan tertukar.
    instagram: "https://www.instagram.com/genbi_jatim/",
  },
};
