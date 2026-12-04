#!/usr/bin/env node
/**
 * cf-audit.mjs — characterise Cloudflare edge-cache behaviour per asset class.
 *
 * Task-3 deliverable (scripts/bandwidth-test/edge). No npm packages: Node >= 20
 * global fetch only.
 *
 * What it does
 *   1. Fetches the homepage and extracts one representative URL per asset class.
 *   2. Probes each class THREE times:
 *        - warm-1 / warm-2 : same URL twice, no cache buster (the steady state a
 *                            real visitor hits)
 *        - cold            : URL with a unique query-string buster, which cannot
 *                            be in the edge cache, so this is a guaranteed MISS
 *      and records cf-cache-status, Age, Cache-Control, Vary, Content-Type,
 *      byte size and the serving Cloudflare colo (from CF-RAY).
 *   3. Emits JSON (machine readable) and a readable table (human readable).
 *
 * Usage
 *   node scripts/bandwidth-test/edge/cf-audit.mjs
 *   node scripts/bandwidth-test/edge/cf-audit.mjs --origin http://127.0.0.1:18081
 *   node scripts/bandwidth-test/edge/cf-audit.mjs --json out.json --no-table
 *
 * --origin lets you run the exact same audit against the local edge-cache
 * emulator instead of the live Cloudflare edge, so BEFORE and AFTER are measured
 * by identical code. Against the emulator the equivalent of cf-cache-status is
 * the X-Edge-Cache header.
 */

import { writeFileSync } from "node:fs";

const DEFAULT_ORIGIN = "https://genbijatim.codebyreno.my.id";
const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " +
  "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

// A browser-shaped Accept for HTML.
const ACCEPT_HTML =
  "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif," +
  "image/webp,image/apng,*/*;q=0.8";

function parseArgs(argv) {
  const out = { origin: DEFAULT_ORIGIN, json: null, table: true, quiet: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--origin") out.origin = argv[++i];
    else if (a === "--json") out.json = argv[++i];
    else if (a === "--no-table") out.table = false;
    else if (a === "--quiet") out.quiet = true;
    else if (a === "-h" || a === "--help") {
      console.log(
        "usage: cf-audit.mjs [--origin URL] [--json FILE] [--no-table] [--quiet]",
      );
      process.exit(0);
    }
  }
  out.origin = out.origin.replace(/\/+$/, "");
  return out;
}

/** The cache-status header differs between Cloudflare and our emulator. */
function cacheStatus(headers) {
  return (
    headers.get("cf-cache-status") ??
    headers.get("x-edge-cache") ??
    headers.get("x-cache") ??
    null
  );
}

function colo(headers) {
  const ray = headers.get("cf-ray");
  if (!ray) return null;
  const m = /-([A-Z]{3})$/.exec(ray);
  return m ? m[1] : null;
}

/** Decoded byte length. Note: fetch decompresses, so this is NOT wire size. */
async function fetchProbe(url, { accept, acceptEncoding } = {}) {
  const headers = { "user-agent": UA };
  if (accept) headers.accept = accept;
  if (acceptEncoding) headers["accept-encoding"] = acceptEncoding;

  const started = Date.now();
  let res;
  try {
    res = await fetch(url, { headers, redirect: "manual" });
  } catch (err) {
    return { url, error: String(err && err.message ? err.message : err) };
  }
  const buf = await res.arrayBuffer();
  const h = res.headers;
  return {
    url,
    status: res.status,
    ms: Date.now() - started,
    bytes: buf.byteLength,
    cacheStatus: cacheStatus(h),
    age: h.get("age"),
    cacheControl: h.get("cache-control"),
    vary: h.get("vary"),
    contentType: h.get("content-type"),
    contentEncoding: h.get("content-encoding"),
    etag: h.get("etag"),
    lastModified: h.get("last-modified"),
    colo: colo(h),
    location: h.get("location"),
    xNextjsCache: h.get("x-nextjs-cache"),
  };
}

/**
 * Next.js embeds asset URLs in HTML attributes, so `&` arrives as `&amp;`.
 * Decoding first is required or every multi-param URL (notably /_next/image)
 * fails to match.
 */
