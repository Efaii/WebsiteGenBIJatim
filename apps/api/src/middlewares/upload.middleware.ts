import multer from "multer";
import path from "path";
import { PROGRAM_MEDIA_LIMITS } from "../domain/program-media";
import { PROGRAM_ARTIFACT_MAX_BYTES } from "../domain/program-artifact";
import { PROFILE_LIMITS } from "../domain/profile-content";

export const uploadCanonicalNewsCover = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const allowedMimeTypes = ["image/jpeg", "image/png", "image/webp"];
    const allowedExtensions = [".jpg", ".jpeg", ".png", ".webp"];
    if (
      allowedMimeTypes.includes(file.mimetype) &&
      allowedExtensions.includes(path.extname(file.originalname).toLowerCase())
    )
      return cb(null, true);
    cb(new Error("Only JPEG, PNG, or WebP covers are allowed."));
  },
});

/**
 * Unggahan media konten Beranda (gambar apa pun; video mp4/webm).
 *
 * Tidak ada filter tipe di sini: layanan (`home-media.service`) yang memberi
 * pesan khusus per slot (gambar dikonversi WebP; video dibatasi mp4/webm dan
 * 2 MB). Batas ukuran di sini lebar (50 MB) supaya pesan dari layanan yang
 * dipakai untuk berkas yang wajar.
 */
export const uploadHomeMediaFile = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 50 * 1024 * 1024 },
});

/**
 * Unggahan media halaman Profil (gambar).
 *
 * Batas ukuran mengikuti `PROFILE_LIMITS.mediaBytes` dan pesan tipe/ukuran yang
 * dilihat editor datang dari `profile-content.service`; berkas selalu
 * dikonversi ke WebP oleh layanan.
 */
export const uploadProfileMediaFile = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: PROFILE_LIMITS.mediaBytes },
});

/**
 * Unggahan satu gambar galeri Program Kerja (T10 / issue #124).
 *
 * Batas ukuran di sini mengikuti batas gambar yang SUDAH ADA di repo (5 MB,
 * sama dengan cover Berita) dan sengaja tidak dinaikkan. Tipe di sini hanya
 * saringan awal yang ramah — keputusan sebenarnya ada di
 * `program-media.service.assertProgramMediaUpload`, yang memeriksa TANDA
 * TANGAN isi berkas: `mimetype` dan ekstensi berasal dari klien, jadi keduanya
 * tidak pernah cukup untuk menyatakan sebuah berkas benar-benar gambar.
 *
 * Satu berkas per permintaan (`single`) adalah pilihan yang disengaja: unggahan
 * yang gagal harus dapat diulang TANPA mengunggah ulang berkas yang sudah
 * berhasil, dan itu hanya mungkin bila setiap berkas punya permintaannya
 * sendiri.
 */
export const uploadProgramMediaFile = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: PROGRAM_MEDIA_LIMITS.maxBytes, files: 1 },
  fileFilter: (_req, file, cb) => {
    const allowed = PROGRAM_MEDIA_LIMITS.acceptedMimeTypes as readonly string[];
    if (allowed.includes(file.mimetype)) return cb(null, true);
    cb(new Error('Only JPEG, PNG, or WebP images are allowed.'));
  },
});

/**
 * Unggahan satu dokumen privat Program Kerja — Proposal/LPJ (T11 / issue #126).
 *
 * Satu berkas per permintaan (`files: 1`) supaya unggahan yang gagal dapat
 * diulang tanpa mengulang yang sudah berhasil, dan supaya "ganti dokumen" tidak
 * pernah menjadi operasi massal.
 *
 * Batas ukurannya 10 MB — batas yang SUDAH berlaku dan sudah diinformasikan ke
 * pengguna di panel dokumen; tidak dinaikkan di sini. `fileFilter` sengaja
 * hanyalah saringan awal yang ramah: `mimetype` dan ekstensi datang dari klien,
 * jadi keduanya TIDAK PERNAH cukup untuk menyatakan sebuah berkas benar-benar
 * PDF. Keputusan sebenarnya ada di `validateProgramArtifactFile`, yang memeriksa
 * TANDA TANGAN isi berkas (`%PDF-`) dan ukuran yang sebenarnya. Berkas yang
 * ditolak filter ini menghasilkan pesan multer yang diterjemahkan
 * `error.middleware`, bukan pesan sukses palsu.
 */
export const uploadProgramArtifactFile = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: PROGRAM_ARTIFACT_MAX_BYTES, files: 1 },
});
