-- T12 (#128) — pengajuan revisi & penerbitan Program Kerja terbit.
--
-- TAMBAHAN MURNI, tanpa DML, tanpa backfill, tanpa penghapusan.
--
-- Empat kolom pada `ProgramKerjaRevision`, semuanya NULL-able sehingga seluruh
-- baris revisi yang sudah ada tetap sah apa adanya dan tidak ada satu pun nilai
-- yang perlu dikarang:
--
--   activeClaimKey     klaim "satu revisi aktif per Program Kerja" (`@unique`).
--   publishedAt        waktu revisi menjadi versi terbit (tidak pernah berubah).
--   archivedRevisionId baris yang menyimpan versi lama setelah promosi.
--   previousSnapshot   snapshot versi terbit sebelum promosi.
--
-- MySQL mengizinkan banyak NULL pada indeks unik, jadi membuat indeks uniknya
-- SEBELUM ada baris yang memakai klaim tetap aman untuk seluruh riwayat yang
-- ada. Yang menjadi tidak mungkin setelah migrasi ini adalah DUA baris aktif
-- untuk satu Program Kerja.
--
-- Tidak ada kolom galeri (`foto1..foto6`, `ProgramKerjaPhoto`), kolom jadwal,
-- atau baris `ProgramMediaAsset`/`ProgramArtifact` yang disentuh, dan tidak ada
-- berkas apa pun yang dipindahkan atau dihapus oleh migrasi ini.

ALTER TABLE `ProgramKerjaRevision`
  ADD COLUMN `activeClaimKey` VARCHAR(191) NULL,
  ADD COLUMN `publishedAt` DATETIME(3) NULL,
  ADD COLUMN `archivedRevisionId` VARCHAR(191) NULL,
  ADD COLUMN `previousSnapshot` JSON NULL;

CREATE UNIQUE INDEX `ProgramKerjaRevision_activeClaimKey_key`
  ON `ProgramKerjaRevision` (`activeClaimKey`);
