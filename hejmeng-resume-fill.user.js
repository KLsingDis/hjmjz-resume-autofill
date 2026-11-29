// ==UserScript==
// @name         和家盟家政员简历自动填写
// @namespace    http://tampermonkey.net/
// @version      0.7.2
// @description  悬浮小圆标 + 面板：粘贴简历文本 → 本地规则解析 → 自动填入「添加/编辑家政员」表单；电话提取与姓名兜底（含「X家政员」脱敏卡片）、「类型/求职意向」直取主要工作、证书多选/勾选自动匹配、多种时间段写法（. 分隔、一/至连接、年底/元旦/年初/元月终点、号日、同年省略结束年、两位年份、行内带到/做到终点），一行多段/序号/emoji 前缀/字段行塞经历都能拆开，下拉自动匹配，工作经历按时间段逐条填入
// @author       kimi
// @match        https://mate.hejmeng.com/*
// @updateURL    https://gitee.com/klsing/hjmjz-resume-autofill/raw/master/hejmeng-resume-fill.user.js
// @downloadURL  https://gitee.com/klsing/hjmjz-resume-autofill/raw/master/hejmeng-resume-fill.user.js
// @grant        none
// @run-at       document-idle
// ==/UserScript==

(function () {
  'use strict';

  // 面板上显示的版本号：必须和文件头 @version 一致（test/format-cases.js 会断言，防止对不上）
  const VERSION = '0.7.2';

  /* ==================== 简历解析器（纯规则，可单测） ==================== */

  const nf = (s) => (s || '')
    .replace(/[：﹕]/g, ':')
    .replace(/　/g, ' ')
    .trim();

  // 只把全角数字/字母转半角；连接符统一；中文标点保持原样
  function normalizeText(raw) {
    return raw
      // 微信粘贴带来的占位符（[图片]/[视频]…）与文字表情（[玫瑰]/[握手]/[强]…）：不携带任何信息，整条剥掉，别写进表单
      .replace(/[［\[](?:图片|视频|语音|表情|动画表情|链接|文件|音乐|位置|消息|玫瑰|握手|抱拳|胜利|加油|爱心|咖啡|太阳|月亮|鼓掌|呲牙|微笑|合十|强|OK|旗|福|發|烟花|爆竹|灯笼|红包|蛋糕|礼物)[］\]]/g, '')
      .replace(/[０-９Ａ-Ｚａ-ｚ]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
      .replace(/[—–－]/g, '-')
      .replace(/[～]/g, '~')
      .replace(/\uFE0F/g, ''); // ❤️ 这类带变体选择符的 emoji 归一成基础字符，装饰类才能统一匹配
  }

  // 只剩标点的取值 = 这行其实是标题（「工作经历：」「技能特长和能力：」），值不在这行。
  // 注意：「饭菜口味:粵菜，清淡家常菜，煲汤:」这种值本身以冒号结尾的不能误判成标题，
  // 所以「以冒号结尾」只有在没有逗号顿号分隔、且很短时才算标题残尾。
  const isHeadingOnly = (v) => !v
    || /^[::：,，.。、;；]+$/.test(v)
    || (/[:：]$/.test(v) && !/[,，、;；]/.test(v) && v.length <= 6);

  function grab(lines, keys) {
    // 长键优先：「想找工作类型」必须赢过它的前缀「想找工作」，否则取值会带上「类型（住家、白班…）」这段尾巴
    const sortedKeys = [...keys].sort((a, b) => b.length - a.length);
    for (let i = 0; i < lines.length; i++) {
      const l = nf(lines[i]);
      for (const k of sortedKeys) {
        // 允许标签与冒号之间有少量尾巴（如「技能特长和能力：」「工作经历（详细填写）：」），不把尾巴漏进取值
        const m = l.match(new RegExp('^' + k + '(?:\\s*[^:\\d]{0,8}\\s*:|\\s*:?)\\s*(.*)$'));
        if (!m) continue;
        // 用「原始取值」判断是不是标题（不能先剪掉尾冒号，否则「和能力:」会被当成正文）
        const rawv = (m[1] || '').trim();
        let v = '';
        if (isHeadingOnly(rawv)) {
          // 标签独占一行（「技能特长和能力：」这种带尾巴的标题也算）→ 值在下一行；
          // 下一行是字段行 / 时间段行 / 分隔线时说明本字段本来就没写值
          const nxt = nf(lines[i + 1] || '').trim();
          const usable = nxt && !isFieldLine(nxt) && !/^(?:19|20)\d{2}/.test(nxt) && !SEP_RE.test(lines[i + 1] || '');
          v = usable ? nxt : '';
        } else v = rawv;
        if (!v) continue;
        return v.replace(/[,，.。:：]$/, '').trim();
      }
    }
    return '';
  }

  // 多行字段收集（技能特长、拿手菜系、客户评价等可能折行写多行），遇到下一个字段/分隔线/经历行停下
  function grabBlock(lines, keys) {
    const sortedKeys = [...keys].sort((a, b) => b.length - a.length);
    for (let i = 0; i < lines.length; i++) {
      const l = nf(lines[i]);
      for (const k of sortedKeys) {
        const m = l.match(new RegExp('^' + k + '(?:\\s*[^:\\d]{0,8}\\s*:|\\s*:?)\\s*(.*)$'));
        if (!m) continue;
        const rawv = (m[1] || '').trim();
        const parts = [];
        if (!isHeadingOnly(rawv)) parts.push(rawv.replace(/[,，.。:：]$/, '').trim());
        for (let j = i + 1; j < lines.length; j++) {
          const nxt = nf(lines[j] || '').trim();
          if (!nxt || isFieldLine(nxt) || SELF_LABEL_RE.test(nxt) || isExpSectionLabel(nxt) || SEP_RE.test(lines[j] || '') || EXP_RE.test(nxt)) break;
          parts.push(nxt);
        }
        const joined = parts.filter(Boolean).join('\n').replace(/[:：]$/, '').trim();
        if (joined) return joined;
      }
    }
    return '';
  }

  // 字段别名表（单一来源）：grab 取值、FIELD_KEYS 防御延续行都从这里生成。
  // 属相/户籍/籍贯/出生等不做——保存时系统按身份证自动识别，做了反而干扰。
  const FIELD_ALIASES = {
    name: ['姓名', '名字', '性名'],
    gender: ['性别'],
    birth: ['出生日期', '出生年月', '出生'],
    age: ['年龄'],
    height: ['身高'],
    weight: ['体重'],
    education: ['学历', '文化', '学历水平'],
    nativePlace: ['原籍贯', '籍贯'],
    // 属相只做结构边界（行内切开/字段行判定），值不进表单——保存时系统按身份证自动识别
    zodiac: ['生肖', '属相'],
    nation: ['民族'],
    family: ['家庭情况', '家庭成员', '家庭状况', '家庭简介', '配偶', '子女', '子女情况'],
    language: ['语言种类', '语言能力', '擅长语种', '语言', '语种'],
    taste: ['做菜口味', '口味', '做饭口味', '饭菜口味', '菜系口味', '拿手菜系', '擅长菜系', '擅长膳食', '烹饪能力', '做饭种类', '拿手菜', '特色菜', '厨艺'],
    expYears: ['工作经验', '工作经历年限', '从业年限', '工龄', '家政工龄', '从业时间', '工作年限'],
    eduSkill: ['早教技能'],
    custEval: ['客户评价', '顾客评价', '职业评价', '业主评价', '雇主评价'],
    selfEval: ['自我评价', '自我介绍', '个人简介', '自我简介', '个人评价', '自我描述', '自我评鉴', '自我介绍及评价', '本人评价', '性格特点', '本人性格', '性格爱好', '性格特长', '性格评价', '个人性格', '自我评定', '个人特长', '个人优势', '我的优势', '个人优点与评价', '特点和擅长', '推荐理由', '自我推荐'],
    cert: ['技能证书', '证书种类', '证书名称', '专业证书', '相关证书', '获得证书', '已有证书', '持有证书', '持有证件', '所持证件', '技能证件', '资格证书', '资质证书', '已获证书', '所获证书', '现持有证件', '学历证书', '具备技术证明/证件', '证书', '证件'],
    other: ['专业特长', '技能特长', '专业技能', '技能擅长', '特长专长', '兴趣特长', '爱好特长', '个人特长', '个人爱好', '产妇护理', '宝宝护理', '其它', '其他', '特长', '优点', '技能'],
    workExpIntro: ['工作经历', '工作经验'],
    phone: ['联系电话', '电话号码', '手机号码', '手机号', '电话', '手机'],
    jobType: ['接单类型', '工作类型', '服务类型', '服务种类', '求职意向', '期望工种', '想找工作类型', '想找工作', '找工作类型', '工作意向', '期待的职位', '希望工作', '类型'],
    marriage: ['婚姻状况', '婚姻现状', '婚姻', '婚史', '婚否'],
    address: ['现居住地址', '现住地址', '现居地址', '现住址', '现在住址', '现在住地址', '现住地', '现住'],
    salary: ['薪资要求', '期望薪资', '期待薪资', '预期工资', '期望工资'],
    region: ['接单区域', '接单城市'],
    drive: ['会不会开车/电动车', '会不会开车', '有无驾照', '开车/骑车', '会开车', '驾照', '开车'],
    pet: ['是否接受宠物', '接受宠物', '宠物'],
    expat: ['是否接受外派', '接受外派', '外派'],
    // 附在简历末尾的补充说明：只当段落边界用（别让它并进上一条工作经历）
    remark: ['附语', '备注', '补充说明', '说明'],
  };

  // 字段行判定（单一来源 = 别名表）：标签后允许跟少量尾巴，「技能特长和能力：」「证书证件：」也算字段行，
  // 这样它们不会被当成上一条工作经历的「延续行」把正文吞掉。
  const FIELD_KEYS = [...new Set(Object.values(FIELD_ALIASES).flat())];
  const isFieldLine = (line) => FIELD_KEYS.some((k) => new RegExp('^' + k + '(?:\\s*[^:：]{0,8}[:：])').test(line));
  // 「技能特长和能力：」这种只写了标签、值在下一行的字段行（这时下一行属于该字段，不是经历正文）
  const isHeadingOnlyField = (line) => isFieldLine(line) && /[:：]\s*$/.test(nf(line));
  // 经历段落标题（它后面跟的是经历正文，不是字段值）
  const isExpSectionLabel = (line) => /^(工作经历|工作经验|家政经历)(?:\s*[（(][^）)]{1,8}[）)])?\s*[:：]?\s*(\d+\s*年)?$/.test(nf(line));
  // 装饰性分隔线（———、====、*** 等）：后面的无标签段落是自我介绍，不再并进上一条经历
  const SEP_RE = /^[-—=*_~﹌·•\s]{3,}$/;

  function cleanName(v) {
    return (v || '')
      .replace(/1[3-9]\d{9}/, '')
      .replace(/的手机号.*$/, '')
      .replace(/[（(].*$/, '')
      .replace(/[，,。.;；:：\s].*$/, '')
      .replace(/^[一-龥]{1,2}家政员/, '') // 「喻家政员喻小婵的手机号」→「喻小婵」
      .trim();
  }

  // 「类型」字段取值里出现这些词，才算“明确说了工种”。求职意向常写成一句职责描述
  // （「住家做饭做卫生，接送孩子上下学，照顾老人」），没有明确工种词的分句就只是干的活，不能当工种。
  const JOB_EXPLICIT = /钟点|白班|住家|育婴|育儿|月嫂|母婴|保姆|保洁|养老|护工|陪护|早教|幼教|家政|带孩子|带宝宝|带小孩|带娃/;

  // 单个 token → 工种（可能多个：「白班钟点」同时是白班保姆和钟点保姆）
  function classifyJob(t) {
    const hit = (re) => re.test(t);
    const out = [];
    if (hit(/钟点/)) out.push('钟点保姆');
    if (hit(/月嫂|母婴/)) out.push('月嫂');
    if (hit(/养老|老人|照顾老|护理老/)) out.push('住家养老');
    if (hit(/保洁/)) out.push('日常保洁');
    if (hit(/早教|幼教/)) out.push('早教');
    if (hit(/护工|陪护/)) out.push('护工');
    if (hit(/育婴|带(孩子|宝宝|小孩|宝|娃)/)) out.push(hit(/白班/) ? '白班育婴' : '住家育婴');
    else if (hit(/白班/)) out.push('白班保姆');
    else if (!hit(/钟点|养老|保洁|早教|护工|月嫂/) && hit(/保姆|家政|煮饭|做饭/)) out.push('住家保姆');
    return out;
  }

  // 「类型」字段取值 → 站点「主要工作」选项（育儿统一归育婴；超 8 字的描述性 token 跳过）
  // 分句里有明确工种词就只认这些分句：「住家带宝宝，做饭做卫生」只取住家育婴，
  // 免得把「做饭做卫生」「照顾老人」这类职责描述也算成一个工种。
  // 整条都没明确工种词时才退回职责推断（「整理房间，煮饭」→ 住家保姆）。
  function mapJobTypes(v) {
    if (!v) return [];
    // 剥掉括注（「想找工作类型（住家、白班、钟点）：白班钟点」里的括号只是图例）再取冒号后的正文
    const value = v.replace(/[（(][^）)]*[）)]/g, ' ').replace(/^[\s:：,，、;；]+/, '').trim();
    if (!value) return [];
    const explicit = [];
    const implied = [];
    const add = (bucket, job) => { if (!bucket.includes(job)) bucket.push(job); };
    for (let token of value.split(/[,，、;；/]/)) {
      token = token.trim();
      if (!token || token.length > 8) continue;
      const t = token.replace(/育儿/g, '育婴');
      const bucket = JOB_EXPLICIT.test(t) ? explicit : implied;
      for (const job of classifyJob(t)) add(bucket, job);
    }
    return explicit.length ? explicit : implied;
  }

  // 证书字段取值 → 站点选项候选：原始写法 + 去掉「高级/国家」前缀、「证书/证」后缀、「师/员」后缀的短写法。
  // 简历写「高级早教师证」，站点选项可能叫「早教证」，所以要给出多个候选让勾选环节逐个试。
  function certTokens(v) {
    if (!v) return [];
    const out = [];
    // 体检类项目不是证书（健康证/乙肝两对半…），而且「健康」这种短词会误命中「社群健康助理员（陪诊师）」
    const NOT_CERT = /体检|健康证|健康查体|乙肝|两对半|肝功能|胸透|艾滋病|梅毒|幽门|核酸|疫苗|化验|报告/;
    const push = (s) => {
      const t = (s || '').trim();
      if (t.length < 2 || t.length > 12 || /^号[码:]/.test(t) || /^\d+$/.test(t)) return;
      if (!out.includes(t)) out.push(t);
    };
    for (let raw of v.split(/[,，、;；。/]/)) {
      raw = raw.replace(/[（(].*$/, '').trim();
      if (!raw || raw.length > 14) continue;
      if (NOT_CERT.test(raw)) continue;
      push(raw);
      let t = raw.replace(/^(国家|高级|中级|初级|职业|专业|正规|官方)/, '');
      push(t);
      t = t.replace(/(证书|资格证|证|书)$/, '');
      push(t);
      push(t.replace(/(师|员|士|工)$/, ''));
    }
    return out;
  }

  // 站点「证书证件」字段的真实选项（2026-09 从 mate.hejmeng.com 字典接口 hm_certificate 抓取，27 项）。
  // 有了这份清单，就不用靠「谁包含谁」这种模糊命中——简历里写「育婴证/幼师证/高级早教师证」时
  // 直接归一成站点选项名去精确匹配，避免落到别的证书上。
  const CERT_OPTIONS = ['育婴师证', '母婴护理证', '催乳证', '产康证', '早教证', '小儿推拿证', '家庭管理师证', '老人护理证', '教师资格证书', '幼师资格证书', '营养师证', '驾驶证', '保育员证', '家政师证', '菲佣证', '收纳证', '护士证', '护工证', '康复师证', '社群健康助理员（陪诊师）', '保洁师', '长期照护师', '产后心理疏导师', '营养配餐师', '母乳喂养指导师', '月子膳食调理师', '无'];
  // 顺序 = 优先级：越具体的排前面（「营养配餐师」必须赢过「营养师证」，「幼儿」不能被「教师资格」抢）
  const CERT_SYNONYMS = [
    // 「无」只认整条就那么写的（防「无痛分娩」这类被误吞）
    ['无', /^(无|暂无|没有|没有证书|暂无证书|否)$/],
    ['社群健康助理员（陪诊师）', /陪诊/],
    ['营养配餐师', /配餐/],
    ['母乳喂养指导师', /母乳喂养/],
    ['月子膳食调理师', /月子餐|月子膳食|月子饮食/],
    ['产后心理疏导师', /心理疏导|产后心理/],
    ['长期照护师', /长期照护|长期护理/],
    ['小儿推拿证', /推拿/],
    ['育婴师证', /育婴|育儿/],
    ['母婴护理证', /母婴|月嫂/],
    ['催乳证', /催乳|通乳/],
    ['产康证', /产康|产后康复|产后修复/],
    ['早教证', /早教|蒙氏|早期教育/],
    ['家庭管理师证', /家庭管理|家政管理|管家/],
    ['老人护理证', /养老|老人护理|老年护理|照顾老人/],
    ['教师资格证书', /教师资格/],
    ['幼师资格证书', /幼师|幼教/],
    ['营养师证', /营养师|营养证/],
    ['驾驶证', /驾驶证|驾照/],
    ['保育员证', /保育/],
    ['家政师证', /家政师|家政员证/],
    ['菲佣证', /菲佣/],
    ['收纳证', /收纳|整理/],
    ['护士证', /护士/],
    ['护工证', /护工|陪护/],
    ['康复师证', /康复/],
    ['保洁师', /保洁/],
  ];

  // 简历里的证书写法 → 站点选项名（只回站点真有的选项）
  function certTargets(v) {
    if (!v) return [];
    const out = [];
    // 分隔符要放宽：除了逗号顿号分号斜杠，空格、加号、「和/与/及」也是常见的多证书连接写法
    for (let raw of v.split(/[,，、;；。/+＋&＆\s]+|[和与及]/)) {
      raw = raw.replace(/[（(].*$/, '').trim();
      if (!raw) continue;
      for (const [label, re] of CERT_SYNONYMS) {
        if (re.test(raw) && !out.includes(label)) { out.push(label); break; }
      }
    }
    return out.filter((x) => CERT_OPTIONS.includes(x));
  }

  const CN_MONTH = { 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10, 十一: 11, 十二: 12 };
  const monthNum = (s) => (/^\d+$/.test(s) ? +s : CN_MONTH[s] || 0);
  // 两位数年份归一：「16年」「25年2月」→ 2000 年代 + 年；30-99 → 1900 年代（家政语料里 30 年代后的都是上世纪）
  const normYear = (y) => (y && y.length === 2 ? String((+y <= 29 ? 2000 : 1900) + +y) : y);

  const SPECIAL_MONTH = { 年底: '12', 年末: '12', 年尾: '12', 元旦: '01', 元月: '01', 年头: '01', 年初: '01' };

  // 时间段：YYYY[.年/…]M月 [号日]? [-_~至到一] (YYYY[.年/…]M月[号日]?|年底/元旦/至今)
  // 组：1 开始年 2 开始月 3 开始日(带「号/日」，可能空) 4 开始特殊月(年初/年底…) 5 至今 6 结束年 7 结束特殊月 8 结束月 9 结束日 10 省略年的结束月 11 其结束日 12 正文
  // 兼容写法：「2021年10年到2023年5月」月后多写一个「年」；「2022年1月~6月」同年省略结束年（结束年回落到开始年，
  // 结束月必须带「月」字，防「6月1日-5日」这种日期区间被当成工作时段）；「2024年2月18号至2025年7月9号」带日；
  // 序号前缀允许「1,」「（1）」及 🌹🔥 等装饰 emoji
  // 年后缀的负向断言：别把「2020年底」的「年」吃掉，否则「底」落进正文、结束月丢失
  // 结束月允许「2026.7」这种点号分隔写法（不用带「月」），但纯数字必须带「月」锚点，防「8000-9000」误匹配
  const EXP_RE = /^\s*(?:(?:[（(]?\d+[)）]|[\d]+[.、，,]|[🌹🌺🌸🌷🌻🔥⭐✅✨💪🎈🍀💞❤🩷])\s*)?\s*((?:(?:19|20)\d{2}|\d{2}(?=年)))(?:[.年/、·](?![底末尾旦头初]))*\s*(?:(\d{1,2}|[一二两三四五六七八九十]{1,3})\s*月?\s*份?(\d{1,2}\s*[号日])?|(年初|年底|年末|元旦|年头))?\s*年?\s*(?:[-_~至到一]+|(?=(?:至今|现在|到现在|迄今)))\s*(?:(至今|现在|到现在|迄今)|((?:(?:19|20)\d{2}|\d{2}(?=年)))\s*(?:(?:[.年/、·](?![底末尾旦头]))\s*)?(?:(年底|年末|年尾|元旦|元月|年头)|(\d{1,2}|[一二两三四五六七八九十]{1,3})\s*月?\s*份?(\d{1,2}\s*[号日])?)?|(\d{1,2}|[一二两三四五六七八九十]{1,3})\s*月\s*份?(\d{1,2}\s*[号日])?)\s*(.*)$/u;
  // 单时间点：2023年在东莞… / 本人自2018开始… / 2019整一年，在外贸公司…（终点可能在行内：带到/做到 YYYY年M月）
  const EXP_SINGLE_RE = /^\s*(?:(?:[（(]?[①②③④⑤⑥⑦⑧⑨⑩\d]+[)）]|[\d]+[.、，,]|[🌹🌺🌸🌷🌻🔥⭐✅✨💪🎈🍀💞❤🩷])\s*)?\s*[一-龥]{0,4}?((?:(?:19|20)\d{2}|\d{2}(?=年)))(?:[.年/、·](?![底末尾旦头初]))*\s*(?:(\d{1,2}|[一二两三四五六七八九十]{1,3})\s*月\s*份?(\d{1,2}\s*[号日])?|(年初|年底|年末|元旦|元月|年头))?\s*(?:起|至今|以来|整一年|整年|全年)?\s*(?:在|从事)?(.*)$/u;
  // 行内终点：…带到2023年3月 / …做到2014年5月 / …到2024年9月份下户 / …做到2020年元旦 / …至2024年初
  const INLINE_END_RE = /[，,。；;、\s]*(?:带到|做到|直到|至|到)\s*((?:(?:19|20)\d{2}|\d{2}(?=年)))(?:[.年/、·](?![底末尾旦头]))*\s*(?:(年初|年底|年末|年尾|元旦|年头)|(\d{1,2})\s*月?\s*(?:\d{1,2}\s*[号日]?)?)?/;

  // 「一个新时段的开头」：2019年3月到/一/至/～2021年5月…（末尾接「至今/现在」也算；允许序号前缀与带日写法）
  // 年-月分隔允许 、·（「2019、2月」「2020·12月」是手机输入常见形态）
  const EXP_HEAD_RANGE_RE = /^(?:(?:[（(]?\d+[)）]|[\d]+[.、，,])\s*)?(?:(?:19|20)\d{2}|\d{2}(?=年))\s*(?:[.年/、·](?![底末尾旦头]))*\s*(?:(?:\d{1,2}|[一二两三四五六七八九十]{1,3})\s*月?\s*(?:\d{1,2}\s*[号日]?)?|年初|年底|年末|元旦|年头)?\s*年?\s*(?:[-_~至到一]+|(?=(?:至今|现在|到现在|迄今)))\s*(?:(?:19|20)\d{2}|\d{2}(?=年)|至今|现在|到现在|迄今|(?:\d{1,2}|[一二两三四五六七八九十]{1,3})\s*月(?:份)?(?:\s*\d{1,2}\s*[号日]?)?)/;

  // 一条行里塞了多段经历（「…。2024年7月一2025年8月…，2025年10月一2026年8月…」）时先切开再逐段解析。
  // 在「句末标点/逗号顿号 + 空白」之后切开（空白长短不限，防「。 2020年」「， 2023年」漏拆）；
  // 「1, 2023年…」「2、2013年…」这种有序号的列表项，前面不是标点也切。其余情况不切，避免把正文里提到的年份误当新经历。
  function splitExpLine(line) {
    // 两位年简写区间先展开（「19至21年…」→ 2019~2021年…），否则行首已匹配后整段会粘进正文
    line = line.replace(/(?<![0-9])(?<![0-9]{3})(\d{2})至(\d{2})(?=年)/g, (m, a, b) => normYear(a) + '~' + normYear(b));
    const out = [];
    let start = 0;
    for (let i = 1; i < line.length; i++) {
      const rest = line.slice(i).replace(/^\s+/, '');
      if (!/^(?:(?:[（(]?\d+[)）]|[\d]+[.、，,])?\s*(?:(?:19|20)\d{2}|\d{2}(?=年))|[一-龥]{2,8}?(?:(?:19|20)\d{2}|\d{2}(?=年)))/.test(rest)) continue;
      const numbered = /^(?:[（(]?\d+[)）]|[\d]+[.、，,])\s*(?:(?:19|20)\d{2}|\d{2}(?=年))/.test(rest);
      let j = i - 1;
      while (j >= 0 && /\s/.test(line[j])) j--;
      const strong = !numbered && j >= 0 && /[。！？；;]/.test(line[j]);
      const weak = !numbered && j >= 0 && /[，,、]/.test(line[j]);
      // 「做辅食2023年10月一2024年7月…」：描述直接粘在时段前（无标点），切开——前半算描述残行
      const gluedDesc = !numbered && !strong && !weak
        && /^[一-龥]{2,6}?(?:19|20)\d{2}\s*年?\s*(?:\d{1,2}\s*月?)?\s*[-_~至到一]+\s*(?:(?:19|20)\d{2}|至今|现在)/.test(rest);
      // 「…在药店工作     2019、2月一2020·12月…」：空白分隔 + 前面是中文正文（不是带到/做到的连接句）、
      // 紧跟一个完整时段头 → 也切。行首已有自己时段的段不受影响（从头切到该点为止）
      const gluedHead = !numbered && !strong && !weak && j >= 0 && /[一-龥]/.test(line[j])
        && !/[带到做到直至一\-_~至到]/.test(line[j]) && EXP_HEAD_RANGE_RE.test(rest)
        && !/(?:19|20)\d{2}年?$/.test(line.slice(0, j + 1)); // 前面的「2021年」没完，「10年」是它的月不是新段头
      if (!numbered && !strong && !weak && !gluedDesc && !gluedHead) continue;
      // 「，2020年猎得中海花城湾…」：逗号后是单点时间+干活描述，也算新段（要有干活动词，防「，2020年疫情…」误拆）
      // 「，2021在安徽淮南做住家保姆…」：年份后不带「年」、紧跟干活动词，同样是新段（防护：出生/疫情/的时候不当段头）
      const singleHead = weak && (/^(?:(?:19|20)\d{2}|\d{2})\s*年(?=\s*\d{0,2}\s*月?\s*[一-龥0-9])/.test(rest)
          || /^(?:19|20)\d{2}(?=\s*(?:在|做|带|煮|照顾|接送|从事|上户))/.test(rest))
        && /在|做|带|煮|照顾|接送|饭|卫生|单|宝|孩|老/.test(rest.slice(0, 24))
        && !/^(?:(?:19|20)\d{2}|\d{2})\s*年?\s*(?:\d{1,2}\s*月\s*)?(?:\d{1,2}\s*[号日]\s*)?[一-龥]{0,3}(?:下户|离开|结束|离职|完工)/.test(rest)
        && !/^(?:19|20)\d{2}\s*年?\s*(?:\d{1,2}\s*月?\s*)?[一-龥]{0,4}(?:出生|疫情|的时候|那年|前)/.test(rest);
      if (weak && !EXP_HEAD_RANGE_RE.test(rest)
        && !/^[一-龥]{0,8}?(?:(?:19|20)\d{2}|\d{2}(?=年))\s*年?\s*[-_~至到一]+\s*(?:(?:19|20)\d{2}|\d{2}(?=年)|至今|现在)/.test(rest)
        && !singleHead) continue;
      const restCore = rest.replace(/^[一-龥]{0,8}?(?=(?:19|20)\d{2})/, '');
      if (!EXP_RE.test(restCore) && !EXP_SINGLE_RE.test(restCore)) continue;
      out.push(line.slice(start, i));
      start = i;
    }
    out.push(line.slice(start));
    return out.filter((s) => s.trim());
  }

  const looksLikeExperience = (l) => EXP_RE.test(l) || EXP_SINGLE_RE.test(l);
  // 嵌在自我介绍里的「从业概览句」（如「本人从2022年进入母婴护理行业工作到现在」「我从2018年开始从事母婴行业」），仅保留在自我介绍中，不拆成工作经历
  const isCareerOverview = (l) => !EXP_RE.test(l) && /^(?:.*?(?:本人|我))?(?:自|从)?(?:19|20)\d{2}\s*年.*?(?:进入|从事|入行|开始做).{0,10}(?:行业|家政|母婴|护理|育婴|月嫂|保姆)/.test(l);

  // 「自我评价/自我介绍」的标签（单一来源：别名表 + 常见变体）。冒号可省略：
  // 育天使等模板直接写「个人评价性格随和，好沟通…」，标签和正文之间没有标点。
  // 长词排前面（正则 alternation 先匹配谁）：「性格」这种短词垫最后，免得抢走「性格特点」。
  // 兼容「15：性格特点/自我评价 : 良好」——标签可带序号前缀、可叠「/自我评价」后缀。
  const SELF_LABELS = '自我介绍以及经验|自我介绍及经验|自我介绍及评价|自我评价|自我介绍|自我简介|个人简介|个人评价|个人简述|个人介绍|个人性格|自我描述|自我评鉴|自我总结|个人自述|本人评价|个人优点与评价|推荐理由|自我推荐|我本人性格|性格评价|性格特点|本人性格|性格爱好|性格特长|我的优势|特点和擅长|自我评定|性格';
  const SELF_LABEL_RE = new RegExp(`^\\s*(?:[（(]?\\d{1,2}[)）]?\\s*[:：.、,，]?\\s*)?(${SELF_LABELS})(?:\\s*[/／]\\s*(?:自我评价|自我介绍|自我简介))?\\s*([:：]?)\\s*(.*)$`);
  const KEEP_NO_COLON_SELF = /^(本人性格|我本人性格|个人性格|性格)$/;
  // 行级去重（同一段被两种排版都收进来时只留一份）
  function dedupeLines(arr) {
    const seen = new Set();
    const out = [];
    for (const l of arr) {
      const k = l.replace(/\s/g, '');
      if (!k || seen.has(k)) continue;
      seen.add(k);
      out.push(l);
    }
    return out;
  }

  // 自我评价：优先取简历里「自我评价 / 自我介绍 / 个人简介…」标签后面的原文。
  // 两种排版都支持：① 标签后同一行；② 标签独占一行、正文在后面段落（遇到下一个字段行/分隔线/经历行就停）。
  function extractSelfEval(lines) {
    const out = [];
    const claimed = new Set(); // 已被上面标签收作续写的行，不再当标签行解析（防「性格…」行被收两遍）
    for (let i = 0; i < lines.length; i++) {
      if (claimed.has(i)) continue;
      const rawL = nf(lines[i]);
      const m = rawL.match(SELF_LABEL_RE);
      if (!m) continue;
      const inline = (!m[2] && KEEP_NO_COLON_SELF.test(m[1])) ? rawL.trim() : (m[3] || '').trim();
      if (inline) out.push(inline);
      // 同一行写了开头、后面还有续写的，继续往下收，直到下一个字段/分隔线/经历行/经历段落标题
      for (let j = i + 1; j < lines.length; j++) {
        const l = lines[j];
        // 「个人优势」这类光杆小标题（无标点无冒号的 2~8 个汉字）也是边界，防自我评价吞掉下一个段落；
        // 只在本行后面还有内容时才当标题（ resume 末句也常常是不带句号的短句，不能误伤）
        if (isFieldLine(l) || isExpSectionLabel(l) || SEP_RE.test(l) || (looksLikeExperience(l) && !isCareerOverview(l)) || /^[^，。:：\s]{0,4}?(?:工作经历|工作经验|家政经历|家政履历|工作履历|从业经历)/.test(nf(l))
          || /[:：]\s*[^0-9]{0,8}(?:19|20)\d{2}/.test(l)
          || (/^[一-龥]{2,8}$/.test(nf(l)) && lines.slice(j + 1).some((x) => x.trim()))) break;
        claimed.add(j);
        out.push(l.trim());
      }
    }
    const text = dedupeLines(out).join('\n');
    // 「自我评价：无」这种占位写法不算内容，交给兜底组装
    return /^(无|暂无|没有|略|略过|无内容)[。.、]?$/.test(text.trim()) ? '' : text;
  }

  // ---------- 消息级包装归一（M3）：微信导出的【笔记】卡片、聊天记录转发、[引用] 包裹、
  // 行内多标签（整份简历塞一行）统统还原成普通「标签: 值」行。只动结构、不改文字。 ----------
  const EMOJI_HEAD_RE = /^[🌹🌺🌸🌷🌻🔥⭐✅✨💪🎈🍀💞❤🩷🌞💐✔☑\s　]+/u;
  const FIELD_KEY_ESC = FIELD_KEYS.map((k) => k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    .sort((a, b) => b.length - a.length);
  // 段落型字段：值里可能合法出现「电话：」「地址：」等冒号标签，行内切开时以它们开头就不切（防误拆正文）
  const PARA_FIELD_RE = new RegExp('^(?:' + SELF_LABELS + '|' +
    [...FIELD_ALIASES.other, ...FIELD_ALIASES.remark, ...FIELD_ALIASES.workExpIntro,
     ...FIELD_ALIASES.family, ...FIELD_ALIASES.taste, ...FIELD_ALIASES.custEval].join('|') + ')\\s*[:：]?');
  // 边界不做在正则里（「自我简介:姓名:陈梅莲」里第二个标签前面只有上一个标签的冒号），
  // 由代码靠「≥2 个匹配」+ 段落型字段间距守卫来防误拆正文。
  const INLINE_LABEL_RE = new RegExp('((?:' + FIELD_KEY_ESC.join('|') + '|' + SELF_LABELS + ')[ 　]*[:：])', 'g');

  function normalizeCards(text) {
    let t = text;
    // 1) 行首包装标记：【笔记】/【链接】卡片、聊天记录转发（标记本身不含简历信息）
    t = t.replace(/^[ \t]*(?:\[笔记\]|\[链接\]|\[(?:转发的聊天记录|聊天记录)\][^\n]*?聊天记录)[ 　]*/gm, '');
    // 2) 行内 [引用 发送人：原文] 包裹 → 原文（保留包裹外的上下文；发送人名里不允许冒号/]）
    t = t.replace(/\[引用[ 　][^：:\]\[]{1,24}[:：]([^\]]*)\]/g, '$1');
    // 3) 【标签】→ 标签：已知字段/自我评价标签剥成「标签:」；其余保持原样（别动值里的【本科汉语言文学】这类说明）
    t = t.replace(/【([^】]{1,12})】[ 　]*[:：]?/g, (m, inner) => {
      const k = inner.trim();
      return (FIELD_KEYS.includes(k) || new RegExp('^(?:' + SELF_LABELS + ')$').test(k)) ? k + ':' : m;
    });
    // 4-6) 逐行处理：发送者前缀、行内多标签切开、emoji 前缀、无冒号标签
    const out = [];
    for (let line of t.split('\n')) {
      line = line.trim();
      if (!line) { out.push(''); continue; }
      // 4) 聊天记录发送者前缀行「富贵: 个人简历」「一帆风顺: 姓名…」→ 剥「xxx: 」。
      //    字段行绝不剥：别名后一般全角冒号紧贴值，不带空格（半角冒号+空格才是发送者形态）
      const sp = line.match(/^([^:：\s]{2,12})[:：][ 　](?=[一-龥])/);
      if (sp && !FIELD_KEYS.includes(sp[1]) && !isFieldLine(line)) line = line.slice(sp[0].length);
      // 5) 行内多标签切开：「姓名: 王阿姨 性别: 女 …」整行一份简历 → 逐标签换行。
      //    段落型字段（自我评价/特长/备注/经历…）开头的行默认不切——值里的「电话：」是正文不是标签；
      //    但「自我简介:姓名:陈梅莲」这种标签后面紧跟另一个标签（间距 <8 字）的说明是空壳标签，照切
      {
        const ms = [...line.matchAll(INLINE_LABEL_RE)];
        if (ms.length >= 2) {
          const paraStart = PARA_FIELD_RE.test(line);
          const firstEnd = ms[0].index + ms[0][0].length;
          const gap = paraStart ? line.slice(firstEnd, ms[1].index + (/^[ 　]/.test(ms[1][0]) ? 1 : 0)).trim() : '';
          if (!paraStart || gap.length < 8) {
            const parts = [];
            let last = 0;
            for (const mm of ms) {
              const idx = mm.index + (/^[ 　]/.test(mm[0]) ? 1 : 0);
              parts.push(line.slice(last, idx));
              last = idx;
            }
            parts.push(line.slice(last));
            for (const p of parts) if (p.trim()) out.push(p.trim());
            continue;
          }
        }
      }
      // 6) emoji 前缀：后面跟着字段标签/自我评价标签/经历标题才剥（经历行首的装饰 emoji 留给 EXP_RE）
      const stripped = line.replace(EMOJI_HEAD_RE, '');
      if (stripped !== line && !stripped.startsWith('20') && !stripped.startsWith('19') && stripped.length >= 2 &&
          (isFieldLine(stripped) || /^(?:工作经历|工作经验|家政经历)/.test(stripped) ||
           new RegExp('^(' + SELF_LABELS + ')[ 　]*[:：]?').test(stripped))) line = stripped;
      // 7) 无冒号标签：「姓名   曾芝凤」「体重，98斤」这类空格/逗号分隔的字段行 → 补冒号
      if (!/[:：]/.test(line)) {
        const nc = line.match(new RegExp('^(' + FIELD_KEY_ESC.join('|') + ')[ 　]{2,}(\\S.*)$'));
        if (nc) line = nc[1] + ': ' + nc[2];
      }
      out.push(line);
    }
    return out.join('\n');
  }

  function parseHeight(v) {
    const m = v.match(/(\d+(?:\.\d+)?)/);
    if (!m) return '';
    let n = parseFloat(m[1]);
    if (n < 3) n = Math.round(n * 100); // 1.55 米 -> 155 cm
    return String(Math.round(n));
  }

  function parseResume(raw) {
    const text = normalizeCards(normalizeText(raw));
    // 去掉行首的【】标题括号，如「【自我评价】：xxx」「[特色菜]xxx」→「自我评价：xxx」「特色菜：xxx」。右括号可能是半角（语料里出现过「【个人性格]」）
    const rawLines = text.split(/\r?\n/)
      .map((s) => s.trim()
        .replace(/^[【\[](.+?)(?:】|\])\s*[:：]?/, '$1：')
        .replace(/^[\[〔【『「]+/, '').replace(/[\]〕】』」]+$/, '')
        .replace(/^[（(]?\d{1,2}[)）.、,，](?=[一-龥])/, ''))
      .filter(Boolean);
    // 手机输入常把字段名折断（「学」⏎「历:初中」）：只有拼起来正好是一个字段标签行时才合并
    const mergedLines = [];
    for (let i = 0; i < rawLines.length; i++) {
      const cur = rawLines[i], next = rawLines[i + 1];
      if (next && cur.length <= 2 && /^[一-龥]+$/.test(cur) && isFieldLine(cur + next)) { mergedLines.push(cur + next); i++; }
      else mergedLines.push(cur);
    }
    // 行内无标点粘连字段切分（如「会骑电动车饭菜口味: 广东菜」「辅食制作擅长菜系:家常菜」）
    const INLINE_FIELD_SPLIT_RE = /(?<=\S)(?=(?:饭菜口味|做菜口味|做饭口味|拿手菜系|擅长菜系|自我评价|自我介绍|个人简介|个人评价|个人特长|个人优势|个人优点与评价|技能特长|专业技能|家庭情况|工作经历|工作经验|工作年限|期望工种|擅长语种|语言能力|语言种类|证书证件|技能证书|客户评价|顾客评价)\s*[:：])/g;
    const lines = [];
    for (const l of mergedLines) {
      for (const seg of l.split(INLINE_FIELD_SPLIT_RE)) {
        const t = seg.trim();
        if (t) lines.push(t);
      }
    }
    // 「…下户。个人评价性格随和…」：评价标签夹在经历正文同一行里时拆开——
    // 前半（到句号为止）仍算经历正文，标签起的新行交给自我评价（不加这句它会被并进最后一条经历）。
    // 标签前是句读，或标签紧跟汉字且带冒号（「…相处和睦自我评价: 我做事认真…」没有标点也拆）。
    // 无冒号形态只允许「个人评价/自我介绍」这类动宾式标签；「本人性格/性格」是名词短语
    // （「彭阿姨，本人性格温顺」「成熟稳重，性格开朗」），无冒号不许拆，防把正文劈成两段。
    const SELF_SPLIT_NOCOLON = '自我介绍以及经验|自我介绍及经验|自我介绍及评价|自我评价|自我介绍|自我简介|个人简介|个人评价|个人简述|个人介绍|自我描述|自我评鉴|自我总结|个人自述|本人评价|个人优点与评价|推荐理由|自我推荐|我的优势|特点和擅长|自我评定';
    const SELF_SPLIT_RE = new RegExp(`([。！？!?；;，,])\\s*(${SELF_SPLIT_NOCOLON})\\s*[:：]?|([。！？!?；;，,])\\s*(${SELF_LABELS})\\s*[:：]|([一-龥])(?=(${SELF_LABELS})\\s*[:：])`);
    for (let i = lines.length - 1; i >= 0; i--) {
      const m = lines[i].match(SELF_SPLIT_RE);
      if (!m) continue;
      const cut = m.index + 1; // 句读/尾字留在前半，标签起新行交给自我评价
      const rest = lines[i].slice(cut).trim();
      lines.splice(i, 1, lines[i].slice(0, cut), ...(rest ? [rest] : []));
    }

    const r = {
      name: cleanName(grab(lines, FIELD_ALIASES.name)),
      gender: grab(lines, FIELD_ALIASES.gender),
      birth: grab(lines, FIELD_ALIASES.birth),
      age: '',
      height: parseHeight(grab(lines, FIELD_ALIASES.height)),
      weight: grab(lines, FIELD_ALIASES.weight),
      nativePlace: grab(lines, FIELD_ALIASES.nativePlace),
      education: grab(lines, FIELD_ALIASES.education),
      zodiac: grab(lines, FIELD_ALIASES.zodiac),
      nation: grab(lines, FIELD_ALIASES.nation),
      family: grab(lines, FIELD_ALIASES.family),
      language: grab(lines, FIELD_ALIASES.language),
      taste: grabBlock(lines, FIELD_ALIASES.taste),
      expYears: grab(lines, FIELD_ALIASES.expYears),
      eduSkill: grabBlock(lines, FIELD_ALIASES.eduSkill),
      custEval: grabBlock(lines, FIELD_ALIASES.custEval),
      selfEval: extractSelfEval(lines),
      cert: grab(lines, FIELD_ALIASES.cert),
      other: grabBlock(lines, FIELD_ALIASES.other),
      workExpIntro: grab(lines, FIELD_ALIASES.workExpIntro),
      phone: '',
      jobType: mapJobTypes(grab(lines, FIELD_ALIASES.jobType)),
      marriage: grab(lines, FIELD_ALIASES.marriage),
      address: grab(lines, FIELD_ALIASES.address),
      salary: grab(lines, FIELD_ALIASES.salary),
      region: grab(lines, FIELD_ALIASES.region),
      drive: grab(lines, FIELD_ALIASES.drive),
      pet: grab(lines, FIELD_ALIASES.pet),
      expat: grab(lines, FIELD_ALIASES.expat),
      remark: grab(lines, FIELD_ALIASES.remark),
      experiences: [],
    };
    // 年龄清洗：「52岁135…宋小妍带小月龄」→「52岁」；日期型出生值（1968.10.26）保留原样
    const ageRaw = grab(lines, FIELD_ALIASES.age);
    // 「年龄:，44岁」这种前面带标点、后面粘字的都要取到纯年龄；取不到就保留原值（可能写的是出生日期）
    const am = ageRaw.match(/(\d{1,3})\s*岁/);
    r.age = am ? am[1] + '岁' : ageRaw;
    // 多张证书分散在多个标签下（「技能证书：…」+「学历证书：…」）→ 逐证书标签行取值合并
    const CERT_KEYS_ESC = FIELD_ALIASES.cert.map((k) => k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
      .sort((a, b) => b.length - a.length);
    for (const l of lines) {
      const cm = nf(l).match(new RegExp('^(' + CERT_KEYS_ESC.join('|') + ')\\s*[:]?\\s*(.+)'));
      if (!cm || !cm[2]) continue;
      const v = cm[2].replace(/[,，.。:：]$/, '').trim();
      if (/^(?:号[码]?\s*[:：]?\s*)?\d{6,}$/.test(v)) continue;
      const toks = r.cert ? r.cert.split(/[,，、;；。/+＋&＆\s]+|[和与及]/) : [];
      if (v && v.length <= 40 && !toks.includes(v) && !r.cert.includes(v)) r.cert = r.cert ? r.cert + '，' + v : v;
    }
    // 证书兜底：证书写在非证书标签里（「技能特长：…C1驾驶证」「经过培训，获取母婴护理，育婴师证书」）时，
    // 按「证-词 / 证书关键词」扫描全文补取；「无/未/没有」紧跟其前的是否定句，不算（「无驾驶证」≠ 有驾驶证）。
    // 证-词分支任何含「证」的行都查；关键词分支（催乳/产康…不带「证」字）要求行里有证书声明词——
    // 纯培训描述（「经过高级月嫂，催乳，产康等技术培训」里的「辩证」会误触发证字）不算持证的声明
    if (!r.cert) {
      const hits = [];
      const KW = /[一-龥]{2,8}证|母婴护理|催乳|产康|产后康复|产后修复|小儿推拿|养老护理|老人护理|收纳|营养配餐|母乳喂养|月子餐|月子膳食|陪诊|配餐/;
      for (const l of lines) {
        const hasCertWord = /证/.test(l);
        const hasClaim = /证书|证件|获取|持有|考取|获得|考了/.test(l);
        if (!hasCertWord && !hasClaim) continue;
        for (const mm of l.matchAll(new RegExp(KW.source, 'g'))) {
          if (/证$/.test(mm[0]) && !hasCertWord) continue;
          if (!/证$/.test(mm[0]) && !hasClaim) continue;
          if (/[无未]$/.test(l.slice(Math.max(0, mm.index - 2), mm.index))) continue;
          if (certTargets(mm[0]).length && !hits.includes(mm[0])) hits.push(mm[0]);
        }
      }
      if (hits.length) r.cert = hits.join('，');
    }
    // 「证件号码：4528…」是身份证不是证书，别当证书去勾选
    if (/^(?:号[码]?\s*[:：]?\s*)?\d{6,}$/.test(r.cert)) r.cert = '';
    r.certs = certTokens(r.cert);

    // 电话：先找带标签的（排除身份证/证件号行），再找无标签的独立行/同行
    const phoneLines = lines.filter((l) => !/身份证|证件号|银行卡/.test(l));
    const phoneVal = grab(phoneLines, FIELD_ALIASES.phone);
    const pm = phoneVal.match(/1[3-9]\d{9}/);
    if (pm) r.phone = pm[0];
    else {
      for (const line of phoneLines) {
        const m = line.match(/(?<!\d)(1[3-9]\d{9})(?!\d)/);
        if (m) { r.phone = m[1]; break; }
      }
    }

    // 姓名兜底：labeled 姓名无效（空/超长/脱敏「X家政员」）时，从「X的手机号」「名字+电话」「电话+名字」、独立短行取名
    // 号码后的 2-3 字常粘着动词/地名（「宋小妍带小月龄」→「宋小妍」），按停用字裁尾
    const NAME_TAIL_STOP = /[带做接在找会住想干上学去到有主帮照看管洗煮]/;
    const trimNameTail = (s) => {
      for (let i = 2; i < s.length; i++) if (NAME_TAIL_STOP.test(s[i])) return s.slice(0, i);
      return s;
    };
    const validName = (s) => /^[一-龥]{2,4}$/.test(s || '') && !/(阿姨|家政员)$/.test(s);
    // 脱敏标签要从原始取值里认（cleanName 已经把它剥掉了）
    const rawName = grab(lines, FIELD_ALIASES.name);
    const masked = rawName.match(/^([一-龥]{1,2})家政员/);
    if (!validName(r.name)) {
      const cands = [];
      const push = (n, prio) => {
        const t = trimNameTail(n || '');
        if (!/^[一-龥]{2,4}$/.test(t)) return;
        if (/(阿姨|家政|家政员)$/.test(t)) return;
        // 标签词（「客户姓名：」的「客户」）和动词开头（「接不带睡的」）都不是名字
        if (/^(接|在|带|做|找|上|钟点|手机|电话|姓名|名字|籍贯|年龄|身高|体重|类型|学历|民族|家政|语言|生肖|婚姻|烹饪|口味|技能|证书|证件|评价|自我|特长|其它|其他|健康|工资|薪资|区域|开车|宠物|外派|要求|意向|现住|现居|地址|休息|时间|背景|家庭|子女|婚史)/.test(t)) return;
        cands.push({ n: t, prio });
      };
      push(trimNameTail(rawName), 1); // 标签取值裁尾（「蒙芸菲住市桥桥南…」→ 蒙芸菲）
      // 「谢谢[握手]王雁容的手机号」：文字表情剥掉后「谢谢」会粘在名字前，客气话不能进名字
      const mA = text.match(/(?:谢谢|感谢|多谢|麻烦了?)?([一-龥]{2,4})的手机号/);
      if (mA && !/阿姨|大姐|姐|老师|先生|女士/.test(mA[1])) push(mA[1], 1);
      for (const line of phoneLines) {
        const phoneAt = line.search(/1[3-9]\d{9}/);
        if (phoneAt < 0) continue;
        // 「邱晓莲，52岁，初中，广东人，136…」「李志晴，51，广东，月嫂，158…」：带号码的行以 2-3 个汉字开头
        // （紧跟逗号/空白）就是名字。块清单挡字段标签、「微信：」「个人简历」、地名/工种/籍贯词。
        const NAME_BLOCK = '姓名|名字|性名|电话|手机|性别|年龄|民族|学历|籍贯|婚姻|属相|生肖|微信|微同号|邮箱|阿姨|大姐|老师|先生|女士|个人简历|简历|阿姨推荐|基本情况|联系|联系电' +
          '|广东|广西|湖南|湖北|河南|河北|山东|山西|四川|重庆|福建|江西|云南|贵州|陕西|甘肃|安徽|江苏|浙江|黑龙江|辽宁|吉林' +
          '|广州|深圳|东莞|佛山|珠海|中山|惠州|清远|肇庆|云浮|汕头|湛江|茂名|韶关|梅州|汕尾|河源|阳江|揭阳|潮州|南宁|番禺|花都|增城' +
          '|育婴|育儿|月嫂|保姆|钟点|白班|住家|家政|养老|保洁|早教|护工|上午|下午|晚上|可以|不带|无|暂无';
        // 籍贯/工种词可以「连跳」：「湖南谢红姗 155…」「广西植金芳43岁…」「育婴黄锦华43…」——
        // 跳过开头的一个或多个块词，其后紧跟的 2-3 个汉字才是名字
        const NAME_GEO = '广东人|广西人|湖南人|湖北人|河南人|河北人|山东人|山西人|四川人|重庆人|福建人|江西人|云南人|贵州人|陕西人|甘肃人|安徽人|江苏人|浙江人|辽宁人|吉林人|黑龙江人|广东|广西|湖南|湖北|河南|河北|山东|山西|四川|重庆|福建|江西|云南|贵州|陕西|甘肃|安徽|江苏|浙江|辽宁|吉林|黑龙江' +
          '|广州|深圳|东莞|佛山|珠海|中山|惠州|清远|肇庆|云浮|汕头|湛江|茂名|韶关|梅州|汕尾|河源|阳江|揭阳|潮州|南宁|番禺|花都|增城' +
          '|育婴|育儿|月嫂|保姆|钟点|白班|住家|家政|养老|保洁|早教|护工|上午|下午|晚上';
        const skipGeo = line.match(new RegExp('^(?:' + NAME_GEO + ')+([一-龥]{2,3})(?=[，,、\\s\\d]|$)'));
        if (skipGeo) push(skipGeo[1], 1);
        const atLineStart = line.match(new RegExp('^(?!(' + NAME_BLOCK + '))([一-龥]{2,3})(?=[，,、\\s]|$)'));
        if (atLineStart) push(atLineStart[2], 1);
        // 「姓名：许家政员13900000001许小雅番禺市桥」：紧挨号码前的「X家政员」是脱敏标签，号前那段不能当名字，真名在号后
        const preSeg = line.slice(0, phoneAt);
        const prefixIsMasked = /家政员\s*\d{0,4}\s*$/.test(preSeg);
        if (!prefixIsMasked) {
          // 名字优先按 3 字取（2-3 字为常见名，4 字多为名字+地名粘连，如「韦利富白云嘉和望岗159…」）；
          // 名字与号码之间允许隔标点/年龄/籍贯等混杂小段（「廖明菲，电话微同号139…」「李志晴，51，广东，月嫂，158…」，至多 2 段）。
          // 捕获带负向断言——「姓名，秦晓蓉139…」行首的标签词不能被当成名字，否则它会一口吞掉真名+号码
          const beforeCand = [...line.matchAll(new RegExp('(?:^|[\\s，,、:：])(?!(' + NAME_BLOCK + '))([一-龥]{3}|[一-龥]{2})(?:[，,、\\s:：]?\\d{0,4}[一-龥]{0,6}){0,2}?(?=1[3-9]\\d{9})', 'g'))]
            .map((x) => x[2]).find((n) => !FIELD_KEYS.includes(n) && !/^(阿姨|大姐|老师|先生|女士)$/.test(n));
          if (beforeCand) push(beforeCand, 1);
        }
        // 「贺小兰姓名：贺家政员13900000004…」：名字在行首，后面才是脱敏标签
        const atStart = line.match(/^([一-龥]{2,3})(?=[^\s]*?(?:姓名|名字|家政员|的手机号))/);
        if (atStart) push(atStart[1], 1);
        const after = line.match(/1[3-9]\d{9}\s*([一-龥]{2,3})/);
        if (after) push(after[1], prefixIsMasked ? 0 : 1);
      }
      // 独立短行姓名（无「姓名：」标签，如首行孤零零一个名字；或「舒小萍育儿」这种名字+工种）
      for (const line of lines.slice(0, 8)) {
        const role = line.match(/^([一-龥]{2,3})(?:阿姨|育儿|育婴|保姆|月嫂|钟点|保洁|护工)$/);
        if (role) { push(role[1], 1); continue; }
        if (/^[一-龥]{2,4}$/.test(line) && !/^(阿姨|手机|电话|钟点|白班|住家|上午|下午|育儿|育婴|保姆|月嫂|养老|保洁|早教|个人简历|个人简介|自我简介|自我介绍|阿姨推荐|基本情况|技能特长|工作经验|工作经历|语言能力|烹饪能力|自我评价|家庭情况)/.test(line)) push(line, 1);
      }
      cands.sort((a, b) => a.prio - b.prio); // 稳定排序：同优先级保持原插入顺序
      const names = cands.map((c) => c.n);
      // 脱敏卡片优先取与标签同姓的候选，取不到就不猜（宁可留空，也不填「X家政员」这类假名）
      const pick = masked ? names.find((n) => n[0] === masked[1][0]) : names[0];
      if (pick) r.name = pick;
      else if (!/^[一-龥]{2,4}$/.test(r.name || '') || /家政员/.test(r.name)) r.name = '';
    }

    const tailLines = []; // 最后一条分隔线之后、又不属于任何经历的文字（❤️ 结尾寄语等）
    const freeLines = []; // 未被任何字段/经历认领的自由文本（用于无标签纯自我介绍兜底）
    let afterSep = false;
    let afterField = false; // 上一行是「技能特长和能力：」这类字段标题 → 紧随的正文属于该字段，不是经历延续
    let inExpSection = false; // 是否处于「工作经历：」段落标题之后
    // 还没归属的正文行。正常排版里它是上一条经历的延续；
    // 「描述在前、时间在后」的排版（番禺…带4个月宝宝。⏎2020.02-2021.06）里它属于下一条经历。
    let pending = []; // { text, tail }：tail=分隔线之后的零散文字（属于结尾寄语，不是经历正文）
    const claimPending = () => { const t = pending.map((x) => x.text).join(' ').trim(); pending = []; return t; };
    const flushPending = () => {
      if (!pending.length) return;
      const items = pending;
      pending = [];
      const last = r.experiences[r.experiences.length - 1];
      for (const it of items) {
        if (!it.text) continue;
        if (it.tail) tailLines.push(it.text);
        else if (last) last.body = (last.body ? last.body + ' ' : '') + it.text;
        else freeLines.push(it.text);
      }
    };
    // 经历段落标题的剥标签正则：标签尾巴可能很长（「工作经历（需要详细工作时间，地址，内容）：」），
    // 统一剥到第一个数字为止；剥剩的非数字尾巴是工龄/模板说明，不是经历正文，直接丢弃
    const EXP_LABEL_STRIP_RE = /^(?:(?:[（(]?\d+[)）.]|[\d]+[.、，,])\s*)?(?:工作经历|工作经验|家政经历|家政履历|工作履历|从业经历|家政经验|工作简介|工作\/家政经历)\s*[:：]?([^0-9]{0,40})/;
    // 经历正文后面粘着的非经历杂行（薪资/备注/证件类）：见到就收口，别并进上一条经历
    const EXP_JUNK_RE = /(?:薪资|工资|备注|附语|附注|说明|微信|身份证|体检|健康证|户口|居住证|银行卡|驾照|证书|证件|菜系|擅长)[:：!！]|^(?:备注|说明|附语|附注)/;
    const expQueue = [];
    for (const rawLine of lines) {
      // 出生/毕业/身份证行不参与经历匹配。只挡「像出生/毕业/身份证记录」的行：
      // 「2025年从刚出生至3个月，由妈妈带回下户」这种行确实是经历，且「孩子从出生起…」「大专毕业，可以辅导…」等长句不应整行跳过
      const auxRange = /[-_~至到一]+\s*(?:19|20)\d{2}|至今|现在|迄今/.test(rawLine);
      if (!EXP_RE.test(rawLine) && !auxRange && /(?:出生|毕业|身份证).{0,12}(?:19|20)\d{2}|^(?:出生|毕业|身份证)/.test(rawLine)) continue;
      if (SEP_RE.test(rawLine)) { flushPending(); afterSep = true; inExpSection = false; continue; }
      // 自我评价/个人评价类标签行（可无冒号）：正文由 extractSelfEval 统一收取，绝不并进经历。
      // 标签后的段落（无论标签是否带正文）都属该字段：复用 afterField 机制跳过，否则续写段会重复并进经历
      const sm = rawLine.match(SELF_LABEL_RE);
      if (sm) { flushPending(); afterField = true; inExpSection = false; continue; }
      // 经历段落标题（可无冒号）：它前面攒的无标签行是页头/字段信息，不是哪条经历的描述，清掉
      if (isExpSectionLabel(rawLine)) { flushPending(); afterField = false; inExpSection = true; continue; }
      // 剥离行首「工作经历：」类标签（时间段与标签同在一行时，如「工作经历：2018年至2019年…」）
      const stripped = rawLine.replace(EXP_LABEL_STRIP_RE, '');
      // 「工作经历:3年」这种是工龄不是经历段落：整行是字段行、剥掉标签后又不像经历 → 当边界。
      // 但「特长专长：2012年—2013年…」这种把整段经历塞进别的字段行的，剥到冒号后按经历解析
      if (isFieldLine(rawLine) && !looksLikeExperience(stripped)) {
        let afterColon = rawLine.replace(/^[^:：]{1,15}[:：]\s*/, '');
        // 工龄尾巴挡在时段前（「工作经验：13年家政经验，2013-2016年…」）：剥掉「N年…，」再判
        if (!looksLikeExperience(afterColon)) {
          const am = afterColon.match(/^\d{1,2}\s*年[^,，、。；]{0,15}[,，、.]\s*(?=((?:19|20)\d{2}))/);
          if (am) afterColon = afterColon.slice(am[0].length);
        }
        // 年龄/证件/学历类字段后面的年份不是经历；「工作年限：2015至2020在肇庆…」这种整段塞进来的要放行（要求带完整时段）。
        // 「从业时间」通常是工龄（「从业时间：7年」），但「从业时间：2016年至2023年在深圳做过别墅」是整段经历——
        // usable 本来就要求像经历，工龄形态过不了，不必 hardSkip
        const hardSkip = /年龄|出生|属相|生肖|工龄|证书|证件|学历|教育/.test(rawLine);
        const usable = !hardSkip && (/工作年限/.test(rawLine) ? EXP_RE.test(afterColon) : looksLikeExperience(afterColon));
        if (afterColon === rawLine || !usable) {
          flushPending();
          afterField = isHeadingOnlyField(rawLine) && !isExpSectionLabel(rawLine);
          inExpSection = false;
          continue;
        }
        expQueue.push(...splitExpLine(afterColon));
      } else {
        // 标签尾巴是纯中文简述（「工作/家政经历，私人公司煮饭保洁四年2022年…」的「私人公司煮饭保洁四年」）：
        // 它是第一条经历的正文，丢进 pending 等时间占位条认领
        const lm = rawLine.match(EXP_LABEL_STRIP_RE);
        if (lm && lm[1]) {
          const tail = lm[1].replace(/^[^一-龥]+/, '').trim();
          if (tail.length >= 4 && tail.length <= 20 && !/[:：，,。、；]/.test(tail) && !looksLikeExperience(tail)) {
            pending.push({ text: tail, tail: false });
          }
        }
        let work = stripped;
        // 模板说明尾巴后接经历（「…越详细越好找工作：2016-2022 在厦门做家政」）：剥到冒号后的时段再解析
        if (!looksLikeExperience(work)) {
          const gm = work.match(/^[^0-9。！？；;]{6,50}[:：]\s*(?=((?:19|20)\d{2}))/);
          if (gm) work = work.slice(gm[0].length);
        }
        // 一行里可能塞了好几段经历，先按「新时段起点」切开，再逐段当独立经历处理
        expQueue.push(...splitExpLine(work));
      }
      while (expQueue.length) {
      const line0 = expQueue.shift();
      // 手机号开头的行（脱敏卡片「13900000099  籍贯：…」）：剥掉号码再判，防「1916」被当年份
      let line = line0.replace(/^\s*1[3-9]\d{9}(\s+|$)/, '').replace(/^[.、·•‧]+/, '').trim();
      // 两个时段粘在一起（「2022年11月份2023年11月份」中间漏写连接符）：补一个「~」
      line = line.replace(/^((?:19|20)\d{2}\s*年\s*\d{1,2}\s*月(?:份)?)(?=(?:19|20)\d{2}\s*年)/, '$1~');
      // 两位年简写区间（「19至21年在坂田…」→ 2019~2021年；前面不是 4 位年份才动手）
      line = line.replace(/(?<![0-9])(?<![0-9]{3})(\d{2})至(\d{2})(?=年)/g, (m, a, b) => normYear(a) + '~' + normYear(b));
      // 行首「M月D号」缺年份（上一段刚写完的结束年就是它的开始年）：「9月2号接手…至2025年12月4号」
      if (!/(?:19|20)\d{2}/.test(line)) {
        const md = line.match(/^(\d{1,2})\s*月\s*(\d{1,2}\s*[号日])/);
        const prevExp = r.experiences[r.experiences.length - 1];
        if (md && prevExp && prevExp.endYear) line = `${prevExp.endYear}年${line}`;
      }
      // 序号粘在年份上（「12016年2月-2018年6月」= 1 + 2016年）：剥掉序号
      line = line.replace(/^\d{1,2}(?=(?:19|20)\d{2}\s*年)/, '');
      // 行首残尾里藏着时段（「单位厨工四年2019年-2022年」的描述尾巴）：剥到年份再解析。
      // 约束：残尾 2-12 字、不含句读和连接符（防吃掉区间的开始月）、以量词或标签性文字收尾
      const preRest = line.match(/^([^0-9。！？；;，,]{2,12}?)(?=((?:19|20)\d{2}))/);
      if (preRest && !/[-_~至到一]/.test(preRest[1]) && /[一-龥]/.test(preRest[1])) {
        const after = line.slice(preRest[1].length);
        // 残尾以量词/标签词收尾（「单位厨工四年」），或后面紧跟完整时段（「做辅食2023年10月一2024年7月」）
        if (/(?:年|月|经历|经验|工作|家政|单|户)$/.test(preRest[1])
          || /^\d{4}\s*年?\s*\d{0,2}\s*月?\s*[-_~至到一]+\s*(?:(?:19|20)\d{2}|至今|现在)/.test(after)) line = after;
      }
      let startYear = '', startMonth = '', endYear = '', endMonth = '', body = '';
      let ongoing = false; // 简历写「至今/现在」的：结束时间留空，但填表时补到本月
      let matched = false;
      const mm = line.match(EXP_RE);
      if (mm) {
        const m1 = mm[2] ? monthNum(mm[2]) : 0;
        const endM = mm[8] || mm[10] || '';
        const m2 = endM ? monthNum(endM) : 0;
        // 「2021年6月1日-5日」是日期区间不是工作时段：省略结束年时，结束侧不允许再带日
        const dayRange = !mm[6] && !!mm[3] && !!mm[11];
        if (m1 <= 12 && m2 <= 12 && !dayRange) {
          matched = true;
          startYear = normYear(mm[1]);
          startMonth = mm[2] ? String(m1).padStart(2, '0') : (SPECIAL_MONTH[mm[4]] || '');
          // 同年省略结束年：「2022年1月~6月」的结束时间回落到开始年
          endYear = normYear(mm[6]) || (mm[5] ? '' : ((mm[8] || mm[7] || mm[10]) ? startYear : ''));
          endMonth = mm[8] ? String(m2).padStart(2, '0') : (mm[10] ? String(m2).padStart(2, '0') : (SPECIAL_MONTH[mm[7]] || ''));
          body = mm[12] || '';
          ongoing = !!mm[5];
        }
      }
      if (!matched) {
        const ms = (!inExpSection && isCareerOverview(line)) ? null : line.match(EXP_SINGLE_RE);
        // 「2021年6月1日-5日发放」是日期区间不是工作时段：带日后又紧跟「-N日」的拒绝
        const dayRange = ms && ms[3] && /^[-—–]?\s*\d{1,2}\s*[号日]/.test(ms[5] || '');
        // 两位数年份必须有实义正文（「育儿嫂10年。」是工龄不是 2010 年；「16年罗湖带宝宝」是）；
        // 「13年家政经验，2013-2016年…」的工龄尾巴后面粘着真实时段，也不是 2013 年
        const yyWeak = ms && ms[1].length === 2 && (
          !/[一-龥]{2}/.test((ms[5] || '').replace(INLINE_END_RE, ' ').replace(/^[年，,、.\s]+/, ''))
          || /^\s*(?:(?:[（(]?\d+[)）.]|[\d]+[.、，,])\s*)?\d{2}\s*年[^,，、。；]{0,12}[,，、.]\s*(?:19|20)\d{2}/.test(line)
          || /^(?:家政|工龄|经验|从业)/.test((ms[5] || '').trim())
          || /龄[，,。]/.test((ms[5] || '').trim().slice(0, 4)) // 「10年驾龄，也会骑电动车…」
        );
        if (!ms || dayRange || yyWeak || (ms[2] && monthNum(ms[2]) > 12)) {
          // 一行里还藏着别的时间段（「13年家政经验，2013-2016年在番禺…」）：切开再逐段走一遍
          const sub = splitExpLine(line);
          if (sub.length > 1) { expQueue.unshift(...sub); continue; }
          // 字段标题行（含「技能特长和能力：」这种带尾巴的）以及它下面的正文，都不并进上一条经历
          if (isFieldLine(line)) { flushPending(); afterField = isHeadingOnlyField(line) && !isExpSectionLabel(line); inExpSection = false; continue; }
          if (afterField) continue;
          // 带着年份却不是经历行的，多是证书/证件/链接类杂行（「生活技能证书[2015年小车C1驾照证]」），别攒进 pending 污染正文；
          // 但「第5家：2023年增城…」这种描述在前的正文要留住，交给下一条时间行认领
          if (EXP_JUNK_RE.test(line) || (/(?:19|20)\d{2}/.test(line) && /证书|证件|驾照|身份证|健康证|体检|https?:|hmInfoH5|点击查看/.test(line))) { flushPending(); continue; }
          // 先攒着：下一条经历如果是「只有时间、没有描述」，这些文字就是它的正文；否则算上一条经历的延续
          // 行首游离的「十 」是来源文本的序号噪音，剥掉（时间行内联正文在下方统一处理）
          pending.push({ text: line.replace(/^十\s+/, ''), tail: afterSep });
          continue;
        }
        matched = true;
        startYear = normYear(ms[1]);
        ongoing = /至今|现在|迄今/.test(line);
        // 「2018年底」是开始时间里的特殊月，别错记到结束时间上
        startMonth = ms[2] ? String(monthNum(ms[2])).padStart(2, '0') : (SPECIAL_MONTH[ms[4]] || '');
        body = (ms[5] || '').replace(INLINE_END_RE, (all, y, sp, mo) => {
          endYear = normYear(y);
          endMonth = sp ? SPECIAL_MONTH[sp] : (mo && +mo <= 12 ? String(+mo).padStart(2, '0') : '');
          return ' ';
        });
      }
      afterSep = false; // 分隔线后只要还有经历行，后面的文字仍算这条经历的延续
      afterField = false;
      body = body.replace(/^[年日号，,、.\s]+/, '').replace(/^(?:起|开始)\s*[，,、:：\s]*/, '').trim().replace(/^十\s+/, ''); // 行首游离的「十 」是来源文本的序号噪音
      body = body.replace(/^\d{1,2}(?=[一-龥])/, ''); // 月份后漏写「月」直接粘正文（「2024年10在广州…」→ 剥掉残留的「10」）
      body = body.replace(/^[年，,、.\s]*月(?=[，,、.\s])/, ''); // 「2016年年头月到2019年…」SINGLE 路径残留的「月」前缀
      body = body.replace(/^初(?=[一-龥])/, ''); // 「2024至2026年6月初在…」行内终点留下的「初」
      body = body.replace(/^(?:\s*-\s*\d{1,2}){1,3}\s*(?=[一-龥])/, ''); // 「2018-09至2023-07」拆开后残留的「-09 -07」日期碎片
      body = body.replace(/[,，、\s]+$/, '').trim();
      // 「描述在前、时间在后」：这一行只有时间，正文在上一行（pending 里）；
      // 但上一条还是等正文的占位条时，pending 属于它——时间独占一行连排时不能抢上一条的描述
      if (!body && pending.length) {
        const prev = r.experiences[r.experiences.length - 1];
        if (prev && !prev.body) flushPending();
        else {
          // pending 里混着自己就像经历的段落（剥掉标签后剩「2020年11月至2024年11月…」）时，那些段落
          // 归不到这条「只有时间」的经历头上——丢回队列先解析成独立经历，其余文字才是本条的正文
          const keep = [];
          for (const it of pending) {
            const seg = it.text.replace(EXP_LABEL_STRIP_RE, '');
            if (!it.tail && looksLikeExperience(seg)) expQueue.unshift(seg);
            else keep.push(it);
          }
          pending = keep;
          body = claimPending();
        }
      } else flushPending();
      if (!body) {
        // 「时间在前、描述在后」：时间独占一行、正文在下一行（「2011年03月-2013年05月⏎在广州…带宝宝」）。
        // 先占位入列，正文行经 flushPending 补进来；最终仍没等到正文的占位条收尾时剔除
        const startTxt0 = startMonth ? `${startYear}-${startMonth}` : `${startYear}`;
        const endTxt0 = endYear ? (endMonth ? `${endYear}-${endMonth}` : `${endYear}`) : '';
        r.experiences.push({ startYear, startMonth, endYear, endMonth, period: endTxt0 ? `${startTxt0}~${endTxt0}` : startTxt0, body: '', ongoing });
        continue;
      }
      if (/^\d{6,}/.test(body)) continue; // 正文以 6+ 数字开头 = 手机号/证件碎片，整条丢弃
      // 页头碎片（「2025育婴简历」「🌹个人简历🌹」）不是经历；带真实工作内容的关键词放行
      if (/^[元块万千](?=[0-9千百两面])/.test(body)) continue; // 薪资碎片（「元5000」「万5千」）；「万科云城」这类地名放行
      if (/^(新)?(育婴|月嫂|家政|养老|保姆|护老|阿姨|个人)?简历/.test(body) && !/带|做|在|单|宝|孩|煮|卫/.test(body)) continue;
      const startTxt = startMonth ? `${startYear}-${startMonth}` : `${startYear}`;
      const endTxt = endYear ? (endMonth ? `${endYear}-${endMonth}` : `${endYear}`) : '';
      const period = endTxt ? `${startTxt}~${endTxt}` : startTxt;
      r.experiences.push({ startYear, startMonth, endYear, endMonth, period, body, ongoing });
      }
    }
    flushPending(); // 末尾还没归属的文字：有经历就并进最后一条，否则按分隔线后的寄语/自由文本处理
    // 占位入列但始终没等到正文的条目（孤立数字行）不是经历，剔除
    r.experiences = r.experiences.filter((e) => e.body);

    // 结尾寄语：手机号、电子简历链接这类噪音不进自我介绍
    const tail = tailLines
      .filter((l) => !/^1[3-9]\d{9}$/.test(l.trim()) && !/https?:\/\/|hmInfoH5|点击查看/.test(l))
      .join('\n')
      .trim();
    if (tail) r.selfEval = [r.selfEval, tail].filter(Boolean).join('\n');

    // 无标签纯自我介绍兜底：未写「自我评价：」类标签且无分段工作经历时，保留未被字段/噪音认领的自由描述段落
    if (!r.selfEval && r.experiences.length === 0 && freeLines.length) {
      const HEAD_NOISE = /^(?:个人简历|个人简介|个人资料|自我简介|自我介绍|阿姨推荐|阿姨个人资料|基本情况|技能特长|工作经验|工作经历|语言能力|烹饪能力|自我评价|家庭情况)\s*[:：]?$/;
      const cleanFree = freeLines.filter((l) => {
        const t = l.trim();
        if (!t || HEAD_NOISE.test(t)) return false;
        if (/^1[3-9]\d{9}$/.test(t) || /https?:\/\/|hmInfoH5|点击查看/.test(t)) return false;
        if (/^[一-龥]{2,4}$/.test(t)) return false; // 孤立姓名短行
        if (/^[一-龥]{2,8}\s*[:：]\s*\S+$/.test(t)) return false; // 未收录的 key:val 键值对不冒充自我介绍
        return true;
      });
      const freeText = dedupeLines(cleanFree).join('\n').trim();
      if (freeText.length >= 6 && /[一-龥]{4,}/.test(freeText)) {
        r.selfEval = freeText;
      }
    }
    return r;
  }

  // 语言字符串 → 站点选项（含白话→粤语等别名）
  function matchLanguages(langStr) {
    if (!langStr) return [];
    const OPTIONS = ['普通话', '粤语', '客家话', '潮汕话', '英语'];
    const ALIAS = { '白话': '粤语', '广东话': '粤语', '广州话': '粤语', '潮州话': '潮汕话', '潮汕': '潮汕话', '客家': '客家话', '国语': '普通话' };
    let s = langStr;
    const found = [];
    for (const [alias, target] of Object.entries(ALIAS)) {
      if (s.includes(alias) && !found.includes(target)) { found.push(target); s = s.split(alias).join(''); }
    }
    for (const opt of OPTIONS) if (s.includes(opt) && !found.includes(opt)) found.push(opt);
    return found;
  }

  // 「自我评价」框（站点 orderRemark）填什么：
  // ① 简历里写了「自我评价/自我介绍/个人简介…」→ 就填这段**原文**，不再往里堆别的字段
  //    （客户看到的就是阿姨自己说的话；性别/民族/学历/年龄/籍贯/语言/证书/家庭情况站点都有独立字段，
  //     重复塞进自我介绍只是噪音，也正因为这样才出现「自我评价里混进其他内容」）；
  // ② 简历里完全没有自我评价 → 才用兜底组装，而且只拼**站点没有独立字段**的信息：
  //    体重、口味、早教技能、技能特长、客户评价。
  const withPeriod = (s) => (!s ? '' : (/[。！？!?…；;]$/.test(s) ? s : s + '。'));

  function buildSelfIntro(r) {
    if (r.selfEval) return withPeriod(r.selfEval);
    const parts = [];
    if (r.weight) parts.push(`体重 ${r.weight}`);
    if (r.taste) parts.push(`做菜口味：${r.taste}`);
    if (r.expYears) parts.push(`家政工作经验 ${r.expYears}`);
    if (r.eduSkill) parts.push(`早教技能：${r.eduSkill}`);
    if (r.other) parts.push(`技能特长：${r.other}`);
    if (r.custEval) parts.push(`客户评价：${r.custEval}`);
    return withPeriod(parts.join('\n'));
  }

  /* ---------- 工作经历的时间段 → 站点日期控件需要的 [起, 止] ---------- */

  const pad2 = (n) => String(n).padStart(2, '0');
  const ymNum = (y, m) => parseInt(y, 10) * 100 + parseInt(m || '1', 10);

  // 站点工作经历的时间段是 el-date-picker「monthrange」+ value-format="yyyy-MM-dd"：
  // 值必须是 [起, 止] 两个 "YYYY-MM-DD" 字符串（起=当月 1 号，止=当月最后一天）。
  // 结束时间缺失时依次尝试：①「至今/现在」→ 填到本月；② 收在相邻更晚经历开始月的前一个月（兼容正序/倒序）；③ 按年份收口（-12）。
  function expRange(exp, nextExp, prevExp) {
    if (!exp.startYear) return null;
    const sm = String(exp.startMonth || '01');
    const startNum = ymNum(exp.startYear, sm);
    let ey = exp.endYear;
    let em = exp.endMonth || '12';
    if (!ey) {
      if (exp.ongoing) {
        const d = new Date();
        ey = String(d.getFullYear());
        em = pad2(d.getMonth() + 1);
      } else {
        const adj = [nextExp, prevExp].find((x) => x && x.startYear && ymNum(x.startYear, x.startMonth) > startNum);
        if (adj) {
          const d = new Date(+adj.startYear, +ymNum(adj.startYear, adj.startMonth) % 100 - 2, 1);
          ey = String(d.getFullYear());
          em = pad2(d.getMonth() + 1);
        } else {
          ey = String(exp.startYear);
          em = '12';
        }
      }
    }
    const lastDay = new Date(+ey, +em, 0).getDate();
    return [`${exp.startYear}-${sm}-01`, `${ey}-${em}-${pad2(lastDay)}`];
  }

  /* ==================== 页面填充 ==================== */

  // Vue 组件需要用原生 setter 赋值并触发事件
  function setNativeValue(el, val) {
    const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, val);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    el.dispatchEvent(new Event('blur', { bubbles: true }));
  }

  function findFormItem(labelText) {
    return [...document.querySelectorAll('.el-form-item')].find((item) => {
      const label = item.querySelector('label');
      return label && label.textContent.trim() === labelText;
    });
  }

  // 填入普通输入框 / 多行框
  function fillField(labelText, value) {
    if (!value) return false;
    const item = findFormItem(labelText);
    if (!item) return false;
    const el = item.querySelector('textarea') || item.querySelector('input:not([readonly])');
    if (!el || el.disabled) return false;
    setNativeValue(el, value);
    el.style.outline = '2px solid #67c23a';
    setTimeout(() => (el.style.outline = ''), 1500);
    return true;
  }

  // 「工作经历」区块的「新增」按钮
  function findAddExpBtn() {
    const titles = [...document.querySelectorAll('div, span, p')].filter(
      (e) => e.children.length === 0 && e.textContent.trim() === '工作经历'
    );
    for (const t of titles) {
      let p = t.parentElement;
      for (let i = 0; i < 4 && p; i++) {
        const btn = [...p.querySelectorAll('button')].find((b) => b.textContent.replace(/\s/g, '').includes('新增'));
        if (btn) return btn;
        p = p.parentElement;
      }
    }
    return null;
  }

  function expRows() {
    return [...document.querySelectorAll('input.el-range-input[placeholder="开始月份"]')]
      .map((s) => s.closest('tr'))
      .filter(Boolean);
  }

  async function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

  // 把值交给 Vue 日期控件。只往输入框塞文字的话，控件的 value 不会变，
  // 站点保存时读的 form.hmInfoExperienceList[i].startTime/endTime 就是空——看着填了、存下去是空。
  async function setDateRange(row, range) {
    const ed = row.querySelector('.el-date-editor');
    const vm = ed && ed.__vue__;
    if (!vm || typeof vm.$emit !== 'function') return false;
    vm.$emit('input', range);        // 更新 v-model → 控件显示并记住值
    await sleep(60);                 // 等 value prop 回灌
    vm.$emit('change', vm.value);    // 触发站点 hmInfoExperienceEve → 写 startTime/endTime
    return true;
  }

  // 填一条工作经历：有时间信息就写入月份选择器（只有年份时开始默认 -01、结束默认 -12），没有就留空
  async function fillOneExperience(exp, nextExp, prevExp) {
    const btn = findAddExpBtn();
    if (!btn) return false;
    const prevCount = expRows().length;
    btn.click();
    let rows = expRows();
    for (let w = 0; w < 20 && rows.length <= prevCount; w++) {
      await sleep(50);
      rows = expRows();
    }
    const row = rows[rows.length - 1];
    if (!row || rows.length <= prevCount) return false;
    const startInp = row.querySelector('input[placeholder="开始月份"]');
    const endInp = row.querySelector('input[placeholder="结束月份"]');
    const range = expRange(exp, nextExp, prevExp);
    let dateOk = false;
    if (range) dateOk = await setDateRange(row, range);
    if (!dateOk) {
      // 兜底：拿不到 Vue 组件时退回原来的写法（至少能从界面上看见时间）
      if (exp.startYear && startInp) { setNativeValue(startInp, range ? range[0].slice(0, 7) : `${exp.startYear}-${pad2(exp.startMonth || '01')}`); startInp.style.outline = '2px solid #67c23a'; }
      if (exp.endYear && endInp) { setNativeValue(endInp, `${exp.endYear}-${pad2(exp.endMonth || '12')}`); endInp.style.outline = '2px solid #67c23a'; }
    }
    const ta = row.querySelector('textarea');
    if (!ta) return false;
    // 结束时间是简历里明确写了的，内容框就不再重复时间段；否则（推送出来的结束时间）保留原始表述
    const content = (dateOk && exp.endYear) ? exp.body : `${exp.period} ${exp.body}`;
    setNativeValue(ta, content);
    ta.style.outline = '2px solid #67c23a';
    setTimeout(() => {
      ta.style.outline = '';
      if (startInp) startInp.style.outline = '';
      if (endInp) endInp.style.outline = '';
    }, 1500);
    return true;
  }

  /* ---------- 下拉选择项自动匹配（el-select） ---------- */

  function closeAllDropdowns() {
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  }

  // 找「这个字段自己的」下拉。Element 打开菜单时会把 .el-select-dropdown 挂到 body（popper-append-to-body），
  // 所以先看本字段容器里有没有，再退回「文档里最后打开的那个可见下拉」。
  function findDropdown(item) {
    const scope = item.querySelector('.el-select') || item;
    const inner = [...scope.querySelectorAll('.el-select-dropdown')].filter((d) => d.querySelectorAll('li').length);
    if (inner.length) return inner[inner.length - 1];
    const pops = [...document.querySelectorAll('.el-select-dropdown')].filter((d) => d.offsetWidth > 0);
    return pops[pops.length - 1] || null;
  }

  // 打开 el-select：正常点 input 就能开；有些版本只认完整鼠标序列，开不出来就补一遍
  async function openSelect(item, inp) {
    const root = item.querySelector('.el-select') || inp;
    const fire = (el, type) => el.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, view: window }));
    inp.click();
    await sleep(350);
    if (findDropdown(item)) return true;
    for (const type of ['mousedown', 'mouseup', 'click']) fire(inp, type);
    fire(root, 'mousedown'); fire(root, 'mouseup');
    await sleep(350);
    return !!findDropdown(item);
  }

  const optText = (el) => (el && el.textContent ? el.textContent.replace(/\s/g, '') : '');

  // 候选文字 → 下拉里的选项（不点击）：先精确匹配，再退化成互相包含
  function findOption(dropdown, text) {
    if (!dropdown) return null;
    const norm = (s) => (s || '').replace(/\s/g, '');
    const items = [...dropdown.querySelectorAll('li')].filter((li) => !li.classList.contains('is-disabled'));
    return items.find((i) => norm(i.textContent) === norm(text))
      || items.find((i) => norm(i.textContent).includes(norm(text)) || norm(text).includes(norm(i.textContent)))
      || null;
  }

  // 点选一个选项（调用方负责去重：多选里同一个选项点第二次等于取消勾选）
  function clickOption(li) {
    if (!li) return '';
    for (const type of ['mousedown', 'mouseup', 'click']) {
      li.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, view: window }));
    }
    return optText(li);
  }

  // 打开指定 label 的下拉并依次点选 values（单选取第一个；全部未命中时回读真实选项供校准）
  async function pickSelect(labelText, values, log) {
    if (!values || !values.length) return false;
    const item = findFormItem(labelText);
    if (!item) return false;
    const inp = item.querySelector('input');
    if (!inp || inp.disabled) return false;
    closeAllDropdowns();
    await sleep(200);
    if (!(await openSelect(item, inp))) return false;
    const dd = findDropdown(item);
    if (!dd) return false;
    let hit = 0;
    const clicked = new Set();
    for (const v of values) {
      // 多候选可能命中同一个选项（「育婴师证」「育婴证」「育婴」都指向「育婴师证」）：
      // 同一个选项只能点一次——多选里点第二次会把刚勾上的取消掉，这正是「证书证件没选上」的原因
      const li = findOption(dd, v);
      const key = optText(li);
      if (key && !clicked.has(key)) { clicked.add(key); clickOption(li); hit++; }
      await sleep(250);
    }
    // 回读已选（多选是 tag，单选是输入框里的文字），写进日志，方便一眼确认到底选上没有
    const picked = [...item.querySelectorAll('.el-tag')].map((t) => t.textContent.trim()).filter(Boolean);
    if (hit && log) log(`✅ ${labelText} 已在表单选中：${picked.length ? picked.join('、') : '(见输入框)'}`);
    if (!hit && log) {
      const opts = [...dd.querySelectorAll('li')].map((li) => li.textContent.replace(/\s/g, '')).filter(Boolean).slice(0, 40);
      try {
        window.__hmrf = window.__hmrf || {};
        window.__hmrf.selectOptions = (window.__hmrf.selectOptions || []).concat([{ label: labelText, wanted: values, options: opts }]);
      } catch (e) {}
      log(`⚠️ ${labelText} 未匹配：想要 ${values.join('/')}，可选 ${opts.slice(0, 12).join('、')}${opts.length > 12 ? '…' : ''}（已记录 __hmrf.selectOptions）`);
    }
    closeAllDropdowns();
    await sleep(150);
    return hit > 0;
  }

  // 证书类字段可能是多选框（el-checkbox）而不是下拉：按选项文字勾选
  async function pickCheckbox(labelText, values, log) {
    if (!values || !values.length) return false;
    const item = findFormItem(labelText);
    if (!item) return false;
    const norm = (s) => (s || '').replace(/\s/g, '');
    const boxes = [...item.querySelectorAll('.el-checkbox')].filter((b) => !b.classList.contains('is-disabled'));
    if (!boxes.length) return false;
    let hit = 0;
    for (const v of values) {
      const want = norm(v);
      const box = boxes.find((b) => norm(b.textContent) === want)
        || boxes.find((b) => norm(b.textContent).includes(want) || want.includes(norm(b.textContent)));
      if (!box || box.classList.contains('is-checked')) continue;
      const target = box.querySelector('input') || box.querySelector('.el-checkbox__inner') || box;
      for (const type of ['mousedown', 'mouseup', 'click']) {
        target.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, view: window }));
      }
      hit++;
      await sleep(150);
    }
    if (!hit && log) {
      const opts = boxes.map((b) => b.textContent.replace(/\s/g, '')).filter(Boolean).slice(0, 40);
      try {
        window.__hmrf = window.__hmrf || {};
        window.__hmrf.selectOptions = (window.__hmrf.selectOptions || []).concat([{ label: labelText, wanted: values, options: opts }]);
      } catch (e) {}
      log(`⚠️ ${labelText} 未匹配：想要 ${values.join('/')}，可选 ${opts.slice(0, 12).join('、')}${opts.length > 12 ? '…' : ''}（已记录 __hmrf.selectOptions）`);
    }
    return hit > 0;
  }

  // 从经历内容推断「主要工作」
  function inferJobType(r) {
    const latest = r.experiences.length ? r.experiences[r.experiences.length - 1].body : '';
    const all = `${r.workExpIntro} ${r.experiences.map((e) => e.body).join(' ')} ${r.eduSkill} ${r.cert}`;
    const RULES = [
      ['月嫂', /月嫂|月子中心|月子会所/],
      ['住家养老', /养老|护工|陪护|病人/],
      ['日常保洁', /保洁|清洁|收纳/],
      ['住家育婴', /育婴|育儿|带.{0,3}宝宝|带宝|辅食|冲奶|带睡|混合喂养/],
      ['早教', /早教|幼教|幼儿老师|幼儿园|家教/],
      ['住家保姆', /煮饭|做饭|搞卫生|家务|家政|买菜|烧饭/],
    ];
    for (const [job, re] of RULES) if (re.test(latest)) return job;
    for (const [job, re] of RULES) if (re.test(all)) return job;
    return '';
  }

  async function fillAll(parsed, log) {
    const ok = (label, v) => log(`${fillField(label, v) ? '✅' : '⏭️'} ${label}${v ? '' : '（无数据或字段不存在）'}`);

    ok('名字', parsed.name);
    ok('民族', parsed.nation);
    ok('身高', parsed.height);
    ok('家庭情况', parsed.family);

    // 电话：表单标签不确定，按候选依次尝试
    if (parsed.phone) {
      let filled = false;
      for (const lab of ['手机号', '联系电话', '手机']) {
        if (fillField(lab, parsed.phone)) { log(`✅ ${lab} ${parsed.phone}`); filled = true; break; }
      }
      if (!filled) log(`⏭️ 电话解析为 ${parsed.phone}，但未找到对应表单字段`);
    }

    // 下拉选择项：学历（单选）、语言能力（多选，含白话→粤语别名）、主要工作（类型字段直取优先，关键词推断兜底）
    const ok2 = async (label, vals) => log(`${await pickSelect(label, vals, log) ? '✅' : '⏭️'} ${label}${vals && vals.length ? '' : '（无数据）'}`);
    if (parsed.education) await ok2('学历情况', [parsed.education]);
    const langs = matchLanguages(parsed.language);
    if (parsed.language) await ok2('语言能力', langs);
    const job = inferJobType(parsed);
    // 单选下拉会被后点项覆盖，倒序让首选最后点（多选则全选，顺序无关）
    const jobVals = parsed.jobType && parsed.jobType.length ? parsed.jobType : (job ? [job] : []);
    await ok2('主要工作', [...jobVals].reverse());

    // 证书：站点字段叫「证书证件」（下拉多选）。先用同义词表把简历写法归一成站点真实选项名（精确命中），
    // 再退回原来的模糊候选；万一站点改成勾选框也能勾（pickCheckbox）。
    // 两个都没命中就把真实选项记进面板日志和 __hmrf.selectOptions
    const certs = [...new Set([...certTargets(parsed.cert), ...(parsed.certs || [])])];
    if (certs.length) {
      const certLabels = ['证书证件', '证书', '技能证书', '持有证书', '证件'];
      let done = false;
      for (const lab of certLabels) {
        if (await pickSelect(lab, certs, log)) { done = true; log(`✅ ${lab}（勾选 ${certs.join('/')}）`); break; }
      }
      if (!done) {
        for (const lab of certLabels) {
          if (await pickCheckbox(lab, certs, log)) { done = true; log(`✅ ${lab}（勾选 ${certs.join('/')}）`); break; }
        }
      }
      if (!done) log(`⏭️ 证书证件：未找到可勾选的证书字段，解析到 ${certs.join('、')}，请人工勾选`);
    }

    const intro = buildSelfIntro(parsed);
    if (intro) {
      const item = findFormItem('自我评价');
      if (item) {
        const ta = item.querySelector('textarea');
        if (ta) {
          setNativeValue(ta, intro);
          ta.style.outline = '2px solid #67c23a';
          setTimeout(() => (ta.style.outline = ''), 1500);
          log(parsed.selfEval ? '✅ 自我评价（简历原文）' : '✅ 自我评价（简历没写，按体重/口味/客户评价等兜底组装）');
        } else log('⏭️ 自我评价：未找到输入框');
      } else log('⏭️ 自我评价：字段不存在');
    } else {
      log('⏭️ 自我评价：未解析到可用内容');
    }
    // 简历里有、但站点没有独立字段的自我评价之外的描述：说清楚没填，别让人以为是漏了
    if (parsed.selfEval) {
      const loose = [];
      if (parsed.weight) loose.push('体重：' + parsed.weight);
      if (parsed.taste) loose.push('口味：' + parsed.taste);
      if (parsed.eduSkill) loose.push('早教技能：' + parsed.eduSkill);
      if (parsed.other) loose.push('技能特长：' + parsed.other);
      if (parsed.custEval) loose.push('客户评价：' + parsed.custEval);
      if (loose.length) log('ℹ️ 以下内容站点没有独立字段，已按你的要求不塞进自我评价（需要时手动补）：' + loose.join('；'));
    }

    // 附加信息：解析出来供参考（可复制），不注入阿姨展示页
    const extras = [];
    if (parsed.marriage) extras.push('婚姻：' + parsed.marriage);
    if (parsed.address) extras.push('现住：' + parsed.address);
    if (parsed.salary) extras.push('期望薪资：' + parsed.salary);
    if (parsed.region) extras.push('接单区域：' + parsed.region);
    if (parsed.drive) extras.push('开车/电动车：' + parsed.drive);
    if (parsed.pet) extras.push('接受宠物：' + parsed.pet);
    if (parsed.expat) extras.push('接受外派：' + parsed.expat);
    if (parsed.remark) extras.push('附语：' + parsed.remark);
    if (extras.length) log('ℹ️ 附加信息（仅展示，未填入）：' + extras.join('；'));

    if (parsed.experiences.length) {
      log(`—— 工作经历：共 ${parsed.experiences.length} 条 ——`);
      for (let i = 0; i < parsed.experiences.length; i++) {
        const exp = parsed.experiences[i];
        const done = await fillOneExperience(exp, parsed.experiences[i + 1], parsed.experiences[i - 1]);
        const range = expRange(exp, parsed.experiences[i + 1], parsed.experiences[i - 1]);
        const when = range ? (exp.endYear ? `时间段 ${range[0]} ~ ${range[1]}` : `时间段 ${
          range[0]} ~ ${range[1]}（简历没写结束时间，已自动收口）`) : '无时间段';
        log(`${done ? '✅' : '❌'} ${when} ${exp.body.slice(0, 24)}${exp.body.length > 24 ? '…' : ''}`);
      }
    } else {
      log('⏭️ 工作经历：未解析到时间段条目');
    }
    log('完成。请人工核对带 * 的必填项（手机、身份证等）。籍贯保存时以身份证自动解析为准，可跳过。');
  }

  /* ==================== 悬浮窗 UI ==================== */

  const SAMPLES = {
    '示例：育儿嫂': `个人简历
姓名：示例甲
性别：女
出生日期：1976
体重：52公斤
身高：155
籍贯：广东云浮
学历：初中
语言：普通话，粤语
工作经历：做家政，育儿嫂10年。
2015-2019在广州海珠区光大花园上单，带女宝宝，（带睡）50天开始带。带到上幼儿园中班才下户
2020-2022在广州广氮花园上单，带男孩，（带睡）一岁三个月开始带。带到上幼儿园。
2022-2024在佛山南海区桂城金域蓝湾带女宝宝，（带睡）两个月开始带。雇主一家去上海定居，要求我一起过去的，我考虑离家太远了，没有一起过去上海。
2024年6月—2026年9月，在广州花都区嘉爵园带男宝宝，（带睡）两个月开始带到现在。
早教技能：1粗大动作，2精细动作，3语音4认知，5社会行为
例如：带宝睡，触操，唱儿歌，读绘本，和小孩互动，做游戏。
客户评价：性格开朗，城实待人，做事细心，与人随和，稳定性强，
自我评价：人品第一，脚踏实地，有耐心，有爱心，喜欢小朋友，爱干净，喜欢一切美好的事情。`,
    '示例：家政阿姨': `姓名：示例乙
籍贯：重庆
年龄：44
身高：1.55
体重：65kg
学历：初中
生肖：狗
民族：汉
家庭情况：一家四口（都在广州）
语言：普通话（白话会听一点，会讲一些简单的）
做菜口味：粤菜和川菜
工作经验：7年
工作经历：
（1）2019年9月~2020年12月天河区燕塘（四川家庭），做全天，煮饭搞卫生，协助带宝宝。
（2）2021年1月~2023年8月份，海珠区佳信花园（湖南家庭），做全天，煮饭搞卫生。
（3）2023年9月份到2026年3月份在天河区华景新城（潮汕家庭），做饭搞卫生
自我评价：勤快，有耐心`,
    '示例：幼教月嫂': `姓名：示例丙
籍贯：广东阳春
年龄：45
学历：高中
语言：普通话、粤语
技能证书：高级母婴护理师证、教师资格证、保育证
其它：九项体检报告合格，家庭背景良好
【工作经历】：
2010年——2021年从事幼教工作当一名幼儿老师，教导小朋友教学五大领域
①科学领域，②健康领域，③社会领域，④语言领域，⑤艺术领域，组织教学，音乐，故事导入，启发提问，教资教态变化，强化重复，教具板书。
2021年——2022年在阳江带个6个月的宝宝，辅食制作，混合喂养，四具消毒，互动游戏，日常护理，协助家务等工作。辅食添加制，互动游戏，读绘本，讲故事。
2023年在东莞带二个月宝宝，饮食生活起居，早教活动，协助家务工作
2024年3月在阳江星月诚服月子中心护理宝宝
2024年9月——2026年9月在阳江带2月宝，辅食添加制作，互动游戏，早教
【自我评价】：性格温和，不计较，有耐心，有爱心，有责任心。`,
    '示例：短格式卡片': `示例丁的手机号

13900000011
年龄：42岁
类型：住家养老
籍贯：贵州黔南布依族苗族自治州
工作经验：9年
电子简历，点击查看：https://example.com/hmInfoH5?id=demo&tenantId=0&userId=0`,
  };

  const LS = {
    get(k, d) { try { const v = localStorage.getItem('hmrf_' + k); return v === null ? d : JSON.parse(v); } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem('hmrf_' + k, JSON.stringify(v)); } catch (e) {} },
  };
  const clamp = (v, min, max) => Math.min(Math.max(min, v), Math.max(min, max));
  const clampPos = (x, y, w, h) => ({
    left: clamp(x, 0, window.innerWidth - w),
    top: clamp(y, 0, window.innerHeight - h),
  });

  const css = `
    #hmrf-panel, #hmrf-bubble * { box-sizing: border-box; }
    #hmrf-bubble { position: fixed; width: 44px; height: 44px; z-index: 100000;
      background: linear-gradient(135deg, #ffa940, #ff7a18); border: 2px solid #fff;
      box-shadow: 0 3px 12px rgba(255,122,24,.42); display: flex; align-items: center; justify-content: center;
      font-size: 22px; cursor: pointer; user-select: none;
      transition: left .22s cubic-bezier(.22,1,.36,1), top .18s ease, transform .18s ease, border-radius .18s ease, opacity .18s ease; }
    #hmrf-bubble[data-side="right"] { border-radius: 22px 0 0 22px; border-right: none; padding-left: 4px; opacity: .92; }
    #hmrf-bubble[data-side="left"] { border-radius: 0 22px 22px 0; border-left: none; padding-right: 4px; opacity: .92; }
    #hmrf-bubble[data-side="free"] { border-radius: 50%; transition: none; opacity: 1; }
    #hmrf-bubble:hover { opacity: 1; transform: scale(1.06); }
    #hmrf-panel { position: fixed; width: min(400px, 92vw); max-height: 86vh; z-index: 99999; display: none;
      background: #fff; border: 1px solid #dcdfe6; border-radius: 10px; box-shadow: 0 6px 24px rgba(0,0,0,.16);
      font: 13px/1.5 "Microsoft YaHei", sans-serif; color: #303133; flex-direction: column;
      transition: left .22s cubic-bezier(.22,1,.36,1), top .18s ease; }
    #hmrf-panel.dragging { transition: none; }
    #hmrf-panel[data-dock="right"] { border-radius: 10px 0 0 10px; border-right: none; }
    #hmrf-panel[data-dock="left"] { border-radius: 0 10px 10px 0; border-left: none; }
    #hmrf-head { display: flex; justify-content: space-between; align-items: center; padding: 9px 12px;
      background: #409eff; color: #fff; border-radius: inherit; border-bottom-left-radius: 0; border-bottom-right-radius: 0;
      cursor: move; user-select: none; flex: none; }
    .hmrf-head-actions { display: flex; align-items: center; gap: 10px; font-size: 14px; }
    .hmrf-head-btn { cursor: pointer; opacity: .88; padding: 0 3px; line-height: 1; }
    .hmrf-head-btn:hover { opacity: 1; }
    #hmrf-dock-btn { display: none; font-size: 12px; background: rgba(255,255,255,.2); border-radius: 4px; padding: 2px 6px; }
    #hmrf-panel[data-dock="free"] #hmrf-dock-btn { display: inline-block; }
    #hmrf-body { padding: 10px 12px; overflow-y: auto; }
    #hmrf-ta { width: 100%; height: 150px; resize: vertical; padding: 6px 8px; border: 1px solid #dcdfe6;
      border-radius: 4px; font: 12px/1.5 Consolas, monospace; }
    #hmrf-ta:focus { outline: none; border-color: #409eff; }
    .hmrf-row { display: flex; gap: 6px; margin-top: 8px; align-items: center; flex-wrap: wrap; }
    .hmrf-btn { padding: 6px 14px; border: none; border-radius: 4px; cursor: pointer; color: #fff; background: #409eff; }
    .hmrf-btn.secondary { background: #909399; }
    .hmrf-btn.sample { background: #e6a23c; padding: 4px 8px; font-size: 12px; }
    #hmrf-log { margin-top: 8px; max-height: 18vh; overflow-y: auto; background: #f5f7fa;
      border: 1px solid #ebeef5; border-radius: 4px; padding: 6px 8px; font-size: 12px; white-space: pre-wrap; }
  `;

  function initUI() {
    const style = document.createElement('style');
    style.textContent = css;
    document.head.appendChild(style);

    // 贴边状态读取与兼容迁移（旧格式 {left, top} 自动转成 {side, topRatio}）
    const loadBubbleState = () => {
      const raw = LS.get('bubble', null);
      const vh = window.innerHeight, vw = window.innerWidth;
      if (raw && (raw.side === 'left' || raw.side === 'right') && typeof raw.topRatio === 'number') return raw;
      if (raw && typeof raw.left === 'number' && typeof raw.top === 'number') {
        return {
          side: raw.left + 22 < vw / 2 ? 'left' : 'right',
          topRatio: clamp(raw.top, 12, vh - 56) / Math.max(1, vh - 44),
        };
      }
      return { side: 'right', topRatio: 0.72 };
    };

    const bubble = document.createElement('div');
    bubble.id = 'hmrf-bubble';
    bubble.title = '简历自动填写：点击展开（可拖拽贴边）';
    bubble.textContent = '🐬';
    document.body.appendChild(bubble);

    let bState = loadBubbleState();
    const applyBubblePos = (state = bState) => {
      const vw = window.innerWidth, vh = window.innerHeight;
      const w = bubble.offsetWidth || 44, h = bubble.offsetHeight || 44;
      const top = Math.round(clamp(state.topRatio * Math.max(1, vh - h), 12, Math.max(12, vh - h - 12)));
      const left = state.side === 'left' ? 0 : Math.max(0, vw - w);
      bubble.dataset.side = state.side;
      bubble.style.left = left + 'px';
      bubble.style.top = top + 'px';
    };
    applyBubblePos();

    // 悬浮球拖拽：松手自动磁吸到左/右边缘，移动超过 4px 不触发点击展开
    let skipBubbleClick = false;
    bubble.onmousedown = (e) => {
      e.preventDefault();
      const startX = e.clientX, startY = e.clientY;
      const ox = startX - bubble.offsetLeft, oy = startY - bubble.offsetTop;
      let moved = false;
      const move = (ev) => {
        if (!moved && Math.hypot(ev.clientX - startX, ev.clientY - startY) > 4) {
          moved = true;
          bubble.dataset.side = 'free';
        }
        if (!moved) return;
        const p = clampPos(ev.clientX - ox, ev.clientY - oy, bubble.offsetWidth, bubble.offsetHeight);
        bubble.style.left = p.left + 'px';
        bubble.style.top = p.top + 'px';
      };
      const up = () => {
        document.removeEventListener('mousemove', move);
        document.removeEventListener('mouseup', up);
        if (!moved) return;
        skipBubbleClick = true;
        setTimeout(() => (skipBubbleClick = false), 0);
        const vw = window.innerWidth, vh = window.innerHeight;
        const w = bubble.offsetWidth || 44, h = bubble.offsetHeight || 44;
        const side = (bubble.offsetLeft + w / 2) < vw / 2 ? 'left' : 'right';
        const topRatio = clamp(bubble.offsetTop, 12, Math.max(12, vh - h - 12)) / Math.max(1, vh - h);
        bState = { side, topRatio };
        LS.set('bubble', bState);
        applyBubblePos(bState);
      };
      document.addEventListener('mousemove', move);
      document.addEventListener('mouseup', up);
    };

    const panel = document.createElement('div');
    panel.id = 'hmrf-panel';
    panel.innerHTML = `
      <div id="hmrf-head">
        <span>📋 简历自动填写 v${VERSION}</span>
        <span class="hmrf-head-actions">
          <span class="hmrf-head-btn" id="hmrf-dock-btn" title="吸附到侧边">📌 贴边</span>
          <span class="hmrf-head-btn" id="hmrf-min" title="暂时收起（保留文本）">—</span>
          <span class="hmrf-head-btn" id="hmrf-close" title="清空并关闭">✕</span>
        </span>
      </div>
      <div id="hmrf-body">
        <textarea id="hmrf-ta" placeholder="把阿姨的简历文本粘贴到这里，然后点「解析并填入」"></textarea>
        <div class="hmrf-row">
          <button class="hmrf-btn" id="hmrf-run">解析并填入</button>
          <button class="hmrf-btn secondary" id="hmrf-clear">清空</button>
        </div>
        <div class="hmrf-row" id="hmrf-samples"></div>
        <div id="hmrf-log"></div>
      </div>`;
    document.body.appendChild(panel);

    // 面板停靠定位：默认贴合悬浮球所在的左/右边缘，不挡中间表单；拖离边缘可自由移动，拖近边缘 28px 自动磁吸
    function placePanel() {
      const vw = window.innerWidth, vh = window.innerHeight;
      const w = panel.offsetWidth || 400, h = panel.offsetHeight || 420;
      const saved = LS.get('panel', null);
      if (saved && saved.docked === false && typeof saved.left === 'number' && typeof saved.top === 'number') {
        const q = clampPos(saved.left, saved.top, w, h);
        panel.dataset.dock = 'free';
        panel.style.left = q.left + 'px';
        panel.style.top = q.top + 'px';
        return;
      }
      const side = bState.side || 'right';
      panel.dataset.dock = side;
      const left = side === 'left' ? 0 : Math.max(0, vw - w);
      // 纵向以圆标位置为参考居中对齐，再夹紧到可视区
      const bubbleTop = bState.topRatio * Math.max(1, vh - 44);
      const top = Math.round(clamp(bubbleTop - h / 2 + 22, 16, Math.max(16, vh - h - 16)));
      panel.style.left = left + 'px';
      panel.style.top = top + 'px';
    }

    let panelOpen = false;
    function togglePanel(force) {
      panelOpen = force !== undefined ? force : !panelOpen;
      panel.style.display = panelOpen ? 'flex' : 'none';
      bubble.style.display = panelOpen ? 'none' : 'flex';
      if (panelOpen) placePanel();
      else applyBubblePos();
    }
    bubble.onclick = () => { if (!skipBubbleClick) togglePanel(true); };

    // 窗口缩放/换显示器时，自动保持圆标与面板贴边且不跑出可视区
    window.addEventListener('resize', () => {
      applyBubblePos();
      if (panelOpen) placePanel();
    });

    const logBox = panel.querySelector('#hmrf-log');
    const log = (msg) => { logBox.textContent += msg + '\n'; logBox.scrollTop = logBox.scrollHeight; };

    // 示例按钮
    const sampleRow = panel.querySelector('#hmrf-samples');
    Object.entries(SAMPLES).forEach(([name, text]) => {
      const b = document.createElement('button');
      b.className = 'hmrf-btn sample';
      b.textContent = name;
      b.onclick = () => { panel.querySelector('#hmrf-ta').value = text; log('已载入 ' + name); };
      sampleRow.appendChild(b);
    });

    panel.querySelector('#hmrf-run').onclick = async () => {
      const text = panel.querySelector('#hmrf-ta').value.trim();
      logBox.textContent = '';
      if (!text) { log('请先粘贴简历文本'); return; }
      log('解析中…');
      const parsed = parseResume(text);
      log(`解析结果：姓名=${parsed.name || '？'}，电话=${parsed.phone || '？'}，主要工作=${(parsed.jobType || []).join('/') || '？'}，经历 ${parsed.experiences.length} 条`);
      await fillAll(parsed, log);
    };
    panel.querySelector('#hmrf-clear').onclick = () => { panel.querySelector('#hmrf-ta').value = ''; logBox.textContent = ''; };
    panel.querySelector('#hmrf-min').onclick = () => togglePanel(false);
    panel.querySelector('#hmrf-dock-btn').onclick = () => {
      LS.set('panel', { docked: true });
      placePanel();
    };
    // ✕ 是「用完这份简历」的显式结束：连原文带解析日志一起清掉，不留明文驻留页面
    panel.querySelector('#hmrf-close').onclick = () => {
      panel.querySelector('#hmrf-ta').value = '';
      logBox.textContent = '';
      togglePanel(false);
    };

    // 面板标题栏拖拽：靠近左右边缘 28px 自动磁吸贴边，双击标题栏也可一键贴边
    const head = panel.querySelector('#hmrf-head');
    head.ondblclick = (e) => {
      if (e.target.closest('.hmrf-head-btn')) return;
      LS.set('panel', { docked: true });
      placePanel();
    };
    head.onmousedown = (e) => {
      if (e.target.closest('.hmrf-head-btn')) return;
      e.preventDefault();
      const ox = e.clientX - panel.offsetLeft, oy = e.clientY - panel.offsetTop;
      panel.classList.add('dragging');
      panel.dataset.dock = 'free';
      const move = (ev) => {
        const p = clampPos(ev.clientX - ox, ev.clientY - oy, panel.offsetWidth, panel.offsetHeight);
        panel.style.left = p.left + 'px';
        panel.style.top = p.top + 'px';
      };
      const up = () => {
        document.removeEventListener('mousemove', move);
        document.removeEventListener('mouseup', up);
        panel.classList.remove('dragging');
        const vw = window.innerWidth, vh = window.innerHeight;
        const w = panel.offsetWidth || 400, h = panel.offsetHeight || 420;
        const left = panel.offsetLeft, top = panel.offsetTop;
        const snapEdge = 28;
        if (left <= snapEdge || left + w >= vw - snapEdge) {
          const side = left <= snapEdge ? 'left' : 'right';
          bState = { side, topRatio: clamp(top + h / 2 - 22, 12, Math.max(12, vh - 56)) / Math.max(1, vh - 44) };
          LS.set('bubble', bState);
          LS.set('panel', { docked: true });
          placePanel();
        } else {
          LS.set('panel', { docked: false, left, top });
        }
      };
      document.addEventListener('mousemove', move);
      document.addEventListener('mouseup', up);
    };
  }

  /* ==================== 引导（SPA 路由兼容） ==================== */

  // Tampermonkey 只在整页加载时注入，SPA 登录后跳转不会重新注入；
  // 因此 @match 放宽到整站，在这里自己监听路由变化。
  const isTargetPage = () => /\/hmInfo\/(add|edit)/.test(location.pathname);

  // 诊断状态：在控制台执行 __hmrf.status / __hmrf.log 可查看引导进度（排查注入问题用）
  const dbg = (msg) => { try { window.__hmrf.log = ((window.__hmrf.log || '') + msg + '; '); } catch (e) {} console.info('[hmrf] ' + msg); };
  try {
    Object.defineProperty(window, '__hmrf', { configurable: true, value: {} });
    Object.defineProperty(window.__hmrf, 'status', { get: () => (uiReady ? 'ready ✅' : (isTargetPage() ? 'waiting-form（在目标页等表单渲染 ' + (Date.now() - targetSeenAt) + 'ms）' : 'not-target-page（当前页不是添加/编辑家政员）')) });
  } catch (e) {}
  dbg('脚本已注入 ' + location.href);

  let uiReady = false;
  let targetSeenAt = 0;
  function boot() {
    if (uiReady) return;
    if (!isTargetPage()) return;
    if (!targetSeenAt) {
      targetSeenAt = Date.now();
      dbg('已进入目标页面，等待表单渲染…');
      // 进入目标页 15 秒后表单还没出现 → 很可能渲染环境异常，给出可见提示
      setTimeout(() => {
        if (!uiReady) {
          console.warn('[hmrf] 目标页面 15 秒内未找到 .el-form-item，UI 未启动。执行 __hmrf.status 查看详情。');
        }
      }, 15000);
    }
    const form = document.querySelector('.el-form-item');
    if (!form) return;
    uiReady = true;
    dbg('表单已找到，初始化 UI（耗时 ' + (Date.now() - targetSeenAt) + 'ms）');
    try {
      initUI();
      dbg('UI 初始化完成 ✅');
    } catch (e) {
      // 初始化失败也留个可见标记，方便排查
      (window.__hmrf || {}).log = ((window.__hmrf || {}).log || '') + 'init-failed: ' + (e && e.message ? e.message : e) + '; ';
      const err = document.createElement('div');
      err.style.cssText = 'position:fixed;right:16px;bottom:16px;z-index:100000;width:44px;height:44px;border-radius:50%;background:#f56c6c;color:#fff;display:flex;align-items:center;justify-content:center;font-size:20px;cursor:help;';
      err.title = '简历自动填写初始化失败：' + (e && e.message ? e.message : e);
      err.textContent = '⚠';
      document.body.appendChild(err);
      console.error('[hmrf] init failed:', e);
    }
  }

  boot();
  // 轮询兜底：覆盖 SPA 路由跳转、动态渲染、iframe 延迟等所有情况
  setInterval(boot, 500);
  // 同时监听 popstate / hashchange，路由一变立刻尝试
  window.addEventListener('popstate', boot);
  window.addEventListener('hashchange', boot);
  // patch history.pushState / replaceState（Vue Router 用的就是它）
  const _push = history.pushState, _replace = history.replaceState;
  history.pushState = function () { const r = _push.apply(this, arguments); setTimeout(boot, 0); return r; };
  history.replaceState = function () { const r = _replace.apply(this, arguments); setTimeout(boot, 0); return r; };
})();
