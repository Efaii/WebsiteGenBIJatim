/**
 * Data popup "Hubungi Kami".
 *
 * Popup ini menggantikan halaman `/contact`: dipicu dari navbar (dan pintasan
 * di footer/menu mobile) pada halaman mana pun, lalu tampil sebagai kartu di
 * tengah layar. Semua teks dan tautan kanal ada di file ini supaya perubahan
 * kontak tidak perlu menyentuh komponen UI.
 *
 * Kanal WhatsApp: nomor admin belum tersedia, jadi kedua barisnya ditandai
 * `pending`. Barisnya sengaja TIDAK bisa diklik dan diberi lencana "Segera"
 * agar tidak terbaca sebagai tautan rusak. Begitu nomornya ada, cukup isi
 * `href` lalu hapus `pending` pada baris yang bersangkutan.
 */

export type ContactChannelKind = "instagram" | "email" | "whatsapp";

export type ContactChannel = {
  id: string;
  kind: ContactChannelKind;
  /** Judul baris (tebal). */
  label: string;
  /** Baris kedua: nama akun, alamat, atau keterangan singkat. */
  value: string;
  /** Tautan keluar. Kosong berarti kanal belum tersedia. */
  href?: string;
  /** Alamat yang bisa disalin lewat tombol "Salin" di ujung baris. */
  copyValue?: string;
  pending?: boolean;
};

export const CONTACT_EMAIL = "genbisuramadubjn@gmail.com";

/**
 * Pintasan "tulis pesan" Gmail (`tf=cm` = compose mode): sekali klik, jendela
 * tulis Gmail terbuka dengan alamat tujuan sudah terisi, jadi pengunjung
 * tinggal menulis pesan dan mengirim. Dipakai oleh kanal Gmail di popup dan
 * ikon Email di footer supaya keduanya berperilaku sama.
 */
export const CONTACT_GMAIL_COMPOSE = `https://mail.google.com/mail/u/0/?fs=1&to=${CONTACT_EMAIL}&tf=cm`;

/**
 * Fragmen tautan dalam untuk membuka popup lewat URL, mis. `/#hubungi-kami`.
 * Dipakai rute lama `/contact` dan pendengar `hashchange` di provider.
 */
export const CONTACT_HASH = "#hubungi-kami";

export const contactChannels: ContactChannel[] = [
  {
    id: "instagram",
    kind: "instagram",
    label: "Instagram",
    value: "@genbi_jatim",
    href: "https://www.instagram.com/genbi_jatim/",
  },
  {
    id: "email",
    kind: "email",
    label: "Gmail",
    value: CONTACT_EMAIL,
    href: CONTACT_GMAIL_COMPOSE,
    copyValue: CONTACT_EMAIL,
  },
  {
    id: "whatsapp-1",
    kind: "whatsapp",
    label: "Admin Menyusul",
    value: "Kontak WhatsApp admin #1",
    pending: true,
  },
  {
    id: "whatsapp-2",
    kind: "whatsapp",
    label: "Admin Menyusul",
    value: "Kontak WhatsApp admin #2",
    pending: true,
  },
];

export const contactCopy = {
  eyebrow: "Kanal Resmi",
  title: "Hubungi Kami",
  description:
    "Tim GenBI Korkom Jawa Timur siap membantu. Pilih kanal yang paling nyaman untuk Anda.",
  listLabel: "Pilih kanal",
  footerNote: "Sekretariat GenBI Jawa Timur · Surabaya",
  closeLabel: "Tutup",
  primaryCta: { label: "Kirim Email", href: CONTACT_GMAIL_COMPOSE },
};
