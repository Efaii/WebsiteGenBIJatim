// Low-volume GET-only smoke/timing audit. Not a load test or Web Vitals measurement.
import { writeFileSync, readdirSync, statSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { gzipSync, brotliCompressSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const api = 'http://localhost:5000';
const web = 'http://localhost:3000';
const evidence = { collectedAt: new Date().toISOString(), scope: 'Local production Next build and local API; GET only; serial smoke timings, no load test', routes: [], probes: [], assets: {} };
const headers = response => Object.fromEntries(['cache-control','content-type','content-encoding','x-nextjs-cache','vary','x-content-type-options','content-security-policy','x-frame-options'].map(k => [k,response.headers.get(k)]));
async function get(url, options) {
  const start = performance.now();
  const response = await fetch(url, { signal: AbortSignal.timeout(20000), ...options });
  const ttfb = performance.now() - start;
  const text = await response.text();
  return { response, text, ttfb, total: performance.now() - start };
}
const list = JSON.parse((await get(api + '/api/commissariats/proker')).text);
const news = JSON.parse((await get(api + '/api/v1/news')).text).data;
const endpoints = [
  [api, '/health'], [api, '/ready'], [api, '/api/commissariats'], [api, '/api/commissariats/stats'],
  [api, '/api/commissariats/proker'], [api, '/api/commissariats/proker/' + list[0].id], [api, '/api/commissariats/unair'],
  [api, '/api/v1/news'], [api, '/api/v1/news?featured=1&pageSize=3'], [api, '/api/v1/home'], [api, '/api/v1/faqs'],
  [api, '/api/v1/periods'], [api, '/api/v1/awardees'], [api, '/api/v1/commissariats/unair/structure'],
  [web, '/'], [web, '/program'], [web, '/program/' + list[0].id], [web, '/commissariat'], [web, '/commissariat/unair'],
  [web, '/profil'], [web, '/profil/2025-2026'], [web, '/awardee'], [web, '/news'], [web, '/news/' + news[0].slug],
  [web, '/contact'], [web, '/robots.txt'], [web, '/sitemap.xml'], [web, '/admin'], [web, '/admin/login'],
];
for (const [origin, route] of endpoints) {
  const samples = []; let first = null;
  const count = origin === api ? 8 : 5;
  for (let i = 0; i < count; i++) {
    const result = await get(origin + route);
    samples.push({ ttfbMs: result.ttfb, totalMs: result.total, status: result.response.status });
    if (!first) {
      let json; try { json = JSON.parse(result.text); } catch {}
      first = { status: result.response.status, headers: headers(result.response), bytes: Buffer.byteLength(result.text), gzipBytes: gzipSync(result.text).length,
        itemCount: Array.isArray(json) ? json.length : Array.isArray(json?.data) ? json.data.length : null,
        homeNewsError: route === '/' && result.text.includes('Berita belum dapat dimuat'),
        homeFaqError: route === '/' && result.text.includes('FAQ belum dapat dimuat'),
        canonical: result.text.match(/<link rel="canonical" href="([^"]+)"/)?.[1] || null,
        robotsNoindex: result.text.includes('noindex'), hasProgramCards: route === '/program' && result.text.includes('/program/' + list[0].id)
      };
    }
  }
  const sorted = samples.map(s => s.ttfbMs).sort((a,b) => a-b);
  const row = { layer: origin === api ? 'API' : 'WEB', route, first, samples, medianTtfbMs: sorted[Math.floor(sorted.length / 2)], sampleP95TtfbMs: sorted[Math.ceil(sorted.length * .95) - 1], note: 'Small serial sample, not traffic p95; includes warm cache after first request' };
  evidence.routes.push(row);
  console.log(JSON.stringify({ layer: row.layer, route, status: first.status, bytes: first.bytes, medianTtfbMs: Math.round(row.medianTtfbMs), cache: first.headers['cache-control'] }));
}
for (const route of ['/api/v1/news?page=1.5','/api/v1/news?page=Infinity','/api/v1/news?pageSize=2.5','/api/v1/news?page=999999999999999999999','/api/v1/awardees?page=1.5','/api/v1/overview']) {
  const { response, text } = await get(api + route);
  let json; try { json = JSON.parse(text); } catch {}
  evidence.probes.push({ route, status: response.status, headers: headers(response), errorCode: json?.error?.code || null });
}
const repeated = [];
for(let i=0;i<2;i++) { const {response,text} = await get(api+'/api/v1/faqs', {headers:{'x-request-id':'audit-repeated-id'}}); repeated.push({responseHeader:response.headers.get('x-request-id'),envelopeId:JSON.parse(text).meta?.requestId}); }
evidence.requestIdEcho = repeated;
if (list[0].gallery?.[0]) {
 const src = list[0].gallery[0];
 const a = await get(web + src);
 const b = await fetch(web + '/_next/image?url=' + encodeURIComponent(src) + '&w=640&q=75', { headers: {accept:'image/avif,image/webp,*/*'}, signal:AbortSignal.timeout(20000) });
 const optimized = await b.arrayBuffer();
 evidence.imageProbe = { source:src, sourceStatus:a.response.status, sourceHeaders:headers(a.response), sourceBytes:Number(a.response.headers.get('content-length')), optimizedStatus:b.status, optimizedBytes:optimized.byteLength, optimizedType:b.headers.get('content-type'), note:'Single image sample; source get text was discarded; compare multiple dimensions and CPU before tuning' };
}
const files = [];
function walk(dir) { for (const entry of readdirSync(dir,{withFileTypes:true})) { const file=path.join(dir,entry.name); if(entry.isDirectory())walk(file);else files.push({file,bytes:statSync(file).size}); } }
walk(path.join(root,'apps/web/public'));
evidence.assets.publicFileCount=files.length;
evidence.assets.publicBytes=files.reduce((sum,f)=>sum+f.bytes,0);
evidence.assets.prokerFileCount=files.filter(f=>f.file.includes(path.join('uploads','proker'))).length;
evidence.assets.prokerBytes=files.filter(f=>f.file.includes(path.join('uploads','proker'))).reduce((sum,f)=>sum+f.bytes,0);
evidence.assets.largest=files.sort((a,b)=>b.bytes-a.bytes).slice(0,15).map(f=>({path:path.relative(root,f.file).replaceAll('\\','/'),bytes:f.bytes}));
const chunks = [];
const chunkDir=path.join(root,'apps/web/.next/static/chunks');
function walkChunks(dir){for(const entry of readdirSync(dir,{withFileTypes:true})){const file=path.join(dir,entry.name);if(entry.isDirectory())walkChunks(file);else if(entry.name.endsWith('.js')){const buf=readFileSync(file);chunks.push({file:path.relative(root,file).replaceAll('\\','/'),bytes:buf.length,gzipBytes:gzipSync(buf).length,brotliBytes:brotliCompressSync(buf).length});}}}
walkChunks(chunkDir);
evidence.assets.jsChunkCount=chunks.length;
evidence.assets.jsChunkBytes=chunks.reduce((sum,f)=>sum+f.bytes,0);
evidence.assets.largestChunks=chunks.sort((a,b)=>b.bytes-a.bytes).slice(0,10);
const output=path.join(root,'docs/optimization/evidence-runtime.json');
writeFileSync(output,JSON.stringify(evidence,null,2)+'\n');
console.log('Saved GET-only evidence.');
