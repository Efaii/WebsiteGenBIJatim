"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { Volume2, VolumeX } from "lucide-react";

import {
  DEFAULT_VOLUME,
  STORAGE_KEY,
  VOLUME_STEP,
  clampVolume,
  isAudioAllowedOnPath,
  isMuted,
  readPreference,
  volumeToPercent,
  writePreference,
} from "@/lib/audio-preference.mjs";
/** Sumber audio. Mono 64 kbps, 88 detik, 689 KB. */
const AUDIO_SRC = "/assets/audio/mars-genbi.mp3";

type AudioPlayerProps = {
  /**
   * `true` di area admin membuat komponen tidak dirender sama sekali.
   * Ditentukan pemanggil dari layout, bukan di dalam komponen.
   */
  enabled?: boolean;
};

/**
 * Musik latar situs.
 *
 * Bentuk: tombol bulat putih berikon speaker biru di kanan bawah. Saat ditekan
 * melebar menjadi kartu putih berisi tombol bisu, slider biru, dan persentase.
 *
 * Tiga aturan yang menentukan perilakunya:
 *
 * 1. **Tidak pernah berbunyi tanpa persetujuan.** Peramban memblokir audio
 *    berbunyi sebelum ada interaksi; karena itu keadaan awal adalah senyap dan
 *    pengunjung menekan tombol untuk mulai. Setelah disentuh sekali, pilihan
 *    itu diingat sehingga kunjungan berikutnya melanjutkan preferensi yang
 *    sama tanpa klik ulang.
 * 2. **Volume dipakai bersama oleh slider dan tombol.** Slider ke 0 berarti
 *    senyap; tombol bisu mengembalikan volume terakhir yang tidak nol. Satu
 *    nilai menjadi sumber kebenaran supaya keduanya tidak bertentangan.
 * 3. **Tidak pernah memuat audio di area admin.** Komponen tidak dirender di
 *    sana, jadi berkas 689 KB tidak ikut terunduh oleh operator.
 */
