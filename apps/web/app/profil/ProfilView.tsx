import { notFound } from "next/navigation";
import { connection } from "next/server";
import { Navbar } from "@/components/navbar";
import { Footer } from "@/components/footer";
import { pickRecommendedPeriod } from "@/lib/services/profile-content.mjs";
import {
  getProfileAvailability,
  getProfileDetail,
} from "@/lib/services/profile-content.service";
import { getPublicPeriods } from "@/lib/services/period.service";
import { ProfilPeriodeKosong } from "./ProfilPeriodeKosong";
import { ProfilSections } from "./ProfilSections";

/**
 * Halaman profil tingkat Korwil Jawa Timur.
 *
 * Urutannya: judul rata tengah (pemilih periode ada di navbar), tentang
 * koordinator (foto dan visi & misi), kegiatan terpilih gaya FAQ, struktur
 * organisasi gaya carousel, lalu cerita penutup. Seluruh isinya kini datang
 * dari CMS per periode lewat `GET /api/v1/profile/:slug`; tidak ada lagi konten
 * statis di `content/profil.ts`.
 *
 * Aturan periode:
 * - `/profil/[periode]` memakai periode dari URL (sudah divalidasi halaman
 *   pemanggil lewat daftar periode kanonik, slug tak dikenal tetap `notFound`).
 * - `/profil` memakai `latestPeriod` dari API profil, yaitu periode terbaru
 *   yang PUNYA konten, bukan periode pertama daftar kanonik.
 * - Kalau situs belum punya periode sama sekali, tidak ada yang bisa
 *   ditampilkan dan halaman menjadi `notFound`.
 *
 * Catatan kegagalan: error API dibiarkan naik ke `error.tsx` di atas. Halaman
 * ini sengaja TIDAK punya jatuhan ke periode lain atau konten statis — lebih
 * baik gagal terang-terangan daripada menampilkan angka periode yang salah.
 *
 * Catatan tema: halaman ini memakai tema terang yang sama dengan halaman
 * program dan komisariat. Komponen `AboutClient` lama tidak dipakai lagi di
 * sini, tapi TETAP dipakai halaman /about dan tidak boleh diubah.
 *
 * Catatan audit: judul halaman memakai bidang biru penuh dengan breadcrumb
 * yang mengikatnya ke navigasi, mengikuti rujukan halaman profil. Warna judul
 * putih dan aksen kuning memberi kontras yang jelas di atas gradien GenBI.
 *
 * Catatan periode kosong: bila periode aktif belum punya konten profil, fungsi
 * ini berhenti lebih awal dan mengembalikan `ProfilPeriodeKosong`.
 */
export default async function ProfilView({
  period,
}: {
  period: string | null;
}) {
  await connection();
  const availability = await getProfileAvailability();
  const canonical = await getPublicPeriods();
  const fallbackPeriod = canonical.defaultPeriod || canonical.periods[0] || null;

  const active = period ?? availability.latestPeriod ?? fallbackPeriod;

  if (!active) notFound();

  const { content } = await getProfileDetail(active);

  /*
   * Periode tanpa konten berhenti di satu halaman pesan, bukan hero yang
   * diikuti catatan kecil lalu isi periode lain. Lihat komentar
   * `ProfilPeriodeKosong` untuk alasannya.
   */
  if (content === null) {
    return (
      <ProfilPeriodeKosong
        period={active}
        recommendedPeriod={pickRecommendedPeriod(availability.availablePeriods, active)}
      />
    );
  }

  return (
    <div className="flex min-h-screen flex-col bg-white text-slate-900">
      <Navbar />

      <main className="flex-1">
        <ProfilSections period={active} content={content} />
      </main>

      <Footer />
    </div>
  );
}
