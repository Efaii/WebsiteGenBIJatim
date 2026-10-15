# Redesign lima halaman CMS: Data Program Kerja, Impor Awardee, dan Persetujuan

## Problem Statement

Operator CMS membutuhkan lima halaman admin yang lebih clean, profesional, informatif, dan mudah digunakan: Data Program Kerja, Impor Awardee, Persetujuan Berita, Persetujuan Program Kerja, serta Persetujuan Awardee. Daftar Program Kerja kurang rapi dan detail admin kurang informatif dibandingkan detail publik. Pemilihan komisariat dan periode pada impor masih digabung. Alur persetujuan mengharuskan operator membuka pratinjau atau berpindah halaman tanpa konteks antrean yang terjaga.

Ada kesenjangan fungsional yang perlu diselesaikan bersama redesign: Admin Global belum dapat mengunduh proposal pengajuan sebelum menyetujuinya, sedangkan review membutuhkan pemeriksaan dokumen. Persetujuan yang langsung menerbitkan juga harus aman dari klik ganda, konflik reviewer, dan hasil jaringan yang tidak diketahui.

## Solution

Redesign lima halaman beserta detail, pratinjau, dan dialog terkait menggunakan permukaan putih, border tipis, radius kecil, minim bayangan, dan aksen biru GenBI. Pertahankan shell/sidebar dan halaman admin lainnya.

Data Program Kerja menggunakan tabel yang mudah dicari dan difilter. Detail baca admin mengikuti kelengkapan informasi detail publik, ditambah metadata organisasi, status review, serta unduhan Proposal/LPJ privat. Tidak menyalin navbar/footer publik atau hero biru publik: detail admin tetap mengikuti arah visual putih yang disepakati.

Impor Awardee memisahkan Komisariat dan Periode, mempertahankan tahap unggah, pratinjau, simpan draft, dan ajukan. Batch dengan baris bermasalah tidak dapat disimpan sebagian. Dua periode yang didukung adalah 2025/2026 dan 2026/2027, dengan scope nyata di sistem.

Tiga halaman persetujuan tetap terpisah, tetapi memakai pola antrean dan detail review yang sama. Pada desktop antrean berada di kiri dan detail di kanan; pada mobile detail tampil penuh dengan akses kembali. Keputusan dilakukan setelah review, dilanjutkan otomatis ke pengajuan berikutnya dalam filter aktif.

## User Stories

