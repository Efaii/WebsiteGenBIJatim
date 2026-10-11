'use strict';
// Pure-function probe; no browser code execution or DB/filesystem mutation.
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const root = path.resolve(__dirname, '../..');
const source = fs.readFileSync(path.join(root, 'apps/web/lib/rich-text.ts'), 'utf8');
const js = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
const moduleResult = { exports: {} };
new Function('exports', 'module', 'require', js)(moduleResult.exports, moduleResult, require);
const payload = '<p><a href="javascript:void(0)">test</a></p>';
const guard = moduleResult.exports.isSafeRichHtml(payload);
const sanitized = require(path.join(root, 'apps/api/dist/lib/rich-text')).sanitizeRichText(payload);
console.log(JSON.stringify({ guardAllowsJavascriptLink: guard, serverSanitizerRemovesJavascriptScheme: !sanitized.includes('javascript:'), note: 'Legacy/importer path condition, not proof of stored malicious data' }, null, 2));
