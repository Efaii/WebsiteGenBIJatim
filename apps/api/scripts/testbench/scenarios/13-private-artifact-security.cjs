'use strict';

const crypto = require('node:crypto');
const { FIXTURE_PASSWORD } = require('../clone.cjs');

// Runtime HTTP checks, not source-pattern assertions. Fixture-only documents
// are uploaded through the production endpoint and stored in per-run storage.
module.exports = {
  name: '13-private-artifact-session-and-cache-security',
  async run({ client, prisma, record, assert, log }) {
    const login = await client.post('/api/v1/auth/login', {
      body: { username: 'tb-admin', password: FIXTURE_PASSWORD },
    });
    assert(login.status === 200, 'fixture admin must authenticate');
    const division = await prisma.division.findFirst({
      where: { commissariat: { slug: 'tb-alfa' }, period: { lifecycleStatus: 'OPEN' } },
      orderBy: { name: 'asc' },
    });
    assert(division, 'open testbench division required');
    const create = await client.post('/api/v1/programs', {
      body: {
        commissariatId: division.commissariatId, periodId: division.periodId,
        divisionId: division.id, title: `TB Private Security ${crypto.randomUUID()}`,
      },
    });
    assert([200, 201].includes(create.status), `create fixture program: ${JSON.stringify(create.body)}`);
    const programId = create.body.data?.id ?? create.body.data?.program?.id;
    assert(programId, 'created fixture must have an id');
    const originalCookie = [...client.cookies].map(([name, value]) => `${name}=${value}`).join('; ');
    assert(originalCookie, 'authenticated client must have a session cookie');

    const pdf = Buffer.from('%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n');
    const expectedHash = crypto.createHash('sha256').update(pdf).digest('hex');
    const targets = [];
    for (const kind of ['proposal', 'lpj']) {
      if (kind === 'lpj') {
        // Security fixture setup only: LPJ is valid after approval. This is NOT
        // evidence of the approval workflow (covered by UI E2E elsewhere).
        await prisma.programKerja.update({ where: { id: programId }, data: { publicationStatus: 'APPROVED' } });
        record('fixture approved for LPJ eligibility (not workflow evidence)', { programId });
      }
      const form = new FormData();
      form.append('kind', kind);
      form.append('file', new Blob([pdf], { type: 'application/pdf' }), `tb-${kind}.pdf`);
      const uploaded = await client.post(`/api/v1/programs/${programId}/artifacts`, { body: form });
      assert([200, 201].includes(uploaded.status), `${kind} upload: ${JSON.stringify(uploaded.body)}`);
      const asset = await prisma.programArtifact.findFirst({
        where: { programKerjaId: programId, kind }, orderBy: { createdAt: 'desc' },
      });
      assert(asset, `${kind} artifact must persist`);
      targets.push({ kind, id: asset.id, storageKey: asset.storageKey });
    }

    async function request(route, cookie, label) {
      const response = await fetch(`${client.baseUrl}${route}`, {
        headers: cookie ? { cookie } : {}, redirect: 'manual',
      });
      const body = Buffer.from(await response.arrayBuffer());
      const evidence = {
        label, status: response.status,
        cacheControl: response.headers.get('cache-control'),
        contentType: response.headers.get('content-type'),
        bytes: body.length, sha256: crypto.createHash('sha256').update(body).digest('hex'),
      };
      record(label, evidence);
      // Do not persist cookies or credential-bearing response contents.
      return evidence;
    }
    function noStore(result) {
      assert(/private/i.test(result.cacheControl ?? '') && /no-store/i.test(result.cacheControl ?? ''),
        `${result.label} must be private, no-store: ${result.cacheControl}`);
    }

    for (const target of targets) {
      const route = `/api/v1/programs/${programId}/artifacts/${target.id}`;
      const anonymous = await request(route, null, `${target.kind}: anonymous denied`);
      assert(anonymous.status === 401, 'anonymous artifact access must be 401');
      noStore(anonymous);
      const admin = await request(route, originalCookie, `${target.kind}: admin exact bytes`);
      assert(admin.status === 200 && admin.sha256 === expectedHash, 'authorized download must return exact uploaded PDF bytes');
      noStore(admin);
      const mismatched = await request(`/api/v1/programs/${crypto.randomUUID()}/artifacts/${target.id}`,
        originalCookie, `${target.kind}: mismatched program denied`);
      assert(mismatched.status === 404, 'artifact id cannot be used under another program');
      noStore(mismatched);
      const guessedStatic = await request(`/${target.storageKey}`, null, `${target.kind}: private storage not static`);
      assert(guessedStatic.status !== 200 && guessedStatic.sha256 !== expectedHash,
        'private storage key must not resolve to a public file');
    }

    const logout = await client.post('/api/v1/auth/logout');
    assert(logout.status === 200, `logout must succeed: ${logout.status}`);
    for (const target of targets) {
      const revoked = await request(`/api/v1/programs/${programId}/artifacts/${target.id}`,
        originalCookie, `${target.kind}: logged-out cookie denied`);
      assert(revoked.status === 401, 'reusing logged-out session must not download a document');
      noStore(revoked);
    }
    log('Proposal/LPJ: exact authorized bytes; anonymous, wrong-program and revoked sessions denied; no-store verified');
  },
};