1. As an Admin Global, I want kelima halaman memiliki tampilan putih, clean, dan konsisten, so that saya dapat bekerja tanpa gangguan visual yang berlebihan.
2. As an operator CMS, I want tabel, field, tombol, dan dialog memakai radius kecil serta hierarki yang jelas, so that halaman terasa profesional dan mudah dibaca.
3. As an operator CMS pada mobile, I want semua alur tetap dapat digunakan pada layar kecil, so that saya tidak harus memakai desktop.
4. As an Admin Global, I want melihat daftar Program Kerja sebagai tabel ringkas, so that saya dapat membandingkan program lintas komisariat.
5. As an operator yang berhak melihat Program Kerja lintas komisariat, I want mencari program berdasarkan judul, so that saya cepat menemukan program tertentu.
6. As an operator yang berhak melihat Program Kerja lintas komisariat, I want memfilter komisariat, periode, dan status, so that saya dapat mempersempit daftar sesuai kebutuhan.
7. As an operator CMS, I want status pelaksanaan dan status publikasi ditampilkan terpisah, so that saya tidak menyamakan kegiatan selesai dengan konten disetujui.
8. As an operator CMS, I want detail Program Kerja menampilkan informasi selengkap detail publik yang tersedia, so that saya tidak perlu membuka situs publik untuk memahami kegiatan.
9. As an operator CMS, I want detail menampilkan komisariat, divisi, periode, dan jadwal yang benar, so that konteks organisasi dan waktu kegiatan jelas.
10. As an operator CMS, I want melihat deskripsi, tujuan, format, galeri, KPI, dampak, dan evaluasi apabila tersedia, so that saya dapat memahami rencana dan hasil kegiatan.
11. As an operator CMS, I want informasi kosong ditandai secara jujur, so that saya tidak mengira data karangan sebagai informasi resmi.
12. As an operator CMS, I want melihat keterangan Belum diunggah untuk dokumen kosong, so that tidak ada tombol unduh mati yang membingungkan.
13. As an Admin Global, I want mengunduh proposal pengajuan saat review sebelum persetujuan, so that keputusan saya didasarkan pada dokumen yang sebenarnya.
14. As an sekretaris yang mengakses lintas komisariat, I want mengunduh Proposal/LPJ hanya setelah program disetujui, so that batas akses dokumen privat tetap terjaga.
15. As an pengguna publik, I want dokumen privat tidak terekspos pada halaman maupun tautan publik, so that informasi internal organisasi terlindungi.
16. As an Admin Global, I want memilih Komisariat dan Periode melalui field terpisah saat impor Awardee, so that tujuan impor jelas.
17. As an Admin Global, I want pilihan periode 2025/2026 dan 2026/2027 terhubung ke scope yang benar-benar tersedia, so that pilihan tersebut dapat dipakai untuk impor nyata.
18. As an Admin Global, I want tidak ada scope yang terpilih otomatis, so that saya tidak mengimpor ke komisariat atau periode yang salah tanpa sadar.
19. As an Sekretaris umum, I want Komisariat dan Periode ditampilkan terpisah tetapi terkunci sesuai penugasan akun, so that saya memahami scope tanpa dapat melampaui kewenangan.
20. As an pengunggah Awardee, I want konfirmasi sebelum perubahan scope membatalkan pratinjau, so that saya tidak kehilangan hasil review secara tidak sengaja.
21. As an pengunggah Awardee, I want mengikuti unggah, pratinjau, simpan draft, dan ajukan sebagai tahap yang jelas, so that saya mengetahui posisi dan tindakan berikutnya.
22. As an pengunggah Awardee, I want melihat ringkasan dan alasan masalah per baris, so that saya dapat memperbaiki file atau pemetaan sebelum menyimpan.
23. As an pengunggah Awardee, I want sistem menolak penyimpanan batch yang masih memiliki baris bermasalah, so that tidak ada sebagian data yang diam-diam dilewati.
24. As an pengunggah Awardee, I want baris tidak berubah dikenali sebagai bukan kesalahan dan tidak membuat duplikat, so that impor ulang tidak menggandakan membership.
25. As an Admin Global yang mengimpor Awardee, I want batch tetap melewati pengajuan dan persetujuan, so that pola pemeriksaan konsisten meskipun saya berhak menyetujui sendiri.
26. As an Admin Global, I want Persetujuan Berita, Program Kerja, dan Awardee tetap memiliki halaman terpisah dengan pola review seragam, so that konteks jenis data jelas tanpa mempelajari tiga alur berbeda.
27. As an Admin Global, I want pengajuan paling lama diperiksa lebih dahulu, so that pengajuan lama tidak terabaikan.
28. As an Admin Global, I want mencari dan memfilter antrean berdasarkan komisariat dan periode, so that saya dapat fokus pada pengajuan tertentu.
29. As an Admin Global, I want memfilter Awardee berdasarkan Batch impor atau Manual, so that saya dapat memilih jenis pemeriksaan.
30. As an Admin Global pada desktop, I want antrean dan detail review berdampingan, so that saya dapat memeriksa pengajuan tanpa bolak-balik halaman.
31. As an Admin Global pada mobile, I want detail review tampil penuh dengan tombol kembali, so that konten tetap terbaca dan navigasi jelas.
32. As an Admin Global, I want filter dan posisi antrean tetap terjaga ketika membuka detail, so that pekerjaan saya tidak dimulai ulang.
33. As an Admin Global, I want isi berita dan media, detail program dan dokumen, atau tabel batch dan ringkasan perubahan terlihat sebelum keputusan, so that review tidak hanya mengandalkan judul atau ringkasan.
34. As an Admin Global, I want hanya membaca, menyetujui, atau menolak pada alur review, so that tanggung jawab perbaikan tetap berada pada pengaju.
35. As an Admin Global, I want konfirmasi sebelum Setujui & terbitkan, so that tindakan berdampak publik tidak terjadi karena salah klik.
36. As an Admin Global, I want menolak dengan alasan wajib, so that pengaju mengetahui bagian yang perlu diperbaiki.
37. As an pengaju, I want penolakan tidak menghapus data dan alasannya tetap dapat dibaca, so that saya dapat memperbaiki pengajuan.
38. As an pengaju Berita, Program Kerja, atau Awardee manual, I want memperbaiki pengajuan ditolak lalu mengajukannya ulang, so that data dapat diperiksa kembali.
39. As an pengaju batch Awardee, I want menggunakan file pengganti dan pratinjau baru setelah penolakan sambil mempertahankan batch lama, so that riwayat tidak ditimpa.
40. As an Admin Global, I want satu batch Awardee disetujui atau ditolak secara utuh dan pengajuan manual diputuskan per anggota, so that unit keputusan jelas.
41. As an Admin Global, I want otomatis melanjutkan ke pengajuan berikutnya dalam filter aktif setelah keputusan berhasil, so that saya dapat menyelesaikan antrean dengan efisien.
42. As an Admin Global, I want pesan selesai membedakan filter yang habis dari seluruh antrean yang kosong, so that saya tidak salah memahami jumlah pekerjaan tersisa.
43. As an Admin Global, I want tombol terkunci selama proses dan klik ganda tidak menggandakan keputusan, so that data tetap konsisten.
44. As an Admin Global, I want pemberitahuan jika pengajuan telah diproses reviewer lain, so that saya tidak membuat keputusan terhadap status lama.
45. As an Admin Global, I want status terbaru diperiksa ketika koneksi terputus dan hasil keputusan belum diketahui, so that pengulangan tindakan tidak menyebabkan penerbitan ganda.
46. As an Admin Global, I want persetujuan dan penerbitan menghasilkan satu hasil yang konsisten, so that pengajuan tidak tersangkut di antara kedua tahap.
47. As an operator CMS, I want loading, error, dan kondisi kosong dibedakan serta tersedia tindakan coba lagi, so that gangguan API tidak disamarkan sebagai data kosong.
48. As an pengaju, I want pengajuan ulang diurutkan berdasarkan waktu pengajuan ulang, so that urutan antrean mencerminkan pengiriman terbaru.

