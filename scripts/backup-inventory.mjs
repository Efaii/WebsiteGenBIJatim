#!/usr/bin/env node
/**
 * Menulis ulang indeks `backups/BACKUP-MANIFEST.txt`.
 *
 * Indeks ini dipakai untuk memverifikasi salinan off-host: setiap berkas di
 * dalam `backups/` dicatat sebagai `sha256|bytes|path` relatif terhadap root
 * repo, sehingga salinan bisa dibandingkan tanpa membuka isinya.
 *
 * Pemakaian:
 *   node scripts/backup-inventory.mjs            # tulis ulang indeks
 *   node scripts/backup-inventory.mjs --check    # hanya bandingkan, tidak menulis
 *
 * Hanya membaca dan menulis di dalam folder `backups/`. Berkas rahasia: indeks
 * ini berisi nama berkas data pribadi, jangan di-commit.
 */
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { readdir, readFile, stat, writeFile } from "node:fs/promises";
import { once } from "node:events";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const backupsDir = path.join(root, "backups");
const manifestFile = path.join(backupsDir, "BACKUP-MANIFEST.txt");
const checkOnly = process.argv.includes("--check");

async function sha256File(file) {
  const hash = createHash("sha256");
  const stream = createReadStream(file);
  stream.on("data", (chunk) => hash.update(chunk));
  await once(stream, "end");
  return hash.digest("hex");
}

async function walk(directory) {
  const found = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const absolute = path.join(directory, entry.name);
    if (entry.isDirectory()) found.push(...(await walk(absolute)));
    else if (entry.isFile()) found.push(absolute);
  }
  return found;
}

const files = (await walk(backupsDir))
  .filter((file) => path.resolve(file) !== manifestFile)
  .sort((left, right) =>
    path.relative(root, left) < path.relative(root, right) ? -1 : 1,
  );

const lines = [];
let totalBytes = 0;
for (const file of files) {
  const info = await stat(file);
  const digest = await sha256File(file);
  totalBytes += info.size;
  lines.push(`${digest}|${info.size}|${path.relative(root, file)}`);
}

const date = new Date().toISOString().slice(0, 10);
const content = [
  `# Indeks backup lokal - dibuat ${date}`,
  "# Format: sha256|bytes|path (relatif terhadap root repo)",
  "# Rahasia: berisi data pribadi. Jangan commit, jangan unggah tanpa enkripsi.",
  ...lines,
  "",
].join("\n");

const summary = {
  files: lines.length,
  totalBytes,
  totalMiB: Number((totalBytes / 1024 / 1024).toFixed(1)),
  manifest: path.relative(root, manifestFile),
};

if (checkOnly) {
  let current = null;
  try {
    current = await readFile(manifestFile, "utf8");
  } catch {
    current = null;
  }
  const expected = content
    .split("\n")
    .filter((line) => line && !line.startsWith("#"));
  const actual = (current ?? "")
    .split("\n")
    .filter((line) => line && !line.startsWith("#"));
  const missing = expected.filter((line) => !actual.includes(line));
  const stale = actual.filter((line) => !expected.includes(line));
  console.log(
    JSON.stringify(
      { ...summary, matches: !missing.length && !stale.length, missing, stale },
      null,
      2,
    ),
  );
  if (missing.length || stale.length) process.exitCode = 1;
} else {
  await writeFile(manifestFile, content, "utf8");
  console.log(JSON.stringify({ ...summary, written: true }, null, 2));
}
