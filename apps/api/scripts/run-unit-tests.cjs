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
  'storage',
  'runtime-config',
  'rich-text',
  'membership-template',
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