## Implementation Decisions

- Scope adalah lima halaman yang disebutkan, beserta detail Program Kerja, detail review, pratinjau impor, dan dialog keputusan yang diperlukan. Tidak merombak seluruh CMS.
- Gunakan vocabulary canonical: Komisariat, Periode, Membership, Admin Global, Sekretaris umum, Sekretaris divisi, status publikasi, dan status pelaksanaan. Label 2025/2026 dan 2026/2027 adalah Periode, bukan Program Kerja.
- Pertahankan area admin canonical, noindex, identitas brand, serta lapisan sesi dan otorisasi yang ada. Arah visual putih/radius kecil yang disepakati menggantikan pilihan latar lembut dan pill berlebihan hanya pada permukaan yang masuk scope. Jangan mengubah primitive global hingga mengubah halaman publik atau CMS lain tanpa sengaja.
- Gunakan tabel Program Kerja dengan kolom nama program, komisariat/divisi, periode, jadwal, status pelaksanaan, status publikasi, dan aksi detail. Mobile memakai daftar ringkas yang mempertahankan informasi penting.
- Detail baca Program Kerja mengikuti informasi publik tanpa bergantung pada visibilitas publik: pengajuan belum terbit tetap dapat direview oleh aktor berwenang. Jangan memakai endpoint publik sebagai satu-satunya sumber detail review.
- Lengkapi kontrak baca CMS agar mencakup informasi relevan yang telah tersedia pada data program, termasuk periode, jadwal teks/rentang, galeri, KPI, dampak, dan evaluasi. Jangan membuat data rekaan, tanggal sentinel, atau mengambil periode lain sebagai fallback. Pertahankan aturan jadwal teks dan rentang pelaksanaan proyek.
- Detail admin menyajikan informasi, bukan formulir readonly yang menjadi satu-satunya representasi detail. Pertahankan kemampuan pengelolaan draft yang sudah berhak di luar mode review; tidak menambah editor atau field penulisan baru.
- Unduhan Proposal/LPJ tetap privat, diperiksa di server, tidak dicache publik, dan tidak mengekspos lokasi storage. Admin Global mendapat akses dokumen saat review pengajuan SUBMITTED. Perubahan ini tidak memberi sekretaris lintas komisariat akses sebelum program APPROVED/PUBLISHED dan tidak mengubah aturan unggah proposal/LPJ atau akses publik.
- Scope dokumen di luar review mengikuti kebijakan yang sudah berlaku; jangan memperluas hak download draft atau dokumen ditolak semata-mata karena redesign.
- Komisariat dan Periode impor menjadi dua field. Admin Global mulai tanpa pilihan; Sekretaris umum menampilkan nilai terkunci sesuai assignment. Identitas scope menggunakan ID canonical, bukan label tahun sebagai ID.
- Kedua periode impor harus tersedia sebagai scope nyata untuk komisariat yang dilayani. Bila belum tersedia, penyediaan scope yang sah merupakan prasyarat penyelesaian; jangan membuat opsi UI palsu atau diam-diam menulis ke periode lain. Jangan mengubah assignment operator otomatis.
- Perubahan scope setelah pratinjau memerlukan konfirmasi dan menginvalidasi hasil lama; tombol simpan/ajukan tidak boleh memakai scope atau preview yang berbeda.
- Pertahankan format Excel, template, batas file, validasi, pemetaan divisi, masa berlaku pratinjau, serta perlindungan impor besar dan bukti backup yang sudah berlaku. Redesign tidak menghapus safeguard tersebut.
- INVALID, AMBIGUOUS_MATCH, DUPLICATE_IN_FILE, dan pemetaan divisi yang belum selesai menghalangi penyimpanan seluruh batch, termasuk melalui API langsung. UNCHANGED bukan error dan tidak menggandakan membership. Mengulang pratinjau setelah perbaikan/pemetaan harus menghasilkan hasil baru yang konsisten.
- Pertahankan tahap unggah, pratinjau, simpan draft, dan ajukan bagi seluruh peran. Admin Global dapat menyetujui batch sendiri, tetapi tidak melewati tahap pengajuan. Tidak mewajibkan reviewer kedua.
- Satu batch impor adalah satu pengajuan, bukan persetujuan massal beberapa pengajuan. Batch disetujui/ditolak utuh; manual diputuskan per membership.
- Antrean review memakai pencarian, filter komisariat/periode, dan filter jenis pengajuan Awardee. Default tertua berdasarkan waktu pengajuan; pengajuan ulang memakai waktu pengajuan ulang, bukan waktu pembuatan maupun pembaruan konten semata.
- Desktop menggunakan daftar/detail berdampingan; mobile detail penuh dengan kembali. Pertahankan filter dan posisi antrean, serta pastikan tombol keputusan mudah dijangkau tanpa menutupi isi dan bisa dioperasikan keyboard.
- Reviewer tidak dapat mengedit konten melalui mode review. Berita ditampilkan sebagai teks kaya tersanitasi beserta media/atribusi; program menampilkan detail lengkap dan dokumen; batch menampilkan tabel anggota dan ringkasan klasifikasi/perubahan yang tersedia.
- Konfirmasi Setujui & terbitkan menjelaskan objek dan dampak publik, termasuk jumlah anggota relevan pada batch. Penolakan memiliki alasan wajib. Jangan mengubah status pelaksanaan program akibat keputusan publikasi.
- Persetujuan/penerbitan harus konsisten pada batas server, termasuk penayangan seluruh anggota batch yang memang perlu diubah. Pertahankan vocabulary lifecycle yang ada; satu hasil keputusan publik tidak mengharuskan semua jenis entitas mempunyai enum status yang identik.
- Cegah keputusan ganda dan konflik dengan pemeriksaan status/version yang otoritatif di server serta hasil konflik yang jelas. UI disable saja tidak cukup. Keputusan gagal tidak memajukan antrean.
- Setelah keputusan berhasil, perbarui badge/jumlah antrean dan pindah ke pengajuan berikutnya sesuai filter aktif. Setelah konflik reviewer lain, beri pemberitahuan dan sinkronkan antrean; jangan mengklaim keputusan sendiri berhasil.
- Pada hasil jaringan yang tidak diketahui, baca status terbaru sebelum mengulang tindakan. Pengulangan aman tidak boleh menghasilkan side effect ganda. Jangan menampilkan keberhasilan tanpa hasil server yang terkonfirmasi.
- Penolakan menyimpan pengajuan dan catatan. Pengajuan individual diperbaiki dan diajukan ulang melalui hak yang sudah ada. Batch pengganti menjalani pratinjau baru; batch lama tidak ditimpa dan hubungan ke pengajuan sebelumnya harus dapat dipertahankan tanpa membangun halaman riwayat baru.
- Simpan catatan keputusan melalui audit yang ada. Bila penyimpanan waktu pengajuan, hubungan batch pengganti, atau konsistensi keputusan memerlukan penambahan persistence/kontrak, tentukan perubahan minimal pada implementasi; tidak ada keputusan untuk migrasi besar atau schema baru secara menyeluruh.
- Pisahkan empty state, loading, dan error. API gagal tidak boleh menghasilkan antrean kosong palsu. Sediakan retry dan pesan kegagalan yang dapat ditindaklanjuti.

