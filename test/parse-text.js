// 解析任意文本文件（排查用户报的解析问题用）
// 用法：node test/parse-text.js <文本文件路径>
const fs = require('fs');
const path = require('path');
const { loadParser } = require('./lib/parser');

const file = process.argv[2];
if (!file) { console.error('用法：node test/parse-text.js <文本文件路径>'); process.exit(1); }
const { parseResume, buildSelfIntro } = loadParser();
const out = parseResume(fs.readFileSync(path.resolve(file), 'utf8'));
console.log(JSON.stringify(out, null, 1));
console.log('--- buildSelfIntro ---');
console.log(buildSelfIntro(out));
