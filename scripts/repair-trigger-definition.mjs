#!/usr/bin/env node
/**
 * Memperbaiki definisi trigger yang body-nya tersimpan dengan `;` di akhir.
 *
 * Objek seperti itu tidak bisa dibuat ulang dari dump teksnya sendiri: mysqldump
 * menyalin ACTION_STATEMENT apa adanya ke dalam `/*!50003 ... *\/`, dan server
 * MySQL menolaknya (ERROR 1064 near '*\/'). Akibatnya restore kehilangan trigger
 * tersebut, dan gate restore resmi tidak pernah bisa hijau.
 *
 * Skrip ini hanya boleh mengubah SATU karakter: `;` di akhir body. Definisi
 * hasil perbaikan diambil dari body yang tersimpan sekarang (bukan ditulis
 * ulang), lalu dicocokkan dengan sumber migrasi yang sudah direview; bila tidak
 * identik, skrip menolak.
 *
 * Pemakaian:
 *   node scripts/repair-trigger-definition.mjs                  # menampilkan nilai approval
 *   $env:TRIGGER_REPAIR_APPROVAL='<sha256 body saat ini>'
 *   node scripts/repair-trigger-definition.mjs
 */
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseDatabaseUrl } from "./legacy-schema-preflight.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const allowedDatabases = new Set([
  "genbi_jatim",
  "genbi_jatim_initial_production",
  "genbi_jatim_test",
]);
const triggerName = "CmsAssignment_set_active_key_insert";
const migrationFile = path.join(
  root,
  "apps/api/prisma/migrations/20260922170000_enforce_active_cms_assignment/migration.sql",
);
const defaultMysqlBin =
  "C:\\laragon\\bin\\mysql\\mysql-8.4.3-winx64\\bin\\mysql.exe";
const fail = (message) => {
  throw new Error(message);
};
const normalize = (text) => text.replace(/\s+/g, " ").trim().toLowerCase();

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

function validateTarget(connection) {
  if (!["localhost", "127.0.0.1", "::1", "[::1]"].includes(connection.host)) {
    fail("Trigger repair refuses a non-loopback database host.");
  }
  if (!allowedDatabases.has(connection.database)) {
    fail(
      `Trigger repair refuses database "${connection.database}"; expected one of: ${[...allowedDatabases].join(", ")}.`,
    );
  }
  return connection;
}

function run(command, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: ["ignore", "pipe", "pipe"] });
    const out = [];
    const errors = [];
    child.stdout.on("data", (chunk) => out.push(chunk));
    child.stderr.on("data", (chunk) => errors.push(chunk));
    child.on("error", reject);
    child.on("close", (code) =>
      code === 0
        ? resolve(Buffer.concat(out).toString("utf8"))
        : reject(
            new Error(
              `${path.basename(command)} exited with code ${code}: ${Buffer.concat(errors).toString("utf8").slice(0, 400)}`,
            ),
          ),
    );
  });
}

/** Body yang diharapkan, diambil dari migrasi yang sudah direview. */
async function expectedBodyFromMigration() {
  const raw = await readFile(migrationFile, "utf8");
  const match = raw.match(
    new RegExp(
      `CREATE TRIGGER \`${triggerName}\`[\\s\\S]*?FOR EACH ROW\\s*([\\s\\S]*?);`,
      "i",
    ),
  );
  if (!match)
    fail(
      `${path.relative(root, migrationFile)} does not define ${triggerName} in the expected shape.`,
    );
  return match[1].replace(/\s+/g, " ").trim();
}

