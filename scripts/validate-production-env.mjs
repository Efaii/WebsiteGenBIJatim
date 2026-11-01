#!/usr/bin/env node
/**
 * Memvalidasi `.env.production` terhadap aturan di docs/production-deployment.md
 * bagian A, tanpa pernah mencetak nilai rahasia.
 *
 * Yang diperiksa: kelengkapan key, placeholder yang belum diganti, konsistensi
 * domain/URL, panjang dan keunikan secret, kecocokan DATABASE_URL dengan
 * DATABASE_*, kesiapan topologi Cloudflare Tunnel, tag rilis, serta berkas bukti
 * migrasi. Laporan hanya memuat status, panjang, dan klasifikasi.
 *
 * Pemakaian:
 *   node scripts/validate-production-env.mjs
 *   node scripts/validate-production-env.mjs --file .env.production.example
 */
import { existsSync } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { approvedDomain, approvedSiteUrl } from "./release-domain.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const fileArg = args.indexOf("--file");
const envFile = path.resolve(
  root,
  fileArg >= 0 ? args[fileArg + 1] : ".env.production",
);
const exampleFile = path.join(root, ".env.production.example");

/** Domain/URL rilis yang disetujui dibaca dari satu sumber data: scripts/release-domain.mjs. */

const checks = [];
const record = (id, status, detail) => checks.push({ id, status, detail });
const pass = (id, detail = "") => record(id, "pass", detail);
const fail = (id, detail) => record(id, "fail", detail);
const warn = (id, detail) => record(id, "warning", detail);

function parseEnv(text) {
  const values = new Map();
  const duplicates = [];
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const separator = line.indexOf("=");
    if (separator < 1) continue;
    const key = line.slice(0, separator).trim();
    let value = line.slice(separator + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (values.has(key)) duplicates.push(key);
    values.set(key, value);
  }
  return { values, duplicates };
}

const exampleText = await readFile(exampleFile, "utf8");
const exampleKeys = [...parseEnv(exampleText).values.keys()];
let raw;
try {
  raw = await readFile(envFile, "utf8");
} catch {
  console.error(
    JSON.stringify(
      {
        status: "failed",
        reason: `${path.relative(root, envFile)} tidak dapat dibaca. Salin .env.production.example lalu isi semua nilainya.`,
      },
      null,
      2,
    ),
  );
  process.exit(1);
}
const { values, duplicates } = parseEnv(raw);

// 1. Kelengkapan key: komentar opsional di template tidak wajib ada.
const optionalKeys = new Set([
  "CADDY_HTTP_BIND_IP",
  "CADDY_HTTP_HOST_PORT",
  "CADDY_HTTPS_BIND_IP",
  "CADDY_HTTPS_HOST_PORT",
  "CADDY_HTTPS_UDP_BIND_IP",
  "CADDY_HTTPS_UDP_HOST_PORT",
  "CADDY_AUTO_HTTPS",
]);
const missingKeys = exampleKeys.filter(
  (key) => !optionalKeys.has(key) && !values.has(key),
);
if (missingKeys.length)
  fail("keys.complete", `key wajib belum ada: ${missingKeys.join(", ")}`);
else
  pass(
    "keys.complete",
    `${exampleKeys.length - optionalKeys.size} key wajib ada`,
  );

const emptyKeys = exampleKeys.filter(
  (key) => values.has(key) && values.get(key) === "",
);
if (emptyKeys.length)
  fail("keys.nonEmpty", `nilai kosong: ${emptyKeys.join(", ")}`);
else pass("keys.nonEmpty");

if (duplicates.length)
  fail("keys.unique", `key ganda: ${[...new Set(duplicates)].join(", ")}`);
else pass("keys.unique");

if (/\r/.test(raw))
  warn(
    "file.lineEndings",
    "berkas memuat CR; Compose umumnya aman tetapi nilai yang dikutip bisa ikut membawa CR",
  );
else pass("file.lineEndings", "LF");

// 2. Placeholder template yang belum diganti.
const placeholders = [...values.entries()]
  .filter(([, value]) => /replace-with|example\.id|genbi\.example/i.test(value))
  .map(([key]) => key);
if (placeholders.length)
  fail(
    "keys.placeholders",
    `masih placeholder template: ${placeholders.join(", ")}`,
  );
else pass("keys.placeholders", "tidak ada placeholder tersisa");

// 3. Domain dan URL.
const siteDomain = values.get("SITE_DOMAIN") ?? "";
const siteUrl = values.get("SITE_URL") ?? "";
const validHostname =
  /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/i.test(
    siteDomain,
  );
