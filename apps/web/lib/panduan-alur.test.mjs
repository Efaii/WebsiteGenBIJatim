import assert from "node:assert/strict";
import test from "node:test";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { createRequire } from "node:module";
import vm from "node:vm";

/*
 * Penjaga isi Panduan di dashboard Sekretaris umum & Sekretaris divisi.
 *
 * Panel Panduan menggantikan grafik "Berita terbit enam bulan terakhir".
 * Karena isinya ditulis manual, tiga hal bisa membusuk tanpa ketahuan:
 * 1. tautan ke halaman yang tidak ada (operator menekan "Buka halaman" → 404);
 * 2. menu baru yang terlihat oleh peran itu tetapi tidak punya alur panduan;
 * 3. alur yang menyuruh peran sekretaris membuka halaman khusus Admin Global.
 *
 * Ketiganya diuji terhadap SUMBER NYATA: berkas `page.tsx` di `apps/web/app`
 * dan daftar menu per peran di `apps/web/app/admin/nav.ts`.
 */

const here = dirname(fileURLToPath(import.meta.url));
const webRoot = join(here, "..");
const adminRoot = join(webRoot, "app", "admin");
const appRoot = join(webRoot, "app");

/** Muat modul TypeScript sebagai CommonJS di sandbox, tanpa menyentuh DOM. */
const loadTs = (file) => {
  const sandboxModule = { exports: {} };
  const compiled = ts.transpileModule(readFileSync(file, "utf8"), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      jsx: ts.JsxEmit.ReactJSX,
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

const panduan = loadTs(join(adminRoot, "(protected)", "panduan-alur.ts"));
const nav = loadTs(join(adminRoot, "nav.ts"));

/**
 * Ubah href rute menjadi berkas `page.tsx` yang harus ada.
 * Route group `(protected)` tidak muncul di URL, jadi diabaikan saat mencari.
 */
const routeExists = (href) => {
  const path = href.split("?")[0].replace(/^\/+|\/+$/g, "");
  const segments = path.length === 0 ? [] : path.split("/");
  const candidates = [];
  const walk = (dir, index) => {
    if (index === segments.length) {
      candidates.push(join(dir, "page.tsx"));
      return;
    }
    const segment = segments[index];
    walk(join(dir, segment), index + 1);
    // Lewati direktori route group, mis. `(protected)`.
    if (!segment.startsWith("(")) {
      for (const group of ["(protected)", "(public)"]) {
        const grouped = join(dir, group, segment);
        if (existsSync(grouped)) walk(grouped, index + 1);
      }
    }
  };
  walk(appRoot, 0);
  return candidates.some((candidate) => existsSync(candidate));
};

const flowsFor = (role) => panduan.PANDUAN_FLOWS[role];

test("setiap langkah menunjuk halaman yang benar-benar ada", () => {
  for (const role of Object.keys(panduan.PANDUAN_FLOWS)) {
    for (const flow of flowsFor(role)) {
      for (const step of flow.steps) {
        if (!step.href) continue;
        assert.ok(
          step.href.startsWith("/admin"),
          `${role}/${flow.id}: langkah "${step.label}" harus di area admin, dapat ${step.href}`,
        );
        assert.ok(
          routeExists(step.href),
          `${role}/${flow.id}: tautan ${step.href} tidak punya page.tsx`,
        );
      }
    }
  }
});

test("setiap menu yang terlihat peran punya alur panduan", () => {
  for (const role of Object.keys(panduan.PANDUAN_FLOWS)) {
    const menuHrefs = new Set();
    for (const group of nav.navGroupsForRole(role)) {
      for (const item of group.items) menuHrefs.add(item.href);
    }
    const covered = new Set();
    for (const flow of flowsFor(role)) {
      for (const step of flow.steps) if (step.href) covered.add(step.href);
    }
    /* Dashboard sendiri bukan tugas; ia halaman tempat panduan dibaca. */
    menuHrefs.delete("/admin");
    const missing = [...menuHrefs].filter((href) => !covered.has(href));
    assert.deepEqual(
      missing,
      [],
      `${role}: menu berikut belum muncul di panduan: ${missing.join(", ")}`,
    );
  }
});

test("panduan sekretaris tidak menunjuk halaman khusus Admin Global", () => {
  const adminOnly = new Set();
  for (const group of nav.navGroupsForRole("ADMIN_GLOBAL")) {
    for (const item of group.items) {
      const visibleToSecretary = Object.keys(panduan.PANDUAN_FLOWS).some(
        (role) =>
          nav
            .navGroupsForRole(role)
            .some((g) => g.items.some((i) => i.href === item.href)),
      );
      if (!visibleToSecretary) adminOnly.add(item.href);
    }
  }
  assert.ok(adminOnly.size > 0, "harus ada menu yang hanya untuk Admin Global");

  for (const role of Object.keys(panduan.PANDUAN_FLOWS)) {
    for (const flow of flowsFor(role)) {
      for (const step of flow.steps) {
        if (!step.href) continue;
        assert.ok(
          !adminOnly.has(step.href),
          `${role}/${flow.id}: ${step.href} hanya untuk Admin Global`,
        );
      }
    }
  }
});

test("isi panduan tidak kosong dan setiap alur minimal tiga langkah", () => {
  for (const role of Object.keys(panduan.PANDUAN_FLOWS)) {
    const flows = flowsFor(role);
    assert.ok(flows.length >= 3, `${role}: alur terlalu sedikit`);
    const ids = new Set();
    for (const flow of flows) {
      assert.ok(!ids.has(flow.id), `${role}: id alur ganda: ${flow.id}`);
      ids.add(flow.id);
      assert.ok(flow.title.trim().length > 0, `${role}: alur tanpa judul`);
      assert.ok(flow.goal.trim().length > 0, `${role}: alur tanpa tujuan`);
      assert.ok(
        flow.steps.length >= 3,
        `${role}/${flow.id}: alur hanya ${flow.steps.length} langkah`,
      );
      for (const step of flow.steps) {
        assert.ok(
          step.label.trim().length > 0,
          `${role}/${flow.id}: ada langkah tanpa label`,
        );
      }
    }
  }
});

test("dashboard memakai panduan dan tidak lagi memuat grafik tren berita", () => {
  const dashboard = readFileSync(
    join(adminRoot, "(protected)", "page.tsx"),
    "utf8",
  );
  assert.match(dashboard, /PanduanAlur/, "dashboard harus merender PanduanAlur");
  assert.doesNotMatch(
    dashboard,
    /Berita terbit enam bulan terakhir/,
    "grafik tren berita seharusnya sudah dihapus dari dashboard",
  );

  const panel = readFileSync(
    join(adminRoot, "(protected)", "PanduanAlur.tsx"),
    "utf8",
  );
  /* Alur harus satu baris mendatar (landscape), bukan tumpukan vertikal. */
  assert.match(panel, /overflow-x-auto/, "alur harus dapat digulir mendatar");
  assert.match(
    panel,
    /class(Name)?="flex min-w-full items-stretch/,
    "langkah harus berjajar dalam satu baris",
  );
  assert.match(
    panel,
    /min-w-\[/,
    "kartu langkah butuh lebar minimum supaya tidak gepeng",
  );
});
