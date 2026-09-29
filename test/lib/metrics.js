// 金标准跑分（宽松=子集命中，严格=完全一致）：bench / run-tests 共用
const FIELDS = ['name', 'phone', 'jobType', 'expCount'];

function goldMetrics(parseResume, gold) {
  const loose = {}, strict = {}, total = {};
  for (const f of FIELDS) { loose[f] = 0; strict[f] = 0; total[f] = 0; }
  const misses = [];
  for (const g of gold) {
    const out = parseResume(g.text);
    const ex = g.expect || {};
    const got = {
      name: out.name || '',
      phone: out.phone || '',
      jobType: [].concat(out.jobType || []).map(String),
      expCount: out.experiences.length,
    };
    for (const f of FIELDS) {
      if (ex[f] === undefined) continue;
      total[f]++;
      let ok, okStrict;
      if (f === 'jobType') {
        const want = [].concat(ex.jobType).map(String);
        ok = want.every((w) => got.jobType.includes(w));
        okStrict = want.length === got.jobType.length && ok;
      } else {
        ok = got[f] === ex[f];
        okStrict = ok;
      }
      if (ok) loose[f]++;
      if (okStrict) strict[f]++;
      if (!okStrict) misses.push(`[#${g.id}] ${f}: got ${JSON.stringify(got[f])} want ${JSON.stringify(ex[f])}`);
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
