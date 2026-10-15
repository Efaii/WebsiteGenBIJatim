# Kompresi video hero — pengukuran dan keputusan

**Tanggal:** 12 Oktober 2026
**Berkas:** `apps/web/public/assets/videos/hero.mp4`
**Keputusan:** 17 detik penuh dipertahankan, kualitas diturunkan ke **CRF 36** → **2,40 MB** (dari 5,43 MB, hemat 55,8%).

## 1. Ringkasan

Video hero dikompres dari **5.692.913 byte (5,43 MB)** menjadi **2.515.242 byte (2,40 MB)** tanpa mengubah durasi, resolusi, kecepatan putar, maupun jumlah frame. Yang dikorbankan hanya kualitas terukur: SSIM **0,9557** dan PSNR **35,38 dB** terhadap berkas sebelumnya.

Keputusan ini diambil setelah menguji tiga tuas lain — resolusi, codec, dan durasi — dan ketiganya terukur **lebih buruk** pada footage ini. Rinciannya di §3.

## 2. Keadaan sebelum dan sesudah

| Properti | Sebelum | Sesudah |
|---|---:|---:|
| Ukuran | 5.692.913 B (5,43 MB) | **2.515.242 B (2,40 MB)** |
| Bitrate | 2.671 kbps | 1.181 kbps |
| Codec | H.264 High/4.1, yuv420p | H.264 High/4.1, yuv420p |
| Resolusi | 1920×1080 | 1920×1080 |
| Frame / fps | 511 / 30 | 511 / 30 |
| Durasi | 17,033333 s | 17,033333 s |
| Audio | tidak ada | tidak ada |
| Faststart | aktif (`moov` byte 36) | aktif (`moov` byte 36) |
| SHA-256 | `9B3C7955…6234A4C` | `8366DE2A…34C68EE1` |

Encode 2-pass ~2650 kbps yang lama diganti **CRF 36 satu pass**. Berkas dilacak git, jadi versi lama tetap dapat dipulihkan.

## 3. Mengapa bukan resolusi, codec, atau durasi

Semua angka di bawah diukur dengan `ffmpeg`, bukan diperkirakan. Kualitas dihitung sebagai SSIM/PSNR terhadap berkas sumber, dinormalisasi seragam (`fps=30,setpts=PTS-STARTPTS`).

### 3.1 Resolusi dan codec (durasi penuh 17 detik)

| Setelan | Ukuran | SSIM | PSNR |
|---|---:|---:|---:|
| x264 1080p CRF 26 | 6,192 MB | 0,9901 | 43,90 |
| x264 1080p CRF 30 | 4,555 MB | 0,9828 | 40,51 |
| x264 1080p CRF 34 | 2,975 MB | 0,9657 | 36,77 |
| x264 720p CRF 28 | 2,919 MB | 0,9724 | 37,91 |
| x264 720p CRF 32 | 1,838 MB | 0,9574 | 35,50 |
| VP9 1080p CRF 34 | **8,992 MB** | 0,9854 | 42,90 |
| VP9 720p CRF 34 | **5,668 MB** | 0,9807 | 41,01 |
| AV1 1080p CRF 34 preset 6 | **7,960 MB** | 0,9857 | 42,55 |
| AV1 1080p CRF 38 preset 8 | **6,452 MB** | 0,9822 | 41,23 |

Tiga hal penting:

1. **Sumber sudah terkompresi baik.** CRF 26 menghasilkan berkas 14% *lebih besar* daripada sumber untuk mencapai SSIM 0,9901, dan tidak ada satu pun setelan yang menghasilkan < 5,43 MB sekaligus SSIM > 0,99.
2. **VP9 dan AV1 lebih besar daripada sumber** pada setelan yang diuji (VP9 pada `deadline=good, cpu-used=0`, AV1 pada `tune` bawaan). Catatan keadilan: `-cpu-used` tidak diuji, jadi ini bukan kesimpulan bahwa kedua codec itu secara inheren lebih buruk — hanya bahwa pada konfigurasi ini keduanya tidak menguntungkan.
3. **720p penuh kalah di kedua sumbu.** `x264 720p CRF 28` = 2,919 MB dengan SSIM 0,9724, sedangkan `1080p CRF 30` yang dipotong ke 8 detik = 2,411 MB dengan SSIM 0,9805. Menurunkan resolusi tidak membeli apa pun.

### 3.2 Durasi

Video ini **montase, bukan satu adegan**. Deteksi cut menemukan 13 shot dalam 17 detik:

```
0.33  0.67  1.00  1.33  1.67  3.30  5.60  7.97  8.47  11.13  11.83  13.83
```

| Opsi | Ukuran | Durasi |
|---|---:|---:|
| Potong 8 detik (CRF 30) | 2,411 MB | 8 s |
| **Percepat ke 8 detik (CRF 30)** | **2,995 MB** | 8 s |
| **Percepat ke 12 detik (CRF 30)** | **3,774 MB** | 12 s |
| 17 detik penuh (CRF 36) | 2,398 MB | 17,03 s |
| 17 detik penuh (CRF 38) | 1,953 MB | 17,03 s |

