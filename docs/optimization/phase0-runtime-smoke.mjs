#!/usr/bin/env node
/**
 * Fase 0 — smoke runtime read-only.
 *
 * Membuktikan aplikasi benar-benar melayani halaman dan endpoint publik saat
 * API + Web hidup, tanpa menulis apa pun ke database:
 *
 *   SMOKE_API_URL=http://127.0.0.1:5510 \
 *   SMOKE_WEB_URL=http://127.0.0.1:3010 \
 *   node docs/optimization/phase0-runtime-smoke.mjs
 *
 * Semua permintaan memakai GET. Skrip ini tidak pernah memanggil endpoint
 * tulis (POST/PATCH/DELETE) dan tidak memakai kredensial CMS.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../..');
const apiOrigin = (process.env.SMOKE_API_URL ?? 'http://127.0.0.1:5510').replace(/\/$/, '');
const webOrigin = (process.env.SMOKE_WEB_URL ?? 'http://127.0.0.1:3010').replace(/\/$/, '');
const timeoutMs = Number(process.env.SMOKE_TIMEOUT_MS ?? 25_000);

const results = [];
const failures = [];

const record = (name, ok, detail) => {
  results.push({ name, ok, detail });
  if (!ok) failures.push(`${name}: ${detail}`);
};

const request = async (origin, target, init = {}) => {
  const response = await fetch(`${origin}${target}`, {
    redirect: 'manual',
    signal: AbortSignal.timeout(timeoutMs),
    ...init,
  });
  const contentType = response.headers.get('content-type') ?? '';
  const body = contentType.includes('text') || contentType.includes('xml') || contentType.includes('json')
    ? await response.text()
    : '';
  return { response, contentType, body };
};

const getJson = async (origin, target) => {
  const { response, body } = await request(origin, target);
  let json;
  try {
    json = JSON.parse(body);
  } catch {
    json = null;
  }
  return { status: response.status, headers: response.headers, json, body };
};

const check = async (name, fn) => {
  try {
    const detail = await fn();
    record(name, true, detail);
  } catch (error) {
    record(name, false, error instanceof Error ? error.message : String(error));
  }
};

const expect = (condition, message) => {
  if (!condition) throw new Error(message);
};

const main = async () => {
  // ---------------------------------------------------------------- API ----
  const health = await getJson(apiOrigin, '/health');
  await check('api.health', async () => {
    expect(health.status === 200, `status ${health.status}`);
    expect(health.json?.data?.status === 'ok', `body ${health.body.slice(0, 120)}`);
    return '200 ok';
  });

  const ready = await getJson(apiOrigin, '/ready');
  await check('api.ready', async () => {
    expect(ready.status === 200, `status ${ready.status}`);
    expect(ready.json?.data?.status === 'ready', `body ${ready.body.slice(0, 120)}`);
    return '200 ready (DB + storage + runtime config)';
  });

  const commissariats = await getJson(apiOrigin, '/api/commissariats');
  await check('api.commissariats.list', async () => {
    expect(commissariats.status === 200, `status ${commissariats.status}`);
    expect(Array.isArray(commissariats.json), 'not an array');
    expect(commissariats.json.length === 9, `expected 9 commissariats, got ${commissariats.json.length}`);
    return `${commissariats.json.length} komisariat`;
  });

  const programs = await getJson(apiOrigin, '/api/commissariats/proker');
  await check('api.programs.list', async () => {
    expect(programs.status === 200, `status ${programs.status}`);
    expect(Array.isArray(programs.json), 'not an array');
    expect(programs.json.length === 139, `expected 139 published programs, got ${programs.json.length}`);
    // Proyeksi publik menamai galeri sebagai `gallery`, bukan `photos`.
    const withGallery = programs.json.filter((item) => Array.isArray(item.gallery) && item.gallery.length > 0).length;
    expect(withGallery > 0, 'tidak ada program dengan galeri terproyeksi');
    const totalGallery = programs.json.reduce((sum, item) => sum + (Array.isArray(item.gallery) ? item.gallery.length : 0), 0);
    return `${programs.json.length} proker, ${withGallery} bergaleri, ${totalGallery} item galeri`;
  });

  const firstProgram = Array.isArray(programs.json) ? programs.json[0] : null;
  expect(firstProgram?.id, 'no program id available for detail checks');
  const programId = String(firstProgram.id);
  // `commissariatSlug` adalah field datar; `commissariat` hanya berisi nama.
  const commissariatSlug = String(firstProgram.commissariatSlug ?? '');

  const programDetail = await getJson(apiOrigin, `/api/commissariats/proker/${encodeURIComponent(programId)}`);
  await check('api.programs.detail', async () => {
    expect(programDetail.status === 200, `status ${programDetail.status}`);
    expect(programDetail.json?.id === programId, 'id mismatch');
    expect(Array.isArray(programDetail.json?.gallery), 'gallery not an array');
    return `200 ${programId} (${programDetail.json.gallery.length} foto)`;
  });

  const missingProgram = await getJson(apiOrigin, '/api/commissariats/proker/00000000-0000-4000-8000-000000000000');
  await check('api.programs.detail.unknown->404', async () => {
    expect(missingProgram.status === 404, `status ${missingProgram.status}`);
    return '404 untuk id tak dikenal';
  });

  const commissariatDetail = await getJson(apiOrigin, `/api/commissariats/${encodeURIComponent(commissariatSlug)}`);
  await check('api.commissariats.detail', async () => {
    expect(commissariatDetail.status === 200, `status ${commissariatDetail.status}`);
    expect(Array.isArray(commissariatDetail.json?.proker), 'proker not an array');
    expect(Array.isArray(commissariatDetail.json?.awardees), 'awardees not an array');
    return `${commissariatSlug}: ${commissariatDetail.json.proker.length} proker, ${commissariatDetail.json.awardees.length} awardee`;
  });

  const stats = await getJson(apiOrigin, '/api/commissariats/stats');
  await check('api.commissariats.stats', async () => {
    expect(stats.status === 200, `status ${stats.status}`);
    expect(Number.isFinite(Number(stats.json?.totalProker ?? stats.json?.data?.totalProker)), 'totalProker missing');
    return `totalProker=${stats.json?.totalProker ?? stats.json?.data?.totalProker}`;
  });

  const news = await getJson(apiOrigin, '/api/v1/news?page=1&pageSize=5');
  const newsItems = Array.isArray(news.json?.data) ? news.json.data : [];
  await check('api.news.list', async () => {
    expect(news.status === 200, `status ${news.status}`);
    expect(newsItems.length === 4, `expected 4 published news after cleanup, got ${newsItems.length}`);
    return `${newsItems.length} berita terbit`;
  });

  const firstNewsSlug = String(newsItems[0]?.slug ?? '');
  if (firstNewsSlug) {
    const newsDetail = await getJson(apiOrigin, `/api/v1/news/${encodeURIComponent(firstNewsSlug)}`);
    await check('api.news.detail', async () => {
      expect(newsDetail.status === 200, `status ${newsDetail.status}`);
      expect(typeof newsDetail.json?.data?.content === 'string', 'content missing');
      return `200 ${firstNewsSlug}`;
    });
  }

  const awardees = await getJson(apiOrigin, '/api/awardee?periodLabel=2025%2F2026');
  await check('api.awardees.legacy', async () => {
    expect(awardees.status === 200, `status ${awardees.status}`);
    const list = Array.isArray(awardees.json) ? awardees.json : awardees.json?.data;
    expect(Array.isArray(list), 'not an array');
    expect(list.length === 623, `expected 623 awardees, got ${list.length}`);
    return `${list.length} awardee`;
  });

  const awardeesV1 = await getJson(apiOrigin, '/api/v1/awardees?period=2025%2F2026');
  await check('api.awardees.v1', async () => {
    expect(awardeesV1.status === 200, `status ${awardeesV1.status}`);
    const list = awardeesV1.json?.data?.awardees;
    expect(Array.isArray(list), 'data.awardees not an array');
    expect(list.length === 623, `expected 623 awardees, got ${list.length}`);
    const byCommissariat = awardeesV1.json?.data?.summary?.byCommissariat;
    expect(Array.isArray(byCommissariat) && byCommissariat.length === 9, 'summary.byCommissariat incomplete');
    return `${list.length} awardee dalam 9 komisariat`;
  });

  const privateMe = await getJson(apiOrigin, '/api/v1/auth/me');
  await check('api.private.me->401+no-store', async () => {
    expect(privateMe.status === 401, `status ${privateMe.status}`);
    const cacheControl = privateMe.headers.get('cache-control') ?? '';
    expect(cacheControl.toLowerCase().includes('private'), `cache-control=${cacheControl}`);
    expect(cacheControl.toLowerCase().includes('no-store'), `cache-control=${cacheControl}`);
    expect(Boolean(privateMe.headers.get('x-request-id')), 'x-request-id missing');
    return `401, cache-control="${cacheControl}", x-request-id ada`;
  });

  const coverPath = newsItems.map((item) => item.coverImage).find((value) => typeof value === 'string' && value.startsWith('/uploads'));
  if (coverPath) {
    const cover = await request(apiOrigin, coverPath);
    await check('api.media.news-cover', async () => {
      expect(cover.response.status === 200, `status ${cover.response.status}`);
      expect(cover.contentType.includes('image/'), `content-type ${cover.contentType}`);
      return `200 ${coverPath} (${cover.contentType})`;
    });
  }

  // ---------------------------------------------------------------- WEB ----
  const pages = [
    ['web.home', '/'],
    ['web.program.list', '/program'],
    ['web.commissariat.list', '/commissariat'],
    ['web.awardee', '/awardee'],
    ['web.news.list', '/news'],
    ['web.profil', '/profil'],
  ];
  for (const [name, target] of pages) {
    const page = await request(webOrigin, target);
    await check(name, async () => {
      expect(page.response.status === 200, `status ${page.response.status}`);
      expect(page.body.includes('<!DOCTYPE html') || page.body.includes('<html'), 'not HTML');
      return `200 (${page.body.length} byte)`;
    });
  }

  const programPage = await request(webOrigin, `/program/${encodeURIComponent(programId)}`);
  await check('web.program.detail', async () => {
    expect(programPage.response.status === 200, `status ${programPage.response.status}`);
    expect(programPage.body.includes('<html'), 'not HTML');
    expect(!programPage.body.includes('name="robots" content="noindex'), 'detail page rendered as not-found (noindex)');
    const title = String(firstProgram.title ?? '').trim();
    const escaped = title.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    expect(title.length > 0 && (programPage.body.includes(title) || programPage.body.includes(escaped)), 'judul proker tidak muncul di HTML detail');
    return `200, judul "${title.slice(0, 40)}" tampil (${programPage.body.length} byte)`;
  });

  if (commissariatSlug) {
    const commissariatPage = await request(webOrigin, `/commissariat/${encodeURIComponent(commissariatSlug)}`);
    await check('web.commissariat.detail', async () => {
      expect(commissariatPage.response.status === 200, `status ${commissariatPage.response.status}`);
      expect(!commissariatPage.body.includes('name="robots" content="noindex'), 'detail page rendered as not-found (noindex)');
      return `200, tanpa noindex (${commissariatPage.body.length} byte)`;
    });
  }

  const programListHtml = await request(webOrigin, '/program');
  await check('web.program.list.contains-data', async () => {
    expect(programListHtml.body.includes(programId), `program id ${programId} tidak ada di HTML /program`);
    return 'id proker muncul di HTML (server-render memakai API)';
  });

  if (firstNewsSlug) {
    const newsPage = await request(webOrigin, `/news/${encodeURIComponent(firstNewsSlug)}`);
    await check('web.news.detail', async () => {
      expect(newsPage.response.status === 200, `status ${newsPage.response.status}`);
      expect(!newsPage.body.includes('name="robots" content="noindex'), 'news detail rendered as not-found');
      return `200 ${firstNewsSlug}`;
    });
  }

  const sitemap = await request(webOrigin, '/sitemap.xml');
  await check('web.sitemap', async () => {
    expect(sitemap.response.status === 200, `status ${sitemap.response.status}`);
    expect(sitemap.body.includes('/program/'), 'sitemap tanpa entri program');
    expect(sitemap.body.includes('/commissariat/'), 'sitemap tanpa entri komisariat');
    expect(sitemap.body.includes('/news/'), 'sitemap tanpa entri berita');
    const locs = (sitemap.body.match(/<loc>/g) ?? []).length;
    expect(locs > 139, `hanya ${locs} entri sitemap`);
    return `${locs} entri`;
  });

  const prokerPhoto = firstProgram.gallery?.[0];
  if (typeof prokerPhoto === 'string' && prokerPhoto.startsWith('/uploads')) {
    const photo = await request(webOrigin, prokerPhoto);
    await check('web.media.proker-photo', async () => {
      expect(photo.response.status === 200, `status ${photo.response.status}`);
      expect(photo.contentType.includes('image/'), `content-type ${photo.contentType}`);
      return `200 ${prokerPhoto} (${photo.contentType})`;
    });
  }

  /*
   * Detail hilang: Next memakai semantik streaming, sehingga respons dapat
   * berstatus HTTP 200 walau isinya not-found. Acceptance yang benar (lihat
   * docs/optimization/03-audit-pra-deployment.md §12-13) adalah memeriksa
   * noindex + konten not-found, bukan status transport.
   */
  const notFoundPage = await request(webOrigin, '/program/00000000-0000-4000-8000-000000000000');
  await check('web.program.detail.unknown->noindex+not-found', async () => {
    expect(notFoundPage.body.includes('name="robots" content="noindex'), 'halaman id tak dikenal tidak ditandai noindex');
    expect(/tidak ditemukan/i.test(notFoundPage.body), 'teks not-found tidak ada');
    expect(notFoundPage.response.status === 200 || notFoundPage.response.status === 404, `status tak terduga ${notFoundPage.response.status}`);
    expect(notFoundPage.body.length < programPage.body.length, 'halaman id tak dikenal lebih besar dari halaman valid');
    return `HTTP ${notFoundPage.response.status} tetapi noindex + not-found (streaming), ${notFoundPage.body.length} byte`;
  });

  const robots = await request(webOrigin, '/robots.txt');
  await check('web.robots', async () => {
    expect(robots.response.status === 200, `status ${robots.response.status}`);
    expect(/Disallow:\s*\/admin/.test(robots.body), 'robots.txt tidak memblokir /admin');
    return `200, memblokir /admin (${(robots.body.match(/Disallow:.*/g) ?? []).join(' ')})`;
  });

  /*
   * Kebijakan cache media ditegakkan di Caddy (lapisan depan), bukan di Next.
   * Yang bisa dan perlu dibuktikan di Fase 0 adalah: berkas yang benar-benar
   * dipancarkan aplikasi memakai nama content-addressed sehingga aturan
   * `immutable` di Caddy benar-benar mengenai sasaran, dan berkas bernama stabil
   * tetap masuk aturan revalidate.
   */
  const caddyfile = await readFile(path.join(root, 'Caddyfile'), 'utf8');
  const immutableRule = '@proker_hashed path_regexp ^/uploads/proker/.*/[0-9a-f]{64}\\.webp$';
  const revalidateRule = 'header_down Cache-Control "public, max-age=0, must-revalidate"';
  await check('policy.media.caddy-rules-present', async () => {
    expect(caddyfile.includes(immutableRule), 'matcher immutable tidak ada di Caddyfile');
    expect(caddyfile.includes('header_down Cache-Control "public, max-age=31536000, immutable"'), 'header immutable tidak ada');
    expect(caddyfile.includes(revalidateRule), 'header revalidate tidak ada');
    return 'matcher + header immutable & revalidate terpasang di Caddyfile';
  });

  const immutableRegex = /^\/uploads\/proker\/.*\/[0-9a-f]{64}\.webp$/;
  const emittedGallery = Array.isArray(programs.json)
    ? programs.json.flatMap((item) => (Array.isArray(item.gallery) ? item.gallery : []))
    : [];
  const hashedGallery = emittedGallery.filter((value) => immutableRegex.test(String(value)));
  const stableGallery = emittedGallery.filter((value) => !immutableRegex.test(String(value)));
  const notes = [];
  await check('policy.media.gallery-naming', async () => {
    expect(emittedGallery.length > 0, 'tidak ada path galeri yang dipancarkan API');
    expect(hashedGallery.length > 0, 'tidak ada path galeri content-addressed, aturan immutable tidak pernah berlaku');
    return `${hashedGallery.length}/${emittedGallery.length} content-addressed -> immutable; ${stableGallery.length} bernama stabil -> max-age=0, must-revalidate`;
  });

  if (stableGallery.length > 0) {
    const affected = (programs.json ?? []).filter((item) =>
      (Array.isArray(item.gallery) ? item.gallery : []).some((value) => !immutableRegex.test(String(value)))).length;
    notes.push({
      area: 'cache media proker',
      severity: 'info',
      finding: `${stableGallery.length} dari ${emittedGallery.length} foto publik memakai nama stabil (fotoN.webp) pada ${affected} program, sehingga hanya mendapat "max-age=0, must-revalidate"; sisanya ${hashedGallery.length} content-addressed mendapat "immutable" 1 tahun.`,
      impact: 'Tidak salah secara kebijakan (Caddy memang membedakan keduanya), tetapi setiap tampilan halaman program harus merevalidasi foto tersebut lewat tunnel, menambah round-trip per gambar pada kunjungan berulang.',
      recommendation: 'Pasca-launch: ganti nama berkas tersebut menjadi content-addressed (sha256 konten) dan perbarui ProgramKerjaPhoto.filePath lewat migration yang direview + backup. Jangan melonggarkan matcher Caddy untuk fotoN.webp, karena berkas itu bisa ditimpa saat impor ulang sehingga cache immutable berisiko menyajikan gambar basi.',
    });
  }

  const stableSample = '/uploads/proker/its/940017d4-c6f2-48c2-95df-2228aa97a1c1/foto1.webp';
  await check('policy.media.stable-name-not-immutable', async () => {
    expect(!immutableRegex.test(stableSample), 'berkas bernama stabil justru cocok dengan matcher immutable');
    return `${stableSample} -> max-age=0, must-revalidate`;
  });

  const report = {
    generatedAt: new Date().toISOString(),
    mode: 'read-only (GET only, tanpa kredensial)',
    apiOrigin,
    webOrigin,
    totals: { checks: results.length, passed: results.length - failures.length, failed: failures.length },
    failures,
    notes,
    results,
  };

  const outDir = path.join(root, 'artifacts', 'phase0');
  await mkdir(outDir, { recursive: true });
  const outFile = path.join(outDir, 'phase0-runtime-smoke.json');
  await writeFile(outFile, `${JSON.stringify(report, null, 2)}\n`, 'utf8');

  console.log(JSON.stringify({
    report: path.relative(root, outFile),
    apiOrigin,
    webOrigin,
    checks: report.totals.checks,
    passed: report.totals.passed,
    failed: report.totals.failed,
    failures,
    notes,
    summary: results.map((item) => `${item.ok ? 'PASS' : 'FAIL'} ${item.name} -> ${item.detail}`),
  }, null, 2));

  if (failures.length > 0) process.exitCode = 1;
};

main().catch((error) => {
  console.error('Smoke runner crashed:', error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
