import Image from "next/image";
import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { Container } from "@/components/Container";
import { profileMediaSrc } from "@/lib/utils";
import { applyPeriodToken } from "@/lib/services/profile-content.mjs";
import type { ProfileContent } from "@/lib/services/profile-content.service";
import { ProfilCerita } from "./ProfilCerita";
import { ProfilHighlights } from "./ProfilHighlights";
import { ProfilStruktur } from "./ProfilStruktur";

/**
 * Seluruh isi halaman Profil satu periode, dari konten CMS.
 *
 * Sengaja komponen sinkron tanpa pengambilan data dan TANPA Navbar/Footer:
 * halaman publik (`ProfilView`) yang membungkusnya dengan kerangka situs,
 * sementara editor CMS memakai komponen yang sama persis untuk pratinjau. Karena
 * itu bentuk, warna, dan animasi pratinjau tidak mungkin berbeda dari halaman
 * aslinya.
 *
 * Token `{period}` disubstitusi di sini untuk `hero.periodLabel` dan
 * `labels.structureDescription`, jadi konten tidak perlu disunting saat periode
 * berganti.
 */
/** 1. Bagian judul hero Profil. Dipakai halaman publik dan pratinjau section CMS. */
export function ProfilHeroSection({
  hero,
  period,
}: {
  hero: ProfileContent["hero"];
  period: string;
}) {
  return (
    <section
      data-section="profil-hero"
      className="relative isolate overflow-hidden bg-gradient-to-br from-genbi-ink via-genbi-blue-hover to-genbi-blue pb-16 pt-32 text-white md:pb-20 md:pt-36"
    >
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -right-24 -top-28 h-[380px] w-[380px] rounded-full bg-white/10 blur-3xl"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -bottom-40 -left-24 h-[360px] w-[360px] rounded-full bg-genbi-cyan/10 blur-3xl"
      />
      <Container className="relative z-10 text-center">
        <nav
          aria-label="Breadcrumb"
          className="mx-auto mb-7 w-fit rounded-full border border-white/20 bg-white/10 px-5 py-2 text-sm text-white/90 backdrop-blur-sm"
        >
          <ol className="flex items-center gap-2">
            <li>
              <Link href="/" className="transition-colors hover:text-white">
                Beranda
              </Link>
            </li>
            <li aria-hidden="true">
              <ChevronRight size={15} />
            </li>
            <li aria-current="page" className="font-semibold text-genbi-yellow">
              Profil
            </li>
          </ol>
        </nav>
        <h1 className="mx-auto max-w-[58rem] text-balance font-heading text-[2rem] font-bold leading-[1.12] tracking-tight text-white md:text-[2.5rem] lg:text-[2.75rem]">
          {hero.heading}{" "}
          {/*
            Nama pendek tetap satu kelompok agar `text-balance` tidak memutus
            "GenBI Jawa Timur". Aksen CMS yang lebih panjang boleh membungkus
            di dalam kelompok, bukan terpotong pada layar kecil.
          */}
          <span className="inline-block max-w-full break-words text-genbi-yellow">
            {hero.accent}
          </span>{" "}
          {applyPeriodToken(hero.periodLabel, period)}
        </h1>
      </Container>
    </section>
  );
}

/** 2. Bagian Foto Utama, Visi & Misi Profil. Dipakai halaman publik dan pratinjau section CMS. */
export function ProfilVisiSection({
  labels,
  mainImage,
  vision,
  missions,
}: {
  labels: Pick<ProfileContent["labels"], "visionMission" | "vision" | "mission">;
  mainImage: ProfileContent["mainImage"];
  vision: string;
  missions: string[];
}) {
  return (
    <section
      data-section="profil-visi"
      className="bg-white py-20 md:py-24 lg:py-28"
    >
      <Container>
        <h2 className="text-center font-heading text-[1.75rem] font-bold tracking-tight text-slate-900 md:text-[2rem]">
          {labels.visionMission}
        </h2>

        <div className="mt-10 grid grid-cols-1 gap-8 md:mt-12 xl:grid-cols-2 xl:items-stretch xl:gap-14">
          <figure className="relative aspect-[16/10] w-full overflow-hidden rounded-media bg-genbi-light xl:aspect-auto">
            {/* Slot kosong dilewati supaya pratinjau editor tidak error. */}
            {mainImage.src !== "" && (
              <Image
                src={profileMediaSrc(mainImage.src)}
                alt={mainImage.alt}
                fill
                sizes="(max-width: 1279px) 90vw, 46vw"
                className="object-cover"
              />
            )}
          </figure>

          <div className="flex flex-col justify-center xl:py-1">
            <h3 className="font-heading text-xs font-extrabold uppercase tracking-[0.18em] text-slate-900">
              {labels.vision}
            </h3>
            <p className="mt-2 border-l-2 border-genbi-blue pl-4 text-base font-medium leading-relaxed text-genbi-ink md:text-[17px]">
              {vision}
            </p>

            <h3 className="mt-7 font-heading text-xs font-extrabold uppercase tracking-[0.18em] text-slate-900 xl:mt-6">
              {labels.mission}
            </h3>
            <ol className="mt-3 space-y-2.5">
              {missions.map((item, index) => (
                <li key={index} className="flex gap-3">
                  <span
                    aria-hidden="true"
                    className="pt-px font-heading text-sm font-bold tabular-nums text-genbi-blue"
                  >
                    {String(index + 1).padStart(2, "0")}
                  </span>
                  <span className="text-[14px] leading-snug text-genbi-ink md:text-[15px]">
                    {item}
                  </span>
                </li>
              ))}
            </ol>
          </div>
        </div>
      </Container>
    </section>
  );
}

export function ProfilSections({
  period,
  content,
}: {
  period: string;
  content: ProfileContent;
}) {
  const {
    hero,
    labels,
    mainImage,
    vision,
    missions,
    highlights,
    highlightPhotos,
    quote,
    divisions,
    story,
  } = content;

  return (
    <>
      <ProfilHeroSection hero={hero} period={period} />
      <ProfilVisiSection
        labels={labels}
        mainImage={mainImage}
        vision={vision}
        missions={missions}
      />

      {/* 3. Kegiatan terpilih, gaya FAQ. */}
      <ProfilHighlights
        heading={labels.activities}
        items={highlights}
        photos={highlightPhotos}
        quote={quote}
      />

      {/* 4. Struktur organisasi, gaya carousel. */}
      {divisions.length > 0 && (
        <ProfilStruktur
          heading={labels.structure}
          description={applyPeriodToken(labels.structureDescription, period)}
          divisions={divisions}
        />
      )}

      {/* 5. Cerita penutup + kolase. */}
      <ProfilCerita
        title={story.title}
        paragraphs={story.paragraphs}
        photos={story.photos}
      />
    </>
  );
}
