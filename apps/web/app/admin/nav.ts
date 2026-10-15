import type { LucideIcon } from "lucide-react";
import {
  Award,
  Building2,
  CircleHelp,
  ClipboardCheck,
  History,
  House,
  KeyRound,
  LayoutDashboard,
  ListChecks,
  Network,
  Newspaper,
  Plus,
  ShieldAlert,
  Undo2,
  Upload,
  UserCog,
  Users,
} from "lucide-react";

/**
 * Navigasi sidebar area admin.
 *
 * Satu sumber kebenaran untuk menu per peran: setiap item menyimpan daftar
 * peran yang berhak melihatnya, dan kelompok tanpa item yang tersedia tidak
 * dirender. Modul yang belum dibangun karena itu otomatis tidak muncul.
 *
 * Tiket lanjutan menambah item ke kelompok yang sudah disiapkan di sini:
 * - Persetujuan: Berita, Program Kerja, Awardee.
 * - Data: Program Kerja lintas komisariat, Awardee per periode, Divisi
 *   kepengurusan untuk Sekretaris umum (tiket #117), Akun operator.
 * - Sistem: Akun operator.
 */

export type AdminRole =
  | "ADMIN_GLOBAL"
  | "SEKRETARIS_UMUM"
  | "SEKRETARIS_DIVISI";

export const ADMIN_ROLE_LABELS: Record<AdminRole, string> = {
  ADMIN_GLOBAL: "Admin global",
  SEKRETARIS_UMUM: "Sekretaris umum",
  SEKRETARIS_DIVISI: "Sekretaris divisi",
};

export type AdminNavItem = {
  href: string;
  label: string;
  icon: LucideIcon;
  roles: AdminRole[];
};

export type AdminNavGroup = {
  label?: string;
  items: AdminNavItem[];
};

const ALL_ROLES: AdminRole[] = [
  "ADMIN_GLOBAL",
  "SEKRETARIS_UMUM",
  "SEKRETARIS_DIVISI",
];

const GLOBAL_ONLY: AdminRole[] = ["ADMIN_GLOBAL"];

export const ADMIN_NAV: AdminNavGroup[] = [
  {
    label: "Dasbor",
    items: [
      {
        href: "/admin",
        label: "Dashboard",
        icon: LayoutDashboard,
        roles: ALL_ROLES,
      },
    ],
  },
  {
    label: "Konten",
    items: [
      {
        href: "/admin/beranda",
        label: "Beranda",
        icon: House,
        roles: GLOBAL_ONLY,
      },
      {
        href: "/admin/profil",
        label: "Profil",
        icon: Users,
        roles: GLOBAL_ONLY,
      },
      {
        href: "/admin/berita",
        label: "Berita",
        icon: Newspaper,
        roles: ALL_ROLES,
      },
      {
        href: "/admin/faq",
        label: "FAQ",
        icon: CircleHelp,
        roles: GLOBAL_ONLY,
      },
    ],
  },
  {
    label: "Program Kerja",
    items: [
      {
        href: "/admin/proker/lintas",
        label: "Lintas Komisariat",
        icon: ListChecks,
        roles: ["SEKRETARIS_UMUM", "SEKRETARIS_DIVISI"],
      },
      {
        href: "/admin/proker/baru",
        label: "Tambah",
        icon: Plus,
        roles: ["SEKRETARIS_DIVISI"],
      },
      {
        href: "/admin/proker",
        label: "Riwayat",
        icon: History,
        roles: ["SEKRETARIS_DIVISI"],
      },
    ],
  },
  {
    label: "Awardee",
    items: [
      {
        href: "/admin/awardee",
        label: "Data Awardee",
        icon: Award,
        roles: ["SEKRETARIS_UMUM"],
      },
      {
        href: "/admin/awardee/impor",
        label: "Impor Awardee",
        icon: Upload,
        roles: ["SEKRETARIS_UMUM"],
      },
    ],
  },
  {
    label: "Data",
    items: [
      {
        href: "/admin/data",
        label: "Komisariat & Periode",
        icon: Building2,
        roles: GLOBAL_ONLY,
      },
      {
        href: "/admin/kepengurusan",
        label: "Divisi Kepengurusan",
        icon: Network,
        roles: ["SEKRETARIS_UMUM"],
      },
      {
        href: "/admin/proker/lintas",
        label: "Program Kerja",
        icon: ListChecks,
        roles: GLOBAL_ONLY,
      },
      {
        href: "/admin/awardee/impor",
        label: "Impor Awardee",
        icon: Upload,
        roles: GLOBAL_ONLY,
      },
      // Awardee per periode menyusul dari tiket #87/#89.
    ],
  },
  {
    label: "Persetujuan",
    items: [
      {
        href: "/admin/persetujuan/berita",
        label: "Berita",
        icon: ClipboardCheck,
        roles: GLOBAL_ONLY,
      },
      {
        href: "/admin/persetujuan/program-kerja",
        label: "Program Kerja",
        icon: ListChecks,
        roles: GLOBAL_ONLY,
      },
      {
        href: "/admin/persetujuan/awardee",
        label: "Awardee",
        icon: Award,
        roles: GLOBAL_ONLY,
      },
      /*
       * T14 / #128: koreksi data pada Periode TERTUTUP.
       *
       * Diletakkan di kelompok Persetujuan karena ia sama-sama sebuah
       * KEPUTUSAN, bukan penyuntingan biasa — tetapi halamannya sendiri dan
       * hanya untuk Admin Global. Ia tidak pernah muncul untuk sekretaris, dan
       * memang tidak ada endpoint koreksi yang menerima peran itu.
       */
      {
        href: "/admin/koreksi",
        label: "Koreksi Periode Tertutup",
        icon: ShieldAlert,
        roles: GLOBAL_ONLY,
      },
    ],
  },
  {
    label: "Sistem",
    items: [
      {
        href: "/admin/sistem/akun",
        label: "Akun Operator",
        icon: UserCog,
        roles: GLOBAL_ONLY,
      },
      /*
       * T05 / #119: pengajuan akun Divisi dipisahkan dari Akun Operator supaya
       * "menyetujui pengajuan" tidak tercampur dengan "membuat akun langsung".
       * Hanya Admin Global yang meninjau; Sekretaris umum mengajukan dari
       * halaman Divisi Kepengurusan.
       */
      {
        href: "/admin/sistem/akun/pengajuan",
        label: "Persetujuan Akun Divisi",
        icon: KeyRound,
        roles: GLOBAL_ONLY,
      },
      /*
       * T06 / #120: permintaan reset kredensial dipisahkan dari pengajuan akun
       * baru karena keputusannya berbeda arti — yang satu membuat akun, yang lain
       * mengganti kredensial akun yang sudah ada. Keduanya berbagi shell review
       * yang sama.
       */
      {
        href: "/admin/sistem/akun/reset",
        label: "Persetujuan Reset Kredensial",
        icon: Undo2,
        roles: GLOBAL_ONLY,
      },
    ],
  },
];

/** Kelompok yang terlihat oleh peran, tanpa kelompok kosong. */
export const navGroupsForRole = (role: AdminRole): AdminNavGroup[] =>
  ADMIN_NAV.map((group) => ({
    ...group,
    items: group.items.filter((item) => item.roles.includes(role)),
  })).filter((group) => group.items.length > 0);
