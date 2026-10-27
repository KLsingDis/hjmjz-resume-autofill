// 金标准基准跑分：可对任意版本的脚本文件跑同一套金标准，用于基线与提升对比。
// 用法：node test/bench.js                      （跑当前工作副本）
//       node test/bench.js <脚本文件路径>        （跑指定版本，如 git show HEAD 导出的旧版）
//       node test/bench.js --misses             （附严格未命中明细）
const fs = require('fs');
const path = require('path');
const { loadParser, SCRIPT } = require('./lib/parser');
const { goldMetrics, formatReport } = require('./lib/metrics');

const args = process.argv.slice(2);
const scriptArg = args.find((a) => !a.startsWith('--'));
const scriptPath = scriptArg ? path.resolve(scriptArg) : SCRIPT;
const gold = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures.json'), 'utf8')).gold || [];

const P = loadParser(scriptPath);
const m = goldMetrics(P.parseResume, gold, { certTargets: P.certTargets });
console.log(`脚本：${path.relative(path.join(__dirname, '..'), scriptPath)}`);
console.log(formatReport(m, `金标准 ${m.count} 条（分母=各字段已标注条数）`));
if (args.includes('--misses') && m.misses.length) {
  console.log('--- 严格未命中 ---');
  for (const x of m.misses) console.log('  ' + x);
}
if (m.misses.length) process.exitCode = 1;
