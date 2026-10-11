/** @type {number} Maximum time for one browser/server request to the API. */
export const API_FETCH_TIMEOUT_MS = 10_000;

/**
 * Fetch an API resource with a deadline while preserving public Next.js cache
 * options. A caller-supplied signal remains authoritative.
 *
 * @param {RequestInfo | URL} input
 * @param {RequestInit} [init]
 * @returns {Promise<Response>}
 */
export const apiFetch = (input, init = {}) =>
  fetch(input, {
    ...init,
    signal: init.signal ?? AbortSignal.timeout(API_FETCH_TIMEOUT_MS),
  });
