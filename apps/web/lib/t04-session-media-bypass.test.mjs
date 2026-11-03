import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import vm from 'node:vm';
import ts from 'typescript';

/*
 * Regresi D-2 (#134 / #143): galeri detail admin menjatuhkan SELURUH halaman ke
 * panel galat ketika program menampilkan anggota galeri yang masih ditahan.
 *
 * Sebabnya: aset ditahan dilayani endpoint bersesi `/api/v1/programs/...` yang
 * tidak ada di `images.remotePatterns`, dan optimizer `next/image` juga tidak
 * membawa cookie sesi. Jadi aset seperti itu TIDAK BOLEH lewat `next/image`.
 *
 * Diuji pada modul nyata (dieksekusi), bukan pola sumber saja.
 */
const file = new URL('./utils.ts', import.meta.url);
// `sandboxModule` bukan `module`: nama `module` dilarang oleh aturan lint Next
// (`@next/next/no-assign-module-variable`).
const sandboxModule = { exports: {} };
const compiled = ts.transpileModule(readFileSync(file, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
});
vm.runInNewContext(compiled.outputText, {
  module: sandboxModule, exports: sandboxModule.exports, require: createRequire(file), console,
  process: { env: { NEXT_PUBLIC_API_URL: 'http://localhost:5205/api', NODE_ENV: 'test' } },
}, { filename: 'utils.compiled.cjs' });
const { requiresSessionMedia } = sandboxModule.exports;

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
const gallery = read('../components/program/ProgramGallery.tsx');
const lightbox = read('../components/home/ImageLightbox.tsx');

test('aset bersesi dikenali, aset publik tidak', () => {
  assert.equal(requiresSessionMedia('/api/v1/programs/p1/media/a1/file'), true, 'path relatif endpoint bersesi');
  assert.equal(requiresSessionMedia('http://localhost:5205/api/v1/programs/p1/media/a1/file'), true, 'URL absolut endpoint bersesi');
  assert.equal(requiresSessionMedia('http://localhost:5205/uploads/program/p1/cover.webp'), false, 'aset publik kelolaan');
  assert.equal(requiresSessionMedia('/uploads/proker/legacy/foto1.webp'), false, 'galeri warisan web');
  assert.equal(requiresSessionMedia(null), false, 'tanpa sumber');
});

test('galeri dan lightbox memakai jalur non-optimizer untuk aset bersesi', () => {
  for (const [name, source] of [['ProgramGallery', gallery], ['ImageLightbox', lightbox]]) {
    assert.match(source, /requiresSessionMedia\(/, `${name} harus memeriksa aset bersesi; tanpa itu halaman admin runtuh lagi`);
    const branch = source.indexOf('requiresSessionMedia(');
    const plainImg = source.indexOf('<img', branch);
    const optimizer = source.indexOf('<Image', branch);
    assert.ok(plainImg > -1, `${name} harus merender <img> biasa untuk aset bersesi`);
    assert.ok(plainImg < optimizer, `${name} harus memilih <img> SEBELUM next/image, bukan sebaliknya`);
  }
});