if (!validHostname)
  fail("site.domainFormat", "SITE_DOMAIN harus hostname saja tanpa skema/path");
else pass("site.domainFormat", "hostname tanpa skema/path");
if (siteDomain !== approvedDomain)
  fail(
    "site.domainApproved",
    `SITE_DOMAIN = "${siteDomain}" tetapi domain rilis yang disetujui adalah "${approvedDomain}"`,
  );
else pass("site.domainApproved", approvedDomain);

let parsedSiteUrl = null;
try {
  parsedSiteUrl = new URL(siteUrl);
} catch {
  fail("site.urlFormat", "SITE_URL bukan URL yang valid");
}
if (parsedSiteUrl) {
  pass("site.urlFormat", "URL valid");
  if (parsedSiteUrl.protocol !== "https:")
    fail(
      "site.urlHttps",
      `SITE_URL memakai ${parsedSiteUrl.protocol}, harus https`,
    );
  else if (
    parsedSiteUrl.pathname !== "/" ||
    parsedSiteUrl.search ||
    parsedSiteUrl.hash
  )
    fail("site.urlPath", "SITE_URL harus origin saja tanpa path/query/hash");
  else if (parsedSiteUrl.hostname !== siteDomain)
    fail(
      "site.urlMatchesDomain",
      `host SITE_URL (${parsedSiteUrl.hostname}) tidak sama dengan SITE_DOMAIN`,
    );
  else pass("site.urlMatchesDomain", "SITE_URL cocok dengan SITE_DOMAIN");
  if (siteUrl !== approvedSiteUrl)
    fail(
      "site.urlApproved",
      `SITE_URL = "${siteUrl}" tetapi origin rilis yang disetujui adalah "${approvedSiteUrl}"`,
    );
  else pass("site.urlApproved", approvedSiteUrl);
} else fail("site.urlApproved", "SITE_URL tidak dapat dibaca sebagai origin");

const corsOrigin = values.get("CORS_ORIGIN") ?? "";
if (corsOrigin && corsOrigin !== `https://${siteDomain}`) {
  warn(
    "cors.mismatch",
    "CORS_ORIGIN tidak sama dengan https://SITE_DOMAIN; Compose membentuk ulang nilai ini dari SITE_DOMAIN sehingga entry template tidak berlaku",
  );
} else pass("cors.mismatch", "selaras dengan SITE_DOMAIN");

// 4. Panjang dan keunikan secret.
const adminPassword = values.get("ADMIN_PASSWORD") ?? "";
const jwtSecret = values.get("JWT_SECRET") ?? "";
const sessionSecret = values.get("SESSION_COOKIE_SECRET") ?? "";
const secrets = [
  ["ADMIN_PASSWORD", adminPassword, 16],
  ["JWT_SECRET", jwtSecret, 32],
  ["SESSION_COOKIE_SECRET", sessionSecret, 32],
];
for (const [key, value, minimum] of secrets) {
  if (value.length < minimum)
    fail(
      `secret.${key}.length`,
      `${key} hanya ${value.length} karakter, minimal ${minimum}`,
    );
  else pass(`secret.${key}.length`, `${value.length} karakter`);
}
const distinct = new Set([adminPassword, jwtSecret, sessionSecret]);
if (distinct.size !== 3)
  fail(
    "secret.distinct",
    "ADMIN_PASSWORD, JWT_SECRET, dan SESSION_COOKIE_SECRET harus berbeda satu sama lain",
  );
else pass("secret.distinct");
const weakish = secrets.filter(
  ([, value]) =>
    /^(.)\1+$/.test(value) || /^(password|secret|changeme)/i.test(value),
);
if (weakish.length)
  warn(
    "secret.weakPattern",
    `pola lemah pada: ${weakish.map(([key]) => key).join(", ")}`,
  );

// Akun admin produksi: dump deployment membawa akun pengembangan, jadi username
// baru wajib eksplisit dan tidak boleh memakai nama akun dev yang ikut terbawa.
const devUsernames = [
  "admin-dev",
  "sekdiv-dev",
  "sekdiv-its",
  "sekretaris-dev",
  "disabled-dev",
];
const adminUsername = (values.get("ADMIN_USERNAME") ?? "").trim();
if (!adminUsername)
  fail(
    "admin.username",
    "ADMIN_USERNAME belum diisi; akun admin produksi dibuat lewat scripts/provision_production_admin.ts",
  );
else if (/^replace-with/i.test(adminUsername))
  fail("admin.username", "ADMIN_USERNAME masih placeholder template");
else if (
  devUsernames.includes(adminUsername.toLowerCase()) ||
  /-dev$/i.test(adminUsername)
)
  fail(
    "admin.username",
    `ADMIN_USERNAME "${adminUsername}" memakai nama akun pengembangan yang ada di dump; pilih username produksi khusus`,
  );
