import XLSX from "@e965/xlsx";
import { REQUIRED_HEADERS } from "./membership-import.service";

/*
 * Template impor Awardee (T08 / #122).
 *
 * Satu Interface kecil — "hasilkan berkas template untuk satu scope" — dengan
 * satu sumber kebenaran: daftar kolom diturunkan dari REQUIRED_HEADERS milik
 * parser, jadi kolom ekstra (mis. "No." atau "Periode") mustahil muncul.
 *
 * KONTRAK YANG DIPERTAHANKAN:
 * - Sheet data SELALU bernama "Data", berisi tepat lima kolom kanonik, satu
 *   baris header, dan 50 baris kosong dengan `!ref` A1:E51. Parser resmi harus
 *   membaca berkas ini sebagai nol baris data.
 * - `buildMembershipImportTemplate()` TANPA scope tetap menghasilkan satu sheet,
 *   persis seperti sebelumnya. Panduan hanya ditambahkan ketika scope dikenal;
 *   dengan begitu pemanggil lama (dan uji lama) tidak berubah perilakunya.
 *
 * KONTRAK BARU:
 * - Dengan scope, berkas membawa daftar Divisi RESMI milik Komisariat–Periode
 *   penugasan sebagai lembar rujukan, ditambah lembar "Petunjuk" berisi
 *   dokumentasi kolom dan contoh. Semua lembar tambahan sengaja TIDAK memuat
 *   header kanonik, sehingga parser tetap hanya menemukan satu sheet valid.
 * - Petunjuk di dalam berkas adalah KENYAMANAN. Validasi server tetap
 *   otoritatif: berkas yang Divisi-nya tidak ada di daftar resmi tetap ditolak
 *   atau diminta dipetakan secara eksplisit.
 */

const DISPLAY_HEADERS: Record<(typeof REQUIRED_HEADERS)[number], string> = {
  komisariat: "Komisariat",
  nama: "Nama Lengkap",
  jabatan: "Jabatan",
  divisi: "Divisi",
  prodi: "Prodi",
};

export const TEMPLATE_HEADERS = REQUIRED_HEADERS.map(
  (header) => DISPLAY_HEADERS[header],
);

export const TEMPLATE_EMPTY_ROWS = 50;

/** Nama sheet data; parser hanya menerima sheet dengan header kanonik. */
export const TEMPLATE_DATA_SHEET = "Data";
/** Lembar rujukan daftar Divisi resmi scope (hanya pada template ber-scope). */
export const TEMPLATE_DIVISION_SHEET = "Divisi Resmi";
/** Lembar dokumentasi kolom + contoh (hanya pada template ber-scope). */
export const TEMPLATE_GUIDE_SHEET = "Petunjuk";

/** Lebar kolom sheet data, mengikuti panjang header + satu karakter. */
export const TEMPLATE_COLUMN_WIDTHS = [22, 28, 24, 32, 28];

export type MembershipImportTemplateDivision = { name: string };

/**
 * Scope yang membentuk isi template.
 *
 * `divisions` adalah daftar Divisi RESMI pada Komisariat–Periode tersebut, dan
 * hanya itu: template tidak menyalin Divisi dari periode lain.
 */
export type MembershipImportTemplateScope = {
  commissariatName: string;
  periodLabel: string;
  divisions: readonly MembershipImportTemplateDivision[];
  /**
   * Alias yang SUDAH disetujui Admin untuk scope ini, ditampilkan sebagai
   * contoh "nilai di berkas → Divisi resmi". Pemetaan draft tidak pernah masuk
   * ke sini.
   */
  approvedAliases?: readonly { rawValue: string; divisionName: string }[];
};

const cellText = (value: unknown) => String(value ?? "").replace(/\s+/g, " ").trim();

/**
 * Dokumentasi satu kolom: arti, aturan, dan contoh.
 *
 * Dipakai dua kali — di dalam lembar "Petunjuk" berkas dan pada endpoint
 * panduan yang dibaca halaman admin — sehingga berkas dan layar tidak dapat
 * berbeda isi.
 */
export type MembershipImportColumnDoc = {
  header: string;
  key: (typeof REQUIRED_HEADERS)[number];
  required: boolean;
  meaning: string;
  rule: string;
  examples: string[];
};

const EXAMPLE_NAMES = ["Andi Pratama", "Sari Dewi", "Bima Saputra"];
const EXAMPLE_POSITIONS = ["Staff Divisi", "Sekretaris Divisi", "Kepala Divisi"];
const EXAMPLE_PROGRAMS = [
  "Teknik Informatika",
  "Manajemen",
  "Ilmu Komunikasi",
];