## Testing Decisions

- Batas pengujian telah dikonfirmasi pengguna: alur pengguna di browser sebagai seam utama untuk lima halaman pada desktop/mobile dan tiap peran; API sebagai seam pendukung wajib untuk keamanan serta keutuhan data. Tidak perlu menambah seam komponen internal baru.
- Test yang baik menguji perilaku eksternal: informasi yang terlihat, navigasi, hasil keputusan, response/penolakan akses, dan efek data. Hindari assertion yang bergantung pada nama state React, susunan helper, atau rincian CSS internal. Pemeriksaan visual boleh menilai tampilan yang benar-benar dirender.
- Gunakan pola checkpoint browser yang sudah ada untuk alur CMS, serta prior art pengujian API untuk scope CMS, lifecycle/status berita dan program, transisi publikasi, klasifikasi/lifecycle impor, conditional claim, storage privat, dan projection publik. Unit test yang mensimulasikan conditional claim tidak menggantikan pembuktian konflik dua request nyata.
- Jalankan unit test API melalui runner terisolasi yang sudah ada; uji browser/integrasi terhadap data fixture dan database uji terpisah yang telah ditinjau. Jangan mengubah database operasional atau menjalankan importer destruktif Program Kerja untuk menyiapkan test.
- Uji daftar/detail Program Kerja: pencarian/filter, dua status independen, periode/jadwal teks/rentang, kelengkapan setara data publik, data lama dengan field kosong, galeri, unduhan tersedia/tidak tersedia, dan kembali tanpa kehilangan konteks.
- Uji matriks unduhan melalui request langsung: Admin Global pada SUBMITTED boleh; sekretaris lintas komisariat sebelum APPROVED/PUBLISHED ditolak; akun yang diizinkan setelah persetujuan boleh; pengguna tanpa sesi tidak boleh; dokumen tidak muncul pada kontrak publik dan respons tidak dicache publik.
- Uji impor: kedua pilihan periode menggunakan scope nyata, akun sekretaris tidak dapat memalsukan scope, admin tanpa pilihan tidak bisa memulai, perubahan scope menginvalidasi preview, expiry/re-preview, template/format file, seluruh klasifikasi, pemetaan divisi, perlindungan impor besar, dan tidak ada partial commit atau duplikat UNCHANGED.
- Uji impor Admin Global tetap Draft lalu SUBMITTED sebelum diputuskan; pengajuan tidak menerbitkan data. Approval batch menerbitkan seluruh perubahan yang valid, reject mempertahankan data/riwayat, dan file pengganti menjalani preview baru.
- Uji tiga review dengan isi lengkap, sanitasi teks kaya berita, media, dokumen privat, filter, urutan waktu pengajuan/pengajuan ulang, tab jenis Awardee, konfirmasi, alasan wajib, serta larangan edit melalui review.
- Uji auto-next mempertahankan filter aktif dan tidak terjadi ketika keputusan gagal; badge antrean sinkron; filtered queue habis berbeda dari antrean global kosong.
- Uji server untuk keputusan bersamaan, pengulangan request, timeout setelah commit, kegagalan penerbitan, dan konflik status. Tidak ada audit/side effect ganda, penerbitan sebagian batch, atau keadaan persetujuan/penerbitan tersangkut.
- Uji loading, API error, retry, serta empty state tanpa menyamarkan error sebagai nol pengajuan. Uji navigasi keyboard, label field, fokus dialog, dan keterbacaan desktop/mobile.
- Jalankan lint/type checks workspace yang berubah dan regresi publik yang relevan terhadap perubahan projection program serta batas dokumen privat. Jangan menjadikan halaman publik atau CMS lain sasaran redesign tambahan.
- Kriteria penerimaan: lima halaman konsisten secara visual; detail lengkap sesuai data; dokumen aman; scope impor terpisah dan nyata; batch bermasalah tidak tersimpan; review/konfirmasi/reject/auto-next benar; seluruh matriks peran, kondisi gagal, mobile, dan konflik keputusan terverifikasi dengan bukti yang sesuai. Klaim runtime harus berdasarkan eksekusi, bukan hanya source inspection atau build.

