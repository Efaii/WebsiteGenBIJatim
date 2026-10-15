"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const strict_1 = __importDefault(require("node:assert/strict"));
const node_test_1 = __importDefault(require("node:test"));
const node_crypto_1 = require("node:crypto");
const credential_delivery_config_1 = require("../lib/credential-delivery-config");
/*
 * Konfigurasi kunci pengiriman kredensial harus gagal TERTUTUP: tidak ada
 * fallback plaintext dan tidak ada kunci yang diturunkan dari secret lain.
 * Pengujian ini murni environment, tanpa database.
 */
const VALID_KEY = (0, node_crypto_1.randomBytes)(credential_delivery_config_1.CREDENTIAL_DELIVERY_KEY_BYTES).toString('base64');
const baseEnv = () => ({
    CREDENTIAL_DELIVERY_KEY: VALID_KEY,
    CREDENTIAL_DELIVERY_KEY_VERSION: 'v1',
    CMS_LOGIN_URL: 'https://cms.example.test/admin/login',
});
const withEnv = (env, run) => {
    const previous = { ...process.env };
    for (const key of Object.keys(process.env))
        if (!(key in env))
            delete process.env[key];
    Object.assign(process.env, env);
    try {
        return run();
    }
    finally {
        for (const key of Object.keys(process.env))
            delete process.env[key];
        Object.assign(process.env, previous);
    }
};
(0, node_test_1.default)('missing or malformed delivery key fails closed with a specific issue code', () => {
    const cases = [
        [{ ...baseEnv(), CREDENTIAL_DELIVERY_KEY: undefined }, 'CREDENTIAL_DELIVERY_KEY_MISSING'],
        [{ ...baseEnv(), CREDENTIAL_DELIVERY_KEY: '' }, 'CREDENTIAL_DELIVERY_KEY_MISSING'],
        [{ ...baseEnv(), CREDENTIAL_DELIVERY_KEY: 'not-base64!!' }, 'CREDENTIAL_DELIVERY_KEY_MALFORMED'],
        // 16 byte: panjang salah, bukan dinormalkan atau diperpanjang.
        [{ ...baseEnv(), CREDENTIAL_DELIVERY_KEY: (0, node_crypto_1.randomBytes)(16).toString('base64') }, 'CREDENTIAL_DELIVERY_KEY_MALFORMED'],
        [{ ...baseEnv(), CREDENTIAL_DELIVERY_KEY: `${VALID_KEY} ` }, 'CREDENTIAL_DELIVERY_KEY_MALFORMED'],
        // base64url bukan base64 standar: ditolak, tidak diterjemahkan diam-diam.
        [{ ...baseEnv(), CREDENTIAL_DELIVERY_KEY: (0, node_crypto_1.randomBytes)(32).toString('base64url') }, 'CREDENTIAL_DELIVERY_KEY_MALFORMED'],
    ];
    for (const [env, issue] of cases) {
        const status = (0, credential_delivery_config_1.credentialDeliveryConfigStatus)(env);
        strict_1.default.equal(status.ready, false, `expected not ready for ${issue}`);
        strict_1.default.equal(status.issue, issue);
        strict_1.default.throws(() => (0, credential_delivery_config_1.loadCredentialDeliveryConfig)(env), (error) => error instanceof credential_delivery_config_1.CredentialDeliveryConfigError && error.issue === issue);
    }
});
(0, node_test_1.default)('a derived-from-secret key is not accepted as a substitute', () => {
    // Kunci harus acak 32 byte; secret panjang apa pun yang bukan base64 32 byte
    // tetap ditolak walau tersedia di environment.
    const env = {
        ...baseEnv(),
        CREDENTIAL_DELIVERY_KEY: undefined,
        JWT_SECRET: 'j'.repeat(64),
        SESSION_COOKIE_SECRET: 's'.repeat(64),
        ADMIN_PASSWORD: 'p'.repeat(64),
    };
    strict_1.default.throws(() => (0, credential_delivery_config_1.loadCredentialDeliveryConfig)(env), (error) => error instanceof credential_delivery_config_1.CredentialDeliveryConfigError && error.issue === 'CREDENTIAL_DELIVERY_KEY_MISSING');
});
(0, node_test_1.default)('key version and login URL are validated strictly', () => {
    const missingVersion = { ...baseEnv(), CREDENTIAL_DELIVERY_KEY_VERSION: ' ' };
    strict_1.default.equal((0, credential_delivery_config_1.credentialDeliveryConfigStatus)(missingVersion).issue, 'CREDENTIAL_DELIVERY_KEY_VERSION_MISSING');
    const badVersion = { ...baseEnv(), CREDENTIAL_DELIVERY_KEY_VERSION: 'v 1' };
    strict_1.default.equal((0, credential_delivery_config_1.credentialDeliveryConfigStatus)(badVersion).issue, 'CREDENTIAL_DELIVERY_KEY_VERSION_MALFORMED');
    const relativeUrl = { ...baseEnv(), CMS_LOGIN_URL: '/admin/login' };
    strict_1.default.equal((0, credential_delivery_config_1.credentialDeliveryConfigStatus)(relativeUrl).issue, 'CMS_LOGIN_URL_MALFORMED');
    const credentialsInUrl = { ...baseEnv(), CMS_LOGIN_URL: 'https://user:pass@cms.example.test/admin/login' };
    strict_1.default.equal((0, credential_delivery_config_1.credentialDeliveryConfigStatus)(credentialsInUrl).issue, 'CMS_LOGIN_URL_MALFORMED');
    const queryInUrl = { ...baseEnv(), CMS_LOGIN_URL: 'https://cms.example.test/admin/login?token=x' };
    strict_1.default.equal((0, credential_delivery_config_1.credentialDeliveryConfigStatus)(queryInUrl).issue, 'CMS_LOGIN_URL_MALFORMED');
    const missingUrl = { ...baseEnv(), CMS_LOGIN_URL: undefined };
    strict_1.default.equal((0, credential_delivery_config_1.credentialDeliveryConfigStatus)(missingUrl).issue, 'CMS_LOGIN_URL_MISSING');
});
(0, node_test_1.default)('plain http login URL is rejected in staging and production only', () => {
    const env = { ...baseEnv(), CMS_LOGIN_URL: 'http://cms.example.test/admin/login' };
    withEnv({ NODE_ENV: 'production' }, () => {
        strict_1.default.equal((0, credential_delivery_config_1.credentialDeliveryConfigStatus)(env).issue, 'CMS_LOGIN_URL_MALFORMED');
    });
    withEnv({ NODE_ENV: 'development' }, () => {
        strict_1.default.equal((0, credential_delivery_config_1.credentialDeliveryConfigStatus)(env).ready, true);
    });
});
(0, node_test_1.default)('TTL defaults apply and out-of-range values are rejected', () => {
    const config = (0, credential_delivery_config_1.loadCredentialDeliveryConfig)(baseEnv());
    strict_1.default.equal(config.availabilityTtlSeconds, credential_delivery_config_1.CREDENTIAL_DELIVERY_DEFAULTS.availabilityTtlSeconds);
    strict_1.default.equal(config.disclosureTtlSeconds, credential_delivery_config_1.CREDENTIAL_DELIVERY_DEFAULTS.disclosureTtlSeconds);
    strict_1.default.equal(config.availabilityTtlSeconds, 86400);
    strict_1.default.equal(config.disclosureTtlSeconds, 300);
    // Batas keras jendela penampilan: 900 detik.
    strict_1.default.equal(credential_delivery_config_1.CREDENTIAL_DELIVERY_BOUNDS.maxDisclosureTtlSeconds, 900);
    const tooLong = { ...baseEnv(), CREDENTIAL_DISCLOSURE_TTL_SECONDS: '901' };
    strict_1.default.equal((0, credential_delivery_config_1.credentialDeliveryConfigStatus)(tooLong).issue, 'CREDENTIAL_DISCLOSURE_TTL_INVALID');
    const notANumber = { ...baseEnv(), CREDENTIAL_DELIVERY_TTL_SECONDS: '24h' };
    strict_1.default.equal((0, credential_delivery_config_1.credentialDeliveryConfigStatus)(notANumber).issue, 'CREDENTIAL_DELIVERY_TTL_INVALID');
    const zero = { ...baseEnv(), CREDENTIAL_DISCLOSURE_TTL_SECONDS: '0' };
    strict_1.default.equal((0, credential_delivery_config_1.credentialDeliveryConfigStatus)(zero).issue, 'CREDENTIAL_DISCLOSURE_TTL_INVALID');
    const custom = (0, credential_delivery_config_1.loadCredentialDeliveryConfig)({
        ...baseEnv(),
        CREDENTIAL_DELIVERY_TTL_SECONDS: '3600',
        CREDENTIAL_DISCLOSURE_TTL_SECONDS: '120',
    });
    strict_1.default.equal(custom.availabilityTtlSeconds, 3600);
    strict_1.default.equal(custom.disclosureTtlSeconds, 120);
});
(0, node_test_1.default)('config errors never leak the key value and map to a fail-closed 503', () => {
    const secretLookingValue = 'A'.repeat(40);
    const env = { ...baseEnv(), CREDENTIAL_DELIVERY_KEY: secretLookingValue };
    const status = (0, credential_delivery_config_1.credentialDeliveryConfigStatus)(env);
    strict_1.default.equal(status.ready, false);
    let captured = null;
    try {
        (0, credential_delivery_config_1.loadCredentialDeliveryConfig)(env);
    }
    catch (error) {
        captured = error;
    }
    strict_1.default.ok(captured instanceof credential_delivery_config_1.CredentialDeliveryConfigError);
    strict_1.default.ok(!captured.message.includes(secretLookingValue), 'message must not contain the key');
    const mapped = (0, credential_delivery_config_1.credentialDeliveryConfigApiError)(captured);
    strict_1.default.equal(mapped.status, 503);
    strict_1.default.equal(mapped.code, 'INTERNAL_ERROR');
    strict_1.default.ok(!mapped.message.includes(secretLookingValue));
    strict_1.default.match(mapped.message, /CREDENTIAL_DELIVERY_KEY_MALFORMED/);
});
