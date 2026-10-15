# 0020. Seluruh konten Profil dikelola CMS per periode

- Status: accepted
- Tanggal: 2026-10-13
- Menggantikan: ADR 0018

## Konteks

Desain Profil sudah diselesaikan, tetapi teks dan fotonya masih berasal dari kode. Pemilik produk meminta seluruh konten dapat diubah lewat admin tanpa merusak desain; visi dan misi juga dapat berbeda mengikuti ketua pada setiap periode. Halaman belum tersedia untuk 2026/2027 sedang didesain terpisah dan tidak termasuk perubahan visual integrasi ini.

## Keputusan

1. Seluruh teks dan media Profil disimpan per label periode kepengurusan, termasuk visi/misi. Sumber label mengikuti keputusan database pada ADR 0002 (KLP T01): gabungan label Period komisariat dan label dari ProfileContent yang sudah ada, tanpa registry manual kedua. Konten Profil historis tetap mendaftarkan labelnya meski tidak memiliki baris Period komisariat; kesiapan Awardee/Program kerja tidak menentukan kesiapan Profil.
2. Hanya Admin Global dapat menulis konten melalui API kanonik bersesi cookie. Editor memiliki pratinjau dengan komponen Profil yang sama seperti publik. Simpan langsung menerbitkan konten lengkap, tanpa workflow draft/publish tersendiri.
3. Unggah foto hanya menghasilkan aset yang dipakai draft editor. Unggahan tidak mengubah Profil publik sebelum Simpan. Validasi server menolak konten tidak lengkap dan aset milik periode lain.
4. Jumlah dan posisi slot kolase cerita serta foto panel kegiatan tetap mengikuti desain. Admin dapat mengganti foto dan teks alternatifnya, bukan mengubah geometri. Misi, kegiatan, paragraf cerita, dan slide struktur dapat dikelola urutannya. Setiap divisi wajib memiliki sedikitnya satu gambar; nama/jabatan pada poster diubah dengan mengganti poster.
5. Konten 2025/2026 dipromosikan dari sumber saat ini melalui seed aditif/idempoten, tanpa menimpa konten yang telah diedit. Media disalin ke penyimpanan Profil mandiri agar tidak bergantung pada aset pipeline proker; aset asal tidak dihapus.
6. `/profil` memilih periode terbaru yang memiliki konten Profil. Periode dikenal tanpa konten memakai halaman belum tersedia yang sudah ada, dengan tautan ke periode sebelumnya yang memiliki konten. Periode tidak dikenal tetap tidak valid. Ketersediaan Profil tidak diturunkan dari jumlah awardee.
7. Periode baru tidak menyalin narasi atau foto periode lama secara otomatis. Simpan pertama mensyaratkan teks utama dan foto wajib lengkap. Tidak ada fallback yang menampilkan konten periode lain ketika API gagal.

## Alasan

Penyimpanan per periode menjaga akurasi arsip kepengurusan. Label publik tetap dapat ditampilkan sebelum data komisariat tersedia. Aset unggahan bertahap memisahkan tindakan memilih foto dari publikasi, sementara slot tetap mempertahankan desain yang disetujui. Penyimpanan media mandiri menghindari ketergantungan Profil pada penggantian data Program Kerja.

## Konsekuensi

Profil menjadi modul CMS/API baru dengan migrasi schema aditif dan seed konten terkurasi. Publik bergantung pada ketersediaan API/database dan perlu membedakan periode kosong dari kegagalan layanan. Simpan tidak menghapus aset staging maupun versi lama: draft editor lain masih dapat merujuknya. Pembersihan memerlukan lifecycle terpisah yang mempertimbangkan referensi dan konkurensi.

## Alternatif yang ditolak

- Visi/misi bersama lintas periode: ditolak karena dapat berubah bersama ketua baru.
- Mengisi periode kosong dengan Profil lama: mencampur identitas periode.
- Mengubah media publik langsung ketika mengunggah: melanggar pratinjau sebelum Simpan.
- Kolase bebas jumlah/posisi: berisiko merusak desain yang telah disetujui.
