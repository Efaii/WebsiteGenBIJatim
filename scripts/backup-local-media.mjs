import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, readdir, rm, stat, writeFile, cp } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// Served uploads plus untracked runtime storage and raw pipeline inputs.
export const DEFAULT_MEDIA_TARGETS = Object.freeze([
  'apps/web/public/uploads/proker',
  'apps/api/public/uploads',
  'apps/api/private',
  'data/anggota',
  'data/berita',
  'data/Struktur Organisasi Korkom',
  'data/proker',
]);

export const mediaTag = (date = new Date()) => date.toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');

async function sha256File(file) {
  const hash = createHash('sha256');
  const stream = createReadStream(file);
  stream.on('data', (chunk) => hash.update(chunk));
  await once(stream, 'end');
  return hash.digest('hex');
}

async function countFiles(target) {
  let files = 0;
  let bytes = 0;
  const walk = async (dir) => {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) await walk(full);
      else if (entry.isFile()) { files += 1; bytes += (await stat(full)).size; }
    }
  };
  await walk(target);
  return { files, bytes };
}

function run(command, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd: root, stdio: ['ignore', 'ignore', 'pipe'] });
    const errors = [];
    child.stderr.on('data', (chunk) => errors.push(chunk));
    child.on('error', reject);
    child.on('close', (code) => (code === 0
      ? resolve()
      : reject(new Error(`${path.basename(command)} exited with code ${code}: ${Buffer.concat(errors).toString('utf8').slice(0, 300)}`))));
  });
}

/** Verbatim tree hash: sorted "relative-path\\0file-sha256" lines, so a copy can be re-verified. */
async function hashTree(dir) {
  const files = [];
  const walk = async (current) => {
    for (const entry of await readdir(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) await walk(full);
      else if (entry.isFile()) files.push(full);
    }
  };
  await walk(dir);
  files.sort();
  const hash = createHash('sha256');
  let bytes = 0;
  for (const file of files) {
    hash.update(`${path.relative(dir, file)}\u0000${await sha256File(file)}\n`);
    bytes += (await stat(file)).size;
  }
  return { files: files.length, bytes, treeSha256: hash.digest('hex') };
}

const targetSlug = (target) => target.replace(/[\\/]+/g, '-').replace(/[^a-zA-Z0-9.-]/g, '-').toLowerCase();

/**
 * One archive per target directory. A single archive crashed bsdtar on Windows while
 * covering every directory at once, so targets are isolated and each result is hashed
 * independently; a failing target never invalidates the archives that already succeeded.
 */
export async function backupLocalMedia({ env = process.env, targets = DEFAULT_MEDIA_TARGETS } = {}) {
  const outputDir = path.resolve(env.BACKUP_DIR ?? path.join(root, 'backups'));
  await mkdir(outputDir, { recursive: true });

  const tag = mediaTag();
  const results = [];
  for (const target of targets) {
    let inventory;
    try { inventory = await countFiles(path.join(root, target)); }
    catch { results.push({ target, ok: false, error: 'directory missing or unreadable' }); continue; }
    if (inventory.files === 0) { results.push({ target, ok: false, error: 'no files' }); continue; }

    const archiveFile = path.join(outputDir, `media-${tag}-${targetSlug(target)}.tar`);
    try {
      // Plain tar: uploads are already-compressed WebP/JPEG, so gzip only costs time.
      await run('tar', ['-cf', archiveFile, target]);
      const info = await stat(archiveFile);
      if (info.size === 0) throw new Error('tar produced an empty archive');
      results.push({
        target,
        ok: true,
        strategy: 'tar',
        archiveFile: path.relative(root, archiveFile),
        bytes: info.size,
        sha256: await sha256File(archiveFile),
        inventory,
      });
    } catch (error) {
      await rm(archiveFile, { force: true });
      // bsdtar crashes (0xC0000005) on this host for at least one directory whose
      // filenames contain a non-BMP emoji. Fall back to a verbatim, hash-verified copy
      // so the media is still backed up instead of silently skipped.
      const copyDir = path.join(outputDir, `media-${tag}-${targetSlug(target)}.tree`);
      try {
        await rm(copyDir, { recursive: true, force: true });
        await cp(path.join(root, target), copyDir, { recursive: true });
        const tree = await hashTree(copyDir);
        if (tree.files !== inventory.files) {
          throw new Error(`copy fallback copied ${tree.files} of ${inventory.files} files`);
        }
        results.push({
          target,
          ok: true,
          strategy: 'copy-fallback',
          directory: path.relative(root, copyDir),
          inventory,
          tree,
          tarError: error instanceof Error ? error.message : String(error),
        });
      } catch (copyError) {
        await rm(copyDir, { recursive: true, force: true });
        results.push({
          target,
          ok: false,
          error: `${error instanceof Error ? error.message : String(error)}; copy fallback also failed: ${copyError instanceof Error ? copyError.message : String(copyError)}`,
        });
      }
    }
  }

  const manifest = {
    createdAt: new Date().toISOString(),
    tar: 'plain (uncompressed), one archive per target directory',
    results,
    succeeded: results.filter((entry) => entry.ok).length,
    failed: results.filter((entry) => !entry.ok).length,
    totalFiles: results.reduce((sum, entry) => sum + (entry.inventory?.files ?? 0), 0),
    totalBytes: results.reduce((sum, entry) => sum + (entry.inventory?.bytes ?? 0), 0),
    note: 'Private media backup. Contains personal data; never commit or upload these files.',
  };
  const manifestFile = path.join(outputDir, `media-${tag}.backup-manifest.json`);
  await writeFile(manifestFile, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
  return { ...manifest, manifestFile: path.relative(root, manifestFile) };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  backupLocalMedia()
    .then((result) => {
      console.log(JSON.stringify(result, null, 2));
      if (result.failed > 0) process.exitCode = 1;
    })
    .catch((error) => { console.error(`Media backup failed: ${error instanceof Error ? error.message : String(error)}`); process.exitCode = 1; });
}
