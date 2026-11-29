// 格式用例断言（时间格式扩展 + 姓名/电话兜底 + 语言/工种映射 + P1 展示字段解析 + 内置示例）：
// 纯逻辑用例，比快照更容易定位问题，也是没有 fixtures 的机器上唯一能跑的门禁。
// 用法：node test/format-cases.js
const fs = require('fs');
const { loadParser, SCRIPT } = require('./lib/parser');

const P = loadParser();

let pass = 0;
const fails = [];
function eq(name, got, want) {
  const g = JSON.stringify(got), w = JSON.stringify(want);
  if (g === w) { pass++; return; }
  fails.push(`${name}\n      got  ${g}\n      want ${w}`);
}

// ---------- 时间段写法 ----------
const CASES = [
  ['2015-2019在广州海珠区做家政，带孩子', [{ s: '2015', e: '2019' }]],
  ['（1）2019年9月~2020年12月天河区燕塘，做全天', [{ s: '2019-09', e: '2020-12' }]],
  ['2023年9月份到2026年3月份在客户家带宝宝', [{ s: '2023-09', e: '2026-03' }]],
  ['2010年——2021年从事幼教工作', [{ s: '2010', e: '2021' }]],
  ['2016.年3月一2018年8月在东莞做餐饮', [{ s: '2016-03', e: '2018-08' }]],
  ['2020.2月-2021.10月在深圳带宝宝', [{ s: '2020-02', e: '2021-10' }]],
  ['2023年在东莞做月嫂，带过1岁-3岁宝宝', [{ s: '2023', e: '' }]],
  ['2018年—2020年底在佛山南海区带女宝宝', [{ s: '2018', e: '2020-12' }]],
  ['2018年底在佛山带女宝宝，做到2020年元旦', [{ s: '2018-12', e: '2020-01' }]],
  ['2019年一2021元旦在广州做保洁', [{ s: '2019', e: '2021-01' }]],
  ['2018年三月份—2020年五月在珠海带宝宝', [{ s: '2018-03', e: '2020-05' }]],
  ['2015年至2019年在广州做家政', [{ s: '2015', e: '2019' }]],
  ['2021年3月至今在广州带宝宝', [{ s: '2021-03', e: '' }]],
  ['2019年在东莞做月嫂，做到2023年3月下户', [{ s: '2019', e: '2023-03' }]],
];
for (const [text, want] of CASES) {
  const got = P.parseResume(text).experiences.map((x) => ({
    s: x.period.split('~')[0],
    e: x.endYear ? (x.endMonth ? `${x.endYear}-${x.endMonth}` : x.endYear) : '',
  }));
  eq(`时间段：${text.slice(0, 24)}`, got, want);
}

// ---------- 误报防护 ----------
const GUARD = [
  '带过1岁-3岁宝宝，8000-9000都做过',
  '工资要求8000-9000元',
  '身份证号110101199001010000',
  '出生日期1976年9月5日',
  '手机号13800138000',
  '身高155 体重50公斤',
];
for (const text of GUARD) eq(`不产生经历：${text}`, P.parseResume(text).experiences.length, 0);

// ---------- 语言别名 ----------
eq('语言：白话+广东话', P.matchLanguages('白话、广东话'), ['粤语']);
eq('语言：潮州话', P.matchLanguages('潮州话'), ['潮汕话']);
eq('语言：潮汕', P.matchLanguages('潮汕'), ['潮汕话']);
eq('语言：客家', P.matchLanguages('客家'), ['客家话']);
eq('语言：广州话＋普通话', P.matchLanguages('普通话、广州话'), ['粤语', '普通话']);
eq('语言：国语', P.matchLanguages('国语'), ['普通话']);
eq('语言：粤语国语并列', P.matchLanguages('粤语，国语').sort(), ['粤语', '普通话'].sort());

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
  ['姓名：许家政员13900000001许小雅番禺市桥上午钟', '许小雅'],
  ['姓名：宋家政员\n年龄：52岁13900000002宋小妍带小月龄 的7000+', '宋小妍'],
  ['姓名：喻家政员喻小婵的手机号\n13900000003', '喻小婵'],
  ['贺小兰姓名：贺家政员13900000004带大宝7000+', '贺小兰'],
  ['姓名：张阿姨\n钟村上午钟点  13900000005', '张阿姨'],
  ['姓名：刘家政员13900000006接不带睡的', ''],
  ['姓名：陈家政员13900000007', ''],
  ['舒小萍育儿\n13900000008', '舒小萍'],
  ['计小良13900000009  湖南56岁', '计小良'],
  ['邬小梅\n手机号码13900000010', '邬小梅'],
];
for (const [text, want] of NAMES) eq(`姓名：${text.slice(0, 20)}`, P.parseResume(text).name, want);
eq('电话：身份证不算电话', P.parseResume('身份证号码：110101199001010000\n手机号码13900000010').phone, '13900000010');

// ---------- P1 字段：解析出来只展示，不写入表单 ----------
const p1 = P.parseResume('姓名：阮小婧\n婚姻：已婚\n现住址：番禺钟村\n薪资要求：6000-7000\n接单区域：番禺\n会不会开车/电动车：会电动车\n是否接受宠物：接受\n是否接受外派：不接受');
eq('P1 婚姻', p1.marriage, '已婚');
eq('P1 现住址', p1.address, '番禺钟村');
eq('P1 薪资', p1.salary, '6000-7000');
eq('P1 接单区域', p1.region, '番禺');
eq('P1 开车', p1.drive, '会电动车');
eq('P1 宠物', p1.pet, '接受');
eq('P1 外派', p1.expat, '不接受');

