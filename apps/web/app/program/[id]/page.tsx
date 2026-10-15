import type { Metadata } from "next";
import { connection } from "next/server";
import { notFound } from "next/navigation";

import { Navbar } from "@/components/navbar";
import { Footer } from "@/components/footer";
import { ProgramPublicView } from "@/components/program/ProgramPublicView";
import { publicProgramToViewModel } from "@/components/program/program-public-view-model";

import { getProgramById } from "@/lib/services/program.service";
import { isPublicProgramItem } from "@/lib/program-presentation.mjs";

/*
 * Halaman detail program kerja (redesign).
 *
 * Keputusan penting:
 * - Foto besar di atas DIHAPUS. Sebelumnya gambar pertama galeri dirender dua
 *   kali: sekali sebagai sampul raksasa di header, sekali lagi sebagai item
 *   pertama galeri. Kartu daftar proker sudah membawa peran sampul, jadi
 *   header di sini cukup teks: status, judul, dan metadata.
 * - Field yang tersedia dari API publik tapi belum pernah tampil kini
 *   ditampilkan: divisi dan format. Komisariat sengaja TIDAK ditampilkan atas
 *   permintaan pemilik produk.
 * - Tombol "Proposal Belum Tersedia" dan "Dokumentasi Belum Tersedia" DIHAPUS.
 *   API publik memang tidak pernah mengirim `linkProposalPdf` /
 *   `dokumentasiDrive` (berkas proposal/LPJ ada di tabel ProgramArtifact dan
 *   tidak diproyeksikan ke publik), jadi tombol mati itu hanya derau. Kalau
 *   suatu saat API mengirimkannya, tautan hidup dirender otomatis di bawah.
 * - Galeri memakai lightbox yang sama dengan galeri Berita beranda
 *   (ProgramGallery -> ImageLightbox), bukan gambar statis.
 *
 * Tata letak:
 * - Header adalah BAND lebar penuh. Latar bercakup biru bergradien
 *   (`genbi-ink -> genbi-blue-hover -> genbi-blue`) mengikuti hero halaman
 *   komisariat, atas permintaan pemilik produk; sebelumnya band ini putih
 *   polos dan dianggap terlalu datar. Karena band sudah berwarna, pemisahnya
 *   tidak lagi butuh garis bawah.
 * - Teks di band serba terang: judul putih, label metadata `genbi-haze`, nilai
 *   putih, dan chip status memakai versi tembus cahaya.
 * - Isi di bawah band TIDAK lagi berupa kartu terpisah yang mengambang:
 *   permukaannya putih lebar penuh, menempel langsung di bawah band, dengan
 *   garis pemisah antar section. Halaman juga berlatar putih (bukan
 *   `genbi-soft`) supaya permukaan isi benar-benar putih sampai ke tepi.
 *   Panel KPI/Dampak/Evaluasi menjadi kolom kanan tanpa kartu dan tanpa latar;
 *   jaraknya dari kolom kiri dijaga `lg:gap-x-12` sehingga tidak menempel ke
 *   galeri.
 *
 * Revisi terakhir (permintaan pemilik produk):
 * - Band header memakai latar biru seperti halaman komisariat; section isi di
 *   bawahnya berlatar putih penuh.
 * - Chip status ikut menyesuaikan: "Terlaksana" memakai lampu hijau tembus
 *   cahaya di atas biru, bukan blok hijau muda (yang tadinya hanya cocok di
 *   latar putih). Tombol "Kembali ke Program" memakai tone terang lewat
 *   `BackLink tone="light"`.
 * - Metadata diberi garis atas, jarak antarbagian, dan nilai tebal supaya
 *   terbaca tegas, bukan baris kecil yang tenggelam di band. Sejak band
 *   menjadi biru, nilainya putih dan labelnya `genbi-haze`.
 *
 * Detail pass:
 * - Judul kini elemen paling atas; chip status "Terlaksana" dipindah ke bawah
 *   judul (permintaan pemilik produk).
 * - Tombol kembali memakai riwayat peramban lewat `BackLink`: kembali
 *   ke halaman sebelumnya, dengan fallback ke halaman komisariat saat halaman
 *   dibuka langsung.
 * - Penghitung foto di header galeri menjadi chip kecil, bukan teks abu yang
 *   mengambang jauh dari judul.
 * - Format dan divisi dirapikan tampilannya lewat `formatLabel` lokal dan
 *   `divisionLabel` yang sama dengan panel komisariat ("offline" -> "Offline",
 *   "kesma" -> "Kesma", "psdm" -> "PSDM").
 * - Penomoran KPI memakai `genbi-blue-hover`, biru yang lebih gelap, supaya
 *   kontras teks 14px di latar terang lolos ambang WCAG AA.
 * - Heading di kolom kanan memakai warna yang sama dengan heading kolom kiri
 *   (near-black) supaya satu warna judul + satu aksen; ikon dan penomoran
 *   tetap biru.
 * - Kolom kanan diberi `lg:pt-4` supaya judul pertamanya sejajar dengan
 *   judul pertama kolom kiri.
 *
 * Refactor pratinjau (#T3):
 * - Seluruh markup presentasi kini hidup di
 *   `components/program/ProgramPublicView.tsx` supaya halaman pratinjau admin
 *   memakai tampilan yang SAMA PERSIS. Berkas ini tinggal memuat data publik,
 *   menegakkan filter `PUBLISHED`, dan membungkusnya dengan Navbar/Footer.
 *   Tidak ada perubahan tampilan yang dimaksudkan dari pemindahan ini.
 */
export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>;
}): Promise<Metadata> {
  await connection();
  const { id } = await params;
  const program = await getProgramById(id);
  if (!program) {
    return {
      title: "Program kerja tidak ditemukan | GenBI Jatim",
      robots: { index: false, follow: false },
    };
  }

  const description =
    typeof program.description === "string" && program.description.length > 0
      ? program.description.slice(0, 160)
      : `Program kerja GenBI Jatim: ${program.title}.`;

  return {
    title: `${program.title} | Program Kerja GenBI Jatim`,
    description,
  };
}

export default async function ProgramDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  await connection();
  const { id } = await params;
  const data = await getProgramById(id);

  /*
   * Filter publik TIDAK dilonggarkan: Program Kerja non-PUBLISHED (atau
   * dibatalkan) tetap 404 di sini. Pratinjau operator memakai jalur CMS
   * terpisah dengan sesi.
   */
  if (!data || !isPublicProgramItem(data)) {
    notFound();
  }

  return (
    <div className="flex min-h-screen flex-col bg-white text-slate-900 selection:bg-genbi-haze selection:text-genbi-ink">
      <Navbar />

      <main className="relative z-10 flex-1">
        <ProgramPublicView program={publicProgramToViewModel(data)} />
      </main>

      <Footer />
    </div>
  );
}
