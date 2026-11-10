/**
 * Aturan tampilan tabel "Akun Operator": penyaringan, pengurutan, dan
 * pengenalan akun contoh.
 *
 * Dipisahkan dari komponen render supaya dapat diuji tanpa DOM. Modul ini
 * sengaja tidak mengimpor layanan API: tipe di bawah adalah bentuk data yang
 * sudah dipetakan server, bukan kontrak baru.
 */

export type AkunPeran = "ADMIN_GLOBAL" | "SEKRETARIS_UMUM" | "SEKRETARIS_DIVISI";
export type AkunStatus = "ACTIVE" | "DISABLED";

export type AkunAssignment = {
  commissariat: string | null;
  period: string | null;
  division: string | null;
  periodLifecycleStatus: "OPEN" | "CLOSED" | null;
};

export type AkunBaris = {
  id: string;
  username: string;
  name: string;
  role: AkunPeran;
  status: AkunStatus;
  mustChangePassword: boolean;
  createdAt: string;
  assignment: AkunAssignment | null;
};

export type AkunJenis = "PRODUKSI" | "CONTOH";

export type AkunFilter = {
  cari: string;
  peran: "" | AkunPeran;
  status: "" | AkunStatus;
};

/**
 * Akun contoh (seed pengembangan). Dibuat skrip pengembangan, bukan oleh
 * operator, dan tidak boleh dipakai di produksi.
 *
 * Daftar ini SENGAJA ditulis di sini, bukan diimpor dari API: penandanya
 * adalah nama akun pengembangan yang stabil, dan halaman ini harus tetap
 * dapat memberi tanda walaupun API tidak mengirim metadata tambahan.
 */
export const AKUN_CONTOH: readonly string[] = [
  "admin-dev",
  "disabled-dev",
  "sekdiv-dev",
  "sekdiv-its",
  "sekretaris-dev",
];

export const isAkunContoh = (username: string): boolean =>
  AKUN_CONTOH.includes(username.trim().toLowerCase());

export const jenisAkun = (username: string): AkunJenis =>
  isAkunContoh(username) ? "CONTOH" : "PRODUKSI";

/** Urutan peran dari paling luas ke paling sempit. */
const PERAN_URUT: Record<AkunPeran, number> = {
  ADMIN_GLOBAL: 0,
  SEKRETARIS_UMUM: 1,
  SEKRETARIS_DIVISI: 2,
};

const BULAN = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "Mei",
  "Jun",
  "Jul",
  "Agu",
  "Sep",
  "Okt",
  "Nov",
  "Des",
] as const;

/**
 * Tanggal ringkas "11 Okt 2026".
 *
 * Tidak memakai `toLocaleDateString`: hasilnya berbeda antara server (Node
 * tanpa data locale lengkap) dan peramban, sehingga HTML server dan klien
 * tidak cocok.
 */
export const formatTanggal = (iso: string): string => {
  const tanggal = new Date(iso);
  if (Number.isNaN(tanggal.getTime())) return "—";
  const bulan = BULAN[tanggal.getUTCMonth()] ?? "—";
  return `${tanggal.getUTCDate()} ${bulan} ${tanggal.getUTCFullYear()}`;
};

/** "UPN Veteran Jatim · 2025/2026 · Media Komunikasi" atau "Lintas komisariat". */
export const scopeText = (assignment: AkunAssignment | null): string => {
  if (!assignment) return "Lintas komisariat";
  const bagian = [assignment.commissariat, assignment.period].filter(
    (item): item is string => typeof item === "string" && item.length > 0,
  );
  if (bagian.length === 0) return "Lintas komisariat";
  const dasar = bagian.join(" · ");
  return assignment.division ? `${dasar} · ${assignment.division}` : dasar;
};

const haystack = (baris: AkunBaris): string =>
  [
    baris.username,
    baris.name,
    baris.assignment?.commissariat ?? "",
    baris.assignment?.period ?? "",
    baris.assignment?.division ?? "",
  ]
    .join(" ")
    .toLowerCase();

/** Saring satu kelompok baris (produksi atau contoh) memakai filter bersama. */
export const filterAkun = <T extends AkunBaris>(baris: readonly T[], filter: AkunFilter): T[] => {
  const jarum = filter.cari.trim().toLowerCase();
  return baris.filter((item) => {
    if (filter.peran && item.role !== filter.peran) return false;
    if (filter.status && item.status !== filter.status) return false;
    if (jarum && !haystack(item).includes(jarum)) return false;
    return true;
  });
};

/**
 * Urutkan untuk dibaca seperti tabel basis data: akun yang masih dapat dipakai
 * lebih dulu, lalu peran terluas, lalu nama.
 */
export const sortAkun = <T extends AkunBaris>(baris: readonly T[]): T[] =>
  [...baris].sort((a, b) => {
    if (a.status !== b.status) return a.status === "ACTIVE" ? -1 : 1;
    if (a.role !== b.role) return PERAN_URUT[a.role] - PERAN_URUT[b.role];
    return a.name.localeCompare(b.name, "id-ID");
  });

export type AkunRingkasan = {
  total: number;
  aktif: number;
  nonaktif: number;
  contoh: number;
};

export const ringkasAkun = (baris: readonly AkunBaris[]): AkunRingkasan => {
  let aktif = 0;
  let contoh = 0;
  for (const item of baris) {
    if (item.status === "ACTIVE") aktif += 1;
    if (isAkunContoh(item.username)) contoh += 1;
  }
  return { total: baris.length, aktif, nonaktif: baris.length - aktif, contoh };
};
