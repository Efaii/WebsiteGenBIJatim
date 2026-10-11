import assert from 'node:assert/strict';
import { newsWriteSchema } from '@repo/types';
import { assertNewsTransition } from '../domain/news-lifecycle';
import { parseNewsPagination } from '../domain/pagination';

assert.equal(newsWriteSchema.safeParse({ title: 'A', excerpt: '', content: '', category: null, extra: true }).success, false);
assert.equal(newsWriteSchema.safeParse({ title: 'A', excerpt: 'E', content: 'C', category: 'EDUKASI' }).success, true);
assert.doesNotThrow(() => assertNewsTransition('PUBLISHED', 'DRAFT'));
assert.doesNotThrow(() => assertNewsTransition('PUBLISHED', 'ARCHIVED'));
assert.throws(() => assertNewsTransition('ARCHIVED', 'DRAFT'));

assert.deepEqual(parseNewsPagination(undefined, undefined), {
  page: 1,
  pageSize: 25,
  skip: 0,
});
assert.deepEqual(parseNewsPagination('3', '10'), {
  page: 3,
  pageSize: 10,
  skip: 20,
});
for (const invalid of ['0', '-1', '1.5', '2.5', 'Infinity', '1e2', '01', '', '9007199254740992']) {
  assert.throws(() => parseNewsPagination(invalid, undefined));
}
for (const invalid of ['0', '1.5', '101', 'Infinity']) {
  assert.throws(() => parseNewsPagination(undefined, invalid));
}
assert.throws(() => parseNewsPagination(['1'], undefined));
assert.throws(() => parseNewsPagination('360287970189641', '25'));
