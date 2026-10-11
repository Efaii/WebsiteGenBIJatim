/**
 * Fetches an ordered, offset-paginated collection without silently stopping at
 * the first page. Page order is preserved. When a stable key is supplied,
 * duplicates caused by records moving between offset requests are collapsed
 * at their first-seen position.
 *
 * @template T
 * @param {(page: number, pageSize: number) => Promise<{items: T[], page?: number, hasNextPage?: boolean}>} fetchPage
 * @param {{pageSize: number, maxPages?: number, key?: (item: T) => string}} options
 * @returns {Promise<T[]>}
 */
export async function collectPaginatedItems(
  fetchPage,
  { pageSize, maxPages = 1000, key },
) {
  if (!Number.isInteger(pageSize) || pageSize < 1) {
    throw new RangeError("pageSize must be a positive integer");
  }
  if (!Number.isInteger(maxPages) || maxPages < 1) {
    throw new RangeError("maxPages must be a positive integer");
  }

  const collected = [];
  const seenKeys = key ? new Set() : null;

  for (let page = 1; page <= maxPages; page += 1) {
    const result = await fetchPage(page, pageSize);
    if (!result || !Array.isArray(result.items)) {
      throw new TypeError(`Page ${page} did not return an items array`);
    }
    if (result.page !== undefined && result.page !== page) {
      throw new Error(`Expected page ${page}, received page ${result.page}`);
    }
    if (result.items.length > pageSize) {
      throw new Error(`Page ${page} returned more than ${pageSize} items`);
    }
    if (
      result.hasNextPage !== undefined &&
      typeof result.hasNextPage !== "boolean"
    ) {
      throw new TypeError(`Page ${page} returned invalid hasNextPage metadata`);
    }

    for (const item of result.items) {
      if (!key) {
        collected.push(item);
        continue;
      }
      const itemKey = key(item);
      if (typeof itemKey !== "string" || itemKey.length === 0) {
        throw new TypeError(`Page ${page} returned an item with an invalid key`);
      }
      if (seenKeys.has(itemKey)) continue;
      seenKeys.add(itemKey);
      collected.push(item);
    }

    const hasNextPage =
      result.hasNextPage ?? result.items.length === pageSize;
    if (!hasNextPage) return collected;
    if (result.items.length === 0) {
      throw new Error(`Page ${page} is empty but reports another page`);
    }
    if (page === maxPages) {
      throw new RangeError(
        `Pagination exceeded the configured ${maxPages}-page safety limit`,
      );
    }
  }

  return collected;
}
