/**
 * Data Panduan alur kerja di dashboard Sekretaris umum & Sekretaris divisi.
 *
 * Satu alur = satu tugas yang benar-benar dapat dilakukan peran itu. Isi setiap
 * langkah mengikuti label tombol dan rute yang ada di kode, bukan kira-kira:
 * - `href` wajib menunjuk halaman yang ada (dijaga `lib/panduan-alur.test.mjs`);
 * - setiap menu yang terlihat peran itu harus muncul di salah satu langkah
 *   (dijaga tes yang sama, sehingga menu baru tidak lolos tanpa panduan).
 *
 * Dipisahkan dari komponen render supaya isinya dapat diuji tanpa DOM.
 */

export type PanduanRole = "SEKRETARIS_UMUM" | "SEKRETARIS_DIVISI";

export type PanduanStep = {
  /** Tindakan yang dilakukan operator, memakai label tombol apa adanya. */
  label: string;
  /** Di mana tombolnya, atau syarat yang mengikat langkah ini. */
  detail?: string;
  /** Halaman yang dibuka pada langkah ini. */
  href?: string;
};

export type PanduanFlow = {
  /** Stabil untuk React key dan penanda di tes. */
  id: string;
  /** Nama tugas. */
  title: string;
  /** Satu kalimat: apa yang dicapai alur ini. */
  goal: string;
  steps: PanduanStep[];
  /** Peringatan yang berlaku untuk seluruh alur. */
  note?: string;
};

/**
 * Alur memantau Program Kerja komisariat. Dipakai kedua peran sekretaris:
 * Sekretaris divisi melihat komisariatnya, Sekretaris umum melihat komisariat
 * akun Anda — scope ditentukan server, bukan halaman.
 */
const ALUR_PROKER_PANTAU: PanduanFlow = {
  id: "proker-pantau",
  title: "Memantau Program Kerja komisariat",
  goal: "Melihat Program Kerja beserta statusnya di luar divisi sendiri.",
  steps: [
    {
      label: "Buka menu Lintas Komisariat",
      detail: "Kelompok Program Kerja → Lintas Komisariat.",
      href: "/admin/proker/lintas",
    },
    {
      label: "Saring daftar memakai kolom pencarian dan filter status",
    },
    {
      label: "Tekan judul Program Kerja untuk membaca detailnya",
      detail:
        "Formulir pengelolaan hanya terbuka bagi Sekretaris divisi pemiliknya, dan hanya pada status draft atau hasil penolakan.",
    },
    {
      label: "Tekan “Pratinjau tampilan publik” untuk melihat versi tayang",
    },
  ],
  note:
    "Scope daftar ditentukan akun Anda oleh server, bukan oleh pilihan di halaman.",
};

/**
 * Alur menulis Berita dipakai kedua peran sekretaris: yang berbeda hanya
 * keputusan akhirnya, dan itu sudah dijelaskan di langkah terakhir.
 */
const ALUR_BERITA: PanduanFlow = {
  id: "berita-ajukan",
  title: "Menulis & mengajukan Berita",
  goal: "Draft Anda tidak tayang sampai Admin Global menyetujui dan menerbitkannya.",
  steps: [
    {
      label: "Buka menu Berita",
      detail: "Kelompok Konten → Berita.",
      href: "/admin/berita",
    },
    {
      label: "Tekan “Berita baru”",
      detail: "Isi judul, kategori, dan isi berita, lalu pilih gambar utama (thumbnail).",
      href: "/admin/berita/baru",
    },
    {
      label: "Tekan “Simpan draft”",
      detail:
        "Draft boleh disimpan walau cover atau isi belum lengkap. Tombol “Simpan draft & pratinjau” menyimpan sekaligus membuka pratinjau.",
    },
    {
      label: "Buka berita dari daftar, lalu tekan “Ajukan untuk terbit”",
      detail:
        "Tombolnya ada di panel Status terbit. Pengajuan hanya tersedia untuk berita yang Anda tulis sendiri.",
    },
    {
      label: "Tunggu keputusan Admin Global",
      detail:
        "Status berjalan SUBMITTED → APPROVED → PUBLISHED. Bila ditolak, perbaiki sesuai catatan penolakan lalu ajukan ulang.",
    },
  ],
  note:
    "Sekretaris tidak menerbitkan sendiri: tombol “Terbitkan” hanya ada untuk Admin Global. Setelah tayang, “Lihat publik” membuka halaman berita di situs.",
};