export const membershipImportColumnDocs = (scope?: {
  commissariatName?: string;
  divisions?: readonly MembershipImportTemplateDivision[];
}): MembershipImportColumnDoc[] => {
  const divisions = scope?.divisions ?? [];
  const firstThree = divisions.slice(0, 3).map((item) => item.name);
  const divisionExamples =
    firstThree.length > 0 ? firstThree : ["Pendidikan", "Media Komunikasi"];
  return [
    {
      header: DISPLAY_HEADERS.komisariat,
      key: "komisariat",
      required: true,
      meaning: "Nama Komisariat pemilik baris.",
      rule: scope?.commissariatName
        ? `Untuk berkas ini nilainya wajib "${scope.commissariatName}". Nama lain ditolak karena scope impor sudah dikunci.`
        : "Harus sama dengan Komisariat yang dipilih saat mengunggah.",
      examples: [scope?.commissariatName ?? "UPN Veteran Jatim"],
    },
    {
      header: DISPLAY_HEADERS.nama,
      key: "nama",
      required: true,
      meaning: "Nama lengkap Awardee.",
      rule: "Wajib. Gelar boleh disertakan. Perbedaan huruf besar/kecil dan spasi berlebih tidak menjadi masalah.",
      examples: EXAMPLE_NAMES,
    },
    {
      header: DISPLAY_HEADERS.jabatan,
      key: "jabatan",
      required: true,
      meaning: "Jabatan organisasi pada periode ini.",
      rule: "Wajib. Ditulis apa adanya; nomor urut seperti I/1 tidak perlu ditambahkan.",
      examples: EXAMPLE_POSITIONS,
    },
    {
      header: DISPLAY_HEADERS.divisi,
      key: "divisi",
      required: false,
      meaning: "Divisi tempat Awardee bertugas.",
      rule:
        "BOLEH KOSONG: anggota tanpa Divisi tetap sah dan ditampilkan sebagai \"-\". " +
        "Nama yang tidak dikenal TIDAK otomatis menjadi kosong — ia harus dipetakan secara eksplisit setelah berkas diunggah. " +
        (divisions.length
          ? `Pilihan resmi periode ini: ${divisions.map((item) => item.name).join("; ")}.`
          : "Daftar Divisi resmi mengikuti periode yang dipilih saat mengunggah."),
      examples: divisionExamples,
    },
    {
      header: DISPLAY_HEADERS.prodi,
      key: "prodi",
      required: true,
      meaning: "Program studi Awardee.",
      rule: "Wajib. Teks bebas; tidak dicocokkan ke daftar prodi mana pun.",
      examples: EXAMPLE_PROGRAMS,
    },
  ];
};

/** Contoh baris lengkap untuk lembar Petunjuk (tidak pernah ikut terimpor). */
export const membershipImportExampleRows = (scope?: {
  commissariatName?: string;
  divisions?: readonly MembershipImportTemplateDivision[];
}): string[][] => {
  const komisariat = scope?.commissariatName ?? "UPN Veteran Jatim";
  const divisions = scope?.divisions ?? [];
  const division = (index: number) =>
    divisions[index]?.name ?? ["Pendidikan", "Ekonomi Kreatif", "Media Komunikasi"][index];
  return [
    [komisariat, EXAMPLE_NAMES[0], EXAMPLE_POSITIONS[0], division(0), EXAMPLE_PROGRAMS[0]],
    [komisariat, EXAMPLE_NAMES[1], EXAMPLE_POSITIONS[1], division(1), EXAMPLE_PROGRAMS[1]],
    // Baris contoh tanpa Divisi: memperlihatkan bahwa kolom kosong memang sah.
    [komisariat, EXAMPLE_NAMES[2], EXAMPLE_POSITIONS[2], "", EXAMPLE_PROGRAMS[2]],
  ];
};

const buildDataSheet = (): XLSX.WorkSheet => {
  const rows = [
    [...TEMPLATE_HEADERS],
    ...Array.from({ length: TEMPLATE_EMPTY_ROWS }, () =>
      TEMPLATE_HEADERS.map(() => ""),
    ),
  ];
  const sheet = XLSX.utils.aoa_to_sheet(rows);
  // Rentang eksplisit supaya 50 baris kosong benar-benar ada di sheet.
  sheet["!ref"] = `A1:E${TEMPLATE_EMPTY_ROWS + 1}`;
  sheet["!cols"] = TEMPLATE_COLUMN_WIDTHS.map((wch) => ({ wch }));
  return sheet;
};

/**
 * Lembar rujukan Divisi resmi.
 *
 * Kolom pertama berisi nama resmi persis seperti yang tersimpan di master, jadi
 * operator dapat menyalin-tempel alih-alih mengetik ulang. Kolom kedua
 * menjelaskan bahwa nilai lain harus dipetakan eksplisit.
 */
const buildDivisionSheet = (
  scope: MembershipImportTemplateScope,
): XLSX.WorkSheet => {
  const rows: string[][] = [
    ["Divisi resmi", "Catatan"],
    ...scope.divisions.map((division) => [
      cellText(division.name),
      "Tulis persis seperti ini pada kolom Divisi.",
    ]),
  ];
  if (scope.divisions.length === 0)
    rows.push([
      "",
      "Periode ini belum memiliki Divisi. Lengkapi Divisi lebih dulu; impor belum dapat dipakai.",
    ]);
  const aliases = (scope.approvedAliases ?? []).filter(
    (alias) => cellText(alias.rawValue) && cellText(alias.divisionName),
  );
  if (aliases.length) {
    rows.push(["", ""], ["Pemetaan disetujui", "Nilai di berkas → Divisi resmi"]);
    for (const alias of aliases)
      rows.push([cellText(alias.rawValue), cellText(alias.divisionName)]);
  }
  const sheet = XLSX.utils.aoa_to_sheet(rows);
  sheet["!cols"] = [{ wch: 40 }, { wch: 46 }];
  return sheet;
};