else pass("admin.username", adminUsername);

// 5. DATABASE_URL harus konsisten dengan DATABASE_* dan menunjuk service `db`.
const databaseUrl = values.get("DATABASE_URL") ?? "";
let connection = null;
try {
  connection = new URL(databaseUrl);
} catch {
  fail("database.urlFormat", "DATABASE_URL bukan URL yang valid");
}
if (connection) {
  const urlDatabase = decodeURIComponent(
    connection.pathname.replace(/^\//, ""),
  );
  const urlUser = decodeURIComponent(connection.username);
  const urlPassword = decodeURIComponent(connection.password);
  const problems = [];
  if (!["mysql:", "mariadb:"].includes(connection.protocol))
    problems.push(`protokol ${connection.protocol}`);
  if (connection.hostname !== "db")
    problems.push(
      `host "${connection.hostname}" (harus "db", nama service Compose)`,
    );
  if ((connection.port || "3306") !== "3306")
    problems.push(`port ${connection.port}`);
  if (urlDatabase !== values.get("DATABASE_NAME"))
    problems.push("nama database tidak sama dengan DATABASE_NAME");
  if (urlUser !== values.get("DATABASE_USER"))
    problems.push("user tidak sama dengan DATABASE_USER");
  if (urlPassword !== values.get("DATABASE_PASSWORD"))
    problems.push(
      "password tidak sama dengan DATABASE_PASSWORD (perhatikan URL-encoding)",
    );
  if (!connection.searchParams.get("connection_limit"))
    problems.push("connection_limit tidak diset");
  if (problems.length) fail("database.urlConsistency", problems.join("; "));
  else
    pass(
      "database.urlConsistency",
      `db:3306/${urlDatabase}, connection_limit=${connection.searchParams.get("connection_limit")}`,
    );
  if (
    raw.includes(databaseUrl) &&
    /[^A-Za-z0-9\-._~:@/?&=%,]/.test(connection.password)
  ) {
    warn(
      "database.encoding",
      "password DATABASE_URL memuat karakter yang mungkin perlu URL-encoding",
    );
  }
}

const databasePassword = values.get("DATABASE_PASSWORD") ?? "";
const rootPassword = values.get("MYSQL_ROOT_PASSWORD") ?? "";
if (databasePassword && databasePassword === rootPassword)
  fail(
    "database.distinctPasswords",
    "DATABASE_PASSWORD dan MYSQL_ROOT_PASSWORD tidak boleh sama",
  );
else if (databasePassword === adminPassword)
  fail(
    "database.distinctFromAdmin",
    "password DB harus berbeda dari password login admin",
  );
else pass("database.distinctPasswords");
for (const [key, value] of [
  ["DATABASE_PASSWORD", databasePassword],
  ["MYSQL_ROOT_PASSWORD", rootPassword],
]) {
  if (value.length < 16)
    warn(
      `database.${key}.length`,
      `${key} hanya ${value.length} karakter; gunakan minimal 16`,
    );
}
if (values.get("DATABASE_NAME") !== "genbi_jatim_initial_production") {
  fail(
    "database.name",
    `DATABASE_NAME = "${values.get("DATABASE_NAME")}", harus genbi_jatim_initial_production`,
  );
} else pass("database.name");

// 6. Topologi Cloudflare Tunnel yang dipilih.
const autoHttps = values.get("CADDY_AUTO_HTTPS");
if (autoHttps === "off") pass("tunnel.autoHttps", "CADDY_AUTO_HTTPS=off");
else
  fail(
    "tunnel.autoHttps",
    `CADDY_AUTO_HTTPS=${autoHttps ?? '(tidak diset; Caddyfile memakai cadangan "off")'}; Cloudflare Tunnel butuh "off" agar Caddy melayani HTTP di balik edge. Catatan: "on" bukan nilai sah untuk auto_https dan membuat Caddy gagal start.`,
  );

const tunnelToken = values.get("TUNNEL_TOKEN") ?? "";
if (!tunnelToken)
  fail(
    "tunnel.token",
    "TUNNEL_TOKEN belum diisi; buat tunnel di dashboard Cloudflare lalu tempel token-nya di .env.production",
  );
else if (tunnelToken.length < 100)
  fail(
    "tunnel.token",
    `TUNNEL_TOKEN hanya ${tunnelToken.length} karakter; token tunnel Cloudflare biasanya jauh lebih panjang`,
  );
else
  pass(
    "tunnel.token",
    `${tunnelToken.length} karakter, ${tunnelToken.startsWith("eyJ") ? "berformat token JWT" : "format tidak dikenal (periksa ulang)"}`,
  );

// Caddy tidak boleh mempublikasikan port host saat memakai tunnel.
const publishedPorts = [
  "CADDY_HTTP_HOST_PORT",
  "CADDY_HTTPS_HOST_PORT",
  "CADDY_HTTPS_UDP_HOST_PORT",
].filter(
  (key) => values.has(key) && values.get(key) !== "" && values.get(key) !== "0",
);
const bindIps = [
  "CADDY_HTTP_BIND_IP",
  "CADDY_HTTPS_BIND_IP",
  "CADDY_HTTPS_UDP_BIND_IP",
]
  .map((key) => values.get(key))
  .filter((value) => value);
if (publishedPorts.length)
  warn(
    "tunnel.hostPorts",
    `override port host diisi (${publishedPorts.join(", ")}); pada topologi tunnel jangan publikasikan 80/443, pakai loopback + port non-privilese bila perlu diagnosis`,
  );
else if (
  bindIps.length &&
  bindIps.every((ip) => ip === "127.0.0.1" || ip === "::1")
)
  pass(
    "tunnel.hostPorts",
    "semua bind Caddy di loopback; 80/443 tidak terekspos ke internet meski tanpa aturan firewall",
  );
else
  pass(
    "tunnel.hostPorts",
    "default Compose tetap 80/443 pada 0.0.0.0; tutup di firewall atau bind ke loopback saat memakai tunnel",
  );

// 7. Tag rilis dan bukti migrasi.
const imageTag = values.get("IMAGE_TAG") ?? "";
if (!imageTag || imageTag === "local")
  warn(
    "release.imageTag",
    `IMAGE_TAG=${imageTag || "(kosong)"}; langkah A4 meminta tag unik per rilis (mis. 20261011-1)`,
  );
else pass("release.imageTag", imageTag);

const planHash = values.get("SCHEMA_PLAN_HASH") ?? "";
if (!/^[0-9a-f]{64}$/i.test(planHash))
  warn(
    "migration.planHash",
    "SCHEMA_PLAN_HASH belum berupa hash SHA-256 yang direview; isi setelah pemilik DB menyetujui hasil `plan` di VPS",
  );
else pass("migration.planHash", "SHA-256 terisi");

const evidenceDir = path.resolve(
  root,
  values.get("MIGRATION_EVIDENCE_DIR") ?? "./artifacts/migration",
);
const evidenceFiles = ["restore-verification.json", "schema-readiness.json"];
const evidenceStatus = {};
for (const name of evidenceFiles) {
  const target = path.join(evidenceDir, name);
  if (!existsSync(target)) {
    evidenceStatus[name] = "tidak ada";
    continue;
  }
  const info = await stat(target);
  let expiresAt = null;
  let status = "tidak diketahui";
  try {
    const parsed = JSON.parse(await readFile(target, "utf8"));
    expiresAt = parsed.expiresAt ?? null;
    status = parsed.status ?? "tidak diketahui";
  } catch {
    /* laporan tetap dicatat sebagai tidak terbaca */
  }
  const expired = expiresAt ? Date.parse(expiresAt) < Date.now() : null;
  evidenceStatus[name] =
    `${status}${expired === true ? " (KEDALUWARSA)" : ""}${expired === false ? ` (berlaku s/d ${expiresAt})` : ""}`;
}
const missingEvidence = evidenceFiles.filter(
  (name) => evidenceStatus[name] === "tidak ada",
);
if (missingEvidence.length)
  warn(
    "migration.evidence",
    `belum ada di ${path.relative(root, evidenceDir)}: ${missingEvidence.join(", ")} — dibuat saat restore/preflight di VPS`,
  );
else pass("migration.evidence", JSON.stringify(evidenceStatus));

// 8. Berkas pendamping rilis.
for (const name of ["docker-compose.yml", "Caddyfile"]) {
  if (!existsSync(path.join(root, name)))
    fail(`files.${name}`, `${name} tidak ditemukan`);
  else pass(`files.${name}`);
}

const failed = checks.filter((check) => check.status === "fail");
const warnings = checks.filter((check) => check.status === "warning");
console.log(
  JSON.stringify(
    {
      status: failed.length
        ? "failed"
        : warnings.length
          ? "needs-attention"
          : "ready",
      file: path.relative(root, envFile),
      summary: {
        checks: checks.length,
        passed: checks.length - failed.length - warnings.length,
        failed: failed.length,
        warnings: warnings.length,
      },
      checks,
    },
    null,
    2,
  ),
);

process.exitCode = failed.length ? 1 : 0;
