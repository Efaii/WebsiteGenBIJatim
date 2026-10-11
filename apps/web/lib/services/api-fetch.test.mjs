import assert from "node:assert/strict";
import test from "node:test";
import { apiFetch, API_FETCH_TIMEOUT_MS } from "./api-fetch.mjs";

test("adds a bounded timeout without dropping Next fetch-cache options", async () => {
  const originalFetch = globalThis.fetch;
  let capturedInit;
  globalThis.fetch = async (_input, init) => {
    capturedInit = init;
    return new Response("ok");
  };

  try {
    const response = await apiFetch("https://api.example.test/resource", {
      next: { revalidate: 60 },
    });
    assert.equal(await response.text(), "ok");
    assert.equal(API_FETCH_TIMEOUT_MS, 10_000);
    assert.ok(capturedInit.signal instanceof AbortSignal);
    assert.equal(capturedInit.signal.aborted, false);
    assert.deepEqual(capturedInit.next, { revalidate: 60 });
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("preserves a caller-provided abort signal", async () => {
  const originalFetch = globalThis.fetch;
  const controller = new AbortController();
  let capturedSignal;
  globalThis.fetch = async (_input, init) => {
    capturedSignal = init.signal;
    return new Response("ok");
  };

  try {
    await apiFetch("https://api.example.test/resource", { signal: controller.signal });
    assert.equal(capturedSignal, controller.signal);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