// ---------- 证书候选 ----------
eq('证书候选：短写法含 早教', P.certTokens('高级早教师证').includes('早教'), true);
eq('证书候选：保育员证书→保育员', P.certTokens('保育员证书').includes('保育员'), true);
eq('证书候选：多个证书拆分', P.certTokens('育婴师证、驾驶证').slice(0, 2), ['育婴师证', '育婴师']);
eq('证书候选：证件号码不算证书', P.certTokens('号码：110101199001010000'), []);
eq('身份证不当证书', P.parseResume('证件号码：110101199001010000').cert, '');

// ---------- 用户报的排版（换成合成姓名）：语言种类、专业特长、自我介绍分行、❤️ 结尾 ----------
const REPORTED = `个人简历
姓名:张三凤
性别：女
年龄:26
籍贯：广东茂名
民族:汉
学历：本科
语言种类：普通话  粤语 英语
证书：高级早教师证、育婴师证、驾驶证
专业特长：科学育儿，擅长早教，手工，绘画，幼小衔接等
【自我介绍】
      我是广东茂名人，本科学历、学前教育专业，注重早教教育。
      有幼师从业经验，曾在幼儿园担任主班老师。
【工作经验】
2022～2023，爱尔堡幼儿园，大班副班
2025.7～2026.7，在广州白云区绿地云央照顾3岁的宝宝
按时接送孩子上下学，保障途中安全与行程顺畅。
———————
❤️用心做事、真诚待人，期待遇见正在找好阿姨的你
🏡主要服务城市广州、湛江、深圳、茂名等全广东
我十分喜欢孩子，系统学习过高级早教师课程。`;
const rep = P.parseResume(REPORTED);
eq('报障：语言种类取值', rep.language, '普通话  粤语 英语');
eq('报障：语言能力多选', P.matchLanguages(rep.language), ['普通话', '粤语', '英语']);
eq('报障：专业特长→其它', rep.other, '科学育儿，擅长早教，手工，绘画，幼小衔接等');
eq('报障：证书候选取到早教', rep.certs.includes('早教'), true);
eq('报障：自我介绍分行收进自我评价', rep.selfEval.includes('有幼师从业经验，曾在幼儿园担任主班老师。'), true);
eq('报障：❤️ 结尾段落收进自我评价', rep.selfEval.includes('主要服务城市广州'), true);
eq('报障：❤️ 结尾不并进经历正文', /❤️|主要服务城市/.test(rep.experiences[rep.experiences.length - 1].body), false);
eq('报障：经历条数', rep.experiences.length, 2);
eq('报障：2025.7～2026.7 起止月', [rep.experiences[1].period, rep.experiences[1].endMonth], ['2025-07~2026-07', '07']);

// ---------- v0.5.3 报障修复：自我介绍混入年龄/籍贯、证书没勾上、部分工作经历没解析出来 ----------
// 1) 一条行里塞了好几段经历，要按「新时段起点」切开
const MULTI_EXP = `姓名：李四妹
年龄:，44岁
籍贯：广东茂名
学历：初中
语言：粤语，普通话
证书：育婴证
工作经历：2023年一2024年在天河区带4个月男宝宝，工作内容煮3个人餐120平方卫生，宝宝日常生活起居。2024年7月一2025年8月带7个月女宝宝，2025年10月一2026年8月在佛山带6个月男宝宝，会手指操，读绘本，科学带宝宝`;
const multiExp = P.parseResume(MULTI_EXP);
eq('一行多段经历：条数', multiExp.experiences.length, 3);
eq('一行多段经历：第1段时段', multiExp.experiences[0].period, '2023~2024');
eq('一行多段经历：第2段时段', multiExp.experiences[1].period, '2024-07~2025-08');
eq('一行多段经历：第3段时段', multiExp.experiences[2].period, '2025-10~2026-08');
eq('一行多段经历：第3段正文不带上时间段', /^\d|2025年/.test(multiExp.experiences[2].body), false);
eq('年龄前面的标点被清掉', multiExp.age, '44岁');
const multiIntro = P.buildSelfIntro(multiExp);
eq('自我介绍不含年龄', /\d+岁/.test(multiIntro), false);
eq('自我介绍不含籍贯（来自哪里）', /茂名/.test(multiIntro), false);

// 2) 「技能特长和能力：」这种标题独占一行：值在下一行，且不能并进上一条经历
const SKILL_BLOCK = `姓名：王五妹
学历:大专
工作经历:
2020年3月到2025年4月份在淘金做钟点工 做饭搞卫生
2025年5月到现在在嘉禾望岗附近做饭搞卫生
技能特长和能力：
 粤菜，辣菜，煲汤，家常菜，整理收纳 等等，卫生打扫干净
自我评价:做饭好吃 能吃苦耐劳，卫生干净`;
const skillBlock = P.parseResume(SKILL_BLOCK);
eq('技能特长标题独占一行：取值', skillBlock.other, '粤菜，辣菜，煲汤，家常菜，整理收纳 等等，卫生打扫干净');
eq('技能特长不并进上一条经历', /粤菜|整理收纳/.test(skillBlock.experiences[skillBlock.experiences.length - 1].body), false);
eq('至今的经历只填开始时间', skillBlock.experiences[1].period, '2025-05');
eq('经历条数不被标题行影响', skillBlock.experiences.length, 2);

// 3) 自我介绍不出现「46岁岁」「壮族族」这种叠加
const DUP_TAIL = P.parseResume(`姓名：赵六妹
年龄：46岁
民族：壮族
学历：初中`);
const dupIntro = P.buildSelfIntro(DUP_TAIL);
eq('自我介绍不出现「岁岁」', /岁岁/.test(dupIntro), false);
eq('自我介绍不出现「族族」', /族族/.test(dupIntro), false);

