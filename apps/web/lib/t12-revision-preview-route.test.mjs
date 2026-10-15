import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

/*
 * Rute pratinjau usulan Program Kerja harus membaca keadaan revisi lewat jalur
 * ber-sesi.
 *
 * Bug yang dijaga di sini (group D, cacat G) sangat senyap: halaman ini adalah
 * server component, dan `getCmsProgramRevisionState` memakai klien axios
 * telanjang dengan `withCredentials`. Opsi itu hanya berarti di peramban. Di
 * server tidak ada cookie yang diteruskan, jadi permintaannya anonim, API
 * menjawab 401, `.catch(() => null)` menelannya, dan `notFound()` mengubahnya
 * menjadi halaman 404. Akibatnya tautan "Pratinjau bentuk publik usulan" di panel
 * revisi SELALU gagal, sementara halaman itu sendiri tampak "sengaja" 404 —
 * tidak ada galat, tidak ada log, tidak ada yang mencurigakan.
 *
 * Itu tepat melanggar janji "setiap input punya pratinjau tampilan publiknya".
 * Karena itu aturannya diperiksa sebagai teks sumber: pembacaan server-side di
 * rute ini wajib lewat `cmsApiGet`, yang meneruskan cookie `genbi_cms_session`.
 *
 * Modul ini hanya membaca berkas; tidak ada DOM dan tidak ada `next/*`.
 */

const HERE = dirname(fileURLToPath(import.meta.url));
const PAGE = resolve(HERE, "../app/admin/(protected)/proker/[id]/pratinjau/page.tsx");

const raw = readFileSync(PAGE, "utf8");
/* Komentar menjelaskan aturan ini, jadi komentar tidak boleh memuaskannya. */
const source = raw.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

assert.ok(
  !/\bgetCmsProgramRevisionState\s*\(/.test(source),
  "rute pratinjau server tidak boleh memakai getCmsProgramRevisionState: klien axios telanjang tidak meneruskan cookie di server, sehingga permintaan anonim dan pratinjau usulan selalu 404",
);

assert.ok(
  /cmsApiGet<\s*CmsProgramRevisionState\s*>/.test(source),
  "keadaan revisi harus dibaca lewat cmsApiGet supaya cookie genbi_cms_session diteruskan",
);

assert.ok(
  /\/v1\/programs\/\$\{\s*program\.id\s*\}\/revision-state/.test(source),
  "pembacaan ber-sesi harus menunjuk endpoint revision-state yang sama",
);

/* `null` berarti "tidak ada sesi / gagal", jadi baris usulan wajib opsional. */
assert.ok(
  /state\?\.active\.find\(/.test(source),
  "hasil cmsApiGet bisa null; pencarian usulan harus memakai optional chaining",
);

console.log("t12 pratinjau usulan: pembacaan ber-sesi terpasang");
