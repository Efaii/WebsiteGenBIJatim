#!/usr/bin/env node
/**
 * Restore drill untuk BERKAS backup lokal (bukan round-trip DB uji).
 *
 * Membuktikan artefak yang disimpan/di-copy off-host benar-benar bisa dipulihkan
 * dan isinya sesuai catatan resmi:
 *
 *   1. sha256 berkas dump harus sama dengan manifest backup-nya.
 *   2. sha256 itu juga harus sama dengan `backupSha256` di laporan purge,
 *      sehingga drill ini terikat pada pembersihan yang benar-benar dijalankan.
 *   3. Dump dipulihkan ke database sekali-pakai `genbi_restore_<32 hex uuid>`
 *      setelah melewati sanitizer yang sudah direview
 *      (`sanitizeBackupSql`), yang membuang `CREATE DATABASE`/`USE` milik
 *      database sumber dan menolak DDL berbahaya.
 *   4. Daftar tabel hasil restore harus identik dengan database sumber.
 *   5. Jumlah baris tiap tabel harus sama dengan (kondisi sumber sekarang +
 *      penghapusan yang tercatat di laporan purge). Selisih di luar catatan itu
 *      dilaporkan sebagai kegagalan.
 *   6. Database target selalu dihapus lagi, dan hanya bila drill ini yang
 *      membuatnya.
 *
 * Pemakaian:
 *   node scripts/verify-backup-file-restore.mjs \
 *     --dump backups/genbi_jatim_initial_production-<tag>.sql \
 *     --purge-report backups/purge-report-<tag>.json
 *
 * Tanpa argumen, berkas terbaru di `backups/` dipakai. `--keep` menahan database
 * target untuk diagnosis (default: dihapus).
 */
import { createHash, randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile, readdir, stat, writeFile } from "node:fs/promises";
import { spawn } from "node:child_process";
import { once } from "node:events";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  parseDatabaseUrl,
  sanitizeBackupSql,
  validateLegacyRestoreDatabaseName,
} from "./legacy-schema-preflight.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const allowedDatabases = new Set([
  "genbi_jatim",
  "genbi_jatim_initial_production",
]);
const defaultMysqlBin =
  "C:\\laragon\\bin\\mysql\\mysql-8.4.3-winx64\\bin\\mysql.exe";
const commandTimeoutMs = Number(
  process.env.RESTORE_DRILL_TIMEOUT_MS ?? 300_000,
);

/**
 * Tabel yang boleh berbeda antara backup pra-pembersihan dan sumber sekarang.
 * `deleted` dibaca dari laporan purge; `pair` dihitung dari before/after. Bila
 * keduanya tersedia, nilainya wajib konsisten (audit laporan purge itu sendiri).
 */
const purgeDeltaSources = {
  program_kerja: { deleted: "programs", pair: "programs" },
  program_kerja_photo: { deleted: "programPhotos", pair: "photos" },
  program_kerja_revision: { deleted: "programRevisions" },
  program_artifact: { deleted: "programArtifacts" },
  membership: { deleted: "memberships", pair: "memberships" },
  membership_import_row: { deleted: "importRows", pair: "importRows" },
  membership_import_preview: {
    deleted: "importPreviews",
    pair: "importPreviews",
  },
  membership_import_alias: { pair: "importAliases" },
  news: { deleted: "news", pair: "news" },
  news_revision: { deleted: "newsRevisions" },
  news_cover_asset: { deleted: "newsCoverAssets" },
  news_slug_alias: { deleted: "newsSlugAliases" },
};

const fail = (message) => {
  throw new Error(message);
};
const timestampTag = (date = new Date()) =>
  date
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d+Z$/, "Z");
const quoteIdentifier = (value) => {
  if (!/^[a-zA-Z0-9_]+$/.test(value)) fail("Unsafe database identifier.");
  return `\`${value}\``;
};