function decodeEntities(s) {
  return s
    .replace(/&amp;/g, "&")
    .replace(/&#x2F;/gi, "/")
    .replace(/&#47;/g, "/")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

/** Pull one representative URL per class out of the rendered pages. */
async function discover(origin) {
  const pages = ["/", "/commissariat"];
  let html = "";
  for (const p of pages) {
    try {
      const res = await fetch(origin + p, {
        headers: { "user-agent": UA, accept: ACCEPT_HTML },
      });
      html += "\n" + decodeEntities(await res.text());
    } catch {
      /* a page being unavailable must not abort discovery */
    }
  }

  const uniq = (re) => [...new Set([...html.matchAll(re)].map((m) => m[0]))];

  const js = uniq(/\/_next\/static\/[^"'\\\s]+?\.js/g);
  const css = uniq(/\/_next\/static\/[^"'\\\s]+?\.css/g);
  const font = uniq(/\/_next\/static\/media\/[^"'\\\s]+?\.woff2/g);
  // The optimizer URL keeps the source extension in the *query string*.
  const img = uniq(/\/_next\/image\?url=[^"'\\\s]+?&w=\d+&q=\d+/g);
  const uploads = uniq(/\/uploads\/(?!proker\/)[^"'\\\s]+?\.webp/g);
  const proker = uniq(/\/uploads\/proker\/[^"'\\\s]+?\.webp/g);
  const favicon = uniq(/\/favicon[^"'\\\s]*/g);

  // Pick a mid-size optimizer variant: the srcset lists w=32..3840.
  const pickImg = img.find((u) => /[?&]w=640&/.test(u)) ?? img[0] ?? null;

  return {
    html: "/",
    "next-image (Accept: webp)": pickImg,
    "next-image (Accept: jpeg only)": pickImg, // same URL, JPEG-only Accept
    "next-static-js": js[0] ?? null,
    "next-static-css": css[0] ?? null,
    "next-static-font": font[0] ?? null,
    "uploads-webp": uploads[0] ?? null,
    "uploads-proker-webp": proker[0] ?? null,
    favicon: favicon[0] ?? "/favicon.ico",
  };
}

// Accept header per class. The image class is probed twice on purpose: the
// optimizer negotiates WebP vs the original from Accept, so the SAME URL
// legitimately produces two different bodies.
const CLASS_ACCEPT = {
  html: ACCEPT_HTML,
  "next-image (Accept: webp)":
    "image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8",
  "next-image (Accept: jpeg only)":
    "image/jpeg,image/png,image/*;q=0.8,*/*;q=0.5",
};

function buster(url) {
  const sep = url.includes("?") ? "&" : "?";
  return `${url}${sep}cf-audit-buster=${Date.now()}-${Math.random()
    .toString(36)
    .slice(2, 8)}`;
}

async function auditClass(origin, cls, path) {
  if (!path) return { class: cls, path: null, skipped: "not found on homepage" };
  const abs = path.startsWith("http") ? path : origin + path;
  const accept = CLASS_ACCEPT[cls];

  // warm x3: identical URL, no buster -> exercises the same edge entry.
  // Three probes, not two, because anycast does not pin us to one colo: with
  // two probes we can land on two different POPs and see MISS twice for a
  // perfectly cacheable asset. With three we almost always get a same-colo
  // pair, and `sameColoHit` below makes the residual ambiguity explicit.
  const warm1 = await fetchProbe(abs, { accept });
  const warm2 = await fetchProbe(abs, { accept });
  const warm3 = await fetchProbe(abs, { accept });
  // cold: unique query string -> cannot be in the edge cache.
  const cold = await fetchProbe(buster(abs), { accept });

  const warm = [warm1, warm2, warm3];
  const colos = [...new Set(warm.map((p) => p.colo).filter(Boolean))];
  // A cacheable asset MUST show a HIT when two warm probes share a colo.
  let sameColoHit = null;
  for (let i = 0; i < warm.length; i++) {
    for (let j = i + 1; j < warm.length; j++) {
      if (warm[i].colo && warm[i].colo === warm[j].colo) {
        const hit =
          warm[i].cacheStatus === "HIT" || warm[j].cacheStatus === "HIT";
        sameColoHit = sameColoHit === null ? hit : sameColoHit || hit;
      }
    }
  }

  return { class: cls, path, warm1, warm2, warm3, cold, colos, sameColoHit };
}

/**
 * Question (b) evidence: the SAME /_next/image URL returns different bytes and
 * different ETags depending on the Accept request header. If a cache keys only
 * on the URL, one visitor's format gets served to another.
 */
const NEGOTIATION_ACCEPTS = [
  "image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8",
  "image/avif,image/webp,*/*",
  "image/webp,*/*",
  "image/webp",
  "image/jpeg,image/png,image/*;q=0.8,*/*;q=0.5",
  "image/jpeg",
  "image/png",
  "*/*",
  "image/avif",
];

async function negotiationMatrix(origin, imagePath) {
  if (!imagePath) return null;
  const abs = imagePath.startsWith("http") ? imagePath : origin + imagePath;
  const rows = [];
  for (const accept of NEGOTIATION_ACCEPTS) {
    const p = await fetchProbe(abs, { accept });
    if (p.error) {
      rows.push({ accept, error: p.error });
      continue;
    }
    rows.push({
      accept,
      status: p.status,
      contentType: p.contentType,
      bytes: p.bytes,
      etag: p.etag,
      vary: p.vary,
      cacheStatus: p.cacheStatus,
    });
  }
  const formats = [...new Set(rows.map((r) => r.contentType).filter(Boolean))];
  const etags = [...new Set(rows.map((r) => r.etag).filter(Boolean))];
  return {
    url: abs,
    note:
      "Same URL, only the Accept request header differs. Different " +
      "contentType/etag per row proves the origin varies the response on Accept.",
    rows,
    distinctFormats: formats,
    distinctEtags: etags.length,
    ambiguous: formats.length > 1,
  };
}

function printNegotiation(neg) {
  if (!neg) return;
  console.log("");
  console.log("=".repeat(118));
  console.log("ACCEPT-NEGOTIATION MATRIX — question (b) evidence");
  console.log("=".repeat(118));
  console.log(`URL: ${neg.url}`);
  console.log("");
  console.log(
    [
      "Accept".padEnd(52),
      "Content-Type".padEnd(14),
      "bytes".padEnd(8),
      "etag".padEnd(16),
      "cache",
    ].join(" "),
  );
  console.log("-".repeat(118));
  for (const r of neg.rows) {
    if (r.error) {
      console.log(`${r.accept.padEnd(52)} ERROR ${r.error}`);
      continue;
    }
    console.log(
      [
        r.accept.padEnd(52),
        fmt(r.contentType).padEnd(14),
        fmt(r.bytes).padEnd(8),
        short(r.etag, 15).padEnd(16),
        fmt(r.cacheStatus),
      ].join(" "),
    );
  }
  console.log("");
  console.log(`distinct formats returned for ONE URL : ${neg.distinctFormats.join(", ")}`);
  console.log(`distinct ETags for ONE URL            : ${neg.distinctEtags}`);
  if (neg.ambiguous) {
    console.log("");
    console.log("!! VERDICT: this URL is CONTENT-NEGOTIATED on Accept.");
    console.log(
      "!! Caching it under a URL-only cache key WOULD serve the wrong image\n" +
        "!! format to some visitors. See rules.md for the safe alternative.",
    );
  }
}

function fmt(v) {
  if (v === null || v === undefined) return "-";
  return String(v);
}

function short(s, n) {
  if (!s) return "-";
  return s.length > n ? s.slice(0, n - 1) + "\u2026" : s;
}

function printTable(results) {
  console.log("");
  console.log("=".repeat(118));
  console.log("CLOUDFLARE EDGE-CACHE AUDIT — per asset class");
  console.log("=".repeat(118));
  const head = [
    "class".padEnd(30),
    "warm1".padEnd(13),
    "warm2".padEnd(13),
    "warm3".padEnd(13),
    "cold".padEnd(13),
    "colo".padEnd(6),
    "bytes".padEnd(8),
    "ct",
  ];
  console.log(head.join(" "));
  console.log("-".repeat(118));
  for (const r of results) {
    if (r.skipped) {
      console.log(`${r.class.padEnd(30)} SKIPPED (${r.skipped})`);
      continue;
    }
    console.log(
      [
        r.class.padEnd(30),
        fmt(r.warm1.cacheStatus).padEnd(13),
        fmt(r.warm2.cacheStatus).padEnd(13),
        fmt(r.warm3.cacheStatus).padEnd(13),
        fmt(r.cold.cacheStatus).padEnd(13),
        fmt(r.warm3.colo).padEnd(6),
        fmt(r.warm3.bytes).padEnd(8),
        short(r.warm3.contentType, 28),
      ].join(" "),
    );
  }

  console.log("");
  console.log("-".repeat(118));
  console.log("HEADER DETAIL (warm2 unless noted)");
  console.log("-".repeat(118));
  for (const r of results) {
    if (r.skipped) continue;
    console.log(`\n### ${r.class}  ->  ${r.path}`);
    for (const [tag, p] of [
      ["warm1", r.warm1],
      ["warm2", r.warm2],
      ["warm3", r.warm3],
      ["cold ", r.cold],
    ]) {
      if (p.error) {
        console.log(`  ${tag}  ERROR ${p.error}`);
        continue;
      }
      console.log(
        `  ${tag}  ${p.status} ${fmt(p.cacheStatus)} colo=${fmt(p.colo)} ` +
          `age=${fmt(p.age)} bytes=${p.bytes}`,
      );
      console.log(`         cache-control: ${fmt(p.cacheControl)}`);
      console.log(`         vary         : ${fmt(p.vary)}`);
      console.log(
        `         content-type : ${fmt(p.contentType)}` +
          (p.contentEncoding ? ` (${p.contentEncoding})` : "") +
          (p.etag ? `  etag=${short(p.etag, 24)}` : ""),
      );
    }
  }
}

function printVerdict(results) {
  console.log("");
  console.log("=".repeat(118));
  console.log("VERDICT — which classes are cached at the edge today");
  console.log("=".repeat(118));
  console.log(
    "\nEach warm probe may land on a different Cloudflare POP (anycast). The\n" +
      "decisive signal is `sameColoHit`: a HIT observed when two warm probes\n" +
      "shared a colo proves the class IS cached. A class that is DYNAMIC on\n" +
      "every probe in every colo is not cached, regardless of colo.",
  );
  const cached = [];
  const origin = [];
  for (const r of results) {
    if (r.skipped) continue;
    const st = r.warm3.cacheStatus;
    const isCached =
      r.sameColoHit === true ||
      st === "HIT" ||
      st === "REVALIDATED" ||
      st === "EXPIRED";
    (isCached ? cached : origin).push(
      `${r.class} [warm: ${[r.warm1, r.warm2, r.warm3]
        .map((p) => p.cacheStatus)
        .join("/")}] colos=${(r.colos || []).join(",")} sameColoHit=${r.sameColoHit}`,
    );
  }
  console.log("\nCACHED at the edge:");
  for (const c of cached) console.log("  + " + c);
  console.log("\nNEVER served from the edge (reaches the origin every request):");
  for (const c of origin) console.log("  - " + c);
  console.log("");
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const { origin } = args;

  if (!args.quiet) console.log(`auditing origin: ${origin}`);

  let paths;
  try {
    paths = await discover(origin);
  } catch (err) {
    console.error(`could not fetch homepage from ${origin}: ${err.message}`);
    process.exit(1);
  }

  const results = [];
  for (const [cls, path] of Object.entries(paths)) {
    results.push(await auditClass(origin, cls, path));
  }

  const negotiation = await negotiationMatrix(
    origin,
    paths["next-image (Accept: webp)"],
  );

  const report = {
    generatedAt: new Date().toISOString(),
    origin,
    userAgent: UA,
    note:
      "bytes are DECODED sizes (fetch transparently decompresses). " +
      "cacheStatus comes from cf-cache-status, or X-Edge-Cache when auditing " +
      "the local edge-cache emulator. Warm probes may land on different " +
      "Cloudflare POPs; see sameColoHit.",
    results,
    negotiation,
  };

  if (args.table) {
    printTable(results);
    printNegotiation(negotiation);
    printVerdict(results);
  }

  if (args.json) {
    writeFileSync(args.json, JSON.stringify(report, null, 2));
    if (!args.quiet) console.log(`\nwrote ${args.json}`);
  } else if (!args.table) {
    console.log(JSON.stringify(report, null, 2));
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
