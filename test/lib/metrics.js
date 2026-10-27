// 金标准跑分（宽松=子集命中，严格=完全一致）：bench / run-tests 共用
// FIELDS 四字段为 M0-M2 主指标；cert/selfEval 为 M2 起新增的弱字段指标（PLAN-v0.6 M2）：
//   cert     = certTargets(证书原值) 与期望集合相等（helpers.certTargets 来自解析器导出）
//   selfEval = 原文率：宽松=去空白后互相包含，严格=去空白后完全相等
const FIELDS = ['name', 'phone', 'jobType', 'expCount', 'cert', 'selfEval'];

function goldMetrics(parseResume, gold, helpers = {}) {
  const loose = {}, strict = {}, total = {};
  for (const f of FIELDS) { loose[f] = 0; strict[f] = 0; total[f] = 0; }
  const misses = [];
  const squash = (s) => String(s || '').replace(/\s+/g, '');
  for (const g of gold) {
    const out = parseResume(g.text);
    const ex = g.expect || {};
    const got = {
      name: out.name || '',
      phone: out.phone || '',
      jobType: [].concat(out.jobType || []).map(String),
      expCount: out.experiences.length,
      cert: (helpers.certTargets ? helpers.certTargets(out.cert) : []).map(String).sort(),
      selfEval: out.selfEval || '',
    };
    for (const f of FIELDS) {
      if (ex[f] === undefined) continue;
      total[f]++;
      let ok, okStrict;
      if (f === 'jobType' || f === 'cert') {
        const want = [].concat(ex[f]).map(String);
        const wantArr = f === 'cert' ? want.slice().sort() : want;
        ok = want.every((w) => got[f].includes(w));
        okStrict = wantArr.length === got[f].length && ok;
      } else if (f === 'selfEval') {
        const w = squash(ex[f]), gt = squash(got[f]);
        if (!w) { ok = !gt; okStrict = ok; }  // 期望空 = 两处都没写自我评价
        else { ok = !!gt && (gt.includes(w) || w.includes(gt)); okStrict = gt === w; }
      } else {
        ok = got[f] === ex[f];
        okStrict = ok;
      }
      if (ok) loose[f]++;
      if (okStrict) strict[f]++;
      if (!okStrict) misses.push(`[#${g.id}] ${f}: got ${JSON.stringify(got[f]).slice(0, 120)} want ${JSON.stringify(ex[f]).slice(0, 120)}`);
    }
  }
  return { loose, strict, total, misses, fields: FIELDS, count: gold.length };
}

const pct = (n, t) => (t ? Math.round((n / t) * 100) : 0);

function formatReport(m, label = '') {
  const lines = [];
  if (label) lines.push(label);
  for (const f of m.fields) {
    lines.push(`  ${f.padEnd(9)} 宽松 ${m.loose[f]}/${m.total[f]} = ${pct(m.loose[f], m.total[f])}%  |  严格 ${m.strict[f]}/${m.total[f]} = ${pct(m.strict[f], m.total[f])}%`);
  }
  const sum = (o) => m.fields.reduce((s, f) => s + o[f], 0);
  lines.push(`  合计 严格 ${sum(m.strict)}/${sum(m.total)}（宽松 ${sum(m.loose)}/${sum(m.total)}）`);
  return lines.join('\n');
}

module.exports = { goldMetrics, formatReport, pct, FIELDS };
