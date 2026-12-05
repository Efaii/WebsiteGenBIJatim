"use client";

import Image from "next/image";
import { FadeIn, SlideUp } from "@/components/MotionWrapper";
import { HeroVideo } from "@/components/home/HeroVideo";
import CountUp from "@/components/CountUp";
import { Container } from "@/components/Container";

/*
 * Lapisan visual hero.
 *
 * Nilainya sengaja ditulis sebagai konstanta bernama di sini, bukan token
 * global di globals.css: masing-masing hanya dipakai di satu tempat, jadi nama
 * global justru menambah kosakata token tanpa ada yang memakainya ulang.
 *
 * Pembagian tugasnya penting dan sengaja:
 * - HERO_TINT  memberi arah palet GenBI, jadi ia yang paling banyak dikurangi
 *              supaya warna asli foto (karpet merah) tidak mati menjadi mauve.
 * - HERO_SCRIM menjaga teks tetap terbaca. Ia justru dinaikkan DI PITA TEKS
 *              saja (28%-76%), dan diturunkan di luar pita itu, supaya langit
 *              dan karpet di tepi atas-bawah terlihat lebih hidup.
 *
 * Batasnya diukur, bukan diperkirakan: dengan teks putih, gabungan kedua lapis
 * di area teks tidak boleh turun di bawah ~65% opasitas, karena di situlah
 * kontras AA 4,5:1 mulai tembus. Rinciannya ada di laporan Fase 13.
 */
/** Tint biru di atas foto. Menyatukan warna foto kegiatan dengan palet GenBI. */
const HERO_TINT =
  "bg-gradient-to-br from-[#1674D1]/26 via-[#174AA8]/20 to-[#2DA9E6]/14";
/**
 * Scrim legibilitas: pita vertikal yang menjaga teks hero tetap terbaca.
 *
 * Pita dinaikkan dari 0.58 ke 0.66 saat baris kedua memakai aksen biru:
 * stop biru aksen lebih rendah kontrasnya daripada putih, dan dengan 0.58
 * kontras terburuk aksen jatuh ke ~2.8:1 di area peserta berbaju putih.
 * Dengan 0.66 dan stop aksen yang sekarang, kontras terburuknya ~3.3:1
 * (angka lengkapnya di HERO_HEADLINE_ACCENT).
 *
 * Saat video hero aktif, seluruh stop dinaikkan +0.06 (pita 0.72, tepi
 * 0.30/0.22) atas permintaan pemilik produk: frame video bergerak dan
 * sesekali lebih terang daripada poster, jadi pita legibilitas ikut naik.
 * Menaikkan opasitas scrim hanya menaikkan kontras teks, sehingga angka
 * 3.3:1 di atas tetap berlaku sebagai batas bawah, bukan nilai baru.
 */
const HERO_SCRIM =
  "bg-[linear-gradient(180deg,rgba(6,22,54,0.30)_0%,rgba(6,22,54,0.72)_28%,rgba(6,22,54,0.72)_76%,rgba(6,22,54,0.22)_100%)]";
/**
 * Peleburan tepi bawah hero ke section berikutnya.
 *
 * Diturunkan dari 70% ke 42%: lapisan ini tepat menutupi karpet merah di
 * bagian bawah foto, dan karena letaknya DI BAWAH area teks (teks berakhir di
 * y=653, lapisan ini mulai di y=772), menurunkannya tidak menyentuh kontras
 * teks sama sekali.
 */
const HERO_FLOOR = "bg-gradient-to-t from-[#0B2551]/42 to-transparent";
/*
 * Bayangan teks tipis. Ini TIDAK dihitung WCAG (kontras diukur dari warna teks
 * terhadap latar), tetapi menaikkan keterbacaan yang dirasakan di atas foto
 * yang tidak rata. Kontras terukurnya sendiri tetap dijaga oleh HERO_SCRIM.
 *
 * Aksen baris kedua tidak memakai ini karena `text-shadow` dilukis DI ATAS
 * background yang sudah di-clip ke huruf, jadi bayangannya akan menutupi
 * gradien. Padanannya `drop-shadow` di HERO_HEADLINE_ACCENT.
 */
const HERO_TEXT_SHADOW = "[text-shadow:0_1px_14px_rgba(6,22,54,0.5)]";