export const PANDUAN_FLOWS: Record<PanduanRole, PanduanFlow[]> = {
  SEKRETARIS_DIVISI: [
    {
      id: "proker-baru",
      title: "Membuat Program Kerja baru",
      goal: "Program Kerja diisi manual lewat formulir; tidak ada unggahan Excel untuk Program Kerja.",
      steps: [
        {
          label: "Buka menu Tambah",
          detail: "Kelompok Program Kerja → Tambah.",
          href: "/admin/proker/baru",
        },
        {
          label: "Isi bagian A: judul, deskripsi, tujuan, format",
          detail: "Judul maksimal 160 karakter; tujuan ditulis satu per baris.",
        },
        {
          label: "Isi KPI/Target, Dampak, Evaluasi, dan jadwal pelaksanaan",
          detail: "Jadwal boleh berupa teks bebas, mis. “Setiap hari Senin”.",
        },
        {
          label: "Tekan “Simpan draft”",
          detail: "Draft tersimpan walau bagian lain belum lengkap.",
        },
        {
          label: "Tekan “Ajukan untuk terbit”",
          detail:
            "Buka detail Program Kerja → panel Status publikasi. Pengajuan mewajibkan judul, deskripsi, KPI/Target, format, dan jadwal terisi.",
          href: "/admin/proker",
        },
      ],
      note:
        "Komisariat, Periode, dan Divisi dikunci dari akun Anda dan hanya ditampilkan sebagai keterangan. Bila Periode penugasan sudah ditutup, Program Kerja baru tidak dapat dibuat — histori tetap dapat dibaca.",
    },
    {
      id: "proker-dokumentasi",
      title: "Melengkapi dokumentasi Program Kerja",
      goal: "Galeri/cover dan dokumen Proposal & LPJ menempel pada Program Kerja yang sudah tersimpan.",
      steps: [
        {
          label: "Tekan “Simpan draft” terlebih dahulu",
          detail: "Dokumentasi baru dapat ditambahkan setelah Program Kerja punya id.",
        },
        {
          label: "Bagian C. Dokumentasi → unggah gambar",
          detail:
            "Format JPEG, PNG, atau WebP. Maksimal 6 gambar termasuk cover, 5 MB per gambar.",
        },
        {
          label: "Atur urutan, tandai “Jadikan cover”, lalu tekan “Simpan galeri”",
          detail: "Perubahan galeri baru tersimpan setelah tombol ini ditekan.",
        },
        {
          label: "Buka detail Program Kerja → panel Proposal & LPJ",
          detail:
            "Tekan “Unggah Proposal” atau “Unggah LPJ”. Berkas harus PDF, maksimal 10 MB.",
          href: "/admin/proker",
        },
        {
          label: "Unduh ulang untuk memastikan berkas berlaku",
          detail:
            "Dokumen bersifat privat: hanya dapat diunduh lewat akun CMS yang berhak.",
        },
      ],
      note:
        "Setelah Program Kerja terbit, unggahan baru disimpan sebagai USULAN dan baru berlaku setelah revisinya disetujui Admin Global. Dokumen yang sedang tayang tidak tertimpa.",
    },
    {
      id: "proker-revisi",
      title: "Mengajukan revisi Program Kerja yang sudah terbit",
      goal: "Mengubah isi, galeri, atau dokumen tanpa merusak versi yang sedang tayang.",
      steps: [
        {
          label: "Buka detail Program Kerja",
          detail: "Dari Riwayat Program Kerja, tekan judul Program Kerja.",
          href: "/admin/proker",
        },
        {
          label: "Tekan “Ajukan revisi”",
          detail: "Hanya muncul bila tidak ada revisi aktif dan Periode masih terbuka.",
        },
        {
          label: "Ubah isi, galeri, atau dokumen di dalam panel revisi",
          detail: "Versi terbit tetap tayang sampai usulan disetujui.",
        },
        {
          label: "Tekan “Simpan draf revisi”, lalu “Ajukan ke admin global”",
        },
        {
          label: "Tunggu keputusan Admin Global",
          detail:
            "Admin menekan “Ya, setujui & terbitkan” atau “Kirim penolakan” beserta catatan. Bila ditolak, revisi dapat diperbaiki dan diajukan lagi.",
        },
      ],
    },
    ALUR_BERITA,
    ALUR_PROKER_PANTAU,
  ],
  SEKRETARIS_UMUM: [
    {
      id: "divisi-siapkan",
      title: "Menyiapkan Divisi Kepengurusan",
      goal: "Divisi harus ada lebih dulu sebelum akun Sekretaris divisi dapat diajukan.",
      steps: [
        {
          label: "Buka menu Divisi Kepengurusan",
          detail: "Kelompok Data → Divisi Kepengurusan.",
          href: "/admin/kepengurusan",
        },
        {
          label: "Bagian Tambah Divisi → isi nama Divisi",
          detail:
            "Boleh mulai dari nol, atau pilih “Salin nama Divisi dari periode lain” — hanya nama yang disalin, akun dan data lain tidak ikut.",
        },
        {
          label: "Tekan tombol tambah untuk menyimpan",
        },
        {
          label: "Koreksi lewat “Ubah nama”, atau hapus lewat “Hapus”",
          detail:
            "Nama Divisi dapat dikoreksi tanpa memutus akun, Awardee, dan program yang terhubung.",
        },
      ],
      note:
        "Divisi adalah milik satu Komisariat–Periode. Sistem tidak menyimpulkan kesinambungan antar-periode dari kemiripan nama.",
    },
    {
      id: "ajukan-akun",
      title: "Mengajukan akun Sekretaris divisi",
      goal: "Setiap Divisi memerlukan satu akun; Admin Global yang menyetujuinya.",
      steps: [
        {
          label: "Buka Divisi Kepengurusan → panel “Akun Sekretaris divisi”",
          href: "/admin/kepengurusan",
        },
        {
          label: "Pada baris Divisi, tekan “Ajukan akun”",
          detail: "Setelah terkirim, tombol berubah menjadi “Menunggu keputusan”.",
        },
        {
          label: "Tunggu Admin Global menyetujui",
          detail: "Sesudah disetujui, tombol “Serahkan kredensial” muncul pada baris itu.",
        },
        {
          label: "Tekan “Serahkan kredensial”, lalu salin username & password",
          detail:
            "Password sementara hanya tampil satu sesi. Pakai “Salin username”, “Salin password”, atau “Unduh kredensial (.md)”.",
        },
        {
          label: "Tekan “Tutup” setelah selesai menyalin",
          detail: "Material kredensial dihapus di server setelah dialog ditutup.",
        },
      ],
      note:
        "Password lama tidak pernah dapat ditampilkan kembali. Bila kredensial hilang, pakai alur reset kredensial di bawah.",
    },
    {
      id: "reset-kredensial",
      title: "Meminta reset kredensial akun divisi",
      goal: "Memulihkan akses akun Sekretaris divisi yang password-nya hilang.",
      steps: [
        {
          label: "Buka panel “Pemulihan kredensial akun Sekretaris divisi”",
          detail: "Masih di halaman Divisi Kepengurusan.",
          href: "/admin/kepengurusan",
        },
        {
          label: "Isi “Catatan untuk permintaan reset” pada baris akun",
          detail: "Catatan ini dibaca Admin Global saat memutuskan.",
        },
        {
          label: "Tekan “Minta reset”",
          detail: "Satu akun hanya boleh punya satu permintaan reset yang belum diputuskan.",
        },
        {
          label: "Setelah disetujui, tekan “Serahkan kredensial baru”",
          detail: "Salin atau unduh kredensial sebelum dialog ditutup.",
        },
      ],
      note:
        "Ini bukan pembuatan akun baru dan bukan penggantian username: akun, username, dan scope tetap sama.",
    },
    {
      id: "awardee-tambah",
      title: "Menambah Awardee secara manual",
      goal: "Usulan Awardee baru masuk sebagai draft sampai Admin Global menyetujuinya.",
      steps: [
        {
          label: "Buka menu Data Awardee",
          detail: "Kelompok Awardee → Data Awardee.",
          href: "/admin/awardee",
        },
        {
          label: "Tekan “Tambah Awardee” dan isi data anggota",
        },
        {
          label: "Tekan “Simpan draft”",
          detail: "Tersimpan sebagai Draft usulan, belum tayang di halaman publik.",
        },
        {
          label: "Tekan “Ajukan” pada baris Awardee",
          detail: "Admin Global menilai di Persetujuan → Awardee.",
        },
      ],
      note: "Periode penugasan harus masih terbuka.",
    },
    {
      id: "awardee-impor",
      title: "Impor Awardee dari Excel",
      goal: "Memasukkan banyak Awardee sekaligus, dengan pratinjau sebelum disimpan.",
      steps: [
        {
          label: "Buka menu Impor Awardee",
          detail: "Kelompok Awardee → Impor Awardee.",
          href: "/admin/awardee/impor",
        },
        {
          label: "Tekan “Unduh template”",
          detail: "Template sudah terisi komisariat dan periode akun Anda.",
        },
        {
          label: "Isi berkas .xlsx sesuai kolom contoh",
          detail: "Jangan mengubah nama kolom; ubah isinya saja.",
        },
        {
          label: "Pilih berkas, lalu tekan “Unggah dan pratinjau”",
          detail: "Pratinjau berlaku 30 menit sejak diunggah.",
        },
        {
          label: "Periksa pemetaan Divisi per baris, lalu tekan “Simpan batch”",
        },
        {
          label: "Tekan “Ajukan untuk persetujuan”",
          detail: "Admin Global menilai batch di Persetujuan → Awardee.",
        },
      ],
      note:
        "Pratinjau yang dibuat untuk scope lain ditolak: buat pratinjau baru bila komisariat/periode akun berubah. Baris bermasalah ditandai per baris, bukan disembunyikan.",
    },
    ALUR_BERITA,
    ALUR_PROKER_PANTAU,
  ],
};

/** Label peran untuk judul panel. */
export const PANDUAN_ROLE_LABEL: Record<PanduanRole, string> = {
  SEKRETARIS_UMUM: "Sekretaris umum",
  SEKRETARIS_DIVISI: "Sekretaris divisi",
};