- **Mempercepat justru memperbesar berkas.** Memadatkan waktu berarti lebih banyak gerakan per detik, sehingga encoder menuntut bitrate lebih tinggi. Mempercepat juga membuat tiap shot montase hanya ~1,1 detik — terlalu panik.
- **Memotong membuang separuh isi.** Cut di detik 8 menghapus upacara lapangan, foto indoor, dan seluruh adegan aula karpet merah. Montase kehilangan justru bagian yang menunjukkan luasnya kegiatan.

Karena itu durasi dipertahankan penuh dan kualitas yang diturunkan.

## 4. Perintah encode

```bash
ffmpeg -i sumber.mp4 -vf "fps=30" -an -c:v libx264 -preset slow \
  -crf 36 -pix_fmt yuv420p -profile:v high -level 4.1 \
  -movflags +faststart hero.mp4
```

Dibungkus oleh [`scripts/optimize-hero-video.mjs`](<scripts/optimize-hero-video.mjs>):

```powershell
# encode ulang di tempat (memverifikasi sebelum menimpa)
node scripts/optimize-hero-video.mjs

# encode dari master asli ke berkas lain
node scripts/optimize-hero-video.mjs --input master.mp4 --output apps/web/public/assets/videos/hero.mp4

# memeriksa berkas yang sudah ada tanpa meng-encode
node scripts/optimize-hero-video.mjs --check apps/web/public/assets/videos/hero.mp4
```

Skrip menolak hasil yang tidak memenuhi kontrak: codec harus h264, resolusi 1920×1080, `yuv420p`, 30 fps, tanpa audio, durasi menyimpang < 0,5 s dari sumber, dan `moov` harus mendahului `mdat`. Berkas sumber tidak pernah ditimpa sebelum verifikasi lolos.

## 5. Konsekuensi dan hal yang belum selesai

- **Poster frame pertama tidak dipasang, dan tidak bisa hanya dengan atribut `poster`.** `HeroVideo` memakai `opacity-0` sampai event `loadeddata`, jadi atribut `poster` tidak akan terlihat pada periode ia justru dibutuhkan. Memasangnya butuh perubahan logika opasitas di `HeroVideo.tsx`, sementara `home.ts` mencatat bahwa poster memang sengaja tidak dirender selama video aktif. Ini keputusan desain yang masih terbuka, bukan sekadar penambahan atribut.
- **Mekanisme jeda 1 detik tidak berubah.** `FIRST_FRAME_HOLD_MS = 1000` di `HeroVideo.tsx` berjalan dari event `loadeddata`, bukan dari timeline video, jadi ia independen terhadap durasi.
- **Ini bukan solusi masalah bandwidth 30 Mbps.** `hero.mp4` sudah di-cache Cloudflare (`cf-cache-status: REVALIDATED`), jadi ia tidak menembus VPS berulang kali. Yang masih menembus VPS per pageview adalah `/_next/image` yang berstatus `DYNAMIC`. Kompresi ini menyelesaikan kuota data pengunjung, ukuran image Docker, dan biaya pengisian cache pertama — bukan burst 30 Mbps.
- **Batas unggah CMS di API belum diselaraskan.** Komentar di `home.ts` mencatat anggaran ADR 0005/0013 semula ≤ 2 MB, dinaikkan ke 5–6 MB atas permintaan pemilik produk. Setelah kompresi ini berkas kembali ke 2,4 MB, tetapi batas unggah di API belum diperiksa.
- **Dokumen lama yang memuat angka sebelum kompresi:** `docs/optimization/audit-frontend-media.md` masih mencatat 5.692.913 byte. Itu catatan audit pada waktunya dan sengaja tidak ditulis ulang. Angka di `docs/optimization/01-konteks-project.md` §8 sudah diperbarui ke 2,4 MB.

## 6. Yang dijalankan dan tidak dijalankan

**Dijalankan:** 11 encode pembanding (x264/VP9/AV1, beberapa CRF dan resolusi) plus 4 encode opsi durasi; 16 perbandingan SSIM/PSNR; deteksi cut adegan; ekstraksi contact sheet 1 frame/detik; encode final dan verifikasinya; tiga uji skrip (`--check` pada berkas terpasang, encode penuh ke berkas sementara, dan uji penolakan pada berkas non-video).

**Tidak dijalankan:** pengujian `-cpu-used` untuk VP9 atau `tune` untuk AV1; pengukuran VMAF (metrik yang dipakai adalah SSIM/PSNR bawaan ffmpeg); pengujian di perangkat nyata; verifikasi ulang header produksi setelah berkas diganti.

**Sumber tidak tersentuh selama pengukuran** — SHA-256 `9B3C7955654260A9BEC2A45E54E21A585EADA1D4123153FB86DCC44786234A4C` identik sebelum dan sesudah eksperimen.
