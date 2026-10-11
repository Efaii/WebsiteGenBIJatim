import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

const webDirectory = fileURLToPath(new URL("..", import.meta.url));
const standaloneServer = join(
  webDirectory,
  ".next",
  "standalone",
  "apps",
  "web",
  "server.js",
);
const runtimeApiUrl = process.env.DETAIL_TEST_API_URL;
const programId = process.env.DETAIL_TEST_PROGRAM_ID;
const commissariatSlug = process.env.DETAIL_TEST_COMMISSARIAT_SLUG;
const missingConfiguration = [
  !runtimeApiUrl && "DETAIL_TEST_API_URL",
  !programId && "DETAIL_TEST_PROGRAM_ID",
  !commissariatSlug && "DETAIL_TEST_COMMISSARIAT_SLUG",
].filter(Boolean);

const getLoopbackPort = async () => {
  const probe = createServer();
  await new Promise((resolve, reject) => {
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", resolve);
  });
  const address = probe.address();
  if (!address || typeof address === "string") {
    throw new Error("Could not allocate a loopback port");
  }
  await new Promise((resolve, reject) =>
    probe.close((error) => (error ? reject(error) : resolve())),
  );
  return address.port;
};

const waitForServer = async (child, origin) => {
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline && child.exitCode === null) {
    try {
      const response = await fetch(origin);
      if (response.ok) return;
    } catch {
      // The standalone server is still starting.
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error("Standalone web server did not become ready");
};

test(
  "standalone details resolve using the runtime API after an offline build",
  {
    skip: missingConfiguration.length
      ? `Set ${missingConfiguration.join(", ")} and build with the API unavailable first`
      : false,
    timeout: 30_000,
  },
  async (t) => {
    assert.ok(existsSync(standaloneServer), "Run a production build first");

    const port = await getLoopbackPort();
    const origin = `http://127.0.0.1:${port}`;
    const child = spawn(process.execPath, [standaloneServer], {
      cwd: webDirectory,
      env: {
        ...process.env,
        NODE_ENV: "production",
        PORT: String(port),
        HOSTNAME: "127.0.0.1",
        API_URL: runtimeApiUrl,
      },
      stdio: "ignore",
    });
    t.after(async () => {
      if (child.exitCode !== null || child.signalCode !== null) return;
      await new Promise((resolve) => {
        const timeout = setTimeout(resolve, 5_000);
        child.once("exit", () => {
          clearTimeout(timeout);
          resolve();
        });
        child.kill();
      });
    });

    await waitForServer(child, origin);

    for (const path of [
      `/program/${encodeURIComponent(programId)}`,
      `/commissariat/${encodeURIComponent(commissariatSlug)}`,
    ]) {
      const response = await fetch(`${origin}${path}`);
      const body = await response.text();
      assert.equal(response.status, 200, `${path} should render`);
      assert.ok(body.includes("<main") || body.includes("<title>"), `${path} should return HTML`);
      assert.ok(
        !body.includes('name="robots" content="noindex'),
        `${path} should not be marked not-found`,
      );
    }
  },
);
