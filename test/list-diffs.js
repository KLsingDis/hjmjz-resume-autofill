// M3 diff 全量清单（run-tests 只显示前 15 条，这里输出全部供逐条签字）
const fs = require('fs');
const path = require('path');
const { loadParser } = require('./lib/parser');
const P = loadParser();
const data = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures.json'), 'utf8'));
const slim = (out) => ({
  name: out.name, phone: out.phone || '', age: out.age, jobType: out.jobType || '',
  expCount: out.experiences.length, cert: out.cert || '', selfEval: out.selfEval || '',
  education: out.education || '', language: out.language || '',
});
const lines = [];
let n = 0;
for (const [zone, key] of [['旧区', 'snapshots'], ['新区', 'snapshots2']]) {
  for (const s of data[key] || []) {
    const cur = slim(P.parseResume(s.text));
    const changed = Object.keys(s.baseline || {}).filter((k) => JSON.stringify(s.baseline[k]) !== JSON.stringify(cur[k]));
    if (!changed.length) continue;
    n++;
    lines.push(`[${zone} #${s.id}] ${changed.join(',')}`);
    for (const k of changed) lines.push(`    ${k}: ${JSON.stringify(s.baseline[k]).slice(0, 90)} -> ${JSON.stringify(cur[k]).slice(0, 90)}`);
  }
}
fs.writeFileSync(path.join(__dirname, 'm3-diff-review.txt'), lines.join('\n'));
console.log('diff 总条数: ' + n);