// 4) 证书同义词 → 站点真实选项名（含「点两次被反选」的复现用例）
eq('证书同义词：育婴证→育婴师证', P.certTargets('育婴证'), ['育婴师证']);
eq('证书同义词：幼师证→幼师资格证书', P.certTargets('幼师证'), ['幼师资格证书']);
eq('证书同义词：高级母婴护理师证→母婴护理证', P.certTargets('高级母婴护理师证'), ['母婴护理证']);
eq('证书同义词：多个证书', P.certTargets('教师资格证、保育证'), ['教师资格证书', '保育员证']);
eq('证书同义词：营养配餐师不被营养师抢', P.certTargets('营养配餐师'), ['营养配餐师']);
eq('证书同义词：早教师证→早教证', P.certTargets('高级早教师证'), ['早教证']);
eq('证书同义词：无关写法不硬套', P.certTargets('九项体检报告合格'), []);
eq('证书同义词：空格分隔的多证书', P.certTargets('育婴师证 催乳师证 小儿推拿证'), ['育婴师证', '催乳证', '小儿推拿证']);
eq('证书同义词：加号分隔的多证书', P.certTargets('月嫂证+催乳证+产康证'), ['母婴护理证', '催乳证', '产康证']);
eq('证书同义词：和字分隔的多证书', P.certTargets('育婴证和早教证'), ['育婴师证', '早教证']);
eq('证书同义词：无证书', P.certTargets('暂无证书'), ['无']);

// ---------- v0.5.5：工作经历时间段 → 日期控件要的 [起, 止]（只往输入框塞文字是存不下的） ----------
// 站点保存读 form.hmInfoExperienceList[i].startTime/endTime，只有日期控件 change 时才写；
// 控件是 monthrange + value-format=yyyy-MM-dd，所以值必须是两个 YYYY-MM-DD。
eq('时间段：起止都有', P.expRange({ startYear: '2023', startMonth: '01', endYear: '2024', endMonth: '12' }, null), ['2023-01-01', '2024-12-31']);
eq('时间段：只给年份按月收口', P.expRange({ startYear: '2023', endYear: '2024' }, null), ['2023-01-01', '2024-12-31']);
eq('时间段：2月按闰年算天数', P.expRange({ startYear: '2020', startMonth: '02', endYear: '2020', endMonth: '02' }, null), ['2020-02-01', '2020-02-29']);
eq('时间段：没写结束时间时收在下一条开始月之前', P.expRange({ startYear: '2019', startMonth: '01' }, { startYear: '2020', startMonth: '03' }), ['2019-01-01', '2020-02-29']);
eq('时间段：都没有就按年份收口', P.expRange({ startYear: '2023', startMonth: '05' }, null), ['2023-05-01', '2023-12-31']);
eq('时间段：没有起始年份则不给值', P.expRange({ startYear: '' }, null), null);

const ONGOING = P.parseResume(`姓名：孙七妹
工作经历：
2019年1月到2021年3月在广州带宝宝
2023年5月到现在在佛山做饭搞卫生`);
eq('至今的经历打了 ongoing 标记', ONGOING.experiences.map((e) => !!e.ongoing), [false, true]);
const nowEnd = new Date();
const nowMonth = String(nowEnd.getFullYear()) + '-' + String(nowEnd.getMonth() + 1).padStart(2, '0');
eq('至今的经历填到本月', P.expRange(ONGOING.experiences[1], null)[1].slice(0, 7), nowMonth);

// ---------- v0.5.6：自我评价 = 简历里「自我评价/自我介绍」后面的原文 ----------
// 站点有独立字段的（性别/民族/学历/年龄/籍贯/语言/证书/家庭情况）不再重复塞进自我评价
const SELF_EXACT = `姓名：钱八妹
性别：女
年龄：44岁
民族：壮族
学历：初中
语言：粤语，普通话
体重：110斤
证书：育婴证
客户评价：做事细心
自我评价：本人老实本份，工作认真负责，不计较
工作经历：2021年在东莞带宝宝`;
const rSelf = P.parseResume(SELF_EXACT);
eq('自我评价：取原文', rSelf.selfEval, '本人老实本份，工作认真负责，不计较');
eq('自我评价：只填原文', P.buildSelfIntro(rSelf), '本人老实本份，工作认真负责，不计较。');
eq('自我评价：不再混入学历', /学历/.test(P.buildSelfIntro(rSelf)), false);
eq('自我评价：不再混入语言/证书', /语言：|技能证书：/.test(P.buildSelfIntro(rSelf)), false);
eq('自我评价：有原文时不拼客户评价', /客户评价/.test(P.buildSelfIntro(rSelf)), false);

// 标签独占一行：后面的段落收进来，且不能重复（v0.5.3 曾出现同一句收两遍）
const SELF_BLOCK = `姓名：孙九妹
学历：高中
【自我评价】
性格温和，有耐心，喜欢小朋友。
能吃苦耐劳，有责任心。
工作经历：2020年在广州带宝宝`;
const rBlock = P.parseResume(SELF_BLOCK);
eq('自我评价：标签独占一行收后续段落', rBlock.selfEval, '性格温和，有耐心，喜欢小朋友。\n能吃苦耐劳，有责任心。');
eq('自我评价：同一句不会被收两遍', (rBlock.selfEval.match(/性格温和/g) || []).length, 1);
eq('自我评价：不出现双句号', /。。/.test(P.buildSelfIntro(rBlock)), false);

// 同一行起了个头、后面续写
const rInline = P.parseResume(`姓名：周十妹
自我评价：为人踏实
能吃苦耐劳，眼里有活
工作经历：2019年在佛山带宝宝`);
eq('自我评价：同一行开头的续写也收进来', rInline.selfEval, '为人踏实\n能吃苦耐劳，眼里有活');

