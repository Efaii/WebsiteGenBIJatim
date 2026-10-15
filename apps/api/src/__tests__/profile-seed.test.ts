import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Request, Response } from 'express';
import { ApiError } from '../lib/api-error';
import { requireCmsRole } from '../middlewares/cms-session.middleware';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'profile-seed-test-'));
const web = path.join(root, 'web');
const api = path.join(root, 'api');
const outside = path.join(root, 'outside');
for (const dir of [web, api, outside]) fs.mkdirSync(dir);
fs.mkdirSync(path.join(web, 'assets'));
fs.writeFileSync(path.join(web, 'assets', 'photo.webp'), 'web');
fs.writeFileSync(path.join(api, 'photo.webp'), 'api');
fs.writeFileSync(path.join(outside, 'private.webp'), 'outside');
process.env.PROFILE_WEB_PUBLIC_ROOT = web;
process.env.PUBLIC_STORAGE_ROOT = api;
// Load after configuring isolated roots; importing the script never runs its CLI.
const seed: typeof import('../scripts/seed_profile') = require('../scripts/seed_profile');

async function main() {
  try {
    assert.equal(await seed.resolveLocalSource('/assets/photo.webp'), await fs.promises.realpath(path.join(web, 'assets', 'photo.webp')));
    assert.equal(await seed.resolveLocalSource('/uploads/photo.webp'), await fs.promises.realpath(path.join(api, 'photo.webp')));
    assert.match(seed.DEFAULT_PROFILE_FIXTURE, /apps[\\/]api[\\/]data[\\/]profile-2025-2026\.json$/);
    fs.symlinkSync(outside, path.join(web, 'escape'), 'junction');
    await assert.rejects(() => seed.resolveLocalSource('/escape/private.webp'), /tidak ditemukan/);
    await assert.rejects(() => seed.resolveLocalSource('/../outside/private.webp'), /tidak ditemukan/);
    assert.equal(seed.seedProfileFilename('2025-2026', '/assets/photo.webp'), seed.seedProfileFilename('2025-2026', '/assets/photo.webp'));
    assert.notEqual(seed.seedProfileFilename('2025-2026', '/assets/photo.webp'), seed.seedProfileFilename('2026-2027', '/assets/photo.webp'));

    const guard = requireCmsRole('ADMIN_GLOBAL');
    for (const role of ['SEKRETARIS_UMUM', 'SEKRETARIS_DIVISI']) {
      let captured: unknown;
      guard({ cmsSession: { cmsAccount: { role } } } as unknown as Request, {} as Response, error => { captured = error; });
      assert.equal((captured as ApiError).status, 403);
    }
    let allowed: unknown = 'not-called';
    guard({ cmsSession: { cmsAccount: { role: 'ADMIN_GLOBAL' } } } as unknown as Request, {} as Response, error => { allowed = error; });
    assert.equal(allowed, undefined);
    console.log('All profile-seed and role guard assertions passed successfully!');
  } finally {
    // Only remove the exact temporary root this test created, never project files.
    assert.equal(path.dirname(root), path.resolve(os.tmpdir()));
    assert.ok(path.basename(root).startsWith('profile-seed-test-'));
    fs.rmSync(root, { recursive: true, force: true });
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
