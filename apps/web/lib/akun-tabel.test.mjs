import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { createRequire } from "node:module";
import vm from "node:vm";

/*
 * Penjaga aturan tabel "Akun Operator".
 *
 * Yang diuji adalah keputusan yang tidak terlihat di layar tetapi menentukan
 * apakah halaman ini aman dipakai di produksi:
 * 1. akun contoh (seed pengembangan) dikenali dari daftar tetap, bukan tebakan
 *    pola nama — "sekdiv-its" adalah contoh, "sekdiv-its-2026" bukan;
 * 2. akun contoh TIDAK pernah tercampur dalam daftar produksi;
 * 3. penyaringan dan pengurutan menghasilkan urutan yang dapat diprediksi
 *    (aktif dulu, lalu peran terluas, lalu nama).
 */

const here = dirname(fileURLToPath(import.meta.url));
const akunDir = join(here, "..", "app", "admin", "(protected)", "sistem", "akun");

const loadTs = (file) => {
  const sandboxModule = { exports: {} };
  const compiled = ts.transpileModule(readFileSync(file, "utf8"), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
    },
  });
  vm.runInNewContext(
    compiled.outputText,
    {
      module: sandboxModule,
      exports: sandboxModule.exports,
      require: createRequire(file),
      console,
      process: { env: {} },
    },
    { filename: `${file}.compiled.cjs` },
  );
  return sandboxModule.exports;
};

const tabel = loadTs(join(akunDir, "akun-tabel.ts"));

const baris = (over) => ({
  id: over.username ?? "id",
  username: "akun",
  name: "Akun",
  role: "SEKRETARIS_DIVISI",
  status: "ACTIVE",
  mustChangePassword: false,
  createdAt: "2026-11-10T00:00:00.000Z",
  assignment: null,
  ...over,
});

test("akun contoh dikenali dari daftar tetap, bukan pola nama", () => {
  for (const username of tabel.AKUN_CONTOH) {
    assert.equal(tabel.isAkunContoh(username), true, `${username} harus dianggap contoh`);
    assert.equal(tabel.jenisAkun(username), "CONTOH");
  }
  // Nama mirip tidak boleh ikut tertandai.
  for (const username of ["sekdiv-its-2026", "admin", "admin-dev-2", "genbijatim-admin"]) {
    assert.equal(tabel.isAkunContoh(username), false, `${username} bukan akun contoh`);
    assert.equal(tabel.jenisAkun(username), "PRODUKSI");
  }
  // Huruf besar dan spasi di tepi tidak boleh lolos.
  assert.equal(tabel.isAkunContoh("  Admin-Dev  "), true);
});

test("daftar contoh sama dengan daftar akun pengembangan di API", () => {
  /*
   * Sumber kebenaran daftar ini ada di skrip API
   * (`apps/api/src/scripts/provision_production_admin.ts`). Kalau skrip itu
   * menambah akun contoh baru, tabel ini harus ikut tahu — kalau tidak, akun
   * contoh baru akan tampil seolah akun produksi.
   */
  const skrip = readFileSync(
    join(here, "..", "..", "api", "src", "scripts", "provision_production_admin.ts"),
    "utf8",
  );
  const blok = skrip.match(/const DEV_ACCOUNTS = \[([\s\S]*?)\];/);
  assert.ok(blok, "DEV_ACCOUNTS harus ditemukan di skrip API");
  const dariApi = [...blok[1].matchAll(/"([^"]+)"/g)].map((m) => m[1]).sort();
  assert.deepEqual([...tabel.AKUN_CONTOH].sort(), dariApi);
});

