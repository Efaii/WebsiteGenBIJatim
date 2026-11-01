import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import vm from 'node:vm';
import ts from 'typescript';

// Execute the actual utility module with the installed compiler/dependencies;
// no copied URL algorithm or source-pattern assertions.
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
const { programMediaSrc } = sandboxModule.exports;

test('staged program thumbnail targets authenticated API origin, not web origin', () => {
  assert.equal(programMediaSrc('/api/v1/programs/tb-program/media/tb-asset/file'),
    'http://localhost:5205/api/v1/programs/tb-program/media/tb-asset/file');
});

test('public managed and legacy program photos retain their proper origins', () => {
  assert.equal(programMediaSrc('/uploads/program/tb/cover.webp'),
    'http://localhost:5205/uploads/program/tb/cover.webp');
  assert.equal(programMediaSrc('/uploads/proker/legacy/foto1.webp'), '/uploads/proker/legacy/foto1.webp');
  assert.equal(programMediaSrc('https://cdn.example.test/cover.webp'), 'https://cdn.example.test/cover.webp');
  assert.equal(programMediaSrc(null), '');
});
