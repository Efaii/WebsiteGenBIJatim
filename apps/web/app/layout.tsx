import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import { cn } from "@/lib/utils";
import { ContactModalProvider } from "@/components/contact/ContactModalProvider";
import { NavigationSplash } from "@/components/NavigationSplash";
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

export const metadata: Metadata = {
  metadataBase: new URL(process.env.SITE_URL ?? "http://localhost:3000"),
  title: "GenBI Jatim",
  description: "Energi Baru untuk Indonesia",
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
      </body>
    </html>
  );
}
