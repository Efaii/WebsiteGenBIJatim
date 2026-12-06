import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import path from "node:path";
import test from "node:test";
import { approvedDomain, approvedSiteUrl } from "./release-domain.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const exampleEnv = ".env.production.example";

function composeConfig(overrides = {}) {
  const env = { ...process.env, ...overrides };
  for (const key of [
    "CADDY_HTTP_BIND_IP",
    "CADDY_HTTP_HOST_PORT",
    "CADDY_HTTPS_BIND_IP",
    "CADDY_HTTPS_HOST_PORT",
    "CADDY_HTTPS_UDP_BIND_IP",
    "CADDY_HTTPS_UDP_HOST_PORT",
  ]) {
    if (!(key in overrides)) delete env[key];
  }

  const result = spawnSync(
    "docker",
    ["compose", "--env-file", ".env.production.example", "config", "--format", "json"],
    { cwd: root, env, encoding: "utf8", windowsHide: true },
  );
  assert.ifError(result.error);
  assert.equal(result.status, 0, "docker compose config must succeed (output intentionally suppressed)");
  return JSON.parse(result.stdout);
}

function portSummary(service) {
  return service.ports.map(({ target, published, host_ip, protocol }) => ({
    target,
    published,
    host_ip,
    protocol,
  }));
}

/**
 * Menjalankan validator rilis dan mengembalikan STATUS PER PEMERIKSAAN.
 *
 * Kontrak yang diuji adalah `checks[].status`, bukan teks pesan: pesan boleh
 * berubah tanpa mematahkan tes, sedangkan pemeriksaan yang hilang atau berubah
 * status harus mematahkannya. Keluaran validator hanya memuat status/panjang/
 * klasifikasi, jadi aman dicetak; nilainya sendiri tidak pernah di-echo.
 */
function runValidator(envFile) {
  const result = spawnSync(
    process.execPath,
    ["scripts/validate-production-env.mjs", "--file", envFile],
    { cwd: root, encoding: "utf8", windowsHide: true },
  );
  assert.ifError(result.error);
  const parsed = JSON.parse(result.stdout);
  return {
    exitCode: result.status,
    overall: parsed.status,
    statusOf: (id) => parsed.checks.find((check) => check.id === id)?.status,
  };
}

