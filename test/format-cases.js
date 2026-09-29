// 格式用例断言（姓名/电话兜底 + 语言别名 + 工种映射）：纯逻辑用例，比快照更容易定位问题。
// 用法：node test/format-cases.js
const { loadParser } = require('./lib/parser');

const P = loadParser();

let pass = 0;
const fails = [];
function eq(name, got, want) {
  const g = JSON.stringify(got), w = JSON.stringify(want);
  if (g === w) { pass++; return; }
  fails.push(`${name}\n      got  ${g}\n      want ${w}`);
}

// ---------- 语言别名 ----------
eq('语言：白话+广东话', P.matchLanguages('白话、广东话'), ['粤语']);
eq('语言：潮州话', P.matchLanguages('潮州话'), ['潮汕话']);
eq('语言：潮汕', P.matchLanguages('潮汕'), ['潮汕话']);

// ---------- 工种映射 ----------
eq('类型：住家育婴,白班育婴', P.mapJobTypes('住家育婴,白班育婴'), ['住家育婴', '白班育婴']);
eq('类型：住家带孩子', P.mapJobTypes('住家带孩子'), ['住家育婴']);
eq('类型：白班钟点', P.mapJobTypes('白班钟点'), ['钟点保姆', '白班保姆']);
eq('类型：（住家、白班、钟点）：白班钟点', P.mapJobTypes('（住家、白班、钟点）：白班钟点'), ['钟点保姆', '白班保姆']);
eq('类型：育儿', P.mapJobTypes('育儿'), ['住家育婴']);
eq('类型：暂无', P.mapJobTypes('暂无'), []);
eq('类型：优先做白，也接受住家', P.mapJobTypes('优先做白，也接受住家'), []);
eq('求职意向：住家带宝宝，做饭做卫生', P.mapJobTypes('住家带宝宝，做饭做卫生'), ['住家育婴']);
eq('求职意向：住家做饭做卫生，接送孩子上下学，照顾老人', P.mapJobTypes('住家做饭做卫生，接送孩子上下学，照顾老人'), ['住家保姆']);
eq('找工作类型：整理房间，煮饭', P.mapJobTypes('整理房间，煮饭'), ['住家保姆']);

// ---------- name / phone ----------
const NAMES = [
  ['姓名：卢家政员13900000001卢小雅番禺市桥上午钟', '卢小雅'],
  ['姓名：黄家政员\n年龄：52岁13900000002黄小妍带小月龄 的7000+', '黄小妍'],
  ['姓名：劳家政员劳小婵的手机号\n13900000003', '劳小婵'],
  ['李小兰姓名：李家政员13900000004带大宝7000+', '李小兰'],
  ['姓名：张阿姨\n钟村上午钟点  13900000005', '张阿姨'],
  ['姓名：刘家政员13900000006接不带睡的', ''],
  ['姓名：陈家政员13900000007', ''],
  ['叶小萍育儿\n13900000008', '叶小萍'],
  ['李小良13900000009  湖南56岁', '李小良'],
  ['黄小梅\n手机号码13900000010', '黄小梅'],
];
for (const [text, want] of NAMES) eq(`姓名：${text.slice(0, 20)}`, P.parseResume(text).name, want);
eq('电话：身份证不算电话', P.parseResume('身份证号码：110101199001010000\n手机号码13900000010').phone, '13900000010');

// ---------- P1 字段：解析出来只展示，不写入表单 ----------
const p1 = P.parseResume('姓名：梁小婧\n婚姻：已婚\n现住址：番禺钟村\n薪资要求：6000-7000\n接单区域：番禺\n会不会开车/电动车：会电动车');
eq('P1 婚姻', p1.marriage, '已婚');
eq('P1 现住址', p1.address, '番禺钟村');
eq('P1 薪资', p1.salary, '6000-7000');
eq('P1 接单区域', p1.region, '番禺');
eq('P1 开车', p1.drive, '会电动车');

console.log(`✓ 格式用例 ${pass} 通过${fails.length ? `，${fails.length} 失败` : ''}`);
for (const f of fails) console.log('  ✗ ' + f);
if (fails.length) process.exitCode = 1;
