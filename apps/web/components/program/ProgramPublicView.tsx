import {
  ArrowLeft,
  ClipboardList,
  ExternalLink,
  Image as ImageIcon,
  ListChecks,
  Newspaper,
  Target,
  Trophy,
} from "lucide-react";
import Link from "next/link";

import { BackLink } from "@/components/BackLink";
import { ProgramGallery } from "@/components/program/ProgramGallery";
import { ProgramRichText } from "@/components/program/ProgramRichText";
import { FadeIn, SlideUp } from "@/components/MotionWrapper";
import { cn } from "@/lib/utils";
import {
  MISSING_VALUE,
  unwrapSoftLineBreaks,
  type ProgramDetailSectionKey,
  type ProgramExecutionTone,
  type ProgramPublicViewModel,
} from "@/components/program/program-public-view-model";

/**
 * Presentasi publik Program Kerja — SATU komponen untuk dua pemakai.
 *
 * - Halaman publik `/program/[id]` (`preview={false}`) membungkusnya dengan
 *   Navbar/Footer dan hanya menerima data yang lolos filter `PUBLISHED`.
 * - Halaman pratinjau admin (`preview`) memakai komponen yang sama persis,
 *   tetapi datanya dari kontrak CMS sehingga Program Kerja belum terbit pun
 *   punya bentuk publik yang bisa ditinjau.
 *
 * Keputusan desain yang dipertahankan dari halaman publik (lihat riwayat di
 * `app/program/[id]/page.tsx`):
 * - Foto besar di atas DIHAPUS; tidak ada sampul ganda. Daftar proker sudah
 *   hidup di halaman komisariat, jadi band header hanya teks: judul, chip
 *   status, dan metadata.
 * - Band header adalah pita biru bergradien penuh
 *   (`genbi-ink -> genbi-blue-hover -> genbi-blue`) seperti hero komisariat;
 *   teksnya serba terang dan chip status memakai versi tembus cahaya.
 * - Judul adalah elemen paling atas; chip status pelaksanaan di bawahnya.
 * - Isi di bawah band berlatar putih penuh, menempel tanpa celah/kartu;
 *   panel KPI/Dampak/Evaluasi menjadi kolom kanan tanpa kartu.
 * - Galeri memakai lightbox yang sama dengan Berita beranda
 *   (`ProgramGallery` -> `ImageLightbox`), bukan gambar statis.
 * - Komisariat sengaja TIDAK ditampilkan.
 *
 * Perbedaan satu-satunya antar-mode adalah KEJUJURAN field kosong: mode
 * pratinjau menampilkan `Belum diisi` supaya operator melihat bagian mana yang
 * belum lengkap sebelum menerbitkan, sedangkan permukaan publik menyembunyikan
 * metadata yang memang kosong (seperti perilaku yang sudah tayang).
 */

const META_LABEL =
  "text-[11px] font-semibold uppercase tracking-wider text-genbi-haze";
const META_VALUE = "mt-1 text-[15px] font-bold text-white md:text-base";

const LINK_BUTTON_BASE =
  "inline-flex h-11 w-full items-center justify-center gap-2 rounded-full px-5 text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-genbi-blue/60 focus-visible:ring-offset-2";

const SECTION_HEADING =
  "font-heading text-xl font-bold tracking-tight text-slate-900 md:text-2xl";

/*
 * Chip status dirender di dalam pita biru, jadi warnanya versi tembus cahaya
 * "on-dark": maknanya tetap (hijau = terlaksana, netral = akan datang, merah =
 * dibatalkan) tetapi kontras teksnya lolos di atas gradien biru.
 */
const EXECUTION_CHIP_CLASS: Record<ProgramExecutionTone, string> = {
  done: "border-emerald-200/60 bg-emerald-400/25 text-white",
  ongoing: "border-white/30 bg-white/15 text-white",
  upcoming: "border-white/20 bg-white/5 text-white",
  cancelled: "border-red-200/50 bg-red-400/20 text-white",
};

const SECTION_META: Record<
  ProgramDetailSectionKey,
  { label: string; icon: typeof Target }
> = {
  kpi: { label: "KPI / Target", icon: Target },
  dampak: { label: "Dampak", icon: Trophy },
  evaluasi: { label: "Evaluasi", icon: ClipboardList },
};