// 简历完全没写自我评价 → 兜底组装，且只拼站点没有独立字段的信息
const rNone = P.parseResume(`姓名：吴十一
性别：女
学历：初中
语言：粤语
体重：110斤
证书：育婴证
客户评价：做饭好吃
工作经历：2022年在深圳带宝宝`);
eq('自我评价：没有原文时兜底组装', /体重 110斤/.test(P.buildSelfIntro(rNone)), true);
eq('自我评价：兜底也带上客户评价', /客户评价：做饭好吃/.test(P.buildSelfIntro(rNone)), true);
eq('自我评价：兜底不塞学历/语言/证书', /学历|语言：|技能证书：/.test(P.buildSelfIntro(rNone)), false);

// 「自我评价：无」是占位写法，不算内容
eq('自我评价：占位「无」不算内容', P.parseResume('姓名：郑十二\n自我评价：无\n工作经历：2021年在东莞带宝宝').selfEval, '');

// ---------- v0.5.7：描述在前、时间在后（时间单独占一行） ----------
const REVERSED = `姓名：梁十五
年龄:47
语言:粤语，普通话
工作经历:3年
家庭情况:已婚
技能证件:高级育婴师证，健康证，乙肝两对半，高级营养师证
性格爱好:性格开朗、有责任心，有爱心，喜欢孩子
工作经历:
番禺亚运城天成白班阿姨带4个月宝宝，兼顾简单家务。
2020.02-2021.06
番禺亚运城天誉白班阿姨带满月宝宝，兼顾简单家务。
2019.01-2020.01
番禺前锋村钟点工带1岁宝宝
2018.02-2019.01
附语:本人是番禺本地人，擅长育儿育婴，煮饭，家务卫生收纳。`;
const rRev = P.parseResume(REVERSED);
eq('时间在后：经历条数', rRev.experiences.length, 3);
eq('时间在后：第1条时段', rRev.experiences[0].period, '2020-02~2021-06');
eq('时间在后：第1条正文取上一行', rRev.experiences[0].body, '番禺亚运城天成白班阿姨带4个月宝宝，兼顾简单家务。');
eq('时间在后：第3条时段', rRev.experiences[2].period, '2018-02~2019-01');
eq('时间在后：第3条正文取上一行', rRev.experiences[2].body, '番禺前锋村钟点工带1岁宝宝');
eq('时间在后：工龄不当成经历正文', /3年/.test(rRev.experiences[0].body), false);
eq('时间在后：附语不并进上一条经历', /附语|擅长育儿育婴/.test(rRev.experiences[2].body), false);
eq('性格爱好当自我评价用', rRev.selfEval, '性格开朗、有责任心，有爱心，喜欢孩子');
// 健康证/乙肝两对半是体检项目不是证书，且「健康」会误命中「社群健康助理员（陪诊师）」
eq('证书：体检类词不当证书候选', P.certTokens('健康证').length, 0);
eq('证书：体检类词不占证书位', P.certTargets('高级育婴师证，健康证，乙肝两对半，高级营养师证'), ['育婴师证', '营养师证']);

// 同一封简历里还暴露的三处：标签被折行、值末尾多一个冒号、附语没归位
const SPLIT_LABEL = `姓名：冯十六
学
历:初中
身高:160
饭菜口味:粵菜，清淡家常菜，煲汤:
附语:本人是番禺本地人，擅长育儿育婴，煮饭，家务卫生收纳。`;
const rSplit = P.parseResume(SPLIT_LABEL);
eq('标签被折行（学⏎历:初中）也能取到学历', rSplit.education, '初中');
eq('值末尾多一个冒号不影响取值', rSplit.taste, '粵菜，清淡家常菜，煲汤');
eq('附语落到 remark 字段', rSplit.remark, '本人是番禺本地人，擅长育儿育婴，煮饭，家务卫生收纳');

// ---------- v0.6.2：微信[图片]占位符不写入；时间独占一行、正文在下一行（可连排） ----------
const PIC_BLOCK = `姓名：钱小芬
年龄：47岁
[图片]
自我评价：性格随和，好沟通[图片]，做事细心
［图片］
个人评价：诚实守信，尽心尽力为雇主服务
三证齐全
工作经历
2011年03月-2013年05月
在广州越秀客户家带宝宝，从宝宝26天至2岁3个月;
2014年05月-2022年04月 在广东廉江客户家先主带大宝从满月至2岁3个月，在带二宝从出生至3岁3个月
2022年05月-2024年05月
在广东廉江客户家带宝宝，从宝宝2个月至2岁2个月;
2024年06月-2025年01月
十 在广州花都区客户家带宝宝，从宝宝42天至8个月。`;
const rPic = P.parseResume(PIC_BLOCK);
eq('图片占位符：自我评价里不含[图片]', /图片/.test(rPic.selfEval), false);
eq('图片占位符：经历正文里不含[图片]', rPic.experiences.every((e) => !/图片/.test(e.body)), true);
eq('时间独占一行：经历条数', rPic.experiences.length, 4);
eq('时间独占一行：第1条时段与正文', [rPic.experiences[0].period, rPic.experiences[0].body.includes('广州越秀')], ['2011-03~2013-05', true]);
eq('时间独占一行：第2条正文带「从出生」没被误伤', rPic.experiences[1].body.includes('从出生至3岁3个月'), true);
eq('时间独占一行：第3条时段与正文', [rPic.experiences[2].period, rPic.experiences[2].body.includes('2岁2个月')], ['2022-05~2024-05', true]);
eq('时间独占一行：第4条剥掉行首序号「十」', [rPic.experiences[3].period, rPic.experiences[3].body.startsWith('十')], ['2024-06~2025-01', false]);
eq('时间独占一行：页头杂行不当正文', rPic.experiences.every((e) => !/三证齐全/.test(e.body)), true);