async function loadDatabaseUrl(env) {
  if (env.DATABASE_URL) return env.DATABASE_URL;
  const envFile = path.join(root, "apps/api/.env");
  let raw;
  try {
    raw = await readFile(envFile, "utf8");
  } catch {
    fail("DATABASE_URL is not set and apps/api/.env could not be read.");
  }
  const line = raw
    .split(/\r?\n/)
    .find((entry) => /^\s*DATABASE_URL\s*=/.test(entry));
  if (!line) fail("apps/api/.env has no DATABASE_URL entry.");
  return line
    .slice(line.indexOf("=") + 1)
    .trim()
    .replace(/^["']|["']$/g, "");
}

function validateSnapshotTarget(connection, manifestDatabase) {
  const loopback = ["localhost", "127.0.0.1", "::1", "[::1]"].includes(
    connection.host,
  );
  if (!loopback) fail("Restore drill refuses a non-loopback database host.");
  if (!allowedDatabases.has(connection.database)) {
    fail(
      `Restore drill refuses database "${connection.database}"; expected one of: ${[...allowedDatabases].join(", ")}.`,
    );
  }
  if (manifestDatabase && manifestDatabase !== connection.database) {
    fail(
      `Backup manifest targets "${manifestDatabase}" but DATABASE_URL targets "${connection.database}"; refusing to drill an unrelated pair.`,
    );
  }
  return connection;
}

async function sha256File(file) {
  const hash = createHash("sha256");
  const stream = (await import("node:fs")).createReadStream(file);
  stream.on("data", (chunk) => hash.update(chunk));
  await once(stream, "end");
  return hash.digest("hex");
}

function run(command, args, { input } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      stdio: [input ? "pipe" : "ignore", "pipe", "pipe"],
    });
    const out = [];
    const errors = [];
    const timer = setTimeout(() => {
      child.kill();
      reject(
        new Error(
          `${path.basename(command)} timed out after ${commandTimeoutMs}ms.`,
        ),
      );
    }, commandTimeoutMs);
    child.stdout.on("data", (chunk) => out.push(chunk));
    child.stderr.on("data", (chunk) => errors.push(chunk));
    child.on("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (code === 0) resolve(Buffer.concat(out).toString("utf8"));
      else
        reject(
          new Error(
            `${path.basename(command)} exited with code ${code}: ${Buffer.concat(errors).toString("utf8").slice(0, 400)}`,
          ),
        );
    });
    if (input) child.stdin.end(input);
  });
}

async function newestFile(directory, pattern) {
  const entries = await readdir(directory);
  const matches = entries.filter((entry) => pattern.test(entry));
  if (!matches.length)
    fail(`No file matching ${pattern} in ${path.relative(root, directory)}.`);
  let newest = null;
  for (const entry of matches) {
    const info = await stat(path.join(directory, entry));
    if (!newest || info.mtimeMs > newest.mtimeMs)
      newest = { entry, mtimeMs: info.mtimeMs };
  }
  return path.join(directory, newest.entry);
}

function parseArgs(argv) {
  const options = {};
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (token === "--keep") options.keep = true;
    else if (token === "--dump") options.dump = argv[++index];
    else if (token === "--manifest") options.manifest = argv[++index];
    else if (token === "--purge-report") options.purgeReport = argv[++index];
    else fail(`Unknown argument: ${token}`);
  }
  return options;
}

