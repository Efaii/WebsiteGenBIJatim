---
status: aktif
terakhir-diverifikasi: 2026-12-04
lingkup: Indeks dokumen arsitektur
prasyarat: Tidak ada
---

# Arsitektur

Dokumen di folder ini menjelaskan **bagaimana sistem disusun saat ini**. Bukan bagaimana cara mengubahnya (itu di [`../guides/`](../guides/)), dan bukan mengapa ia dipilih demikian (itu di [`../adr/`](../adr/)).

## Urutan baca

| # | Dokumen | Pertanyaan yang dijawab |
|---|---|---|
| 01 | [Konteks sistem](01-konteks-sistem.md) | Siapa penggunanya, sistem luar apa yang terlibat, di mana batas platform? |
| 02 | [Container](02-container.md) | Proses apa yang berjalan, bagaimana mereka bicara, di mana media disimpan? |
| 03 | [Peta modul](03-peta-modul.md) | Direktori mana bertanggung jawab atas apa, dan lapisan mana boleh memanggil lapisan mana? |
| 04 | [Alur runtime](04-alur-runtime.md) | Bagaimana urutan pemanggilan pada alur yang paling menentukan? |
| 05 | [Model data](05-model-data.md) | Entitas apa yang ada, bagaimana relasinya, aturan integritas apa yang mengikat? |
| 06 | [Autentikasi & otorisasi](06-autentikasi-otorisasi.md) | Bagaimana sesi bekerja, peran apa saja, dan mengapa sebuah permintaan ditolak? |
| 07 | [Alur bisnis inti](07-alur-bisnis.md) | Bagaimana aturan publikasi, revisi, impor, penutupan periode, dan kredensial? |

## Cara membaca diagram

Semua diagram ditulis sebagai Mermaid di dalam dokumen, sehingga selalu sesuai dengan teks di sekitarnya dan terlihat di diff review. Tidak ada berkas gambar terpisah yang bisa basi tanpa ketahuan.

Tingkat abstraksi mengikuti C4, tetapi digambarkan dengan `flowchart` Mermaid, bukan sintaks `C4Context`/`C4Container` yang masih eksperimental dan tidak dirender seragam di semua penampil:

| Tingkat | Dipakai di | Menjawab |
|---|---|---|
| Context | [01](01-konteks-sistem.md) | Siapa memakai sistem, sistem luar apa yang dihubungi |
| Container | [02](02-container.md) | Aplikasi/proses apa saja yang berjalan dan bagaimana terhubung |
| Component | [03](03-peta-modul.md) | Modul di dalam container dan ketergantungannya |
| Code | Tidak didokumentasikan | Terlalu cepat basi; baca kodenya langsung |

## Hubungan dengan dokumen lain

- **Glosarium** — istilah yang dipakai dokumen arsitektur didefinisikan di [`../../CONTEXT.md`](../../CONTEXT.md). Jika dokumen ini memakai istilah yang tidak ada di sana, itu tanda istilahnya perlu ditambahkan atau dokumennya memakai bahasa sendiri.
- **ADR** — setiap keputusan struktural yang punya alternatif nyata dicatat di [`../adr/`](../adr/). Dokumen arsitektur menjelaskan hasil akhirnya dan menaut ke ADR terkait, bukan mengulang alasannya.
- **Referensi** — daftar endpoint, variabel environment, dan tipe data ada di [`../reference/`](../reference/), tidak diduplikasi di sini.
