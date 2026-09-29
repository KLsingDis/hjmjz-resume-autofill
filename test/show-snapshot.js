// 打印某条快照的原文与解析输出（可指定脚本版本对比）
// 用法：node test/show-snapshot.js <快照id> [脚本路径]
const fs = require('fs');
const path = require('path');
const { loadParser, SCRIPT } = require('./lib/parser');

const id = Number(process.argv[2]);
const { parseResume } = loadParser(process.argv[3] ? path.resolve(process.argv[3]) : SCRIPT);
const data = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures.json'), 'utf8'));
const s = data.snapshots.find((x) => x.id === id);
if (!s) { console.log(`[#${id}] 不存在`); process.exit(1); }
console.log('原文:\n' + s.text);
console.log('\n输出: ' + JSON.stringify(parseResume(s.text), null, 1));
