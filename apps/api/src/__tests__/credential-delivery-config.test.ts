import assert from 'node:assert/strict';
import test from 'node:test';
import { randomBytes } from 'node:crypto';
import {
  CREDENTIAL_DELIVERY_BOUNDS,
  CREDENTIAL_DELIVERY_DEFAULTS,
  CREDENTIAL_DELIVERY_KEY_BYTES,
  CredentialDeliveryConfigError,
  credentialDeliveryConfigApiError,
  credentialDeliveryConfigStatus,
  loadCredentialDeliveryConfig,
} from '../lib/credential-delivery-config';

/*
 * Konfigurasi kunci pengiriman kredensial harus gagal TERTUTUP: tidak ada
 * fallback plaintext dan tidak ada kunci yang diturunkan dari secret lain.
 * Pengujian ini murni environment, tanpa database.
 */

const VALID_KEY = randomBytes(CREDENTIAL_DELIVERY_KEY_BYTES).toString('base64');

const baseEnv = (): NodeJS.ProcessEnv => ({
  CREDENTIAL_DELIVERY_KEY: VALID_KEY,
  CREDENTIAL_DELIVERY_KEY_VERSION: 'v1',
  CMS_LOGIN_URL: 'https://cms.example.test/admin/login',
});

const withEnv = <T>(env: NodeJS.ProcessEnv, run: () => T): T => {
  const previous = { ...process.env };
  for (const key of Object.keys(process.env)) if (!(key in env)) delete process.env[key];
  Object.assign(process.env, env);
  try {
    return run();
  } finally {
    for (const key of Object.keys(process.env)) delete process.env[key];
    Object.assign(process.env, previous);
  }
};

test('missing or malformed delivery key fails closed with a specific issue code', () => {
  const cases: Array<[NodeJS.ProcessEnv, string]> = [
    [{ ...baseEnv(), CREDENTIAL_DELIVERY_KEY: undefined }, 'CREDENTIAL_DELIVERY_KEY_MISSING'],
    [{ ...baseEnv(), CREDENTIAL_DELIVERY_KEY: '' }, 'CREDENTIAL_DELIVERY_KEY_MISSING'],
    [{ ...baseEnv(), CREDENTIAL_DELIVERY_KEY: 'not-base64!!' }, 'CREDENTIAL_DELIVERY_KEY_MALFORMED'],
    // 16 byte: panjang salah, bukan dinormalkan atau diperpanjang.
    [{ ...baseEnv(), CREDENTIAL_DELIVERY_KEY: randomBytes(16).toString('base64') }, 'CREDENTIAL_DELIVERY_KEY_MALFORMED'],
    [{ ...baseEnv(), CREDENTIAL_DELIVERY_KEY: `${VALID_KEY} ` }, 'CREDENTIAL_DELIVERY_KEY_MALFORMED'],
    // base64url bukan base64 standar: ditolak, tidak diterjemahkan diam-diam.
    [{ ...baseEnv(), CREDENTIAL_DELIVERY_KEY: randomBytes(32).toString('base64url') }, 'CREDENTIAL_DELIVERY_KEY_MALFORMED'],
  ];
  for (const [env, issue] of cases) {
    const status = credentialDeliveryConfigStatus(env as NodeJS.ProcessEnv);
    assert.equal(status.ready, false, `expected not ready for ${issue}`);
    assert.equal(status.issue, issue);
    assert.throws(
      () => loadCredentialDeliveryConfig(env as NodeJS.ProcessEnv),
      (error: unknown) => error instanceof CredentialDeliveryConfigError && error.issue === issue,
    );
  }
});

test('a derived-from-secret key is not accepted as a substitute', () => {
  // Kunci harus acak 32 byte; secret panjang apa pun yang bukan base64 32 byte
  // tetap ditolak walau tersedia di environment.
  const env = {
    ...baseEnv(),
    CREDENTIAL_DELIVERY_KEY: undefined,
    JWT_SECRET: 'j'.repeat(64),
    SESSION_COOKIE_SECRET: 's'.repeat(64),
    ADMIN_PASSWORD: 'p'.repeat(64),
  } as NodeJS.ProcessEnv;
  assert.throws(
    () => loadCredentialDeliveryConfig(env),
    (error: unknown) => error instanceof CredentialDeliveryConfigError && error.issue === 'CREDENTIAL_DELIVERY_KEY_MISSING',
  );
});

