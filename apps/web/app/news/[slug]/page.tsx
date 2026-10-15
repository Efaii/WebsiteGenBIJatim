import Image from "next/image";
import Link from "next/link";
import type { Metadata } from "next";
import { connection } from "next/server";
import { notFound } from "next/navigation";
import { ArrowRight } from "lucide-react";
import { Navbar } from "@/components/navbar";
import { Footer } from "@/components/footer";
import { Container } from "@/components/Container";
import {
  newsGalleryImages,
  NewsArticleBody,
  NewsArticleHeading,
} from "@/components/news/NewsArticlePresentation";
import { NewsGalleryCarousel } from "@/components/news/NewsGalleryCarousel";
import {
  getAllNews,
  getNewsBySlug,
  getRecentNews,
  newsAssetUrl,
  type PublicNewsSummary,
} from "@/lib/services/news.service";
import { categoryLabel, presentCategories } from "@/lib/news-category";

const imageUrl = (news: PublicNewsSummary) =>
  newsAssetUrl(news.images?.[0] ?? news.coverImage);

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  await connection();
  const { slug } = await params;
  const news = await getNewsBySlug(slug);
  if (!news) {
    return {
      title: "Berita tidak ditemukan | GenBI Jatim",
      robots: { index: false, follow: false },
    };
  }

  const cover = imageUrl(news);
  return {
    title: `${news.title} | GenBI Jatim`,
    description: news.excerpt,
    // openGraph diisi hanya bila ada cover: mendefinisikannya tanpa images akan
    // menggantikan objek OG dari root dan menghilangkan og:image default.
    ...(cover
      ? {
          openGraph: {
            title: news.title,
            description: news.excerpt,
            images: [cover],
          },
        }
      : {}),
  };
}

