// 项目门禁：一次跑完 格式用例 + 快照回归 + 金标准 + 原 3 示例
// 用法：node test/run-all.js        （有基线时跑回归）
//       node test/run-all.js --baseline（首次/重建快照基线）
process.argv.push('--quiet-examples');
require('./format-cases');
require('./run-tests');
