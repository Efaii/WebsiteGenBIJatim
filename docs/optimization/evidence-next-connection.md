Menu

Using App Router

Features available in /app

Latest Version

16.4.0

Using App Router

Features available in /app

Latest Version

16.4.0

This page is also available as Markdown: request this page's URL with an `Accept: text/markdown` header.For an index of Next.js documentation, see [/docs/llms.txt](https://nextjs.org/docs/llms.txt).

Copy page

On this page

# connection

Last updated June 25, 2026

The `connection()` function allows you to indicate rendering should wait for an incoming user request before continuing.

It's useful when a component doesn't use [Request-time APIs](https://nextjs.org/docs/app/glossary#request-time-apis) like `cookies` or `headers`, but still needs to produce different output per request, such as `Math.random()` or `new Date()`.

app/page.tsx

TypeScript

JavaScriptTypeScript

```
import { connection } from 'next/server'

export default async function Page() {
  await connection() // prerendering stops here
  // the following code only runs at request time
  const rand = Math.random()
  return <span>{rand}</span>
}
```

## Examples [Link to this section](https://nextjs.org/docs/app/api-reference/functions/connection\#examples)

### Synchronous database drivers [Link to this section](https://nextjs.org/docs/app/api-reference/functions/connection\#synchronous-database-drivers)

Queries from synchronous database drivers like `better-sqlite3` complete during prerendering. If you are not already using Request-time APIs, call `connection()` before your query to exclude them from prerendering:

app/lib/data.ts

TypeScript

JavaScriptTypeScript

```
import { connection } from 'next/server'
import Database from 'better-sqlite3'

const db = new Database('app.db')

export async function getVisitorCount() {
  await connection()
  return db.prepare('SELECT value FROM counters WHERE name = ?').get('visitors')
}
```

Now any component that calls `getVisitorCount()` will be excluded from prerendering, along with the rest of its output.

## Reference [Link to this section](https://nextjs.org/docs/app/api-reference/functions/connection\#reference)

### Type [Link to this section](https://nextjs.org/docs/app/api-reference/functions/connection\#type)

```
function connection(): Promise<void>
```

### Parameters [Link to this section](https://nextjs.org/docs/app/api-reference/functions/connection\#parameters)

- The function does not accept any parameters.

### Returns [Link to this section](https://nextjs.org/docs/app/api-reference/functions/connection\#returns)

- The function returns a `void` Promise. It is not meant to be consumed.

## Good to know [Link to this section](https://nextjs.org/docs/app/api-reference/functions/connection\#good-to-know)

- `connection` replaces [`unstable_noStore`](https://nextjs.org/docs/app/api-reference/functions/unstable_noStore) to better align with the future of Next.js.
- The function is only necessary when dynamic rendering is required and common Request-time APIs are not used.
- With [Cache Components](https://nextjs.org/docs/app/api-reference/config/next-config-js/cacheComponents), prefer [`io()`](https://nextjs.org/docs/app/api-reference/functions/io) for excluding content from the static shell. It works the same way but can also be cached and prefetched. Reach for `connection()` only when rendering should wait for a real user request.

### Version History [Link to this section](https://nextjs.org/docs/app/api-reference/functions/connection\#version-history)

| Version | Changes |
| --- | --- |
| `v15.0.0` | `connection` stabilized. |
| `v15.0.0-RC` | `connection` introduced. |

[Edit this page on GitHub](https://github.com/vercel/next.js/edit/canary/docs/01-app/03-api-reference/04-functions/connection.mdx) Scroll to top

Was this helpful?

supported.

Send