// ---------- v0.6.5：无冒号的「个人评价/自我评价」不再写进工作经历 ----------
const EVAL_NO_COLON = `姓名：钱小芬
工作经历
2011年03月-2013年05月
在广州越秀客户家带宝宝，从宝宝26天至2岁3个月;
2024年06月-2025年01月
十 在广州花都区客户家带宝宝，从宝宝42天至8个月。个人评价性格随和，好沟通，做事细心勤快
擅长针对0-3岁宝宝提供早期引导，培养宝宝五大核心能力
尊重个人隐私。`;
const rNoColon = P.parseResume(EVAL_NO_COLON);
eq('无冒号评价：经历条数', rNoColon.experiences.length, 2);
eq('无冒号评价：末条正文不掺评价', /个人评价|性格随和|五大核心|个人隐私/.test(rNoColon.experiences[1].body), false);
eq('无冒号评价：末条正文保留经历原文', rNoColon.experiences[1].body.includes('从宝宝42天至8个月'), true);
eq('无冒号评价：评价整体进自我评价', rNoColon.selfEval.includes('性格随和，好沟通') && rNoColon.selfEval.includes('五大核心能力') && rNoColon.selfEval.includes('尊重个人隐私'), true);
eq('无冒号评价：自我评价开头不带标签词', rNoColon.selfEval.startsWith('性格随和'), true);
const EVAL_HEAD_ONLY = P.parseResume(`姓名：吴十二
工作经历：2021年-2023年在东莞带宝宝
个人评价
性格随和，好沟通，做事细心勤快
会煲各种广东靓汤`);
eq('评价标签独占一行：正文进自我评价', EVAL_HEAD_ONLY.selfEval, '性格随和，好沟通，做事细心勤快\n会煲各种广东靓汤');
eq('评价标签独占一行：后续段落不并进经历', /性格随和|广东靓汤/.test(EVAL_HEAD_ONLY.experiences[0].body), false);

// ---------- v0.6.6：语料驱动的经历/自我评价识别加强（4525 条全量语料审计） ----------
// 1) 时间段写法扩展
const V066_TIME = [
  ['2024年2月18号至2025年7月9号在中山带龙凤胎', [{ s: '2024-02', e: '2025-07' }]],
  ['2022年1月~6月在广州珠江新城带三岁小孩', [{ s: '2022-01', e: '2022-06' }]],
  ['2020年初到2023年4月在东莞寮步照顾3个月大的宝宝', [{ s: '2020-01', e: '2023-04' }]],
  ['2021年10年到2023年5月在狮山高中饭堂', [{ s: '2021-10', e: '2023-05' }]],
  ['2022年11月份2023年11月份在南沙区带1岁8个月男宝', [{ s: '2022-11', e: '2023-11' }]],
  ['🌹2015到2016年在花都区早教机构当老师', [{ s: '2015', e: '2016' }]],
  ['1, 2022年6月到2024年9月两年，在白云带一岁半宝宝', [{ s: '2022-06', e: '2024-09' }]],
  ['12016年2月-2018年6月，在佛山做住家育儿嫂', [{ s: '2016-02', e: '2018-06' }]],
];
for (const [text, want] of V066_TIME) {
  const got = P.parseResume(text).experiences.map((x) => ({
    s: x.period.split('~')[0],
    e: x.endYear ? (x.endMonth ? `${x.endYear}-${x.endMonth}` : x.endYear) : '',
  }));
  eq(`v0.6.6 时间段：${text.slice(0, 24)}`, got, want);
}
// 正文里提到「出生」的单时间点行确实是经历，不能整行丢
const V066_BORN = P.parseResume('姓名：蒋祝兰\n工作经历:2017年至2019年在越秀区带宝宝。2025年从刚出生至3个月，由妈妈带回下户。');
eq('v0.6.6 含「出生」的单点时间行不丢', V066_BORN.experiences.length, 2);
eq('v0.6.6 含「出生」行解析出 2025', V066_BORN.experiences[1].period, '2025');
// 页头碎片不是经历；姓名里粘手机号不是经历
eq('v0.6.6 简历页头不算经历', P.parseResume('2025育婴简历\n2025年新简历🌈育婴简历🌈\n姓名:江兴桂').experiences.length, 0);
eq('v0.6.6 姓名行粘手机号不算经历', P.parseResume('姓名：陈星13900000031住家保姆6000+\n年龄：52岁').experiences.length, 0);
// 日期区间（6月1日-5日）不是工作时段
eq('v0.6.6 日期区间不算经历', P.parseResume('工资2021年6月1日-5日发放').experiences.length, 0);
// 2) 一行多段：句号/逗号+空白、序号项、描述粘时段都要切开
const V066_MULTI = P.parseResume(`姓名：许国容
2020年一2022年在天河汇悦台做过白班，因客户要回美国， 2023年到2025年在五羊新城做饭搞卫生
2025年4月开始在金穗路领峰园钟点`);
eq('v0.6.6 逗号空白后切新段', V066_MULTI.experiences.length, 3);
eq('v0.6.6 逗号空白后切新段时段', V066_MULTI.experiences.map((x) => x.period), ['2020~2022', '2023~2025', '2025-04']);
const V066_GLUE = P.parseResume('2019年5月—2022年5月在湘潭别墅做饭搞卫生\n2022年6月—2023年9月在广州海珠区带小孩 做饭搞卫生 做辅食2023年10月一2024年7月在白云区带十一个月小孩');
eq('v0.6.6 描述粘在时段前也切开', V066_GLUE.experiences.length, 3);
eq('v0.6.6 描述粘在时段前：第3段时段', V066_GLUE.experiences[2].period, '2023-10~2024-07');
// 经历塞进了别的字段行：剥到冒号后按经历解析；证件/学历/工龄字段不追梦
const V066_FIELD = P.parseResume(`姓名：罗亚记
特长专长：2012年—2013年8月在南海里水带一岁宝宝，2013年10月—2015年7月在保利花园带满月宝宝
证件：2016年考了育婴师证
学历经历：1990.9—1993.7贵港市桥圩三中
年龄：1977年，48岁`);
eq('v0.6.6 别的字段行里的经历', V066_FIELD.experiences.length, 2);
eq('v0.6.6 别的字段行里的经历时段', V066_FIELD.experiences.map((x) => x.period), ['2012~2013-08', '2013-10~2015-07']);
// 3) 自我评价标签扩展 + 夹在经历行里
const V066_SELF = P.parseResume(`姓名：卢妙清
[年龄]:46岁
[自我评价]:性格随和可靠、做事勤快
[工作经验]:
2018年2月至2019年12月在广西玉林带2岁的男宝
【个人性格]：老实可靠，对宝宝有爱心
15：性格特点/自我评价 : 开心果，做事认真
我本人性格开朗、爱笑、做事认真负责`);
eq('v0.6.6 半角括号标签也认', V066_SELF.age, '46岁');
eq('v0.6.6 评价标签变体', V066_SELF.selfEval.includes('性格随和可靠'), true);
eq('v0.6.6 个人性格进评价不进经历正文', /老实可靠/.test(V066_SELF.experiences[0].body), false);
eq('v0.6.6 带序号的「性格特点/自我评价」', V066_SELF.selfEval.includes('开心果'), true);
eq('v0.6.6 我本人性格', V066_SELF.selfEval.includes('爱笑、做事认真负责'), true);
// 自我评价续写不收模板说明行（「…越好找工作：2016-2022…」是经历，归经历）
const V066_TMPL = P.parseResume(`姓名：陆雪萍
自我评价：吃苦耐劳，爱干净，性格开朗
特别要写清楚哪年、在哪个地点、工作内容，越详细越好找工作：2016-2022 在厦门做家政`);
eq('v0.6.6 模板说明行不进自我评价', /找工作：/.test(V066_TMPL.selfEval), false);
eq('v0.6.6 模板说明行里的经历归经历', V066_TMPL.experiences.length, 1);
eq('v0.6.6 模板说明行里的经历时段', V066_TMPL.experiences[0].period, '2016~2022');
// 标签尾巴的纯中文简述是第一段经历的正文
const V066_TAIL = P.parseResume('姓名：陈树娣\n工作/家政经历，私人公司煮饭保洁四年2022年-2025年，单位厨工四年2019年-2022年');
eq('v0.6.6 标签尾巴简述归第一段', V066_TAIL.experiences.length, 2);
eq('v0.6.6 标签尾巴简述是正文', V066_TAIL.experiences[0].body.includes('私人公司煮饭保洁四年'), true);
eq('v0.6.6 量词尾巴后的第二段', V066_TAIL.experiences[1].period, '2019~2022');

