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

console.log(`✓ 格式用例 ${pass} 通过${fails.length ? `，${fails.length} 失败` : ''}`);
for (const f of fails) console.log('  ✗ ' + f);
if (fails.length) process.exitCode = 1;