export default async function NewsDetailPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  await connection();
  const { slug } = await params;
  const news = await getNewsBySlug(slug);
  if (!news) notFound();

  const others = (await getRecentNews(5))
    .filter((item) => item.slug !== news.slug)
    .slice(0, 4);
  const gallery = newsGalleryImages(news.images ?? []);
  /*
   * Daftar Kategori diambil dari SELURUH berita terbit, bukan dari `others`
   * (yang hanya memuat <=5 berita). Kalau diambil dari `others`, blok berlabel
   * "Kategori" itu akan menampilkan daftar yang tidak lengkap dan karena itu
   * menyesatkan. Sumbernya sama dengan chip filter di `/news`, jadi isinya
   * pasti cocok dengan halaman arsip. Fetch ini memakai revalidate 60 detik
   * yang sama dengan `getRecentNews`, jadi tidak menambah beban baru.
   */
  const categories = presentCategories(await getAllNews());
  /* 1 berita besar + 3 berita ringkas; jumlahnya dipatok supaya kolom kanan
   * tidak memanjang tanpa batas ketika arsip berita bertambah. */
  const [leadStory, ...restStories] = others;

  return (
    <div className="flex min-h-screen flex-col bg-white font-sans text-slate-900">
      <Navbar />

      <main className="flex-1 pt-24 pb-24 md:pt-28 lg:pt-36">
        <Container>
          <div className="grid grid-cols-1 gap-x-10 gap-y-10 lg:grid-cols-12 lg:gap-x-12">
            {/*
              Baris 1: JUDUL + atribusi, selebar halaman (12 kolom).

              Judul sengaja tidak dibiarkan 8 kolom: pada layar lebar judul
              artikel ini memakan tiga baris di kolom sempit, sehingga tepi
              bawahnya jatuh jauh di bawah tepi atas sidebar dan "Berita
              Lainnya" tidak lagi sejajar dengan foto. Dengan judul selebar
              halaman, foto besar dan sidebar bisa mulai di GARIS YANG SAMA.

              Dipisah dari `NewsArticleHeader` karena komponen itu merangkai
              judul + galeri dalam satu blok; halaman ini perlu keduanya di
              baris grid yang berbeda. Komponennya sendiri tidak diubah, jadi
              pratinjau admin tetap memakai rangkaian judul + galeri yang sama.
            */}
            <header className="lg:col-span-12 lg:row-start-1">
              <NewsArticleHeading
                title={news.title}
                author={news.author}
                publisher={news.publisher}
                publishedAt={news.publishedAt}
              />
            </header>

            {/*
              Baris 2: FOTO BESAR (8 kolom) dan SIDEBAR (4 kolom) mulai
              bersama-sama. `mt-0` menghapus jarak baku galeri karena jarak
              antarbaris grid (`gap-y-10`) sudah menjadi pemisahnya; kalau
              dibiarkan, foto turun 32px dari tepi atas sidebar dan garis
              sejajarnya hilang lagi.
            */}
            <div className="lg:col-span-8 lg:row-start-2">
              <NewsGalleryCarousel
                images={gallery}
                title={news.title}
                className="mt-0"
              />
            </div>

            {/*
              Baris 3: isi artikel. WAJIB 8 kolom, bukan 12: sidebar menempati
              kolom 9-12 sampai baris 3 (`row-span-2`), jadi isi artikel yang
              dipaksa 12 kolom tidak punya ruang dan CSS Grid membuat 12 kolom
              implisit untuk menampungnya — seluruh grid ikut rusak (terukur:
              `grid-template-columns` menjadi 24 track dan kolom eksplisit
              menyusut jadi 0px). Lebarnya juga memang harus sama dengan foto.
            */}
            <div className="lg:col-span-8 lg:row-start-3">
              <NewsArticleBody content={news.content ?? ""} />
            </div>

            {/*
              Sidebar: mulai di baris 2 — GARIS YANG SAMA dengan foto besar —
              lalu membentang dua baris (`row-span-2`) supaya ia menemani teks
              sampai bawah, bukan berhenti di tengah artikel. Bentuk kartunya:
              SATU berita utama bergambar 16:9, lalu sisanya baris ringkas
              (thumbnail kecil + judul) — kalau keempatnya bergambar besar,
              kolom kanan menjadi dinding foto yang bersaing dengan foto utama
              artikel.

              Di bawah `lg` sidebar memang berada SETELAH isi berita: pembaca
              dari mesin pencari harus mendapat artikelnya lebih dulu, dan
              "Berita Lainnya" di tengah bacaan memotong alur.
            */}
            {others.length > 0 && (
              <aside className="lg:col-span-4 lg:col-start-9 lg:row-span-2 lg:row-start-2">
                <div className="lg:sticky lg:top-28">
                  <h2 className="text-lg font-bold tracking-tight text-slate-900">
                    Berita Lainnya
                  </h2>

                  {/* Berita utama sidebar: gambar lebar, penerbit, judul. */}
                  {leadStory && (
                    <Link
                      href={`/news/${leadStory.slug}`}
                      className="group mt-4 block border-b border-genbi-line pb-6"
                    >
                      {imageUrl(leadStory) && (
                        <div className="relative aspect-[16/9] w-full overflow-hidden rounded-media bg-genbi-light">
                          <Image
                            src={imageUrl(leadStory)!}
                            alt={leadStory.title}
                            fill
                            sizes="(max-width: 1024px) 100vw, 380px"
                            className="object-cover transition-transform duration-300 ease-out group-hover:scale-[1.02]"
                          />
                        </div>
                      )}
                      <div className="mt-3">
                        {leadStory.publisher ? (
                          <p className="text-xs font-semibold text-genbi-blue">
                            {leadStory.publisher}
                          </p>
                        ) : null}
                        <h3 className="mt-1 text-base font-bold leading-snug text-slate-900 transition-colors duration-200 group-hover:text-genbi-blue">
                          {leadStory.title}
                        </h3>
                      </div>
                    </Link>
                  )}

                  {/*
                    Sisa berita: baris ringkas. Judul DAN ringkasan dipotong dua
                    baris untuk semuanya, bukan hanya kalau judulnya pendek —
                    menebak panjang judul dari jumlah karakter rapuh dan membuat
                    tinggi antarbaris tidak rata.
                  */}
                  <div className="divide-y divide-genbi-line">
                    {restStories.map((item) => {
                      const cover = imageUrl(item);
                      return (
                        <Link
                          key={item.id}
                          href={`/news/${item.slug}`}
                          className="group flex items-start gap-3 py-5"
                        >
                          {cover ? (
                            <div className="relative h-[88px] w-[88px] shrink-0 overflow-hidden rounded-[6px] bg-genbi-light">
                              <Image
                                src={cover}
                                alt=""
                                fill
                                sizes="88px"
                                className="object-cover transition-transform duration-300 ease-out group-hover:scale-[1.04]"
                              />
                            </div>
                          ) : null}
                          <div className="min-w-0 flex-1">
                            {item.publisher ? (
                              <p className="text-xs font-semibold text-genbi-blue">
                                {item.publisher}
                              </p>
                            ) : null}
                            <h3 className="mt-1 line-clamp-2 text-sm font-bold leading-snug text-slate-900 transition-colors duration-200 group-hover:text-genbi-blue">
                              {item.title}
                            </h3>
                            {item.excerpt ? (
                              <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-slate-500">
                                {item.excerpt}
                              </p>
                            ) : null}
                          </div>
                        </Link>
                      );
                    })}
                  </div>

                  {/*
                    Kategori yang benar-benar ada di data (bukan daftar tetap).
                    Menaut ke `/news` TANPA parameter: filter kategori di halaman
                    arsip hidup di state klien, jadi tautan berparameter akan
                    diam tanpa efek — lebih baik jujur daripada mengirim UI yang
                    berbohong.
                  */}
                  {categories.length > 0 && (
                    <div className="border-t border-genbi-line pt-5">
                      <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                        Kategori
                      </h3>
                      <div className="mt-3 flex flex-wrap gap-2">
                        {categories.map((category) => (
                          <Link
                            key={category}
                            href="/news"
                            className="rounded-[6px] border border-genbi-line bg-genbi-light px-3 py-1.5 text-xs font-semibold text-genbi-ink transition-colors hover:border-genbi-blue hover:bg-genbi-blue hover:text-white"
                          >
                            {categoryLabel(category)}
                          </Link>
                        ))}
                      </div>
                    </div>
                  )}

                  <Link
                    href="/news"
                    className="mt-6 inline-flex h-11 items-center gap-2 rounded-full bg-genbi-blue px-5 text-sm font-semibold text-white transition-colors duration-200 hover:bg-genbi-blue-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-genbi-blue/60"
                  >
                    Lihat Semua Berita
                    <ArrowRight className="h-4 w-4" strokeWidth={2} />
                  </Link>
                </div>
              </aside>
            )}
          </div>
        </Container>
      </main>

      <Footer />
    </div>
  );
}