## Out of Scope

- Implementasi kode, deployment, atau commit dalam sesi penyusunan spec ini.
- Redesign seluruh dashboard, sidebar, halaman publik, maupun halaman CMS lain.
- Halaman riwayat keputusan baru, undo persetujuan, notifikasi WhatsApp/email, dan sistem penugasan reviewer baru.
- Persetujuan massal beberapa pengajuan dan persetujuan sebagian baris batch.
- Editor konten atau field penulisan baru, perubahan konten oleh reviewer dalam alur persetujuan, serta penebakan/pengisian otomatis data program lama.
- Membuka Proposal/LPJ ke publik atau melonggarkan aturan unggah dan safeguard impor.
- Import ulang/destruktif dataset Program Kerja, penghapusan dokumentasi, atau perubahan otomatis assignment operator.
- Perubahan schema besar tanpa kebutuhan konkret untuk memenuhi kontrak yang disepakati.

## Further Notes

- Spec ini menyintesis keputusan Q1–Q18 yang semuanya dikonfirmasi pengguna, bukan usulan desain yang masih menunggu interview.
- User menyetujui penerbitan spec dan batas pengujian. Label ready-for-agent menandakan spec lengkap, bukan izin untuk mulai implementasi dalam percakapan ini.
- Ada keputusan domain baru yang perlu diselaraskan pada dokumentasi saat implementasi: Admin Global dapat mengunduh dokumen pengajuan SUBMITTED saat review; sekretaris lintas komisariat tetap menunggu persetujuan dan publik tetap tidak memiliki akses.
- Dokumentasi ADR lama memuat pilihan pill/latar lembut dan pembatasan admin yang sudah tidak sepenuhnya mencerminkan role CMS saat ini. Implementasi harus memakai glossary serta matriks peran terkini dan keputusan visual scope ini, sambil mempertahankan satu area admin canonical dan identitas brand.
- Kondisi kode telah diperiksa secara statis; belum ada eksekusi test browser/API atau validasi keberadaan scope periode pada database pada sesi perencanaan ini. Jangan menganggap pilihan 2026/2027 sudah tersedia hanya karena labelnya diketahui.
- Repository memiliki perubahan kerja yang sudah ada. Implementasi mendatang harus mempertahankannya dan tidak melakukan reset atau refactor di luar scope.