const LINK_SECTION_LABEL: Record<"proposal" | "drive", string> = {
  proposal: "Lihat Proposal (PDF)",
  drive: "Dokumentasi GDrive",
};

/*
 * Teks KPI/Dampak/Evaluasi dirender lewat `ProgramRichText` — SATU renderer
 * untuk dua jalur:
 *
 * - HTML teks kaya tersanitasi (KPI/Target, Dampak, Evaluasi dari editor
 *   bersama) dirender dengan gaya p/ul/ol/li eksplisit, sehingga daftar
 *   bernomor hasil editor tampil sebagai daftar.
 * - Teks polos warisan hasil rekonsiliasi ("1. ... 2. ...") tetap lewat cabang
 *   lama: item bernomor dirapikan menjadi baris bernomor dan sisanya menjadi
 *   paragraf.
 *
 * Pemisahan ini yang membuat penulisan baru tidak merusak tampilan data lama,
 * dan sebaliknya cabang warisan tidak pernah dijalankan atas HTML.
 */

export function ProgramPublicView({
  program,
  preview = false,
  backTo,
  className,
}: {
  program: ProgramPublicViewModel;
  /** Mode admin: field kosong ditandai `Belum diisi`, bukan disembunyikan. */
  preview?: boolean;
  /**
   * Tautan kembali eksplisit. Halaman publik tidak memakainya (memakai
   * `BackLink` yang kembali ke riwayat peramban); pratinjau admin memakai ini
   * supaya selalu pulang ke halaman kelola, bukan ke riwayat peramban.
   */
  backTo?: { label: string; href: string };
  className?: string;
}) {
  const missing = (value: string | null) =>
    value ?? (preview ? MISSING_VALUE : null);

  const metaEntries = [
    { key: "tanggal", label: "Tanggal", value: program.schedule },
    { key: "format", label: "Format", value: program.format },
    { key: "divisi", label: "Divisi", value: program.division },
  ].filter((entry) => entry.value !== null || preview);

  const detailSections = program.detailSections.filter(
    (section) => preview || (section.content && section.content.trim().length > 0),
  );

  const fileLinks: Array<{ key: "proposal" | "drive"; href: string }> = [
    { key: "proposal", href: program.proposalUrl ?? "" },
    { key: "drive", href: program.driveUrl ?? "" },
  ].filter((link) => link.href.length > 0) as Array<{
    key: "proposal" | "drive";
    href: string;
  }>;

  return (
    <div className={cn("text-slate-900", className)}>
      {/*
        BAND HEADER: pita biru bergradien, sama persis dengan hero halaman
        komisariat (`data-section="komisariat-hero"`): gradien
        `genbi-ink -> genbi-blue-hover -> genbi-blue`, teks putih, tanpa garis
        bawah karena warna itu sendiri yang memisahkan band dari isi. Padding
        atas disesuaikan pemakainya (`pt` publik untuk navbar tetap); dalam
        pratinjau admin pemakainya menambahkan `pt` sendiri karena tidak ada
        navbar publik.
      */}
      {/*
        Komisariat sengaja TIDAK ditampilkan (keputusan pemilik produk).
        `data-section="program-hero"` menandai pita ini supaya bisa diperiksa
        sebagai band publik yang nyata, bukan sekadar <header> pertama di DOM
        (panel admin juga punya <header>).
      */}
      <header
        data-section="program-hero"
        className={cn(
          "bg-gradient-to-br from-genbi-ink via-genbi-blue-hover to-genbi-blue text-white",
          /*
           * Padding atas publik memberi ruang untuk navbar tetap; panel admin
           * sudah punya header sendiri, jadi pratinjau memakai padding biasa
           * supaya band tidak menggantung.
           */
          preview ? "pb-10 pt-10 md:pb-12 md:pt-14" : "pb-12 pt-28 md:pb-16 md:pt-36",
        )}
      >
        <div className="container mx-auto max-w-7xl px-4 md:px-6">
          {backTo ? (
            <Link
              href={backTo.href}
              className="group inline-flex items-center gap-2 rounded-sm text-sm font-semibold text-white/85 transition-colors hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/70 focus-visible:ring-offset-2"
            >
              <ArrowLeft
                size={16}
                className="transition-transform group-hover:-translate-x-0.5"
              />
              {backTo.label}
            </Link>
          ) : (
            <BackLink
              label="Kembali"
              fallbackHref="/commissariat"
              tone="light"
            />
          )}

          <FadeIn delay={0.05} className="mt-6">
            <div className="max-w-4xl">
              <h1 className="font-heading text-3xl font-bold leading-tight tracking-tight text-white md:text-4xl lg:text-5xl">
                {program.title}
              </h1>

              {/*
                Keterangan status sengaja di BAWAH judul supaya judul menjadi
                elemen paling atas (permintaan pemilik produk).
              */}
              <span
                className={cn(
                  "mt-5 inline-flex items-center rounded-full border px-3 py-1 text-[11px] font-bold uppercase tracking-wider",
                  EXECUTION_CHIP_CLASS[program.executionTone],
                )}
              >
                {program.executionLabel}
              </span>

              {/*
                Metadata: garis atas + pemisah vertikal antarbagian di layar
                lebar, nilai putih tebal. Komisariat tidak ditampilkan.
              */}
              {metaEntries.length > 0 && (
                <dl className="mt-7 grid grid-cols-2 gap-x-6 gap-y-5 border-t border-white/25 pt-6 sm:flex sm:flex-nowrap sm:gap-0 sm:divide-x sm:divide-white/25">
                  {metaEntries.map((entry) => (
                    <div
                      key={entry.key}
                      className="sm:px-8 sm:first:pl-0 sm:last:pr-0"
                    >
                      <dt className={META_LABEL}>{entry.label}</dt>
                      <dd
                        className={cn(
                          META_VALUE,
                          entry.value === null && "italic text-genbi-haze",
                        )}
                      >
                        {missing(entry.value)}
                      </dd>
                    </div>
                  ))}
                </dl>
              )}
            </div>
          </FadeIn>
        </div>
      </header>

      {/*
        PERMUKAAN ISI: putih lebar penuh, menempel langsung di bawah band
        (tanpa celah, tanpa radius, tanpa bayangan). Pemisah antarbagian
        memakai garis `divide`. Kolom kanan tampil polos tanpa kartu dan tanpa
        latar; jarak `lg:gap-x-12` menjaga galeri tidak menempel ke panel
        KPI/Dampak/Evaluasi.
      */}
      <div className="border-b border-genbi-line bg-white">
        <div className="container mx-auto max-w-7xl px-4 md:px-6">
          <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_320px] lg:gap-x-12">
            <div className="divide-y divide-genbi-line">
              <section aria-labelledby="deskripsi-kegiatan" className="py-8 md:py-10">
                <SlideUp>
                  <h2 id="deskripsi-kegiatan" className={SECTION_HEADING}>
                    Deskripsi Kegiatan
                  </h2>
                  {/*
                    Penyebab "kelihatan setengah" bukan lebar kolom, tapi teks
                    deskripsi di database yang tersimpan dengan baris keras hasil
                    tempel dari dokumen, sehingga `whitespace-pre-line` memaksa
                    baris pendek. `unwrapSoftLineBreaks` menggabung baris tunggal
                    (jarak antarparagraf tetap dipertahankan). Batas 76ch disimpan
                    sebagai margin kanan yang disengaja, bukan menempel ke panel
                    KPI.
                  */}
                  <p className="mt-4 max-w-[76ch] whitespace-pre-line text-[15px] leading-relaxed text-slate-700 md:text-base">
                    {unwrapSoftLineBreaks(program.description) ||
                      (preview ? MISSING_VALUE : "Belum ada deskripsi.")}
                  </p>
                </SlideUp>
              </section>

              {/*
                Tujuan baru tersedia dari kontrak CMS (API publik belum
                memproyeksikannya). Karena itu bagian ini tidak muncul di
                permukaan publik sampai API mengirim `objectives`, tetapi tetap
                ditampilkan di pratinjau agar operator melihat kelengkapannya.
              */}
              {(preview || program.objectives.length > 0) && (
                <section aria-labelledby="tujuan-kegiatan" className="py-8 md:py-10">
                  <SlideUp>
                    <h2
                      id="tujuan-kegiatan"
                      className={cn(SECTION_HEADING, "flex items-center gap-2")}
                    >
                      <ListChecks
                        className="h-5 w-5 text-genbi-blue"
                        aria-hidden
                      />
                      Tujuan Kegiatan
                    </h2>
                    {program.objectives.length === 0 ? (
                      <p className="mt-4 text-sm italic text-slate-400">
                        {MISSING_VALUE}
                      </p>
                    ) : (
                      <ul className="mt-4 max-w-[76ch] list-disc space-y-2 pl-5 text-[15px] leading-relaxed text-slate-700 md:text-base">
                        {program.objectives.map((objective, index) => (
                          <li key={`${index}-${objective}`}>{objective}</li>
                        ))}
                      </ul>
                    )}
                  </SlideUp>
                </section>
              )}

              <section aria-labelledby="galeri-kegiatan" className="py-8 md:py-10">
                <SlideUp>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h2 id="galeri-kegiatan" className={SECTION_HEADING}>
                      Galeri Kegiatan
                    </h2>
                    {/*
                      Penghitung foto dibentuk sebagai chip kecil supaya terbaca
                      sebagai metadata yang disengaja, bukan teks abu yang
                      mengambang jauh dari judul di layar lebar.
                    */}
                    {program.gallery.length > 0 && (
                      <p className="inline-flex items-center rounded-full border border-genbi-line bg-genbi-soft px-3 py-1 text-xs font-semibold text-slate-700">
                        {program.gallery.length} foto
                      </p>
                    )}
                  </div>

                  {program.gallery.length > 0 ? (
                    <ProgramGallery images={program.gallery} className="mt-5" />
                  ) : (
                    <div className="mt-5 flex flex-col items-center justify-center rounded-thumb border border-dashed border-genbi-line bg-genbi-soft px-6 py-12 text-center">
                      <ImageIcon className="h-8 w-8 text-slate-300" />
                      <p className="mt-3 text-sm font-medium text-slate-500">
                        Belum ada foto dokumentasi untuk program ini.
                      </p>
                    </div>
                  )}
                </SlideUp>
              </section>
            </div>

            {/*
              lg:pt-4 menggeser isi rail turun 16px supaya judul pertamanya
              sejajar optis dengan judul pertama kolom kiri (padding atas kolom
              kiri 40px = p-6 rail 24px + 16px).
            */}
            {detailSections.length > 0 && (
              <aside className="flex flex-col border-t border-genbi-line lg:border-t-0 lg:pt-4">
                <div className="flex-1 divide-y divide-genbi-line/80">
                  {detailSections.map(({ key, content }) => {
                    const { label, icon: Icon } = SECTION_META[key];
                    return (
                      <section key={key} className="p-6">
                        <h2 className="flex items-center gap-2 text-sm font-bold text-slate-900">
                          <Icon
                            className="h-4 w-4 text-genbi-blue"
                            strokeWidth={2}
                          />
                          {label}
                        </h2>
                        <div className="mt-3">
                          <ProgramRichText
                            content={content}
                            emptyText={
                              preview ? MISSING_VALUE : "Belum ada keterangan."
                            }
                          />
                        </div>
                      </section>
                    );
                  })}
                </div>

                {/*
                  Tautan berkas hanya dirender saat datanya benar-benar ada.
                  API publik belum memproyeksikan proposal/LPJ/dokumentasi,
                  jadi saat ini blok ini tidak tampil dan tidak ada tombol mati.
                  Proposal/LPJ CMS bersifat privat, bukan bagian tampilan publik.
                */}
                {fileLinks.length > 0 && (
                  <div className="space-y-3 border-t border-genbi-line p-6">
                    {fileLinks.map((link) => (
                      <a
                        key={link.key}
                        href={link.href}
                        target="_blank"
                        rel="noopener noreferrer"
                        className={cn(
                          LINK_BUTTON_BASE,
                          link.key === "proposal"
                            ? "border border-genbi-line bg-white text-genbi-ink hover:border-genbi-bright hover:text-genbi-blue"
                            : "bg-genbi-blue text-white hover:bg-genbi-blue-hover",
                        )}
                      >
                        {link.key === "proposal" ? (
                          <Newspaper className="h-4 w-4 text-genbi-blue" />
                        ) : null}
                        {LINK_SECTION_LABEL[link.key]}
                        {link.key === "drive" ? (
                          <ExternalLink className="h-4 w-4" />
                        ) : null}
                      </a>
                    ))}
                  </div>
                )}
              </aside>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