/*
 * Aksen gradien baris kedua judul ("untuk Indonesia").
 *
 * Gradien vertikal DI DALAM bentuk huruf (`background-clip: text`): pita atas
 * huruf tetap putih, pita bawah terisi biru. Ini bukan pengembalian ke "biru
 * rata" yang dulu ditolak (#1E63FF, ~2.2:1). Dengan gradien, hanya stop
 * terbawah yang perlu lulus ambang, dan stop itu dipilih dari keluarga
 * `genbi-bright` yang dicerahkan supaya tetap terbaca di atas scrim+tint:
 * - #5EA8FF / #4E97FF (stop bawah): kontras terukur 3.3:1 di titik terburuk
 *   (bahu peserta berbaju putih) dan 3.9-7.4:1 di sebaran titik lainnya,
 *   semuanya di atas ambang AA 3:1 untuk teks besar.
 * - #9CC8FF / #DCEAFF / #FFFFFF: makin ke atas, kontras makin tinggi.
 * Angka di atas dari pengukuran piksel halaman hasil render (1600x1000,
 * prefers-reduced-motion dipaksa supaya animasi masuk tidak ikut terukur).
 * Ini versi terpekat yang masih lulus AA; lebih gelap dari ini (mis.
 * #3B82F6) jatuh di bawah 3:1 meskipun scrim sudah 0.66.
 * Baris pertama tetap putih solid; aksen hanya di baris kedua.
 *
 * `text-shadow` dinonaktifkan di elemen ini (lihat HERO_TEXT_SHADOW) dan
 * diganti `drop-shadow` dengan blur setara, karena drop-shadow dilukis di
 * belakang glyph, bukan di atas background yang di-clip.
 */
const HERO_HEADLINE_ACCENT =
  "bg-[linear-gradient(180deg,#FFFFFF_44%,#DCEAFF_52%,#9CC8FF_60%,#6FB2FF_68%,#5EA8FF_78%,#4E97FF_92%)] bg-clip-text [-webkit-background-clip:text] text-transparent [text-shadow:none] [filter:drop-shadow(0_1px_14px_rgba(6,22,54,0.5))]";

export interface HeroContent {
  heading: { line1: string; line2: string };
  description: string;
  /** Nama peran statis yang dicetak tebal di ujung subteks. */
  highlights: string[];
  /** Pengganti media saat video dimatikan admin; tidak dirender selama video aktif. */
  poster: { src: string; alt: string };
  /**
   * `poster` di sini sudah tidak dibaca Hero/HeroVideo (foto hero dihapus dari
   * jalur video). Nilainya masih diisi kontrak konten CMS; hapus dari kontrak
   * hanya lewat perubahan yang disengaja pada slot `hero.video`.
   */
  video: { enabled: boolean; src: string; type: string; poster: string };
  /** Metrik statis yang menyatu dengan konten utama hero. */
  stats: { label: string; number: number; suffix: string }[];
}

/**
 * Hero beranda.
 *
 * Revisi terakhir (lihat ADR 0005):
 * - DUA CTA hero dihapus atas keputusan pemilik produk. Jangan ditambahkan lagi.
 * - Tumpukan teks jadi tiga bagian: judul, subteks, lalu blok statistik yang
 *   menyatu dengan konten utama. Statistik TIDAK lagi menempel di tepi bawah
 *   hero, dan tidak memakai kapsul putih.
 * - Baris kedua judul memakai aksen gradien putih ke biru terang DI DALAM
 *   huruf (lihat HERO_HEADLINE_ACCENT), bukan biru rata dan bukan cyan.
 * - Overlay dinaikkan sedikit kepekatannya agar lebih sinematik tanpa membuat
 *   media latar hilang.
 *
 * Lapisan media hero adalah VIDEO, bukan foto: gambar poster hanya dipakai
 * sebagai pengganti ketika admin mematikan video (`video.enabled` false),
 * sehingga pengunjung tidak pernah melihat foto diam di depan video.
 */
