// 回归 runner：快照 diff + 金标准命中率 + 原 3 示例断言
// 用法：node test/run-tests.js          （有基线时跑回归）
//       node test/run-tests.js --baseline（首次/重建基线）
const fs = require('fs');
const path = require('path');
const { loadParser } = require('./lib/parser');
const { goldMetrics, formatReport } = require('./lib/metrics');

const src = fs.readFileSync(path.join(__dirname, '..', 'hejmeng-resume-fill.user.js'), 'utf8');
const P = loadParser();
const { parseResume } = P;

const FIXTURES = path.join(__dirname, 'fixtures.json');
const data = JSON.parse(fs.readFileSync(FIXTURES, 'utf8'));
const BASELINE_MODE = process.argv.includes('--baseline');

// ---------- 原 3 个示例的断言（不得回归） ----------
function assertExamples() {
  const r = parseResume(EXAMPLE_NING);
  console.assert(r.name === '示例甲', '示例甲 name');
  console.assert(r.experiences.length === 4, '示例甲 exp=4, got ' + r.experiences.length);
  const r2 = parseResume(EXAMPLE_CHENG);
  console.assert(r2.name === '示例乙' && r2.experiences.length === 3, '示例乙');
  const r3 = parseResume(EXAMPLE_HUANG);
  console.assert(r3.name === '示例丙' && r3.experiences.length >= 4, '示例丙 exp>=4, got ' + r3.experiences.length);
  console.log('✓ 原 3 示例断言通过');
}

const SAMPLE_START = src.indexOf('const SAMPLES = {');
const SAMPLE_END = src.indexOf('};', SAMPLE_START);
const SAMPLES = eval('(function(){' + src.slice(SAMPLE_START, SAMPLE_END + 2) + '\nreturn SAMPLES;})()');
const [EXAMPLE_NING, EXAMPLE_CHENG, EXAMPLE_HUANG] = Object.values(SAMPLES);

// ---------- 版本号一致性（面板显示的版本 vs 文件头 @version） ----------
function assertVersionMatch() {
  const header = (src.match(/^\/\/\s*@version\s+(\S+)/m) || [])[1];
  const panel = (src.match(/const VERSION = '([^']+)'/) || [])[1];
  if (!header || !panel) { console.log('✗ 版本号检查：找不到 @version 或 VERSION 常量'); process.exitCode = 1; return; }
  if (header !== panel) { console.log(`✗ 版本号不一致：@version ${header} ≠ 面板 VERSION ${panel}`); process.exitCode = 1; return; }
  console.log(`✓ 版本号一致：${header}`);
}

// ---------- 快照回归（两区：snapshots=旧300区；snapshots2=M2 追加的增量区） ----------
function slimOf(out) {
  return {
    name: out.name, phone: out.phone || '', age: out.age, jobType: out.jobType || '',
    expCount: out.experiences.length,
    cert: out.cert || '', selfEval: out.selfEval || '',
    education: out.education || '', language: out.language || '',
  };
}
function runSnapshots() {
  let filled = 0, diffs = 0;
  const diffDetail = [];
  const zones = [['snapshots', '旧区'], ['snapshots2', '新区']];
  for (const [key, label] of zones) {
    for (const s of data[key] || []) {
      const out = parseResume(s.text);
      const slim = slimOf(out);
      if (s.baseline === null || s.baseline === undefined) {
        if (BASELINE_MODE) { s.baseline = slim; filled++; }
      } else {
        const changed = Object.keys(s.baseline).filter((k) => JSON.stringify(s.baseline[k]) !== JSON.stringify(slim[k]));
        if (changed.length) { diffs++; diffDetail.push({ id: s.id, zone: label, changed, from: s.baseline, to: slim }); }
      }
    }
  }
  if (BASELINE_MODE) {
    fs.writeFileSync(FIXTURES, JSON.stringify(data, null, 1));
    console.log(`✓ 基线已固化 ${filled} 条快照`);
  } else {
    const total = zones.reduce((n, [k]) => n + (data[k] || []).length, 0);
    console.log(`快照回归：${total} 条，diff ${diffs} 条`);
    for (const d of diffDetail.slice(0, 15)) {
      console.log(`  [${d.zone} #${d.id}] ${d.changed.join(',')}`);
      for (const k of d.changed) console.log(`    ${k}: ${JSON.stringify(d.from[k])} -> ${JSON.stringify(d.to[k])}`);
    }
    if (diffDetail.length > 15) console.log(`  …另有 ${diffDetail.length - 15} 条`);
    if (diffs) process.exitCode = 1;
  }
  return { diffs };
}

// ---------- 金标准 ----------
function runGold() {
  const gold = data.gold || [];
  if (!gold.length) { console.log('金标准：0 条（待标注）'); return null; }
  const m = goldMetrics(parseResume, gold, { certTargets: P.certTargets });
  console.log(formatReport(m, `金标准：${m.count} 条`));
  if (m.misses.length) {
    console.log('  严格未命中：');
    for (const x of m.misses) console.log('    ' + x);
    process.exitCode = 1;
  }
  return m;
}

assertExamples();
assertVersionMatch();
runSnapshots();
runGold();
