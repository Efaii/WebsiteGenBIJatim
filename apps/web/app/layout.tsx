import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import { cn } from "@/lib/utils";
import { ContactModalProvider } from "@/components/contact/ContactModalProvider";
import { NavigationSplash } from "@/components/NavigationSplash";
import { AudioPlayer } from "@/components/AudioPlayer";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
  display: "swap",
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
  display: "swap",
});

const siteUrl = (process.env.SITE_URL ?? "http://localhost:3000").replace(/\/+$/, "");
const organizationLogoUrl = `${siteUrl}/assets/logos/genbi-jatim-square.jpg`;

const structuredData = {
  "@context": "https://schema.org",
  "@graph": [
    {
      "@type": "Organization",
      "@id": `${siteUrl}/#organization`,
      name: "GenBI Jawa Timur",
      alternateName: ["Generasi Baru Indonesia Jawa Timur", "GenBI Jatim"],
      url: siteUrl,
      logo: {
        "@type": "ImageObject",
        url: organizationLogoUrl,
        width: 1080,
        height: 1080,
      },
      image: organizationLogoUrl,
      sameAs: ["https://www.instagram.com/genbi_jatim/"],
    },
    {
      "@type": "WebSite",
      "@id": `${siteUrl}/#website`,
      url: siteUrl,
      name: "GenBI Jawa Timur",
      alternateName: "GenBI Jatim",
      description: "Energi Untuk Negeri",
      publisher: { "@id": `${siteUrl}/#organization` },
      inLanguage: "id-ID",
    },
  ],
};

export const metadata: Metadata = {
  metadataBase: new URL(siteUrl),
  alternates: {
    canonical: "./",
  },
  title: "GenBI Jawa Timur - Energi Untuk Negeri",
  description: "Energi Untuk Negeri",
  robots: {
    index: true,
    follow: true,
    googleBot: {
      index: true,
      follow: true,
      "max-image-preview": "large",
    },
  },
  openGraph: {
    siteName: "GenBI Jawa Timur",
    locale: "id_ID",
    type: "website",
  },
  /*
   * Ikon diambil dari konvensi berkas App Router: `app/icon.png` dan
   * `app/apple-icon.png` dipakai otomatis, jadi tidak didaftarkan di sini.
   *
   * `icons` hanya menambahkan entri eksplisit supaya Google Search Console
   * dapat menemukan ikon persegi berukuran besar — Google mensyaratkan ikon
   * yang dapat di-crawl dengan ukuran minimal 48x48, dan favicon lama
   * (250x216, non-persegi) tidak memenuhi itu.
   */
  icons: {
    icon: [
      { url: "/icon-192.png", sizes: "192x192", type: "image/png" },
      { url: "/icon-512.png", sizes: "512x512", type: "image/png" },
    ],
    apple: [{ url: "/apple-icon.png", sizes: "180x180", type: "image/png" }],
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="id" className={cn(geistSans.variable, geistMono.variable)}>
      <body
        className={cn(
          "antialiased min-h-screen font-sans",
        )}
      >
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: JSON.stringify(structuredData) }}
        />
        {/*
          Popup "Hubungi Kami" dipasang di root agar tombolnya di navbar,
          menu mobile, dan footer bisa membuka kartu yang sama dari halaman
          mana pun tanpa berpindah rute.
        */}
        <ContactModalProvider>{children}</ContactModalProvider>
        {/*
          Splash pemuatan antar-bagian dipasang di root karena ia harus hidup
          melewati pergantian halaman. Halaman publik merender Navbar/Footer
          sendiri-sendiri, jadi lapisan di sini menutupi keduanya sekaligus.
        */}
        <NavigationSplash />
        {/*
          Musik latar dipasang di root supaya tidak terputus saat berpindah
          halaman. Komponen ini mengecek `usePathname()` sendiri dan tidak
          merender apa pun di `/admin`, sehingga operator CMS tidak pernah
          mengunduh berkas audionya.
        */}
        <AudioPlayer />
      </body>
    </html>
  );
}