// ---------- v0.7.1：基于真实档案库语料的工作经验与个人介绍优化回归 ----------
// 1) 无标签纯自我介绍兜底（含「出生/毕业」字样不被整行跳过）
const rPureIntro = P.parseResume('做事认真负责、踏实，孩子从出生起就是我一手带大的，会做各类家常菜和煲汤。');
eq('无标签纯自我介绍：不因含「出生」被丢弃', rPureIntro.selfEval.includes('孩子从出生起'), true);
eq('无标签纯自我介绍：直接填入自我评价', P.buildSelfIntro(rPureIntro).includes('做事认真负责'), true);

// 2) 高频新标签、标签尾巴不泄漏、多行折行、无冒号保留主语、行内粘连切分
const rTags = P.parseResume(`姓名：陈十六
技能特长和能力：吃苦耐劳，擅长粤菜
我的优势
本人性格温和开朗、为人随和不计较，喜欢宝宝。`);
eq('标签尾巴不泄漏：「和能力:」不混进取值', rTags.other, '吃苦耐劳，擅长粤菜');
eq('无冒号本人性格：保留主语不截断', rTags.selfEval.startsWith('本人性格温和开朗'), true);

const rMultiLineSkill = P.parseResume(`技能特长：科学做卫生，大面积卫生分区域打扫，衣服
的熨烫及洗涤，会收纳整理。
拿手菜：红烧排骨，清蒸鱼`);
eq('多行技能折行不截断', rMultiLineSkill.other.includes('的熨烫及洗涤'), true);
eq('拿手菜入味觉字段', rMultiLineSkill.taste, '红烧排骨，清蒸鱼');

const rInlineGlue = P.parseResume(`技能特长：会开车 会骑电动车饭菜口味: 广东菜 清淡口味
自我评价：做事勤快，性格开朗`);
eq('行内粘连字段切分：技能不含饭菜口味', /饭菜口味/.test(rInlineGlue.other), false);
eq('行内粘连字段切分：饭菜口味正确提取', rInlineGlue.taste, '广东菜 清淡口味');
eq('个人介绍合并策略：有自我评价时严格只填原文', P.buildSelfIntro(rInlineGlue), '做事勤快，性格开朗。');

// 3) 从业概览句保留在自我介绍中，不拆成工作经历吞掉技能清单
const rOverview = P.parseResume(`本人从2022年进入母婴护理行业工作到现在，在这4年时间里不断进修学习，获得了客户好评。
产妇护理:产后心理辅导、恶露观察、无痛催乳。
[特色菜]客家菜、粤菜`);
eq('从业概览句：不误拆成工作经历', rOverview.experiences.length, 0);
eq('从业概览句：保留在自我介绍中', rOverview.selfEval.includes('2022年进入母婴护理行业'), true);
eq('方括号特色菜正确提取', rOverview.taste, '客家菜、粤菜');

// 4) 「YYYY年M月至今」不吞「在」字；末尾不吞「个人特长」；倒序经历智能收口
const rExpFix = P.parseResume(`工作经历（详细填写）：
2021年1月至今在宝安照顾幼儿园小孩
2026年六月至今钟点工，美食为主，清洁卫生，
个人特长：性格温和，服从性好，善于煲广东汤`);
eq('YYYY年M月至今：不吞正文开头的「在」字', rExpFix.experiences[0].body, '在宝安照顾幼儿园小孩');
eq('经历末尾不吞并「个人特长」', /个人特长|性格温和/.test(rExpFix.experiences[1].body), false);
eq('个人特长正确进入技能特长并兜底进自我评价', rExpFix.other, '性格温和，服从性好，善于煲广东汤');
eq('个人特长兜底进自我评价', P.buildSelfIntro(rExpFix).includes('性格温和，服从性好，善于煲广东汤'), true);

