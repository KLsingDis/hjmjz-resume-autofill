// M1 失败模式挖掘（PLAN-v0.6 M1）：对阿姨级全量（corpus-persons.jsonl）批跑 parseResume，
// 两级签名聚类（字段行序列 × 失败字段联合），产出 test/m1-failure-report.md + test/failures.jsonl。
// 用法：node test/mine-failures.js [--persons=corpus-persons.jsonl]
const fs = require('fs');
const path = require('path');
const { loadParser } = require('./lib/parser');

const args = process.argv.slice(2);
const opt = (k, d) => { const a = args.find((x) => x.startsWith('--' + k + '=')); return a ? a.split('=')[1] : d; };
const PERSONS = path.resolve(opt('persons', path.join(__dirname, '..', 'corpus-persons.jsonl')));
const OUT_MD = path.join(__dirname, 'm1-failure-report.md');
const OUT_JSONL = path.join(__dirname, 'failures.jsonl');

const { parseResume, certTokens, certTargets } = loadParser();

// FIELD_ALIASES（单一来源）从脚本里 eval 出来，未知标签判定以它为准
const src = fs.readFileSync(path.join(__dirname, '..', 'hejmeng-resume-fill.user.js'), 'utf8');
const b = src.indexOf('const FIELD_ALIASES');
const e = src.indexOf('};', b);
const FIELD_ALIASES = eval('(function(){' + src.slice(b, e + 2) + '\nreturn FIELD_ALIASES;})()');
const KNOWN_LABELS = new Set();
for (const list of Object.values(FIELD_ALIASES)) for (const k of list) KNOWN_LABELS.add(k);
['籍贯', '生肖'].forEach((k) => KNOWN_LABELS.add(k));