export function AudioPlayer({ enabled = true }: AudioPlayerProps) {
  const pathname = usePathname();
  const audioRef = useRef<HTMLAudioElement>(null);
  const lastAudibleVolume = useRef(DEFAULT_VOLUME);

  const [open, setOpen] = useState(false);
  const [volume, setVolume] = useState(DEFAULT_VOLUME);
  const [muted, setMuted] = useState(true);

  const routeAllowsAudio = isAudioAllowedOnPath(pathname);
  const active = enabled && routeAllowsAudio;

  /*
   * Preferensi dibaca sekali setelah mount. `setState` di sini tidak dapat
   * dihindari tanpa hydration mismatch: localStorage tidak ada saat render
   * server, jadi nilai awalnya harus sama dengan server lebih dulu.
   *
   * Aturan ESLint `react-hooks/set-state-in-effect` dimatikan untuk berkas ini
   * dengan alasan itu — lihat `eslint.config.mjs`. Ini pola "sinkronisasi
   * dengan sistem luar" yang memang tujuan useEffect.
   */
  useEffect(() => {
    if (typeof window === "undefined") return;
    const pref = readPreference(window.localStorage);
    setVolume(pref.volume);
    setMuted(pref.muted);
    if (pref.volume > 0) lastAudibleVolume.current = pref.volume;
  }, []);

  // Terapkan volume ke elemen audio setiap kali berubah.
  useEffect(() => {
    const element = audioRef.current;
    if (!element) return;
    element.volume = muted ? 0 : clampVolume(volume);
    element.muted = muted || isMuted(volume);
  }, [volume, muted]);

  /*
   * `touched` selalu `true` sejak pengunjung menyentuh kontrol mana pun, jadi
   * ia tidak perlu lagi menjadi parameter: setiap pemanggilan `persist` di
   * komponen ini berasal dari interaksi pengunjung.
   */
  const persist = useCallback((nextVolume: number, nextMuted: boolean) => {
    if (typeof window === "undefined") return;
    writePreference(window.localStorage, {
      volume: nextVolume,
      muted: nextMuted,
      touched: true,
    });
  }, []);

  /**
   * Memutar audio DENGAN menerapkan volume/bisu lebih dulu.
   *
   * Urutannya penting: effect yang menyetel `element.muted` baru berjalan
   * setelah render berikutnya, sedangkan `play()` dipanggil sekarang. Kalau
   * elemen masih `muted` pada saat `play()`, browser memutarnya tanpa suara
   * — pengunjung melihat ikon speaker menyala tetapi tidak mendengar apa pun.
   * Karena itu nilai diterapkan langsung ke elemen di sini.
   */
  const startPlayback = useCallback(async (targetVolume: number) => {
    const element = audioRef.current;
    if (!element) return;
    element.volume = clampVolume(targetVolume);
    element.muted = false;
    try {
      await element.play();
    } catch {
      // Autoplay ditolak: biarkan senyap, pengunjung dapat menekan lagi.
      setMuted(true);
    }
  }, []);

  const toggleAudio = useCallback(() => {
    const nextMuted = !muted;
    // Dari senyap, kembalikan volume terakhir yang terdengar (minimal 25%).
    const nextVolume =
      !nextMuted && (volume === 0 || isMuted(volume))
        ? Math.max(lastAudibleVolume.current, DEFAULT_VOLUME)
        : volume;
    if (!nextMuted && nextVolume > 0) lastAudibleVolume.current = nextVolume;
    setMuted(nextMuted);
    setVolume(nextVolume);
    persist(nextVolume, nextMuted);
    if (!nextMuted) void startPlayback(nextVolume);
  }, [muted, volume, persist, startPlayback]);

  const changeVolume = useCallback(
    (nextVolume: number) => {
      const clamped = clampVolume(nextVolume);
      const nextMuted = isMuted(clamped);
      if (!nextMuted) lastAudibleVolume.current = clamped;
      setVolume(clamped);
      setMuted(nextMuted);
      persist(clamped, nextMuted);
      if (!nextMuted) void startPlayback(clamped);
    },
    [persist, startPlayback],
  );

  // Audio hanya dipegang di sisi klien; di server tidak ada yang dirender.
  // Di area admin, komponen hilang sepenuhnya: tidak ada elemen audio, jadi
  // tidak ada byte yang diunduh operator.
  if (!active) return null;

  const percent = volumeToPercent(volume);
  const showingMuted = muted || isMuted(volume);

  /*
   * Posisi: kanan bawah, di atas zona aman iOS. `z-[90]` menempatkannya di
   * bawah navbar (z-100) dan modal (z-200), sehingga tidak pernah menutupi
   * kontrol yang lebih penting.
   */
  return (
    <div className="pointer-events-none fixed bottom-4 right-4 z-[90] flex justify-end md:bottom-6 md:right-6">
      {/*
        <audio> tanpa `controls`: pemutaran dikendalikan tombol di bawah.
        `preload="none"` menahan unduhan sampai pengunjung menyetujui, jadi
        689 KB tidak diambil oleh pengunjung yang tidak pernah menekan tombol.
      */}
      <audio ref={audioRef} src={AUDIO_SRC} loop preload="none" />

      <div
        className={`pointer-events-auto overflow-hidden bg-white shadow-[0_10px_30px_-8px_rgba(16,42,92,0.35)] ring-1 ring-genbi-line transition-[width,border-radius] duration-300 ease-out ${
          open ? "w-[268px] rounded-2xl" : "w-12 rounded-full"
        }`}
      >
        {open ? (
          <div className="flex items-center gap-2 py-2 pl-3 pr-2.5">
            <button
              type="button"
              onClick={toggleAudio}
              aria-label={showingMuted ? "Nyalakan musik latar" : "Matikan musik latar"}
              aria-pressed={!showingMuted}
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-genbi-blue transition-colors hover:bg-genbi-light focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-genbi-blue focus-visible:ring-offset-2"
            >
              {showingMuted ? (
                <VolumeX className="h-4 w-4" aria-hidden="true" />
              ) : (
                <Volume2 className="h-4 w-4" aria-hidden="true" />
              )}
            </button>

            <input
              type="range"
              min={0}
              max={100}
              step={VOLUME_STEP * 100}
              value={percent}
              onChange={(event) => changeVolume(Number(event.target.value) / 100)}
              aria-label="Volume musik latar"
              aria-valuetext={`${percent} persen`}
              className="genbi-audio-range h-1.5 flex-1 cursor-pointer appearance-none rounded-full bg-genbi-haze"
              style={{
                // Isi slider biru sampai posisi sekarang, sisanya abu muda.
                background: `linear-gradient(to right, var(--genbi-blue) 0%, var(--genbi-blue) ${percent}%, var(--genbi-haze) ${percent}%, var(--genbi-haze) 100%)`,
              }}
            />

            <span
              className="w-9 shrink-0 text-right text-[11px] font-semibold tabular-nums text-genbi-ink"
              aria-hidden="true"
            >
              {percent}%
            </span>

            <button
              type="button"
              onClick={() => setOpen(false)}
              aria-label="Tutup pengaturan musik"
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-genbi-ink/45 transition-colors hover:bg-genbi-light hover:text-genbi-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-genbi-blue focus-visible:ring-offset-2"
            >
              {/*
                Ikon SVG, bukan karakter "×": karakter teks tampil tidak
                seimbang (garis tipis, turun sedikit dari pusat) dan ukurannya
                ikut font, sehingga terlihat rusak di kartu sekecil ini.
              */}
              <svg
                className="h-3.5 w-3.5"
                viewBox="0 0 14 14"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.75"
                strokeLinecap="round"
                aria-hidden="true"
              >
                <path d="M3 3l8 8M11 3l-8 8" />
              </svg>
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => {
              setOpen(true);
              /*
               * Menekan tombol speaker SELALU menyalakan audio, bukan hanya
               * pada klik pertama. Tanpa ini, pengunjung yang pernah mengubah
               * volume lalu mematikan musik akan menekan tombol dan tidak
               * terjadi apa-apa sampai ia menggeser slider — persis keluhan
               * yang dilaporkan: "harus menunggu menyesuaikan volumenya".
               */
              const nextVolume =
                volume > 0 && !isMuted(volume)
                  ? volume
                  : Math.max(lastAudibleVolume.current, DEFAULT_VOLUME);
              setVolume(nextVolume);
              setMuted(false);
              lastAudibleVolume.current = nextVolume;
              persist(nextVolume, false);
              void startPlayback(nextVolume);
            }}
            aria-label={
              showingMuted ? "Buka pengaturan musik latar" : "Buka pengaturan musik latar (sedang berbunyi)"
            }
            aria-expanded={false}
            className="flex h-12 w-12 items-center justify-center rounded-full text-genbi-blue transition-colors hover:bg-genbi-light focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-genbi-blue focus-visible:ring-offset-2"
          >
            {showingMuted ? (
              <VolumeX className="h-5 w-5" aria-hidden="true" />
            ) : (
              <Volume2 className="h-5 w-5" aria-hidden="true" />
            )}
          </button>
        )}
      </div>
    </div>
  );
}

export { STORAGE_KEY };
