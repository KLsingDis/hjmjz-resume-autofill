// 从 userscript 里取出「纯解析器」段落并在沙箱函数里 eval，返回解析函数集合。
// 注意：const 声明不会从直接 eval 泄漏到外层，所以必须在同一个 eval 里 return 出来。
// 旧版本脚本可能没有某些函数，这里统一用 typeof 兜底，保证能对比历史版本。
const fs = require('fs');
const path = require('path');

const SCRIPT = path.join(__dirname, '..', '..', 'hejmeng-resume-fill.user.js');
const BEGIN = '/* ==================== 简历解析器';
const END = '/* ==================== 页面填充';
const EXPORTS = ['parseResume', 'matchLanguages', 'mapJobTypes', 'certTokens', 'certTargets', 'buildSelfIntro', 'expRange'];

function loadParser(scriptPath = SCRIPT) {
  const src = fs.readFileSync(scriptPath, 'utf8');
  const b = src.indexOf(BEGIN);
  const e = src.indexOf(END);
  if (b < 0 || e < 0) throw new Error('解析器标记丢失：' + scriptPath);
  const expose = EXPORTS.map((n) => `${n}: typeof ${n} === 'function' ? ${n} : undefined`).join(', ');
  return eval('(function(){' + src.slice(b, e) + `\nreturn { ${expose} };})()`);
}

module.exports = { loadParser, SCRIPT };