/** Lembar dokumentasi kolom + contoh baris yang aman (di luar sheet Data). */
const buildGuideSheet = (
  scope: MembershipImportTemplateScope,
): XLSX.WorkSheet => {
  const docs = membershipImportColumnDocs(scope);
  const rows: string[][] = [
    ["Petunjuk pengisian template Awardee"],
    [
      `Komisariat: ${scope.commissariatName}`,
      `Periode: ${scope.periodLabel}`,
    ],
    [
      'Hanya sheet "Data" yang dibaca. Baris di lembar ini adalah contoh dan tidak akan pernah terimpor.',
    ],
    [],
    ["Kolom", "Wajib", "Arti", "Aturan", "Contoh"],
    ...docs.map((doc) => [
      doc.header,
      doc.required ? "Wajib" : "Boleh kosong",
      doc.meaning,
      doc.rule,
      doc.examples.join(" / "),
    ]),
    [],
    [
      "Contoh baris yang benar (jangan disalin ke sheet Data). Kolom di bawah ini ditulis dengan awalan tanda hubung supaya tidak pernah terbaca sebagai header oleh pengunggah mana pun.",
    ],
    /*
     * Contoh header diberi awalan "-" pada setiap sel.
     *
     * Alasannya konkret: parser menerima sheet yang BARIS PERTAMANYA memuat
     * seluruh header kanonik. Lembar ini baris pertamanya bukan header, jadi ia
     * memang tidak akan terpilih — tetapi sebuah sheet yang memuat deretan
     * header kanonik utuh tetap merupakan ranjau untuk alat lain (mis. parser
     * yang mencari header di mana pun). Awalan tanda hubung membuatnya tidak
     * mungkin dikenali sebagai header, apa pun pembacanya.
     */
    TEMPLATE_HEADERS.map((header) => `- ${header}`),
    ...membershipImportExampleRows(scope),
  ];
  const sheet = XLSX.utils.aoa_to_sheet(rows);
  sheet["!cols"] = [
    { wch: 18 },
    { wch: 14 },
    { wch: 34 },
    { wch: 78 },
    { wch: 42 },
  ];
  return sheet;
};

/**
 * Bangun berkas template.
 *
 * Tanpa `scope`, hasilnya identik dengan kontrak lama: satu sheet "Data".
 * Dengan `scope`, dua sheet rujukan ditambahkan. Sheet tambahan tidak pernah
 * memuat header kanonik, jadi parser tetap melihat tepat satu sheet valid.
 */
export const buildMembershipImportTemplate = (
  scope?: MembershipImportTemplateScope | null,
): Buffer => {
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, buildDataSheet(), TEMPLATE_DATA_SHEET);
  if (scope) {
    XLSX.utils.book_append_sheet(
      workbook,
      buildDivisionSheet(scope),
      TEMPLATE_DIVISION_SHEET,
    );
    XLSX.utils.book_append_sheet(
      workbook,
      buildGuideSheet(scope),
      TEMPLATE_GUIDE_SHEET,
    );
  }
  return XLSX.write(workbook, { type: "buffer", bookType: "xlsx" }) as Buffer;
};

/**
 * Nama berkas unduhan yang menyebut scope-nya.
 *
 * Nama berkas yang menyebut Komisariat dan Periode membuat operator tidak
 * tertukar ketika ia mengelola beberapa komisariat.
 */
export const membershipImportTemplateFilename = (
  scope?: MembershipImportTemplateScope | null,
): string => {
  if (!scope) return "template-impor-awardee.xlsx";
  const slug = (value: string) =>
    value
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 40) || "scope";
  return `template-impor-awardee-${slug(scope.commissariatName)}-${slug(
    scope.periodLabel,
  )}.xlsx`;
};

/**
 * Bentuk panduan yang dikirim ke halaman admin.
 *
 * Halaman menampilkan dokumen yang SAMA dengan yang ada di dalam berkas, supaya
 * penjelasan di layar dan di workbook tidak dapat menyimpang.
 */
export const membershipImportGuidePayload = (
  scope?: MembershipImportTemplateScope | null,
) => ({
  scope: scope
    ? {
        commissariatName: scope.commissariatName,
        periodLabel: scope.periodLabel,
      }
    : null,
  dataSheet: TEMPLATE_DATA_SHEET,
  emptyRows: TEMPLATE_EMPTY_ROWS,
  columns: membershipImportColumnDocs(scope ?? undefined),
  exampleHeaders: [...TEMPLATE_HEADERS],
  exampleRows: membershipImportExampleRows(scope ?? undefined),
  divisions: (scope?.divisions ?? []).map((item) => cellText(item.name)),
  approvedAliases: (scope?.approvedAliases ?? []).map((alias) => ({
    rawValue: cellText(alias.rawValue),
    divisionName: cellText(alias.divisionName),
  })),
});
