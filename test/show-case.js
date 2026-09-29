// 打印指定金标准用例的原文、期望与当前输出
// 用法：node test/show-case.js 2 24 48 50
const fs = require('fs');
const path = require('path');
const { loadParser } = require('./lib/parser');

const { parseResume } = loadParser();
const data = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures.json'), 'utf8'));
for (const id of process.argv.slice(2).map(Number)) {
  const g = data.gold.find((x) => x.id === id);
  if (!g) { console.log(`[#${id}] 不存在`); continue; }
  const out = parseResume(g.text);
  console.log(`===== [#${id}] ${g.source} =====`);
  console.log('原文: ' + JSON.stringify(g.text));
  console.log('期望: ' + JSON.stringify(g.expect));
  console.log('实际: ' + JSON.stringify({ name: out.name, phone: out.phone, jobType: out.jobType, age: out.age, expCount: out.experiences.length }));
  console.log('经历: ' + JSON.stringify(out.experiences, null, 1));
}