const main = async () => {
  const options = parseArgs(process.argv.slice(2));
  const backupsDir = path.join(root, "backups");
  const connection = validateSnapshotTarget(
    parseDatabaseUrl(await loadDatabaseUrl(process.env)),
    null,
  );

  const manifestPath = options.manifest
    ? path.resolve(options.manifest)
    : await newestFile(backupsDir, /\.backup-manifest\.json$/);
  const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
  validateSnapshotTarget(connection, manifest.database);

  const dumpPath = options.dump
    ? path.resolve(options.dump)
    : path.resolve(root, manifest.dumpFile);
  if (!existsSync(dumpPath))
    fail(`Dump not found: ${path.relative(root, dumpPath)}`);
  const dumpInfo = await stat(dumpPath);
  const dumpSha256 = await sha256File(dumpPath);
  if (dumpSha256 !== manifest.sha256) {
    fail(
      `Dump sha256 ${dumpSha256.slice(0, 12)}… does not match its manifest ${String(manifest.sha256).slice(0, 12)}…; refusing to drill an unverified file.`,
    );
  }

  /*
   * Dua jenis dump didukung:
   *  - pra-pembersihan: laporan purge yang sha-nya cocok menjelaskan selisih
   *    baris yang diharapkan;
   *  - dump bersih/untuk deployment: tidak ada laporan yang cocok, sehingga
   *    hasil restore harus sama persis dengan sumber.
   * Laporan yang diberikan eksplisit tetap wajib cocok.
   */
  let purgeReport = null;
  let purgeReportPath = null;
  let expectationMode = "exact-copy";
  let purgeReportCandidate = options.purgeReport
    ? path.resolve(options.purgeReport)
    : null;
  if (!purgeReportCandidate) {
    try {
      purgeReportCandidate = await newestFile(
        backupsDir,
        /^purge-report-.*\.json$/,
      );
    } catch {
      purgeReportCandidate = null;
    }
  }
  if (purgeReportCandidate) {
    const parsed = JSON.parse(await readFile(purgeReportCandidate, "utf8"));
    const matchesThisDump =
      parsed.backupSha256 === dumpSha256 &&
      parsed.database === connection.database;
    if (!matchesThisDump && options.purgeReport) {
      fail(
        `Purge report references backup ${String(parsed.backupSha256).slice(0, 12)}… but this dump is ${dumpSha256.slice(0, 12)}…; the drill would not prove anything about this purge.`,
      );
    }
    if (matchesThisDump) {
      purgeReport = parsed;
      purgeReportPath = purgeReportCandidate;
      expectationMode = "reconciled-with-purge";
    }
  }

  const expectedDeltas = {};
  for (const table of Object.keys(purgeDeltaSources)) expectedDeltas[table] = 0;
  if (purgeReport) {
    for (const [table, spec] of Object.entries(purgeDeltaSources)) {
      const deletedValue = spec.deleted
        ? purgeReport.deleted?.[spec.deleted]
        : undefined;
      const hasPair =
        spec.pair &&
        purgeReport.before?.[spec.pair] !== undefined &&
        purgeReport.after?.[spec.pair] !== undefined;
      const pairValue = hasPair
        ? Number(purgeReport.before[spec.pair]) -
          Number(purgeReport.after[spec.pair])
        : undefined;
      if (deletedValue === undefined && pairValue === undefined) {
        fail(
          `Purge report records neither deleted.${spec.deleted ?? "-"} nor before/after ${spec.pair ?? "-"}; refusing to guess the expected delta for ${table}.`,
        );
      }
      if (
        deletedValue !== undefined &&
        pairValue !== undefined &&
        Number(deletedValue) !== pairValue
      ) {
        fail(
          `Purge report is internally inconsistent for ${table}: deleted.${spec.deleted}=${deletedValue} but before-after ${spec.pair}=${pairValue}.`,
        );
      }
      expectedDeltas[table] = pairValue ?? Number(deletedValue);
    }
  }

  const target = validateLegacyRestoreDatabaseName(
    `genbi_restore_${randomUUID().replaceAll("-", "")}`,
    connection.database,
  );
  const mysqlBin =
    process.env.MYSQL_BIN ||
    (existsSync(defaultMysqlBin) ? defaultMysqlBin : "mysql");
  const mysqlArgs = [
    "--host",
    connection.host,
    "--port",
    connection.port,
    "--user",
    connection.user,
  ];
  if (connection.password) mysqlArgs.push(`--password=${connection.password}`);
  const queryArgs = [
    ...mysqlArgs,
    "-N",
    "-B",
    "--default-character-set=utf8mb4",
  ];

  const tableList = async (database) => {
    const sql = `SELECT table_name FROM information_schema.tables WHERE table_schema='${database}' AND table_type='BASE TABLE' ORDER BY table_name;`;
    return (await run(mysqlBin, [...queryArgs, "-e", sql]))
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
  };
  const rowCounts = async (database, tables) => {
    const sql = tables
      .map(
        (table) =>
          `SELECT '${table}', COUNT(*) FROM ${quoteIdentifier(database)}.${quoteIdentifier(table)}`,
      )
      .join(" UNION ALL ");
    const rows = (await run(mysqlBin, [...queryArgs, "-e", `${sql};`]))
      .split(/\r?\n/)
      .filter(Boolean);
    const counts = {};
    for (const row of rows) {
      const [table, count] = row.split("\t");
      counts[table] = Number(count);
    }
    return counts;
  };
  /*
   * Trigger/routine/event tidak terlihat dari daftar tabel maupun jumlah baris.
   * Restore dengan --force bisa melewati satu objek tanpa gagal, sehingga
   * inventaris objek harus dibandingkan eksplisit.
   */
  const objectInventory = async (database) => {
    const sql = [
      `SELECT 'TRIGGER', trigger_name FROM information_schema.triggers WHERE trigger_schema='${database}'`,
      `SELECT 'ROUTINE', routine_name FROM information_schema.routines WHERE routine_schema='${database}'`,
      `SELECT 'EVENT', event_name FROM information_schema.events WHERE event_schema='${database}'`,
    ].join(" UNION ALL ");
    const rows = (
      await run(mysqlBin, [...queryArgs, "-e", `${sql} ORDER BY 1, 2;`])
    )
      .split(/\r?\n/)
      .filter(Boolean);
    return rows.map((row) => row.replace("\t", ":")).sort();
  };

  const existing = (
    await run(mysqlBin, [
      ...queryArgs,
      "-e",
      `SELECT SCHEMA_NAME FROM information_schema.SCHEMATA WHERE LOWER(SCHEMA_NAME)=LOWER('${target}');`,
    ])
  ).trim();
  if (existing)
    fail(
      `Restore target ${target} already exists; refusing to overwrite or drop a database this drill did not create.`,
    );

  const sourceTables = await tableList(connection.database);
  if (!sourceTables.length)
    fail(`Source database ${connection.database} has no base tables.`);
  const sourceCounts = await rowCounts(connection.database, sourceTables);
  const sourceObjects = await objectInventory(connection.database);

  const rawDump = await readFile(dumpPath, "utf8");
  const sanitized = sanitizeBackupSql(rawDump, connection.database);
  if (!sanitized.length)
    fail("Sanitized dump is empty; refusing to restore it.");
  const rawMentions = rawDump.split(connection.database).length - 1;
  const sanitizedMentions = sanitized.split(connection.database).length - 1;

  const startedAt = Date.now();
  let targetCreated = false;
  let dropped = false;
  let report;

  try {
    await run(mysqlBin, [
      ...queryArgs,
      "-e",
      `CREATE DATABASE ${quoteIdentifier(target)} CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;`,
    ]);
    targetCreated = true;

    await run(
      mysqlBin,
      [...mysqlArgs, "--default-character-set=utf8mb4", target],
      {
        input: Buffer.from(
          `USE ${quoteIdentifier(target)};\n${sanitized}`,
          "utf8",
        ),
      },
    );

    const restoredTables = await tableList(target);
    const tableListMatches =
      JSON.stringify(restoredTables) === JSON.stringify(sourceTables);
    const restoredCounts = await rowCounts(target, restoredTables);
    const restoredObjects = await objectInventory(target);
    const objectsMatch =
      JSON.stringify(restoredObjects) === JSON.stringify(sourceObjects);

    const tables = {};
    const mismatches = [];
    for (const table of sourceTables) {
      const source = sourceCounts[table] ?? 0;
      const restored = restoredCounts[table];
      if (restored === undefined) {
        mismatches.push(`${table}: tidak ada di hasil restore`);
        continue;
      }
      const expectedDelta = expectedDeltas[table] ?? 0;
      const actualDelta = restored - source;
      const ok = actualDelta === expectedDelta;
      tables[table] = {
        sourceNow: source,
        restored,
        actualDelta,
        expectedDelta,
        ok,
      };
      if (!ok) {
        mismatches.push(
          `${table}: restored=${restored}, sumber=${source} (selisih ${actualDelta}), diharapkan selisih ${expectedDelta}`,
        );
      }
    }

    if (!tableListMatches) {
      const missing = sourceTables.filter(
        (table) => !restoredTables.includes(table),
      );
      const extra = restoredTables.filter(
        (table) => !sourceTables.includes(table),
      );
      mismatches.push(
        `daftar tabel berbeda (hilang: ${missing.join(", ") || "-"}; berlebih: ${extra.join(", ") || "-"})`,
      );
    }
    if (!objectsMatch) {
      const missing = sourceObjects.filter(
        (object) => !restoredObjects.includes(object),
      );
      const extra = restoredObjects.filter(
        (object) => !sourceObjects.includes(object),
      );
      mismatches.push(
        `objek trigger/routine/event berbeda (hilang di hasil restore: ${missing.join(", ") || "-"}; berlebih: ${extra.join(", ") || "-"})`,
      );
    }

    report = {
      generatedAt: new Date().toISOString(),
      status: mismatches.length ? "failed" : "verified",
      mode: "restore drill pada database sekali-pakai; sumber hanya dibaca",
      expectation: {
        mode: expectationMode,
        purgeReport: purgeReportPath
          ? path.relative(root, purgeReportPath)
          : null,
      },
      sourceDatabase: connection.database,
      restoreDatabase: target,
      keepRequested: Boolean(options.keep),
      dump: {
        file: path.relative(root, dumpPath),
        bytes: dumpInfo.size,
        sha256: dumpSha256,
        manifest: path.relative(root, manifestPath),
        manifestSha256: manifest.sha256,
        purgeReportBackupSha256: purgeReport?.backupSha256 ?? null,
        sourceDatabaseMentions: {
          raw: rawMentions,
          sanitized: sanitizedMentions,
        },
      },
      schema: {
        tableCount: sourceTables.length,
        tableListMatches,
        objectsMatch,
        sourceObjects,
        restoredObjects,
      },
      tables,
      unexpectedDifferences: mismatches,
      durationMs: Date.now() - startedAt,
    };
  } finally {
    if (targetCreated && !options.keep) {
      await run(mysqlBin, [
        ...queryArgs,
        "-e",
        `DROP DATABASE ${quoteIdentifier(target)};`,
      ]);
      const stillThere = (
        await run(mysqlBin, [
          ...queryArgs,
          "-e",
          `SELECT SCHEMA_NAME FROM information_schema.SCHEMATA WHERE LOWER(SCHEMA_NAME)=LOWER('${target}');`,
        ])
      ).trim();
      dropped = !stillThere;
      if (stillThere)
        fail(
          `Restore target ${target} could not be dropped; drop it manually after investigation.`,
        );
    }
  }

  const outDir = path.join(root, "artifacts", "restore-drill");
  await mkdir(outDir, { recursive: true });
  const outFile = path.join(outDir, `restore-drill-${timestampTag()}.json`);
  await writeFile(
    outFile,
    `${JSON.stringify({ ...report, targetDropped: dropped }, null, 2)}\n`,
    "utf8",
  );

  const changed = Object.entries(report.tables)
    .filter(([, value]) => value.actualDelta !== 0)
    .map(
      ([table, value]) =>
        `${table} ${value.actualDelta > 0 ? "+" : ""}${value.actualDelta}`,
    );

  console.log(
    JSON.stringify(
      {
        report: path.relative(root, outFile),
        status: report.status,
        dump: report.dump.file,
        dumpSha256: dumpSha256.slice(0, 16),
        restoreDatabase: report.restoreDatabase,
        targetDropped: dropped,
        expectation: report.expectation,
        tables: report.schema.tableCount,
        tableListMatches: report.schema.tableListMatches,
        objectsMatch: report.schema.objectsMatch,
        differencesFromNow: changed,
        unexpectedDifferences: report.unexpectedDifferences,
        durationMs: report.durationMs,
      },
      null,
      2,
    ),
  );

  if (report.status !== "verified") process.exitCode = 1;
};

main().catch((error) => {
  console.error(
    `Restore drill failed: ${error instanceof Error ? error.message : String(error)}`,
  );
  process.exitCode = 1;
});