export function Hero({ content }: { content: HeroContent }) {
  const { heading, description, highlights, poster, video, stats } = content;
  const [first, second, third] = highlights;

  return (
    <section
      data-hero
      data-section="hero"
      className="relative isolate flex min-h-[100svh] w-full flex-col overflow-hidden bg-genbi-ink"
    >
      {/* --- LAPISAN MEDIA --- */}
      {/*
        Dua lapis, dengan poster SELALU di bawah:

        - Poster tampil di bawah 768px, saat video dimatikan admin, saat
          `prefers-reduced-motion`, dan selama frame pertama video belum siap.
          Karena itu tidak ada kedipan navy atau kotak kosong di lebar apa pun.
        - Video hanya dimuat mulai 768px. HeroVideo keluar lebih awal di layar
          sempit, jadi 2,4 MB tidak pernah diunduh ponsel sementara poster
          tetap terlihat.

        Poster memakai `hero-poster.webp` 1280x720 (127 KB), menggantikan
        `hero.JPG` 2041x1148 (591 KB) yang 4,6x lebih berat.
      */}
      <div className="absolute inset-0 z-0">
        <Image
          src={poster.src}
          alt={poster.alt}
          fill
          priority
          sizes="100vw"
          className="object-cover object-center"
        />

        <div className="absolute inset-0">
          <HeroVideo
            src={video.src}
            type={video.type}
            posterMode={!video.enabled}
          />
        </div>

        {/* Tint biru: warna dasar tetap memakai arah palet GenBI. */}
        <div className={`absolute inset-0 ${HERO_TINT}`} />
        {/*
          Scrim legibilitas berbentuk pita vertikal, kali ini dipudarkan
          kembali: pita rata 30%-70% supaya kontras sama di semua lebar
          viewport, dengan tepi atas dan bawah lebih terang agar foto/video
          tetap terlihat.
        */}
        <div className={`absolute inset-0 ${HERO_SCRIM}`} />
        {/* Peleburan ke section berikutnya. */}
        <div className={`absolute inset-x-0 bottom-0 h-32 ${HERO_FLOOR}`} />
      </div>

      <Container className="relative z-20 flex flex-1 flex-col">
        {/* --- TUMPUKAN TEKS: JUDUL, SUBTEKS, STATISTIK --- */}
        <div className="flex flex-1 flex-col items-center justify-center pb-16 pt-28 text-center md:pt-24">
          <SlideUp delay={0.1} className="w-full">
            <h1
              className={`font-heading text-[2.5rem] font-bold leading-[1.06] tracking-tight text-white sm:text-5xl md:text-6xl lg:text-[4.25rem] ${HERO_TEXT_SHADOW}`}
            >
              {heading.line1}
              <br />
              {/*
                Baris kedua memakai aksen gradien (lihat HERO_HEADLINE_ACCENT):
                pita atas huruf putih, pita bawah biru terang. Riwayat: baris
                ini pernah dicoba biru rata (`genbi-blue` / #1E63FF) dan ditolak
                karena kontras terukurnya hanya ~2.2:1. Gradien ini menyisakan
                sebagian besar glyph tetap putih (~11:1), dan hanya stop
                terbawah yang perlu lulus ambang AA.
              */}
              <span className={HERO_HEADLINE_ACCENT}>{heading.line2}</span>
            </h1>
          </SlideUp>

          <FadeIn delay={0.25} className="mt-5 w-full md:mt-6">
            <p
              className={`mx-auto max-w-[36rem] text-base leading-relaxed text-white/95 sm:text-base md:text-lg ${HERO_TEXT_SHADOW}`}
            >
              {description}{" "}
              <span className="font-semibold text-white">{first}</span>,{" "}
              <span className="font-semibold text-white">{second}</span>
              {third && (
                <>
                  {" "}
                  dan <span className="font-semibold text-white">{third}</span>
                </>
              )}
              .
            </p>
          </FadeIn>

          {/* --- STATISTIK: MENYATU DENGAN KONTEN UTAMA --- */}
          <FadeIn delay={0.4} className="w-full">
            <ul
              className={`mx-auto mt-10 grid w-full max-w-3xl grid-cols-3 divide-x divide-white/15 md:mt-12 ${HERO_TEXT_SHADOW}`}
            >
              {stats.map((stat) => (
                /*
                 * `justify-start` + tinggi label yang dikunci per breakpoint:
                 * label bisa satu baris ("AWARDEE") atau dua baris
                 * ("PROGRAM KERJA / TAHUN"). Tanpa tinggi tetap, angka pada
                 * kartu dua baris bergeser ke atas dan garis pemisah tidak
                 * sejajar. Tingginya dipatok agar ketiga angka selalu rata.
                 */
                <li
                  key={stat.label}
                  className="flex flex-col items-center justify-start gap-1 px-2 sm:px-6"
                >
                  <span className="font-heading text-2xl font-bold tabular-nums text-white sm:text-3xl md:text-[40px]">
                    <CountUp to={stat.number} suffix={stat.suffix} />
                  </span>
                  <span className="flex min-h-[2.5em] items-start justify-center text-center text-[10px] font-semibold uppercase leading-[1.25] tracking-[0.14em] text-white/75 md:min-h-[1.25em] md:text-[11px]">
                    {stat.label}
                  </span>
                </li>
              ))}
            </ul>
          </FadeIn>
        </div>
      </Container>
    </section>
  );
}
