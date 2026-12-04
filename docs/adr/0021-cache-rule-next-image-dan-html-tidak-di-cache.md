# 0021. `/uploads` tetap menembus optimizer gambar Next.js, dan HTML sengaja tidak di-cache

- Status: accepted
- Tanggal: 2026-10-28
- Berkaitan: `docs/optimization/05-uji-bandwidth-cloudflare-cache.md`, `docs/optimization/06-panduan-cache-rule-cloudflare.md`, `scripts/bandwidth-test/edge/rules.md`

## Konteks

Uplink VPS 20 Mbps adalah bottleneck situs, dan penyebabnya satu kelas permintaan: `/_next/image`. Path itu tidak punya ekstensi berkas, sedangkan cache default Cloudflare memilih berdasarkan ekstensi, sehingga setiap permintaan foto dari setiap pengunjung menembus origin. Diukur: `/_next/image` adalah 75,8% uplink origin dan membuat biaya origin **648 KiB per pageview**.

Tiga jalur tersedia dan semuanya sudah diukur, bukan diperkirakan:

| Jalur | Biaya origin/pageview | Kapasitas @20 Mbps | Ketergantungan |
|---|---|---|---|
| tanpa aturan (sekarang) | 648 KiB | 226 pageview/menit | — |
| Cache Rule + `vary` | 26 KiB | ~5.600 pageview/menit | fitur Cloudflare yang belum terverifikasi di zona ini |
| Opsi C: varian statis | ~422 B | praktis tak terbatas | pekerjaan kode pipeline gambar |

Yang membuat keputusan ini tidak sepele: `/_next/image` **menegosiasikan format** lewat header `Accept`, sehingga satu URL mengembalikan dua isi berbeda (`image/webp` 23.306 B atau `image/jpeg` 32.068 B, dua ETag berbeda). Setelan Vary pada Cache Rule **mati secara default** dan `accept` tidak termasuk dalam 10 header default cache key Cloudflare. Aturan eligible-saja karena itu **merusak gambar** untuk browser non-WebP — sudah direproduksi di emulator lokal, dan verifikasi terhadap zona live menunjukkan seluruh probe masih `DYNAMIC` (aturan belum dipasang).

## Keputusan

1. Memasang **satu** Cache Rule untuk `http.request.uri.path eq "/_next/image"` dengan Edge TTL `override_origin` 1 bulan, **wajib disertai setelan Vary** `default: bypass` dan `accept: normalize` dengan allowlist `image/webp`, `image/jpeg`, `image/avif`. Aturan tanpa blok Vary dilarang di-deploy.
2. Verifikasi keracunan cache adalah **syarat penerimaan**, bukan pemeriksaan tambahan: klien JPEG harus tetap menerima `image/jpeg`. Diuji dengan `scripts/bandwidth-test/edge/verify-rule.sh`, yang keluar dengan exit code 1 saat mendeteksi keracunan.
3. **HTML tidak di-cache.** Next.js App Router mengirim `Vary: rsc, next-router-state-tree, next-router-prefetch, next-router-segment-prefetch`; satu URL mengembalikan HTML penuh (36.417 B) atau payload RSC (175.907 B). Aturan HTML hanya boleh dibuat bersama bypass `RSC` yang teruji.
4. **`/uploads` tetap disajikan lewat `/_next/image`.** Opsi C (pra-generate varian statis) dicatat sebagai lapis kedua yang **belum** dikerjakan, bukan sebagai pengganti.
5. Opsi `passthrough` dipakai bila setelan Vary tidak tersedia atau tidak dapat diverifikasi di zona Free.

## Alasan

Aturan Vary adalah satu-satunya mekanisme yang tersedia di plan Free: custom Cache Key *Headers* adalah Enterprise-only (`Headers` = No/No/No/Yes untuk Free/Pro/Business/Enterprise), dan `Vary for images` menuntut ekstensi di **path**, sedangkan `/_next/image` menaruhnya di query string. Karena itu Vary pada Cache Rule dipilih meski semantiknya belum diuji di zona live — risikonya ditutup oleh kontrol keracunan di keputusan 2, bukan oleh keyakinan.

Keputusan 4 diambil meski Opsi C secara teknis lebih kuat, karena tiga alasan terukur: (a) berkas sumber di `/uploads` berukuran penuh — mengalihkan trafik ke sana tanpa varian akan **membengkakkan byte klien** (foto terbesar 773.698 B versus 88.182 B lewat optimizer); (b) `apps/api/src/scripts/process_images.ts` hanya menghasilkan **satu** ukuran (1200px, quality 80), jadi Opsi C memerlukan kode baru; (c) setelah aturan aktif, 300 pengunjung serentak hanya membutuhkan 6,5 Mbps dan 500 pengunjung 5,7 Mbps — uplink 20 Mbps yang ada sudah cukup, sehingga Opsi C tidak lagi mendesak.

HTML dikecualikan karena payload RSC 4,8× lebih besar daripada HTML penuh, sehingga mencampur keduanya dalam satu entri cache berisiko merusak navigasi client-side demi keuntungan yang belum terukur.

## Konsekuensi

Uplink origin turun dari 648 KiB ke ~26 KiB per pageview (−96%). Kapasitas naik ~25× tanpa biaya, sehingga upgrade VPS 30 Mbps menjadi kenyamanan (margin RAM dan burst), bukan syarat.

Ketergantungan baru: keamanan aturan ini bergantung pada allowlist `media_types` yang cocok dengan format yang benar-benar dikirim origin. Saat ini Next.js hanya mengirim WebP (`apps/web/next.config.ts` tidak menyetel `images.formats`), dan `image/avif` sudah dicantumkan lebih awal. **Kalau format origin berubah, allowlist harus ikut berubah** — ini kelemahan yang tidak dimiliki Opsi C.

Sisa risiko yang tidak tertutup aturan ini: halaman dinamis (`/commissariat`, `/program/:id`, `/profil`) mengirim `private, no-cache, no-store` dan tetap `DYNAMIC`, sementara API memuncak di ~37–39 rps apa pun konkurensinya (MySQL bukan penyebabnya; `Max_used_connections` 12 dari 30). Homepage aman karena sepenuhnya prerendered.

Rollback tidak menyentuh VPS: hapus aturan lalu Purge Everything. Purge per URL menghapus semua varian Vary sekaligus.

## Alternatif yang ditolak

- **Aturan eligible tanpa setelan Vary**: ditolak karena terbukti menyajikan WebP ke klien JPEG dengan status 200 dan ETag WebP — gambar rusak, senyap, selama satu bulan.
- **Custom Cache Key dengan `accept` sebagai komponen**: ditolak karena Enterprise-only; zona ini Free.
- **`Vary for images`**: ditolak karena Pro+ dan menuntut ekstensi di path, bukan di query string.
- **Opsi C sebagai pengganti sekarang**: ditolak karena butuh kode baru di pipeline gambar dan tidak memberi keuntungan setelah aturan aktif; tetap tersimpan sebagai lapis kedua.
- **Cache HTML**: ditolak karena `Vary: rsc, …` membuat satu URL mengembalikan dua isi berbeda.
- **Upgrade VPS lebih dulu**: ditolak karena hanya ~1,5×, sedangkan aturan cache ~25× dan gratis.