eq('时间段倒序收口：缺结束月时按相邻更晚经历前一个月收口', P.expRange(
  { startYear: '2020', startMonth: '02' },
  null,
  { startYear: '2021', startMonth: '05' }
), ['2020-02-01', '2021-04-30']);

// ---------- 面板内置的 3 份示例简历（一键载入演示用）不得回归 ----------
const srcText = fs.readFileSync(SCRIPT, 'utf8');
const sIdx = srcText.indexOf('const SAMPLES = {');
const eIdx = srcText.indexOf('};', sIdx);
const SAMPLES = eval('(function(){' + srcText.slice(sIdx, eIdx + 2) + '\nreturn SAMPLES;})()');
const [exA, exB, exC] = Object.values(SAMPLES);
const rA = P.parseResume(exA), rB = P.parseResume(exB), rC = P.parseResume(exC);
eq('示例1：姓名', rA.name, '示例甲');
eq('示例1：经历 4 条', rA.experiences.length, 4);
eq('示例2：姓名', rB.name, '示例乙');
eq('示例2：经历 3 条', rB.experiences.length, 3);
eq('示例3：姓名', rC.name, '示例丙');
eq('示例3：经历 ≥4 条', rC.experiences.length >= 4, true);
eq('示例1：自我介绍不掺年龄/学位', /岁|学历/.test(P.buildSelfIntro(rA)), false);

