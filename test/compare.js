// 两版脚本在 300 条快照语料上的输出差异审计（防止改正金标准时把语料改坏）
// 用法：node test/compare.js <旧脚本> [新脚本，默认工作副本] [--samples=10]
const fs = require('fs');
const path = require('path');
const { loadParser, SCRIPT } = require('./lib/parser');

const args = process.argv.slice(2);
const positional = args.filter((a) => !a.startsWith('--'));
const sampleArg = args.find((a) => a.startsWith('--samples='));
const SAMPLES = sampleArg ? Number(sampleArg.split('=')[1]) : 8;
if (!positional.length) {
  console.error('用法：node test/compare.js <旧脚本> [新脚本] [--samples=10]');
  process.exit(1);
}

const oldP = loadParser(path.resolve(positional[0])).parseResume;
const newP = loadParser(positional[1] ? path.resolve(positional[1]) : SCRIPT).parseResume;
const data = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures.json'), 'utf8'));

const changed = {};
const samples = {};
let changedRows = 0;
const allSnaps = [...(data.snapshots || []).map((s) => ({ ...s, id: '#' + s.id })),
                  ...((data.snapshots2 || []).map((s) => ({ ...s, id: '#n' + s.id })))];
for (const s of allSnaps) {
  const a = oldP(s.text), b = newP(s.text);
  let rowChanged = false;
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
    if (k === 'experiences') continue;
    const va = JSON.stringify(a[k]), vb = JSON.stringify(b[k]);
    if (va === vb) continue;
    rowChanged = true;
    changed[k] = (changed[k] || 0) + 1;
    if (!samples[k]) samples[k] = [];
    if (samples[k].length < SAMPLES) samples[k].push(`[#${s.id}] ${va} -> ${vb}\n      ${JSON.stringify(s.text).slice(0, 120)}`);
  }
  if (JSON.stringify(a.experiences) !== JSON.stringify(b.experiences)) {
    rowChanged = true;
    changed.experiences = (changed.experiences || 0) + 1;
    if (!samples.experiences) samples.experiences = [];
    if (samples.experiences.length < SAMPLES) {
      // 内容级 diff：逐条比对，只展示有变化的条目
      const n = Math.max(a.experiences.length, b.experiences.length);
      const itemDiffs = [];
      for (let i = 0; i < n; i++) {
        const xa = a.experiences[i], xb = b.experiences[i];
        if (JSON.stringify(xa) === JSON.stringify(xb)) continue;
        itemDiffs.push(`条${i + 1}: ${JSON.stringify(xa).slice(0, 80)} -> ${JSON.stringify(xb).slice(0, 80)}`);
        if (itemDiffs.length >= 2) break;
      }
      samples.experiences.push(`[#${s.id}] ${a.experiences.length}条 -> ${b.experiences.length}条\n      ${itemDiffs.join('\n      ')}\n      ${JSON.stringify(s.text).slice(0, 100)}`);
    }
  }
  if (rowChanged) changedRows++;
}

console.log(`快照 ${allSnaps.length} 条（旧区 ${(data.snapshots || []).length} / 新区 ${(data.snapshots2 || []).length}），输出有变化的 ${changedRows} 条`);
for (const [k, n] of Object.entries(changed).sort((x, y) => y[1] - x[1])) {
  console.log(`\n--- ${k}: ${n} 条 ---`);
  for (const line of samples[k] || []) console.log('  ' + line);
}
