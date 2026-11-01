const { spawnSync } = require('node:child_process');
const { assertTestbenchDatabase } = require('./testbench/guard.cjs');

// Guard testbench (T01/#131): host lokal + nama klon + flag eksplisit.
// Flag sengaja diberikan lewat argumen perintah (`--allow-testbench`), bukan
// diwarisi diam-diam dari `.env`, supaya target tidak bisa "kebetulan" benar.
const allowFlag = process.argv.includes('--allow-testbench') ? '1' : process.env.TESTBENCH_ALLOW;
try {
  assertTestbenchDatabase(process.env.DATABASE_URL, { allowFlag });
} catch (error) {
  console.error(`[integration] DITOLAK: ${error.message}`);
  process.exit(1);
}

const files = [
  'dist/__tests__/integration-guard.test.js',
  'dist/__tests__/schema-constraints.integration.test.js',
  // Tiga suite integration yang sebelumnya tidak pernah dijalankan runner.
  'dist/__tests__/t04-credentials.integration.test.js',
  'dist/__tests__/t05-account-request.integration.test.js',
  'dist/__tests__/t06-credential-reset.integration.test.js',
];

for (const file of files) {
  const result = spawnSync(process.execPath, [file], { stdio: 'inherit', env: { ...process.env, NODE_ENV: 'test', RUN_INTEGRATION_TESTS: '1' } });
  if (result.status !== 0) process.exit(result.status ?? 1);
}