function withEditedExampleEnv(edits) {
  const dir = mkdtempSync(path.join(tmpdir(), "genbi-release-domain-"));
  const copy = path.join(dir, "production.env");
  let text = readFileSync(path.join(root, exampleEnv), "utf8");
  for (const [key, value] of Object.entries(edits)) {
    const pattern = new RegExp(`^${key}=.*$`, "m");
    assert.match(text, pattern, `${key} must exist in ${exampleEnv}`);
    text = text.replace(pattern, `${key}=${value}`);
  }
  writeFileSync(copy, text);
  try {
    return runValidator(path.relative(root, copy));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("Compose passes public domains to Caddy and Web at build and runtime", () => {
  const config = composeConfig();
  const caddyfile = readFileSync(path.join(root, "Caddyfile"), "utf8");

  assert.match(caddyfile, /\{\$SITE_DOMAIN\}/);
  assert.equal(config.services.caddy.environment.SITE_DOMAIN, approvedDomain);
  assert.equal(config.services.web.build.args.SITE_URL, approvedSiteUrl);
  assert.equal(config.services.web.environment.SITE_URL, approvedSiteUrl);
  assert.equal(config.services.web.environment.API_URL, "http://api:5000/api");
  assert.equal(config.services.api.ports, undefined);
  assert.equal(config.services.db.ports, undefined);
  assert.equal(config.services.web.ports, undefined);
});

test("Caddy host bindings and published ports preserve defaults and accept overrides", () => {
  const defaults = composeConfig();
  assert.deepEqual(portSummary(defaults.services.caddy), [
    { target: 80, published: "80", host_ip: "0.0.0.0", protocol: "tcp" },
    { target: 443, published: "443", host_ip: "0.0.0.0", protocol: "tcp" },
    { target: 443, published: "443", host_ip: "0.0.0.0", protocol: "udp" },
  ]);

  const overridden = composeConfig({
    CADDY_HTTP_BIND_IP: "127.0.0.1",
    CADDY_HTTP_HOST_PORT: "18080",
    CADDY_HTTPS_BIND_IP: "127.0.0.1",
    CADDY_HTTPS_HOST_PORT: "18443",
    CADDY_HTTPS_UDP_BIND_IP: "127.0.0.1",
    CADDY_HTTPS_UDP_HOST_PORT: "18443",
  });
  assert.deepEqual(portSummary(overridden.services.caddy), [
    { target: 80, published: "18080", host_ip: "127.0.0.1", protocol: "tcp" },
    { target: 443, published: "18443", host_ip: "127.0.0.1", protocol: "tcp" },
    { target: 443, published: "18443", host_ip: "127.0.0.1", protocol: "udp" },
  ]);
});

test("immutable proker caching is limited to content-addressed filenames", () => {
  const caddyfile = readFileSync(path.join(root, "Caddyfile"), "utf8");
  assert.ok(caddyfile.includes(String.raw`@proker_hashed path_regexp ^/uploads/proker/.*/[0-9a-f]{64}\.webp$`));
  assert.ok(caddyfile.includes('header_down Cache-Control "public, max-age=31536000, immutable"'));
  assert.ok(caddyfile.includes('header_down Cache-Control "public, max-age=0, must-revalidate"'));
});

test("Caddy disables automatic HTTPS for a tunnel origin and serves plain HTTP on 80", () => {
  const caddyfile = readFileSync(path.join(root, "Caddyfile"), "utf8");
  // "on" bukan nilai yang sah untuk auto_https di Caddy 2: konfigurasi ditolak dan
  // Caddy restart-loop. Cutover 11 Okt 2026 gagal karena cadangan ini.
  assert.ok(caddyfile.includes("auto_https {$CADDY_AUTO_HTTPS:off}"));
  assert.ok(!caddyfile.includes("auto_https {$CADDY_AUTO_HTTPS:on}"));
  // Tanpa skema http:// eksplisit, hostname dianggap HTTPS dan Caddy hanya
  // mendengarkan di 443 sehingga origin http://caddy:80 mati.
  assert.ok(caddyfile.includes("http://{$SITE_DOMAIN} {"));

  // Cadangan Caddyfile hanya berlaku bila compose TIDAK mengoper variabelnya,
  // jadi operan di service caddy ikut dijaga di sini.
  assert.equal(composeConfig({}).services.caddy.environment.CADDY_AUTO_HTTPS, "off");
});

test("Cloudflare Tunnel ingress is opt-in, pinned, and keeps the token out of argv", () => {
  const config = composeConfig({ COMPOSE_PROFILES: "tunnel" });
  const tunnel = config.services.cloudflared;

  assert.ok(tunnel, "cloudflared service must exist");
  assert.deepEqual(tunnel.profiles, ["tunnel"]);
  assert.equal(tunnel.image, "cloudflare/cloudflared:2026.10.0");
  assert.equal(tunnel.ports, undefined);
  assert.equal(tunnel.environment.TUNNEL_TOKEN, "replace-with-cloudflare-tunnel-token");
  assert.deepEqual(tunnel.command, ["tunnel", "--no-autoupdate", "run"]);
  assert.ok(
    !JSON.stringify(tunnel.command).includes("replace-with"),
    "the tunnel token must never appear in the container command line",
  );
  assert.deepEqual(Object.keys(tunnel.depends_on).sort(), ["caddy"]);
});

test("only the production environment template is unignored", () => {
  function isIgnored(file) {
    const result = spawnSync("git", ["check-ignore", "--no-index", "--quiet", "--", file], {
      cwd: root,
      encoding: "utf8",
      windowsHide: true,
    });
    assert.ifError(result.error);
    assert.ok(result.status === 0 || result.status === 1, "git check-ignore must complete");
    return result.status === 0;
  }

  assert.equal(isIgnored(".env.production.example"), false);
  assert.equal(isIgnored(".env.production"), true);
  assert.equal(isIgnored(".env.production.local"), true);
  assert.equal(isIgnored(".env.production.backup"), true);
});

test("release validator passes the approved release domain in the production template", () => {
  const report = runValidator(exampleEnv);

  assert.equal(report.statusOf("site.domainApproved"), "pass");
  assert.equal(report.statusOf("site.urlApproved"), "pass");
  assert.equal(report.statusOf("site.urlMatchesDomain"), "pass");
  // Kegagalan sisa berasal dari placeholder template, bukan dari domain: gerbang
  // domain harus lulus walau sisa berkas contoh belum diisi operator.
  assert.notEqual(report.statusOf("site.domainFormat"), "fail");
  assert.notEqual(report.statusOf("site.urlFormat"), "fail");
});

test("release validator rejects a different site domain", () => {
  const report = withEditedExampleEnv({
    SITE_DOMAIN: "genbijatim.example.com",
    SITE_URL: "https://genbijatim.example.com",
  });

  assert.equal(report.statusOf("site.domainApproved"), "fail");
  assert.equal(report.statusOf("site.urlApproved"), "fail");
  assert.equal(report.overall, "failed");
  assert.equal(report.exitCode, 1);
});

test("release validator rejects an approved hostname that is not the approved origin", () => {
  const report = withEditedExampleEnv({ SITE_URL: `https://www.${approvedDomain}` });

  assert.equal(report.statusOf("site.domainApproved"), "pass");
  assert.equal(report.statusOf("site.urlApproved"), "fail");
  assert.equal(report.overall, "failed");
});

test("Compose image tags preserve local defaults and support independent GHCR image overrides", () => {
  const defaults = composeConfig();
  assert.equal(defaults.services.api.image, "genbi-jatim-api:local");
  assert.equal(defaults.services.preflight.image, "genbi-jatim-api:local");
  assert.equal(defaults.services.web.image, "genbi-jatim-web:local");

  const webOnlyGhcr = composeConfig({
    WEB_IMAGE: "ghcr.io/efaii/genbi-jatim-web:20261206-bbb2222",
  });
  assert.equal(webOnlyGhcr.services.api.image, "genbi-jatim-api:local");
  assert.equal(webOnlyGhcr.services.web.image, "ghcr.io/efaii/genbi-jatim-web:20261206-bbb2222");

  const bothGhcr = composeConfig({
    API_IMAGE: "ghcr.io/efaii/genbi-jatim-api:20261206-aaa1111",
    WEB_IMAGE: "ghcr.io/efaii/genbi-jatim-web:20261206-bbb2222",
  });
  assert.equal(bothGhcr.services.api.image, "ghcr.io/efaii/genbi-jatim-api:20261206-aaa1111");
  assert.equal(bothGhcr.services.preflight.image, "ghcr.io/efaii/genbi-jatim-api:20261206-aaa1111");
  assert.equal(bothGhcr.services.web.image, "ghcr.io/efaii/genbi-jatim-web:20261206-bbb2222");
});

test("Caddy configures proxy retry window to absorb short container restarts", () => {
  const caddyfile = readFileSync(path.join(root, "Caddyfile"), "utf8");
  assert.ok(caddyfile.includes("lb_try_duration 10s"));
  assert.ok(caddyfile.includes("lb_try_interval 250ms"));
});
