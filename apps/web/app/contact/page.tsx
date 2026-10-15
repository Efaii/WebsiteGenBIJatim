import { redirect } from "next/navigation";
import { CONTACT_HASH } from "@/config/contact";

/**
 * Rute lama `/contact`.
 *
 * Halaman kontak yang lama dihapus: informasi kontak sekarang tampil sebagai
 * popup "Hubungi Kami" (lihat `ContactModalProvider`) yang bisa dibuka dari
 * navbar, menu mobile, dan footer di halaman mana pun.
 *
 * Rute ini tetap ada supaya tautan lama (bookmark, hasil pencarian, atau
 * tautan luar) tidak berakhir 404: pengunjung dialihkan ke beranda sekaligus
 * membuka popup lewat fragmen `#hubungi-kami`.
 */
export default function ContactPage() {
  redirect(`/${CONTACT_HASH}`);
}