test("penyaringan menyaring per peran, status, dan kata kunci", () => {
  const data = [
    baris({ username: "a", name: "Sekum A", role: "SEKRETARIS_UMUM", status: "ACTIVE" }),
    baris({ username: "b", name: "Sekdiv B", status: "DISABLED" }),
    baris({
      username: "c",
      name: "Sekdiv C",
      assignment: {
        commissariat: "UNAIR",
        period: "2025/2026",
        division: "Media Komunikasi",
        periodLifecycleStatus: "OPEN",
      },
    }),
  ];

  assert.equal(tabel.filterAkun(data, { cari: "", peran: "", status: "" }).length, 3);
  assert.deepEqual(
    [...tabel.filterAkun(data, { cari: "", peran: "SEKRETARIS_UMUM", status: "" }).map((r) => r.username)],
    ["a"],
    );
  assert.deepEqual(
    [...tabel.filterAkun(data, { cari: "", peran: "", status: "DISABLED" }).map((r) => r.username)],
    ["b"],
    );
  // Kata kunci menjangkau nama komisariat dan divisi, bukan hanya nama akun.
  assert.deepEqual(
    [...tabel.filterAkun(data, { cari: "media", peran: "", status: "" }).map((r) => r.username)],
    ["c"],
    );
  assert.deepEqual(
    [...tabel.filterAkun(data, { cari: "unair", peran: "", status: "" }).map((r) => r.username)],
    ["c"],
    );
  assert.equal(tabel.filterAkun(data, { cari: "tidak-ada", peran: "", status: "" }).length, 0);
});

test("pengurutan: aktif dulu, lalu peran terluas, lalu nama", () => {
  const data = [
    baris({ username: "z", name: "Zeta", role: "SEKRETARIS_DIVISI", status: "DISABLED" }),
    baris({ username: "y", name: "Yuda", role: "SEKRETARIS_DIVISI", status: "ACTIVE" }),
    baris({ username: "x", name: "Xena", role: "ADMIN_GLOBAL", status: "ACTIVE" }),
    baris({ username: "w", name: "Wati", role: "SEKRETARIS_UMUM", status: "ACTIVE" }),
    baris({ username: "v", name: "Vina", role: "SEKRETARIS_DIVISI", status: "ACTIVE" }),
  ];
  assert.deepEqual(
    [...tabel.sortAkun(data).map((r) => r.username)],
    ["x", "w", "v", "y", "z"],
  );
  // Tidak mengubah larik masukan.
  assert.equal(data[0].username, "z");
});

test("teks scope ringkas dan tidak menampilkan tanda hubung menggantung", () => {
  assert.equal(tabel.scopeText(null), "Lintas komisariat");
  assert.equal(
    tabel.scopeText({ commissariat: null, period: null, division: null, periodLifecycleStatus: null }),
    "Lintas komisariat",
  );
  assert.equal(
    tabel.scopeText({
      commissariat: "UPN Veteran Jatim",
      period: "2025/2026",
      division: null,
      periodLifecycleStatus: "OPEN",
    }),
    "UPN Veteran Jatim · 2025/2026",
  );
  assert.equal(
    tabel.scopeText({
      commissariat: "UPN Veteran Jatim",
      period: "2025/2026",
      division: "Media Komunikasi",
      periodLifecycleStatus: "OPEN",
    }),
    "UPN Veteran Jatim · 2025/2026 · Media Komunikasi",
  );
});

test("format tanggal tidak bergantung pada locale server", () => {
  assert.equal(tabel.formatTanggal("2026-10-11T12:00:00.000Z"), "11 Okt 2026");
  assert.equal(tabel.formatTanggal("2026-01-01T00:00:00.000Z"), "1 Jan 2026");
  assert.equal(tabel.formatTanggal("bukan-tanggal"), "—");
});

test("ringkasan menghitung aktif, nonaktif, dan contoh", () => {
  const data = [
    baris({ username: "admin-dev", status: "DISABLED" }),
    baris({ username: "genbijatim-admin", role: "ADMIN_GLOBAL", status: "ACTIVE" }),
    baris({ username: "sekretaris-dev", status: "DISABLED" }),
  ];
  // Objek dibuat di dalam sandbox vm, jadi dibandingkan per field: prototipe
  // lintas-realm tidak akan lolos `deepStrictEqual`.
  const hasil = tabel.ringkasAkun(data);
  assert.equal(hasil.total, 3);
  assert.equal(hasil.aktif, 1);
  assert.equal(hasil.nonaktif, 2);
  assert.equal(hasil.contoh, 2);
});