test('key version and login URL are validated strictly', () => {
  const missingVersion = { ...baseEnv(), CREDENTIAL_DELIVERY_KEY_VERSION: ' ' } as NodeJS.ProcessEnv;
  assert.equal(credentialDeliveryConfigStatus(missingVersion).issue, 'CREDENTIAL_DELIVERY_KEY_VERSION_MISSING');

  const badVersion = { ...baseEnv(), CREDENTIAL_DELIVERY_KEY_VERSION: 'v 1' } as NodeJS.ProcessEnv;
  assert.equal(credentialDeliveryConfigStatus(badVersion).issue, 'CREDENTIAL_DELIVERY_KEY_VERSION_MALFORMED');

  const relativeUrl = { ...baseEnv(), CMS_LOGIN_URL: '/admin/login' } as NodeJS.ProcessEnv;
  assert.equal(credentialDeliveryConfigStatus(relativeUrl).issue, 'CMS_LOGIN_URL_MALFORMED');

  const credentialsInUrl = { ...baseEnv(), CMS_LOGIN_URL: 'https://user:pass@cms.example.test/admin/login' } as NodeJS.ProcessEnv;
  assert.equal(credentialDeliveryConfigStatus(credentialsInUrl).issue, 'CMS_LOGIN_URL_MALFORMED');

  const queryInUrl = { ...baseEnv(), CMS_LOGIN_URL: 'https://cms.example.test/admin/login?token=x' } as NodeJS.ProcessEnv;
  assert.equal(credentialDeliveryConfigStatus(queryInUrl).issue, 'CMS_LOGIN_URL_MALFORMED');

  const missingUrl = { ...baseEnv(), CMS_LOGIN_URL: undefined } as NodeJS.ProcessEnv;
  assert.equal(credentialDeliveryConfigStatus(missingUrl).issue, 'CMS_LOGIN_URL_MISSING');
});

test('plain http login URL is rejected in staging and production only', () => {
  const env = { ...baseEnv(), CMS_LOGIN_URL: 'http://cms.example.test/admin/login' } as NodeJS.ProcessEnv;
  withEnv({ NODE_ENV: 'production' }, () => {
    assert.equal(credentialDeliveryConfigStatus(env).issue, 'CMS_LOGIN_URL_MALFORMED');
  });
  withEnv({ NODE_ENV: 'development' }, () => {
    assert.equal(credentialDeliveryConfigStatus(env).ready, true);
  });
});

test('TTL defaults apply and out-of-range values are rejected', () => {
  const config = loadCredentialDeliveryConfig(baseEnv());
  assert.equal(config.availabilityTtlSeconds, CREDENTIAL_DELIVERY_DEFAULTS.availabilityTtlSeconds);
  assert.equal(config.disclosureTtlSeconds, CREDENTIAL_DELIVERY_DEFAULTS.disclosureTtlSeconds);
  assert.equal(config.availabilityTtlSeconds, 86_400);
  assert.equal(config.disclosureTtlSeconds, 300);
  // Batas keras jendela penampilan: 900 detik.
  assert.equal(CREDENTIAL_DELIVERY_BOUNDS.maxDisclosureTtlSeconds, 900);

  const tooLong = { ...baseEnv(), CREDENTIAL_DISCLOSURE_TTL_SECONDS: '901' } as NodeJS.ProcessEnv;
  assert.equal(credentialDeliveryConfigStatus(tooLong).issue, 'CREDENTIAL_DISCLOSURE_TTL_INVALID');

  const notANumber = { ...baseEnv(), CREDENTIAL_DELIVERY_TTL_SECONDS: '24h' } as NodeJS.ProcessEnv;
  assert.equal(credentialDeliveryConfigStatus(notANumber).issue, 'CREDENTIAL_DELIVERY_TTL_INVALID');

  const zero = { ...baseEnv(), CREDENTIAL_DISCLOSURE_TTL_SECONDS: '0' } as NodeJS.ProcessEnv;
  assert.equal(credentialDeliveryConfigStatus(zero).issue, 'CREDENTIAL_DISCLOSURE_TTL_INVALID');

  const custom = loadCredentialDeliveryConfig({
    ...baseEnv(),
    CREDENTIAL_DELIVERY_TTL_SECONDS: '3600',
    CREDENTIAL_DISCLOSURE_TTL_SECONDS: '120',
  } as NodeJS.ProcessEnv);
  assert.equal(custom.availabilityTtlSeconds, 3600);
  assert.equal(custom.disclosureTtlSeconds, 120);
});

test('config errors never leak the key value and map to a fail-closed 503', () => {
  const secretLookingValue = 'A'.repeat(40);
  const env = { ...baseEnv(), CREDENTIAL_DELIVERY_KEY: secretLookingValue } as NodeJS.ProcessEnv;
  const status = credentialDeliveryConfigStatus(env);
  assert.equal(status.ready, false);

  let captured: unknown = null;
  try {
    loadCredentialDeliveryConfig(env);
  } catch (error) {
    captured = error;
  }
  assert.ok(captured instanceof CredentialDeliveryConfigError);
  assert.ok(!(captured as Error).message.includes(secretLookingValue), 'message must not contain the key');

  const mapped = credentialDeliveryConfigApiError(captured);
  assert.equal(mapped.status, 503);
  assert.equal(mapped.code, 'INTERNAL_ERROR');
  assert.ok(!mapped.message.includes(secretLookingValue));
  assert.match(mapped.message, /CREDENTIAL_DELIVERY_KEY_MALFORMED/);
});