// ---------- 模板签名：有序字段行序列（已知标签归一，未知保留原样；无标签行记 shape） ----------
const LABEL_RE = /^([^:：\s【\[][^:：]{0,14})[:：]/;
function templateSig(text) {
  const labels = [];
  let labelLines = 0;
  for (const line of text.split('\n')) {
    const m = line.match(LABEL_RE);
    if (!m) continue;
    const raw = m[1].trim();
    if (!raw || /[。，、；！？\d]{2,}/.test(raw) && raw.length > 8) continue;
    labelLines++;
    let canon = raw;
    for (const [field, list] of Object.entries(FIELD_ALIASES)) {
      if (list.includes(raw)) { canon = field; break; }
    }
    if (!labels.includes(canon)) labels.push(canon);
  }
  if (labelLines >= 2) return labels.join('|').slice(0, 120);
  const hasPhone = /1[3-9]\d{9}/.test(text);
  if (/我是|^【姓名】|^\[笔记\]/.test(text)) return 'card-短卡';
  if (hasPhone && text.length < 80) return '无标签短卡';
  return '无标签长文';
}

const hasJobTypeLabel = (t) => /(类型|接单类型|求职意向|想找工作类型|服务类型|工作类型)[:：]/.test(t);
const certSegRe = /[,，、;；/+＋&＆\s]+|[和与及]/;
const SYNONYMS = eval('(function(){' + src.slice(src.indexOf('const CERT_SYNONYMS'), src.indexOf('];', src.indexOf('const CERT_SYNONYMS')) + 2) + '\nreturn CERT_SYNONYMS;})()');
function unmatchedCertSegs(cert) {
  if (!cert) return [];
  const out = [];
  for (let raw of cert.split(certSegRe)) {
    raw = raw.replace(/[（(].*$/, '').trim();
    if (!raw) continue;
    if (!SYNONYMS.some(([, re]) => re.test(raw))) out.push(raw);
  }
  return out;
}

// ---------- 批跑 ----------
const rows = fs.readFileSync(PERSONS, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
const clusters = {};   // failKey -> Map(sig -> {count, samples[]})
const counters = { total: 0, exceptions: 0, old: 0, inc: 0 };
const fill = { old: { n: 0, cert: 0, selfEval: 0, name: 0, phone: 0, jobType: 0, exp: 0 },
               inc: { n: 0, cert: 0, selfEval: 0, name: 0, phone: 0, jobType: 0, exp: 0 } };
const certMiss = {};   // 未命中写法 -> n
const unknownLabels = {}; // 未知标签 -> n
const jobFallback = { hit: 0, empty: 0 };
const docx = { card: 0, triple: 0, parsedPhone: 0 };
const failureStream = fs.createWriteStream(OUT_JSONL);

function bump(failKey, row, out) {
  const sig = templateSig(row.text);
  const key = failKey + ' @ ' + sig;
  clusters[failKey] = clusters[failKey] || new Map();
  const c = clusters[failKey].get(key) || { count: 0, samples: [] };
  c.count++;
  if (c.samples.length < 3) c.samples.push(row.text.replace(/\s+/g, ' ').slice(0, 160));
  clusters[failKey].set(key, c);
}

for (const row of rows) {
  counters.total++;
  const bucket = row.is_new ? 'inc' : 'old';
  counters[bucket]++;
  let out;
  try {
    out = parseResume(row.text);
  } catch (err) {
    counters.exceptions++;
    failureStream.write(JSON.stringify({ phone: row.phone, group: row.group, error: String(err), text: row.text.slice(0, 400) }) + '\n');
    continue;
  }
  const f = fill[bucket];
  f.n++;
  if (out.name) f.name++;
  if (out.phone) f.phone++;
  if ((out.jobType || []).length) f.jobType++;
  if (out.experiences.length) f.exp++;
  if (out.cert) f.cert++;
  if (out.selfEval) f.selfEval++;
  if (row.text.includes('.docx') || row.text.includes('.pdf')) {
    docx.card++;
    if (/(?<=[一-龥])1[3-9]\d{9}|1[3-9]\d{9}(?=[一-龥])/.test(row.text) || /[一-龥]{2,4}1[3-9]\d{9}/.test(row.text)) {
      docx.triple++;
      if (out.phone) docx.parsedPhone++;
    }
  }

  const fails = [];
  if (!out.name) fails.push('name空');
  if (!out.phone) fails.push('phone空');
  if (!(out.jobType || []).length) {
    fails.push('jobType空');
  } else if (!hasJobTypeLabel(row.text)) {
    jobFallback.hit++; // 走了 inferJobType 兜底
  }
  if (!out.experiences.length && /(19|20)\d{2}/.test(row.text) && /(工作|经验|经历|带过|做过|上户)/.test(row.text)) {
    fails.push('疑似0经历');
  }
  const targets = certTargets(out.cert);
  const tokens = certTokens(out.cert);
  if (out.cert && tokens.length && !targets.length) fails.push('证书零命中');
  if (!out.cert && /(证书|证件)[:：]/.test(row.text)) fails.push('证书未取值');
  if (!out.selfEval && /自我评价|自我介绍|个人简介|自我简介|性格特点|本人性格|性格爱好/.test(row.text)) fails.push('自我评价未取到');
  if (!(out.jobType || []).length && !hasJobTypeLabel(row.text)) jobFallback.empty++;

  for (const seg of unmatchedCertSegs(out.cert)) certMiss[seg] = (certMiss[seg] || 0) + 1;
  for (const line of row.text.split('\n')) {
    const m = line.match(LABEL_RE);
    if (!m) continue;
    const raw = m[1].trim();
    if (raw && !KNOWN_LABELS.has(raw) && !/[\d]{7,}/.test(raw)) {
      unknownLabels[raw] = (unknownLabels[raw] || 0) + 1;
    }
  }
  if (fails.length) bump(fails.join('+'), row, out);
}
failureStream.end();

// ---------- 报告 ----------
const rate = (a, b) => (b ? Math.round((a / b) * 100) : 0) + '%';
const top = (obj, n) => Object.entries(obj).sort((x, y) => y[1] - x[1]).slice(0, n);
const lines = [];
lines.push('# M1 失败模式挖掘报告（阿姨级全量 ' + counters.total + '；旧 ' + counters.old + ' / 增量 ' + counters.inc + '）', '');
lines.push('跑分对象：v0.6.6 解析器（stash WIP 后的绿基线）。分母=corpus-persons.jsonl 阿姨级（首个手机号去重，卡片已抽正文）。');
lines.push('异常 ' + counters.exceptions + ' 条 → failures.jsonl', '');
lines.push('## 字段填充率（旧 vs 增量；M4 副指标的 M3 前基线）', '');
lines.push('| 字段 | 旧 | 增量 |');
lines.push('| --- | --- | --- |');
for (const k of ['name', 'phone', 'jobType', 'exp', 'cert', 'selfEval']) {
  lines.push('| ' + k + ' | ' + rate(fill.old[k], fill.old.n) + '（' + fill.old[k] + '/' + fill.old.n + '）| ' +
    rate(fill.inc[k], fill.inc.n) + '（' + fill.inc[k] + '/' + fill.inc.n + '）|');
}
lines.push('', 'jobType 兜底（无类型字段走 inferJobType）：命中 ' + jobFallback.hit + '、连兜底都空 ' + jobFallback.empty + '', '');
lines.push('docx/文件卡片：共 ' + docx.card + '，文件名带姓名+手机号三要素 ' + docx.triple + '，其中解析出 phone ' + docx.parsedPhone + '', '');
lines.push('## 失败聚类（两级签名：字段行序列 × 失败字段联合；每簇 ≤3 样本）', '');
const sortedFailKeys = Object.keys(clusters).sort((a, b2) => {
  const sa = [...clusters[a].values()].reduce((s, c) => s + c.count, 0);
  const sb = [...clusters[b2].values()].reduce((s, c) => s + c.count, 0);
  return sb - sa;
});
for (const fk of sortedFailKeys) {
  const total = [...clusters[fk].values()].reduce((s, c) => s + c.count, 0);
  lines.push('### ' + fk + '（共 ' + total + '）', '');
  lines.push('| 模板签名 | 条数 |');
  lines.push('| --- | --- |');
  for (const [key, c] of [...clusters[fk].entries()].sort((x, y) => y[1].count - x[1].count).slice(0, 20)) {
    lines.push('| ' + key.slice(fk.length + 3).replace(/\|/g, '｜') + ' | ' + c.count + ' |');
  }
  lines.push('');
  const shown = new Set();
  for (const [key, c] of [...clusters[fk].entries()].sort((x, y) => y[1].count - x[1].count).slice(0, 3)) {
    if (shown.has(key)) continue;
    shown.add(key);
    lines.push('样本（' + key.slice(fk.length + 3).slice(0, 60) + '）：');
    for (const s of c.samples.slice(0, 2)) lines.push('  > ' + s);
  }
  lines.push('');
}
lines.push('## 证书未命中写法 top30（同义词表增量候选）', '');
for (const [seg, n] of top(certMiss, 30)) lines.push('- ' + seg + '（' + n + '）');
lines.push('', '## 未知字段标签 top30（别名表增量候选；须逐条声明消费方）', '');
for (const [lab, n] of top(unknownLabels, 30)) lines.push('- ' + lab + '（' + n + '）');
lines.push('');
fs.writeFileSync(OUT_MD, lines.join('\n'));
console.log('总 ' + counters.total + '（旧 ' + counters.old + '/增 ' + counters.inc + '）异常 ' + counters.exceptions +
  '；失败簇类 ' + sortedFailKeys.length + '；报告 → ' + OUT_MD);
for (const fk of sortedFailKeys) {
  const total = [...clusters[fk].values()].reduce((s, c) => s + c.count, 0);
  console.log('  ' + fk + ': ' + total);
}