// ---------- M3（v0.7 语料驱动）：笔记卡片 / 引用包裹 / 聊天记录 / 行内多标签 ----------
// 【笔记】多行【】标签
const M3_NOTE = P.parseResume('[笔记] 个人简历\n[图片]\n【姓名】：葛守枚\n【籍贯】：河南省信阳市\n【年龄】：51岁\n【技能证书】\n持有高级育婴证，高级养老护理证，\n【工作经历】：\n❤️2022年-2024在厦门做住家保姆，一家三口饭菜，家庭简单卫生100平。\n❤️2025年-2026年9月在番禺区做住家保姆，接送孩子上学。');
eq('M3 笔记卡片：姓名', M3_NOTE.name, '葛守枚');
eq('M3 笔记卡片：证书归一', P.certTargets(M3_NOTE.cert).sort(), ['老人护理证', '育婴师证'].sort());
eq('M3 笔记卡片：❤️时段经历 2 条', M3_NOTE.experiences.length, 2);
// 整行一份简历（行内多标签自动切开）
const M3_INLINE = P.parseResume('姓名: 左薇娜 籍贯: 广东省佛山市 年龄: 45岁 学历: 初中 语言: 普通话 【性格评价】成熟稳重，性格开朗 善于交流 【技能证书】 持有高级育婴证，高级早教师证。驾驶证，体检合格报告 会开车【驾龄十年】');
eq('M3 行内多标签：姓名', M3_INLINE.name, '左薇娜');
eq('M3 行内多标签：年龄不被下个标签污染', M3_INLINE.age, '45岁');
eq('M3 行内多标签：性格评价标签不吃前缀', M3_INLINE.selfEval, '成熟稳重，性格开朗 善于交流');
eq('M3 行内多标签：证书切开后不含个人特长尾巴', /个人特长/.test(M3_INLINE.cert), false);
// 段落型字段的值里含「标签样文字」不切开
const M3_PARA = P.parseResume('姓名：钱阿姨\n自我介绍：本人性格开朗，以前做销售，客户说联系电话：13800138000 都能找到人\n年龄：45');
eq('M3 段落型字段值不切标签', M3_PARA.selfEval.includes('13800138000'), true);
// [引用] 包裹剥开
const M3_QUOTE = P.parseResume('不接买菜的单[引用 如心13900000021：李雪芬，佛山人，36岁，大专学历，接住家单，电话13900000022]有合适的请联系');
eq('M3 引用包裹：电话', M3_QUOTE.phone, '13900000022');
// 聊天记录发送者前缀
const M3_CHAT = P.parseResume('[转发的聊天记录]阿福的聊天记录\n阿福: 个人简历\n姓名：麦大缇\n籍贯：广东茂名\n年龄：50\n工作经历：2013年-2016年中山带宝宝;2016年-2020年照顾老人');
eq('M3 聊天记录：发送者前缀剥掉', M3_CHAT.name, '麦大缇');
eq('M3 聊天记录：经历照认', M3_CHAT.experiences.length >= 1, true);
// emoji 前缀标签 + 无冒号标签
const M3_EMOJI = P.parseResume('🌻证书：早教 儿童陪伴师，小儿推拿 小儿辅食 整理收纳\n🌻姓名 ：郭阿姨\n姓名   曾芝凤\n年龄：41');
eq('M3 emoji 前缀标签', M3_EMOJI.name, '郭阿姨');
eq('M3 无冒号空格标签', P.parseResume('姓名   曾芝凤\n年龄：41').name, '曾芝凤');
// ---------- M3：自我评价标签扩展与边界 ----------
eq('M3 性格评价是自我评价标签', P.parseResume('姓名：邓玲瑛\n【性格评价】性格温和，做事细心认真\n【技能证书】持有高级育婴证').selfEval, '性格温和，做事细心认真');
eq('M3 自我介绍以及经验不剩标签尾巴', P.parseResume('姓名：彭阿姨\n自我介绍以及经验：我是来自湖南的彭阿姨，本人性格温顺，做事认真负责！').selfEval, '我是来自湖南的彭阿姨，本人性格温顺，做事认真负责！');
const M3_ADV = P.parseResume('姓名：邸迎嘉\n🌻自我介绍\n本人热情开朗，做事细心。\n工作中极具爱心与责任心。\n🌻工作经历\n2024年-2025年 托管老师\n个人优势\n擅长早教，课业辅导，沟通能力强。');
eq('M3 光杆小标题收住自我评价', M3_ADV.selfEval, '本人热情开朗，做事细心。\n工作中极具爱心与责任心。');
eq('M3 名词短语不劈开（本人性格）', P.parseResume('自我介绍：我是彭阿姨，本人性格温顺，做事认真负责！\n年龄：45').selfEval, '我是彭阿姨，本人性格温顺，做事认真负责！');
eq('M3 名词短语不劈开（性格开朗）', P.parseResume('【性格评价】成熟稳重，性格开朗 善于交流\n【个人特长】：做菜好吃').selfEval, '成熟稳重，性格开朗 善于交流');
// ---------- M3：工作经历新形态 ----------
const M3_SPACES = P.parseResume('姓名：马玲方\n工作经历：2009年一2018，在药店工作     2019、2月一2020·12月，在带1岁小孩    2021年3月一2021年12月，带3个月宝宝');
eq('M3 空白分隔多段经历切开', M3_SPACES.experiences.length, 3);
eq('M3 、·分隔年月', M3_SPACES.experiences[1].period, '2019-02~2020-12');
const M3_SINGLE = P.parseResume('姓名：刘忠悦\n经验：天鹅到家四年工作经验，2021在安徽淮南做住家保姆接送孩子，2024在佛山做养老护理照顾93岁老人');
eq('M3 逗号后单年+干活描述算新段', M3_SINGLE.experiences.length, 2);
const M3_CONG = P.parseResume('姓名：吕枚\n持有证书：从事家政行业七年，经验丰富！\n从业时间:2016年至2023年在深圳做过别墅。\n工作经历：做饭，搞卫生！带过0-6岁小孩');
eq('M3 从业时间整段是经历', M3_CONG.experiences.length, 1);
eq('M3 工龄形态不算经历', P.parseResume('姓名：赵六\n从业时间：7年\n年龄：40').experiences.length, 0);
eq('M3 链写连接符不劈 phantom 段', P.parseResume('姓名：黄瑜桦\n工作经验：2015在番禺做高端家庭。2017一2019做钟点接送小朋友，2019一2022一2025年分别在越秀区做钟点').experiences.length, 3);
// ---------- M3：证书多标签合并 + 兜底 + 防护 ----------
const M3_MULTICERT = P.parseResume('姓名：邓玲瑛\n【技能证书】\n持有高级育婴证，高级早教师证\n【学历证书】高中历史教师资格证，普通话二级乙等，体检合格报告');
eq('M3 证书多标签合并', P.certTargets(M3_MULTICERT.cert).sort(), ['教师资格证书', '早教证', '育婴师证'].sort());
eq('M3 证书兜底：证词在非证书标签里', P.certTargets(P.parseResume('姓名：骆晓媚\n技能特长和能力：做过婴儿游泳馆2年，擅长儿推，会早教，C1驾驶证（12年驾龄）会电动车').cert), ['驾驶证']);
eq('M3 培训描述不算持证', P.parseResume('姓名：黄慈真\n技能特长和能力：做过婴儿游泳馆2年，C1驾驶证（12年驾龄）\n经过高级月嫂，催乳，产康等技术培训，产妇护理，各种少乳的辩证认识以及正确催乳').cert, '驾驶证');
eq('M3 营养辅食证不误吞营养师证', P.certTargets('持有高级育婴证，高级早教师证，营养辅食证').sort(), ['早教证', '育婴师证'].sort());
// ---------- M3：姓名兜底新形态 ----------
eq('M3 姓名兜底：名字+电话微同号', P.parseResume('廖明菲，电话微同号13900000023，江西赣州人，可接住家育婴单').name, '廖明菲');
eq('M3 姓名兜底：逗号标签行首不吞真名', P.parseResume('姓名，秦晓蓉13900000024\n民族，汉\n籍贯，中国').name, '秦晓蓉');
eq('M3 占位名（地名+阿姨）不填', P.parseResume('姓名: 湖南永州阿姨\n性别：女\n年龄：43岁').name, '');
eq('M3 姓名兜底：微信行不是名字', P.parseResume('现待岗\n刘苓灵\n电话：13900000025\n微信：13900000026\n年龄: 44岁').name !== '微信', true);
eq('M3 姓名兜底：籍贯前缀后取真名', P.parseResume('湖南谢红姗 13900000027 50岁 想接花都区16：30—18：30的钟点单').name, '谢红姗');
eq('M3 姓名兜底：籍贯粘名字（数字收尾）', P.parseResume('广西植金芳43岁育婴13900000028，接简单家庭').name, '植金芳');
eq('M3 姓名兜底：工种粘名字', P.parseResume('育婴黄锦华43广东13900000029不带小宝').name, '黄锦华');
eq('M3 姓名兜底：CSV 行首即名字', P.parseResume('丘晓莲，52岁， 初中， 广东人，13900000030， 兼职3小时').name, '丘晓莲');
// [玫瑰] 等文字表情不占标签行位置
const M3_TXTEMOJI = P.parseResume('[玫瑰]自我评价：工作认真负责，有耐心[握手]\n[玫瑰]工作年限：家政12年');
eq('M3 文字表情不挡自我评价标签', M3_TXTEMOJI.selfEval, '工作认真负责，有耐心');

console.log(`✓ 格式用例 ${pass} 通过${fails.length ? `，${fails.length} 失败` : ''}`);
for (const f of fails) console.log('  ✗ ' + f);
if (fails.length) process.exitCode = 1;
