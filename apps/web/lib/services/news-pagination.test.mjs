import assert from "node:assert/strict";
import test from "node:test";
import { collectPaginatedItems } from "./news-pagination.mjs";

test("collects every legacy page in source order without changing the feed", async () => {
  const source = Array.from({ length: 201 }, (_, id) => ({ id: String(id) }));
  const requests = [];
  const result = await collectPaginatedItems(
    async (page, pageSize) => {
      requests.push({ page, pageSize });
      const start = (page - 1) * pageSize;
      return { items: source.slice(start, start + pageSize) };
    },
    { pageSize: 100, key: (item) => item.id },
  );

  assert.deepEqual(requests.map(({ page }) => page), [1, 2, 3]);
  assert.deepEqual(result, source);
});

test("uses API hasNextPage metadata and preserves published ordering", async () => {
  const requests = [];
  const result = await collectPaginatedItems(
    async (page, pageSize) => {
      requests.push({ page, pageSize });
      return {
        page,
        items: page === 1 ? [{ id: "newest" }, { id: "older" }] : [{ id: "oldest" }],
        hasNextPage: page === 1,
      };
    },
    { pageSize: 2, key: (item) => item.id },
  );

  assert.deepEqual(requests.map(({ page }) => page), [1, 2]);
  assert.deepEqual(result.map(({ id }) => id), ["newest", "older", "oldest"]);
});

test("deduplicates overlap from offset-page movement without re-sorting", async () => {
  const result = await collectPaginatedItems(
    async (page) =>
      page === 1
        ? { items: [{ id: "a" }, { id: "b" }], hasNextPage: true }
        : { items: [{ id: "b" }, { id: "c" }], hasNextPage: false },
    { pageSize: 2, key: (item) => item.id },
  );

  assert.deepEqual(result.map(({ id }) => id), ["a", "b", "c"]);
});

test("fails closed on malformed page metadata instead of returning a partial catalog", async () => {
  await assert.rejects(
    collectPaginatedItems(async () => ({ items: [{ id: "a" }], page: 2 }), {
      pageSize: 1,
    }),
    /Expected page 1, received page 2/,
  );
  await assert.rejects(
    collectPaginatedItems(async () => ({ items: [], hasNextPage: true }), {
      pageSize: 1,
    }),
    /empty but reports another page/,
  );
  await assert.rejects(
    collectPaginatedItems(async () => ({ items: [{ id: "a" }], hasNextPage: true }), {
      pageSize: 1,
      maxPages: 1,
    }),
    /safety limit/,
  );
});
