"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.membershipImportGuidePayload = exports.membershipImportTemplateFilename = exports.buildMembershipImportTemplate = exports.membershipImportExampleRows = exports.membershipImportColumnDocs = exports.TEMPLATE_COLUMN_WIDTHS = exports.TEMPLATE_GUIDE_SHEET = exports.TEMPLATE_DIVISION_SHEET = exports.TEMPLATE_DATA_SHEET = exports.TEMPLATE_EMPTY_ROWS = exports.TEMPLATE_HEADERS = void 0;
const xlsx_1 = __importDefault(require("@e965/xlsx"));
const membership_import_service_1 = require("./membership-import.service");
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
const DISPLAY_HEADERS = {
    komisariat: "Komisariat",
    nama: "Nama Lengkap",
    jabatan: "Jabatan",
    divisi: "Divisi",
    prodi: "Prodi",
};
exports.TEMPLATE_HEADERS = membership_import_service_1.REQUIRED_HEADERS.map((header) => DISPLAY_HEADERS[header]);
exports.TEMPLATE_EMPTY_ROWS = 50;
/** Nama sheet data; parser hanya menerima sheet dengan header kanonik. */
exports.TEMPLATE_DATA_SHEET = "Data";
/** Lembar rujukan daftar Divisi resmi scope (hanya pada template ber-scope). */
exports.TEMPLATE_DIVISION_SHEET = "Divisi Resmi";
/** Lembar dokumentasi kolom + contoh (hanya pada template ber-scope). */
exports.TEMPLATE_GUIDE_SHEET = "Petunjuk";
/** Lebar kolom sheet data, mengikuti panjang header + satu karakter. */
exports.TEMPLATE_COLUMN_WIDTHS = [22, 28, 24, 32, 28];
const cellText = (value) => String(value ?? "").replace(/\s+/g, " ").trim();
const EXAMPLE_NAMES = ["Andi Pratama", "Sari Dewi", "Bima Saputra"];
const EXAMPLE_POSITIONS = ["Staff Divisi", "Sekretaris Divisi", "Kepala Divisi"];
const EXAMPLE_PROGRAMS = [
    "Teknik Informatika",
    "Manajemen",
    "Ilmu Komunikasi",
];
const membershipImportColumnDocs = (scope) => {
    const divisions = scope?.divisions ?? [];
    const firstThree = divisions.slice(0, 3).map((item) => item.name);
    const divisionExamples = firstThree.length > 0 ? firstThree : ["Pendidikan", "Media Komunikasi"];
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
            rule: "BOLEH KOSONG: anggota tanpa Divisi tetap sah dan ditampilkan sebagai \"-\". " +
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
exports.membershipImportColumnDocs = membershipImportColumnDocs;
/** Contoh baris lengkap untuk lembar Petunjuk (tidak pernah ikut terimpor). */
const membershipImportExampleRows = (scope) => {
    const komisariat = scope?.commissariatName ?? "UPN Veteran Jatim";
    const divisions = scope?.divisions ?? [];
    const division = (index) => divisions[index]?.name ?? ["Pendidikan", "Ekonomi Kreatif", "Media Komunikasi"][index];
    return [
        [komisariat, EXAMPLE_NAMES[0], EXAMPLE_POSITIONS[0], division(0), EXAMPLE_PROGRAMS[0]],
        [komisariat, EXAMPLE_NAMES[1], EXAMPLE_POSITIONS[1], division(1), EXAMPLE_PROGRAMS[1]],
        // Baris contoh tanpa Divisi: memperlihatkan bahwa kolom kosong memang sah.
        [komisariat, EXAMPLE_NAMES[2], EXAMPLE_POSITIONS[2], "", EXAMPLE_PROGRAMS[2]],
    ];
};
exports.membershipImportExampleRows = membershipImportExampleRows;
const buildDataSheet = () => {
    const rows = [
        [...exports.TEMPLATE_HEADERS],
        ...Array.from({ length: exports.TEMPLATE_EMPTY_ROWS }, () => exports.TEMPLATE_HEADERS.map(() => "")),
    ];
    const sheet = xlsx_1.default.utils.aoa_to_sheet(rows);
    // Rentang eksplisit supaya 50 baris kosong benar-benar ada di sheet.
    sheet["!ref"] = `A1:E${exports.TEMPLATE_EMPTY_ROWS + 1}`;
    sheet["!cols"] = exports.TEMPLATE_COLUMN_WIDTHS.map((wch) => ({ wch }));
    return sheet;
};
/**
 * Lembar rujukan Divisi resmi.
 *
 * Kolom pertama berisi nama resmi persis seperti yang tersimpan di master, jadi
 * operator dapat menyalin-tempel alih-alih mengetik ulang. Kolom kedua
 * menjelaskan bahwa nilai lain harus dipetakan eksplisit.
 */
const buildDivisionSheet = (scope) => {
    const rows = [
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
    const aliases = (scope.approvedAliases ?? []).filter((alias) => cellText(alias.rawValue) && cellText(alias.divisionName));
    if (aliases.length) {
        rows.push(["", ""], ["Pemetaan disetujui", "Nilai di berkas → Divisi resmi"]);
        for (const alias of aliases)
            rows.push([cellText(alias.rawValue), cellText(alias.divisionName)]);
    }
    const sheet = xlsx_1.default.utils.aoa_to_sheet(rows);
    sheet["!cols"] = [{ wch: 40 }, { wch: 46 }];
    return sheet;
};
/** Lembar dokumentasi kolom + contoh baris yang aman (di luar sheet Data). */
const buildGuideSheet = (scope) => {
    const docs = (0, exports.membershipImportColumnDocs)(scope);
    const rows = [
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
        exports.TEMPLATE_HEADERS.map((header) => `- ${header}`),
        ...(0, exports.membershipImportExampleRows)(scope),
    ];
    const sheet = xlsx_1.default.utils.aoa_to_sheet(rows);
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
const buildMembershipImportTemplate = (scope) => {
    const workbook = xlsx_1.default.utils.book_new();
    xlsx_1.default.utils.book_append_sheet(workbook, buildDataSheet(), exports.TEMPLATE_DATA_SHEET);
    if (scope) {
        xlsx_1.default.utils.book_append_sheet(workbook, buildDivisionSheet(scope), exports.TEMPLATE_DIVISION_SHEET);
        xlsx_1.default.utils.book_append_sheet(workbook, buildGuideSheet(scope), exports.TEMPLATE_GUIDE_SHEET);
    }
    return xlsx_1.default.write(workbook, { type: "buffer", bookType: "xlsx" });
};
exports.buildMembershipImportTemplate = buildMembershipImportTemplate;
/**
 * Nama berkas unduhan yang menyebut scope-nya.
 *
 * Nama berkas yang menyebut Komisariat dan Periode membuat operator tidak
 * tertukar ketika ia mengelola beberapa komisariat.
 */
const membershipImportTemplateFilename = (scope) => {
    if (!scope)
        return "template-impor-awardee.xlsx";
    const slug = (value) => value
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "")
        .slice(0, 40) || "scope";
    return `template-impor-awardee-${slug(scope.commissariatName)}-${slug(scope.periodLabel)}.xlsx`;
};
exports.membershipImportTemplateFilename = membershipImportTemplateFilename;
/**
 * Bentuk panduan yang dikirim ke halaman admin.
 *
 * Halaman menampilkan dokumen yang SAMA dengan yang ada di dalam berkas, supaya
 * penjelasan di layar dan di workbook tidak dapat menyimpang.
 */
const membershipImportGuidePayload = (scope) => ({
    scope: scope
        ? {
            commissariatName: scope.commissariatName,
            periodLabel: scope.periodLabel,
        }
        : null,
    dataSheet: exports.TEMPLATE_DATA_SHEET,
    emptyRows: exports.TEMPLATE_EMPTY_ROWS,
    columns: (0, exports.membershipImportColumnDocs)(scope ?? undefined),
    exampleHeaders: [...exports.TEMPLATE_HEADERS],
    exampleRows: (0, exports.membershipImportExampleRows)(scope ?? undefined),
    divisions: (scope?.divisions ?? []).map((item) => cellText(item.name)),
    approvedAliases: (scope?.approvedAliases ?? []).map((alias) => ({
        rawValue: cellText(alias.rawValue),
        divisionName: cellText(alias.divisionName),
    })),
});
exports.membershipImportGuidePayload = membershipImportGuidePayload;
