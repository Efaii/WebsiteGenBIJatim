"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const strict_1 = __importDefault(require("node:assert/strict"));
const types_1 = require("@repo/types");
const news_lifecycle_1 = require("../domain/news-lifecycle");
const pagination_1 = require("../domain/pagination");
strict_1.default.equal(types_1.newsWriteSchema.safeParse({ title: 'A', excerpt: '', content: '', category: null, extra: true }).success, false);
strict_1.default.equal(types_1.newsWriteSchema.safeParse({ title: 'A', excerpt: 'E', content: 'C', category: 'EDUKASI' }).success, true);
strict_1.default.doesNotThrow(() => (0, news_lifecycle_1.assertNewsTransition)('PUBLISHED', 'DRAFT'));
strict_1.default.doesNotThrow(() => (0, news_lifecycle_1.assertNewsTransition)('PUBLISHED', 'ARCHIVED'));
strict_1.default.throws(() => (0, news_lifecycle_1.assertNewsTransition)('ARCHIVED', 'DRAFT'));
strict_1.default.deepEqual((0, pagination_1.parseNewsPagination)(undefined, undefined), {
    page: 1,
    pageSize: 25,
    skip: 0,
});
strict_1.default.deepEqual((0, pagination_1.parseNewsPagination)('3', '10'), {
    page: 3,
    pageSize: 10,
    skip: 20,
});
for (const invalid of ['0', '-1', '1.5', '2.5', 'Infinity', '1e2', '01', '', '9007199254740992']) {
    strict_1.default.throws(() => (0, pagination_1.parseNewsPagination)(invalid, undefined));
}
for (const invalid of ['0', '1.5', '101', 'Infinity']) {
    strict_1.default.throws(() => (0, pagination_1.parseNewsPagination)(undefined, invalid));
}
strict_1.default.throws(() => (0, pagination_1.parseNewsPagination)(['1'], undefined));
strict_1.default.throws(() => (0, pagination_1.parseNewsPagination)('360287970189641', '25'));
