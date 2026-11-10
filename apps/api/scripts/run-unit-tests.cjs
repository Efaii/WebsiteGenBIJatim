#!/usr/bin/env node
'use strict';

const path = require('node:path');
const { spawnSync } = require('node:child_process');

// Unit tests must not silently inherit a developer's or production DB URL.
// The integration suite has a separate explicit command and configuration.
const env = {
  ...process.env,
  NODE_ENV: 'test',
  DATABASE_URL: 'mysql://test:test@127.0.0.1:3306/genbi_jatim_test',
  JWT_SECRET: 'unit-test-only-jwt-secret-not-for-deployment',
  SESSION_COOKIE_SECRET: 'unit-test-only-session-secret-not-for-deployment',
  ADMIN_PASSWORD: 'unit-test-only-password-not-for-deployment',
};
const cwd = path.resolve(__dirname, '..');
const tsRoot = path.dirname(require.resolve('typescript'));
const tsc = path.resolve(tsRoot, '..', 'bin', 'tsc');
const tests = [
  'error_middleware',
  'canonical-schemas',
  'public-periods',
  'public-structure',
  'public-awardee',
  'cms-assignment',
  'cms-scope',
  'cms-program-status',
  'legacy-adapter',
  'public-program',
  'membership-import',
  'membership-source',
  'public-membership',
  'membership-import-classification',
  'membership-import-lifecycle',
  'news-acceptance',
  'news-lifecycle',
  'news-projection',
  'news-role',
  'reconcile-proker',
  'status-transitions',
  'readiness',
  'rate-limit-ip',
  'open-period',
  'storage',
  'runtime-config',
  'rich-text',
  'membership-template',
  'profile-content',
  'profile-save',
  'profile-media',
  'profile-seed',
  'reset-dev-admin',
  'cms-program-detail',
  'membership-import-scope',
  'approval-concurrency',
  'program-approval-concurrency',
  'master-data',
  'master-division',
  'period-lifecycle',
  'period-lifecycle-mutations',
  'credential-delivery-config',
  'credential-delivery-policy',
  't03-division-master-api',
  't03-division-namekey-backfill',
  't04-account-scope-key',
  't04-credential-secrecy',
  't04-sensitive-mutation-guard',
  't04-secret-audit-source',
  't13-news-ownership',
  'membership-change-domain',
  't07-membership-change-service',
  't07-public-projection-stability',
  't09-program-write',
  't09-public-program-parity',
  't09-program-submission',
  't09-program-ownership',
  't05-account-request-domain',
  't05-account-request-service',
  't05-account-request-contract',
  't08-import-mapping',
  't08-import-service-contract',
  't10-program-media-domain',
  't10-public-media-parity',
  't10-program-media-policy',
  't11-program-artifact',
  't11-artifact-enforcement',
  't06-credential-reset-domain',
  't06-credential-reset-service',
  't06-credential-reset-contract',
  't12-program-revision-domain',
  't12-revision-enforcement',
  '07-revision-resume',
  't14-admin-correction-domain',
  't14-admin-correction-enforcement',
];

function run(command, args) {
  const result = spawnSync(command, args, { cwd, env, stdio: 'inherit', shell: false });
  if (result.error) {
    console.error(result.error.message);
    process.exit(result.error.code === 'ENOENT' ? 127 : 1);
  }
  if (result.status !== 0) process.exit(result.status ?? 1);
}

run(process.execPath, [tsc]);
for (const test of tests) {
  run(process.execPath, [path.join(cwd, 'dist', '__tests__', `${test}.test.js`)]);
}
