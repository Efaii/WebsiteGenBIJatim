import type { CSSProperties } from "react";
import Image from "next/image";
import { profileMediaSrc } from "@/lib/utils";
import type { ProfileMedia } from "@/lib/services/profile-content.service";
import styles from "./ProfilCerita.module.css";

/**
 * Tata letak kolase "Cerita Kami".
 *
 * Geometri di bawah adalah koordinat tetap di ruang komposisi acuan 1650 × 1067
 * (bukan viewport), jadi bentuk kolase tidak berubah saat periode berganti.
 * Yang datang dari CMS hanya isi tiap slot: gambar dan teks alternatifnya.
 * Urutan slot mengikuti susunan lama (indeks 3, 7, 10, 0, 1, 5, 2, 8, 4, 11 di
 * `content/profil.ts`), sehingga konten periode 2025/2026 tetap tampil sama.
 */
const PHOTO_SLOTS = [
  { x: 0, y: 485, width: 265, height: 265, position: "50% 42%" },
  { x: 292, y: 384, width: 265, height: 276, position: "50% 45%" },
  { x: 582, y: 359, width: 383, height: 305, position: "50% 45%" },
  { x: 990, y: 83, width: 318, height: 322, position: "50% 70%" },
  { x: 1334, y: 266, width: 315, height: 394, position: "50% 60%" },
  { x: 990, y: 429, width: 318, height: 235, position: "50% 50%" },
  { x: 0, y: 774, width: 265, height: 190, position: "50% 58%" },
  { x: 292, y: 689, width: 265, height: 348, position: "50% 65%" },
  { x: 582, y: 689, width: 440, height: 276, position: "50% 55%" },
  { x: 1052, y: 689, width: 597, height: 378, position: "50% 55%" },
] as const;

/**
 * One continuous editorial composition; mobile uses two explicit columns.
 *
 * Sepuluh slot foto bersifat tetap (hanya bisa diganti gambarnya), sedangkan
 * paragraf cerita boleh ditambah/dikurangi/diurutkan. Slot yang belum diisi
 * dilewati supaya pratinjau editor tidak memanggil `next/image` tanpa `src`.
 */
export function ProfilCerita({
  title,
  paragraphs,
  photos,
}: {
  title: string;
  paragraphs: string[];
  photos: ProfileMedia[];
}) {
  return (
    <section data-section="profil-cerita" className={styles.section}>
      <div className={styles.container}>
        <h2 className={`font-heading ${styles.heading}`}>{title}</h2>
        {/*
          Tata letak DITUMPUK: teks cerita tampil penuh lebih dulu, kolase foto
          menyusul di bawahnya.

          Sebelumnya teks dan kolase berbagi satu wadah ber-`aspect-ratio` tetap
          supaya saling menjalin (teks kiri, foto kanan). Konsekuensinya teks
          panjang harus dipotong: isinya jadi kotak bergulir setinggi 23cqw yang
          menyembunyikan lebih dari separuh cerita. Menumpuk keduanya jauh lebih
          jujur — seluruh teks terbaca, halaman sedikit lebih panjang — dan
          kolase foto TIDAK berubah sama sekali, karena `.composition` tetap
          memakai `aspect-ratio` 1650/1067 yang sama dan foto tetap dipsosisikan
          absolut terhadapnya.

          `styles.stack` tetap menjadi container query (`container-type:
          inline-size`) supaya ukuran font dan jarak paragraf yang memakai
          satuan `cqw` menghasilkan nilai yang sama seperti sebelumnya.
        */}
        <div className={styles.stack}>
          <div className={`${styles.story} break-words`}>
            {paragraphs.map((paragraph, index) => (
              <p key={index}>{paragraph}</p>
            ))}
          </div>

          <div className={styles.composition}>
            <div className={styles.photos}>
              {PHOTO_SLOTS.map((slot, index) => {
                const photo = photos[index];
                if (!photo?.src) return null;
                return (
                  <div
                    key={`${index}-${photo.src}`}
                    data-photo-slot={index + 1}
                    className={styles.photo}
                    style={{
                      "--x": `${(slot.x / 1650) * 100}%`,
                      "--y": `${(slot.y / 1067) * 100}%`,
                      "--width": `${(slot.width / 1650) * 100}%`,
                      "--height": `${(slot.height / 1067) * 100}%`,
                      "--ratio": `${slot.width} / ${slot.height}`,
                      "--position": slot.position,
                    } as CSSProperties}
                  >
                    <Image
                      src={profileMediaSrc(photo.src)}
                      alt={photo.alt}
                      fill
                      sizes={`(max-width: 1023px) 46vw, (max-width: 1919px) ${Math.ceil((slot.width / 1920) * 100)}vw, ${slot.width}px`}
                      className={styles.image}
                    />
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
