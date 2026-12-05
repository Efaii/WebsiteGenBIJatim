import { Instagram, Youtube, Mail } from "lucide-react";
import { CONTACT_GMAIL_COMPOSE } from "./contact";

export const footerConfig = {
  identity: {
    name: "GenBI Jawa Timur",
    description: "Komunitas penerima Beasiswa Bank Indonesia yang berdedikasi sebagai Energi Untuk Negeri.",
    logo: "/assets/logos/genbi.svg",
    address: {
      title: "Sekretariat GenBI Jatim",
      line1: "Perpustakaan Bank Indonesia",
      line2: "Jl. Taman Mayangkara No.6, Surabaya, Jawa Timur",
    },
    support: {
      label: "Didukung Penuh Oleh",
      logo: "/assets/logos/bankIndonesiaBlue.svg",
    },
  },
  sections: [
    {
      id: "jelajahi",
      title: "Jelajahi",
      links: [
        { label: "Tentang Kami", href: "/profil" },
        { label: "Komisariat & Kampus", href: "/commissariat" },
        { label: "Database Awardee", href: "/awardee" },
        { label: "Berita Terkini", href: "/news" },
      ],
    },
    {
      id: "komisariat",
      title: "Mitra Komisariat",
      links: [
        { label: "Universitas Airlangga", href: "/commissariat/unair" },
        { label: "Institut Teknologi Sepuluh Nopember", href: "/commissariat/its" },
        { label: "Universitas Negeri Surabaya", href: "/commissariat/unesa" },
        { label: "UPN Veteran Jatim", href: "/commissariat/upnvjt" },
        { label: "Lihat Semua (9) →", href: "/commissariat", isBold: true },
      ],
    },
  ],
  socials: [
    {
      name: "Instagram",
      href: "https://www.instagram.com/genbi_jatim/",
      icon: Instagram,
    },
    {
      name: "YouTube",
      href: "http://youtube.com/@genbijawatimur3986",
      icon: Youtube,
    },
    {
      name: "Email",
      /*
       * Sama dengan kanal Gmail di popup "Hubungi Kami": membuka jendela tulis
       * Gmail dengan alamat tujuan terisi, bukan aplikasi mail bawaan.
       */
      href: CONTACT_GMAIL_COMPOSE,
      icon: Mail,
    },
  ],
  /*
   * Pintasan ini tidak lagi menuju halaman: ia membuka popup "Hubungi Kami"
   * (lihat ContactModalProvider) supaya pengunjung tidak kehilangan halaman
   * yang sedang dibaca.
   */
  contact: {
    label: "Butuh info beasiswa/kemitraan?",
    cta: "Hubungi Pengurus →",
  },
  bottom: {
    copyright: `© ${new Date().getFullYear()} Generasi Baru Indonesia Korkom Jawa Timur. All rights reserved.`,
  },
};