const main = async () => {
  const connection = validateTarget(
    parseDatabaseUrl(await loadDatabaseUrl(process.env)),
  );
  const mysqlBin =
    process.env.MYSQL_BIN ||
    (existsSync(defaultMysqlBin) ? defaultMysqlBin : "mysql");
  const base = [
    "--host",
    connection.host,
    "--port",
    connection.port,
    "--user",
    connection.user,
  ];
  if (connection.password) base.push(`--password=${connection.password}`);
  const query = async (sql) =>
    (
      await run(mysqlBin, [
        ...base,
        "-N",
        "-B",
        "--default-character-set=utf8mb4",
        "-e",
        sql,
      ])
    )
      .split(/\r?\n/)
      .filter(Boolean)
      .map((line) => line.split("\t"));

  const [row] = await query(
    `SELECT DEFINER, EVENT_OBJECT_TABLE, ACTION_TIMING, EVENT_MANIPULATION, ACTION_STATEMENT, ` +
      `CHARACTER_SET_CLIENT, COLLATION_CONNECTION FROM information_schema.TRIGGERS ` +
      `WHERE TRIGGER_SCHEMA='${connection.database}' AND TRIGGER_NAME='${triggerName}';`,
  );
  if (!row) fail(`Trigger ${triggerName} not found in ${connection.database}.`);
  const [definer, table, timing, event, statement, charset, collation] = row;
  const currentSha = createHash("sha256")
    .update(statement, "utf8")
    .digest("hex");
  const approval = process.env.TRIGGER_REPAIR_APPROVAL;

  if (!approval) {
    console.log(
      JSON.stringify(
        {
          database: connection.database,
          trigger: triggerName,
          storedBody: statement,
          storedBodyBytes: Buffer.byteLength(statement, "utf8"),
          endsWithSemicolon: statement.endsWith(";"),
          approvalValue: currentSha,
          next: `Set TRIGGER_REPAIR_APPROVAL=${currentSha} to apply the one-character repair.`,
        },
        null,
        2,
      ),
    );
    return;
  }
  if (approval !== currentSha) {
    fail(
      `TRIGGER_REPAIR_APPROVAL does not match the definition currently stored in ${connection.database}; refusing to replace a definition that was not inspected.`,
    );
  }
  if (!statement.endsWith(";")) {
    console.log(
      JSON.stringify(
        {
          database: connection.database,
          trigger: triggerName,
          status: "already-clean",
          storedBody: statement,
        },
        null,
        2,
      ),
    );
    return;
  }

  const corrected = statement.slice(0, -1);
  const expected = await expectedBodyFromMigration();
  if (normalize(corrected) !== normalize(expected)) {
    fail(
      `Stored body minus the trailing semicolon is not the reviewed definition from ${path.relative(root, migrationFile)}; refusing to rewrite it.\n  stored:    ${corrected}\n  migration: ${expected}`,
    );
  }

  const ddl = `DROP TRIGGER \`${triggerName}\`;\nCREATE DEFINER=${definer} TRIGGER \`${triggerName}\` ${timing} ${event} ON \`${table}\` FOR EACH ROW ${corrected}`;
  await run(mysqlBin, [
    ...base,
    "--default-character-set=utf8mb4",
    `--database=${connection.database}`,
    "-e",
    ddl,
  ]);

  const [after] = await query(
    `SELECT ACTION_STATEMENT, CHAR_LENGTH(ACTION_STATEMENT) FROM information_schema.TRIGGERS ` +
      `WHERE TRIGGER_SCHEMA='${connection.database}' AND TRIGGER_NAME='${triggerName}';`,
  );
  const triggerCount = (
    await query(
      `SELECT COUNT(*) FROM information_schema.TRIGGERS WHERE TRIGGER_SCHEMA='${connection.database}';`,
    )
  )[0][0];

  const report = {
    repairedAt: new Date().toISOString(),
    status: after[0] === corrected ? "repaired" : "verification-failed",
    database: connection.database,
    trigger: triggerName,
    table,
    definer,
    replacedBodySha256: currentSha,
    storedBefore: statement,
    storedAfter: after[0],
    bytesBefore: Buffer.byteLength(statement, "utf8"),
    bytesAfter: Number(after[1]),
    triggerCountAfter: Number(triggerCount),
    dumpSafe: !after[0].endsWith(";"),
    sessionCharsetBefore: {
      characterSetClient: charset,
      collationConnection: collation,
    },
    migrationSource: path.relative(root, migrationFile),
    note: "Satu karakter `;` di akhir body dihapus; perilaku trigger tidak berubah. Charset sesi saat pembuatan memakai utf8mb4 dari klien; body tidak memuat literal string.",
  };

  const outDir = path.join(root, "artifacts", "restore-drill");
  await mkdir(outDir, { recursive: true });
  const outFile = path.join(
    outDir,
    `trigger-repair-${connection.database}-${new Date()
      .toISOString()
      .replace(/[-:]/g, "")
      .replace(/\.\d+Z$/, "Z")}.json`,
  );
  await writeFile(outFile, `${JSON.stringify(report, null, 2)}\n`, "utf8");
  console.log(
    JSON.stringify(
      { report: path.relative(root, outFile), ...report },
      null,
      2,
    ),
  );
  if (report.status !== "repaired") process.exitCode = 1;
};

main().catch((error) => {
  console.error(
    `Trigger repair failed: ${error instanceof Error ? error.message : String(error)}`,
  );
  process.exitCode = 1;
});
