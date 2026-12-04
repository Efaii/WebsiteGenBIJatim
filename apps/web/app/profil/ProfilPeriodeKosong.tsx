import { Navbar } from "@/components/navbar";
import { Footer } from "@/components/footer";
import {
  StatusPageBand,
  StatusPageLink,
  StatusPageMain,
} from "@/components/StatusPage";
import { periodSlug } from "@/lib/services/period.service";

/**
 * Halaman penuh untuk periode profil yang belum punya data publik.
 *
 * Kenapa satu halaman penuh, bukan catatan kecil di dalam hero:
 * Sebelumnya periode kosong tetap menampilkan judul besar, lalu menempelkan
 * keterangan "data belum tersedia" di tengah hero. Hasilnya terbaca seperti
 * halaman rusak: judul menjanjikan periode 2026/2027, sementara isi di bawahnya
 * milik periode lain. Sekarang periode kosong berhenti di satu pesan saja,
 * dengan satu jalan keluar yang jelas.
 *
 * Halaman ini adalah asal pola visual halaman status situs (label kecil, judul
 * besar, satu kalimat penjelas, satu tombol, lalu angka raksasa samar sebagai
 * tekstur latar). Pola itu sekarang hidup di `components/StatusPage.tsx` supaya
 * halaman 404 dan galat global memakai kerangka yang sama persis; berkas ini
 * tetap ada dan tetap menangani kasus periode kosong, hanya markup-nya tidak
 * lagi diduplikasi di sini.
 *
 * Catatan tema: memakai chrome situs yang sama dengan halaman publik lain
 * (Navbar dan Footer dirender di sini, bukan di root layout) supaya pengguna
 * tetap punya navigasi.
 */
export function ProfilPeriodeKosong({
  period,
  recommendedPeriod,
}: {
  /** Periode yang sedang dibuka dan belum berisi data, mis. `2026/2027`. */
  period: string;
  /** Periode lain yang sudah berisi data, dipakai sebagai tombol utama. */
  recommendedPeriod: string | null;
}) {
  const ctaHref = recommendedPeriod ? `/profil/${periodSlug(recommendedPeriod)}` : "/";
  const ctaLabel = recommendedPeriod ? `Cek Periode ${recommendedPeriod}` : "Kembali ke Beranda";

  return (
    <div className="flex min-h-screen flex-col bg-white text-slate-900">
      <Navbar />

      <StatusPageMain
        eyebrow={`Periode ${period}`}
        title="Data Periode Ini Belum Tersedia"
        description={
          <>
            Data kepengurusan, program kerja, dan dokumentasi kegiatan GenBI Jawa Timur untuk
            periode {period} belum dipublikasikan.
            {recommendedPeriod
              ? ` Silakan telusuri periode ${recommendedPeriod} untuk melihat profil lengkap, visi dan misi, serta capaian yang sudah terdokumentasi.`
              : " Silakan kembali ke beranda untuk menelusuri halaman lain yang sudah tersedia."}
          </>
        }
        texture={period}
        actions={<StatusPageLink href={ctaHref} label={ctaLabel} />}
      />

      <StatusPageBand />

      <Footer />
    </div>
  );
}
