"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const strict_1 = __importDefault(require("node:assert/strict"));
const node_fs_1 = __importDefault(require("node:fs"));
const node_os_1 = __importDefault(require("node:os"));
const node_path_1 = __importDefault(require("node:path"));
const cms_session_middleware_1 = require("../middlewares/cms-session.middleware");
const root = node_fs_1.default.mkdtempSync(node_path_1.default.join(node_os_1.default.tmpdir(), 'profile-seed-test-'));
const web = node_path_1.default.join(root, 'web');
const api = node_path_1.default.join(root, 'api');
const outside = node_path_1.default.join(root, 'outside');
for (const dir of [web, api, outside])
    node_fs_1.default.mkdirSync(dir);
node_fs_1.default.mkdirSync(node_path_1.default.join(web, 'assets'));
node_fs_1.default.writeFileSync(node_path_1.default.join(web, 'assets', 'photo.webp'), 'web');
node_fs_1.default.writeFileSync(node_path_1.default.join(api, 'photo.webp'), 'api');
node_fs_1.default.writeFileSync(node_path_1.default.join(outside, 'private.webp'), 'outside');
process.env.PROFILE_WEB_PUBLIC_ROOT = web;
process.env.PUBLIC_STORAGE_ROOT = api;
// Load after configuring isolated roots; importing the script never runs its CLI.
const seed = require('../scripts/seed_profile');
async function main() {
    try {
        strict_1.default.equal(await seed.resolveLocalSource('/assets/photo.webp'), await node_fs_1.default.promises.realpath(node_path_1.default.join(web, 'assets', 'photo.webp')));
        strict_1.default.equal(await seed.resolveLocalSource('/uploads/photo.webp'), await node_fs_1.default.promises.realpath(node_path_1.default.join(api, 'photo.webp')));
        strict_1.default.match(seed.DEFAULT_PROFILE_FIXTURE, /apps[\\/]api[\\/]data[\\/]profile-2025-2026\.json$/);
        node_fs_1.default.symlinkSync(outside, node_path_1.default.join(web, 'escape'), 'junction');
        await strict_1.default.rejects(() => seed.resolveLocalSource('/escape/private.webp'), /tidak ditemukan/);
        await strict_1.default.rejects(() => seed.resolveLocalSource('/../outside/private.webp'), /tidak ditemukan/);
        strict_1.default.equal(seed.seedProfileFilename('2025-2026', '/assets/photo.webp'), seed.seedProfileFilename('2025-2026', '/assets/photo.webp'));
        strict_1.default.notEqual(seed.seedProfileFilename('2025-2026', '/assets/photo.webp'), seed.seedProfileFilename('2026-2027', '/assets/photo.webp'));
        const guard = (0, cms_session_middleware_1.requireCmsRole)('ADMIN_GLOBAL');
        for (const role of ['SEKRETARIS_UMUM', 'SEKRETARIS_DIVISI']) {
            let captured;
            guard({ cmsSession: { cmsAccount: { role } } }, {}, error => { captured = error; });
            strict_1.default.equal(captured.status, 403);
        }
        let allowed = 'not-called';
        guard({ cmsSession: { cmsAccount: { role: 'ADMIN_GLOBAL' } } }, {}, error => { allowed = error; });
        strict_1.default.equal(allowed, undefined);
        console.log('All profile-seed and role guard assertions passed successfully!');
    }
    finally {
        // Only remove the exact temporary root this test created, never project files.
        strict_1.default.equal(node_path_1.default.dirname(root), node_path_1.default.resolve(node_os_1.default.tmpdir()));
        strict_1.default.ok(node_path_1.default.basename(root).startsWith('profile-seed-test-'));
        node_fs_1.default.rmSync(root, { recursive: true, force: true });
    }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
