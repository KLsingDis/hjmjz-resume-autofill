// ==UserScript==
// @name         和家盟家政员简历自动填写
// @namespace    http://tampermonkey.net/
// @version      0.4.2
// @description  悬浮小圆标 + 面板：粘贴简历文本 → 本地规则解析 → 自动填入「添加/编辑家政员」表单，下拉（学历/语言/主要工作）自动匹配，工作经历按时间段逐条填入（兼容 Tampermonkey/Violentmonkey，SPA 路由监听）
// @author       kimi
// @match        https://mate.hejmeng.com/*
// @grant        none
// @run-at       document-idle
// ==/UserScript==

(function () {
  'use strict';

  /* ==================== 简历解析器（纯规则，可单测） ==================== */

  const nf = (s) => (s || '')
    .replace(/[：﹕]/g, ':')
    .replace(/　/g, ' ')
    .trim();

  // 只把全角数字/字母转半角；连接符统一；中文标点保持原样
  function normalizeText(raw) {
    return raw
      .replace(/[０-９Ａ-Ｚａ-ｚ]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
      .replace(/[—–]/g, '-')
      .replace(/[～]/g, '~');
  }

  function grab(lines, keys) {
    for (const line of lines) {
      const l = nf(line);
      for (const k of keys) {
        const m = l.match(new RegExp('^' + k + '\\s*[:]?\\s*(.+)$'));
        if (!m) continue;
        const v = m[1].replace(/[,，.。]$/, '').trim();
        // 排除「工作经历：」这类空标题行被回溯匹配成标点
        if (v && !/^[::：,，.。、;；]+$/.test(v)) return v;
      }
    }
    return '';
  }

  // 工作经历行：2015-2019在... / （1）2019年9月~2020年12月天河区... / 2023年9月份到2026年3月份在...（月份后允许带「份”）
  const EXP_RE = /^\s*(?:[（(]?\d+[)）]|[\d]+[.、])?\s*(\d{4})\s*年?\s*(\d{1,2})?\s*月?\s*份?\s*[-~至到]+\s*(\d{4})\s*年?\s*(\d{1,2})?\s*月?\s*份?\s*(.*)$/;
  // 兼容「至今」
  const EXP_RE_NOW = /^\s*(?:[（(]?\d+[)）]|[\d]+[.、])?\s*(\d{4})\s*年?\s*(\d{1,2})?\s*月?\s*份?\s*[-~至到]+\s*(至今|现在|今)\s*(.*)$/;
  // 只有单个时间点：2023年在东莞… / 2024年3月在阳江… / 2010年起从事…
  const EXP_SINGLE_RE = /^\s*(?:[（(]?[①②③④⑤⑥⑦⑧⑨⑩\d]+[)）]|[\d]+[.、])?\s*(\d{4})\s*年?\s*(\d{1,2})?\s*月?\s*份?\s*(?:起|至今|以来)?\s*(?:在|从事)?(.*)$/;

  function parseHeight(v) {
    const m = v.match(/(\d+(?:\.\d+)?)/);
    if (!m) return '';
    let n = parseFloat(m[1]);
    if (n < 3) n = Math.round(n * 100); // 1.55 米 -> 155 cm
    return String(Math.round(n));
  }

  function parseResume(raw) {
    const text = normalizeText(raw);
    // 去掉行首的【】标题括号，如「【自我评价】：xxx」→「自我评价：xxx」
    const lines = text.split(/\r?\n/)
      .map((s) => s.trim().replace(/^【(.+?)】\s*[:：]?/, '$1：'))
      .filter(Boolean);

    const r = {
      name: grab(lines, ['姓名', '名字']),
      gender: grab(lines, ['性别']),
      birth: grab(lines, ['出生日期', '出生年月', '出生']),
      age: grab(lines, ['年龄']),
      height: parseHeight(grab(lines, ['身高'])),
      weight: grab(lines, ['体重']),
      nativePlace: grab(lines, ['籍贯']),
      education: grab(lines, ['学历']),
      zodiac: grab(lines, ['生肖']),
      nation: grab(lines, ['民族']),
      family: grab(lines, ['家庭情况']),
      language: grab(lines, ['语言', '语言能力']),
      taste: grab(lines, ['做菜口味', '口味']),
      expYears: grab(lines, ['工作经验', '工作经历年限', '从业年限']),
      eduSkill: grab(lines, ['早教技能']),
      custEval: grab(lines, ['客户评价']),
      selfEval: grab(lines, ['自我评价']),
      cert: grab(lines, ['技能证书', '证书']),
      other: grab(lines, ['其它', '其他']),
      workExpIntro: grab(lines, ['工作经历', '工作经验']),
      experiences: [],
    };

    const FIELD_KEYS = ['姓名', '名字', '性别', '出生', '年龄', '身高', '体重', '籍贯', '学历', '生肖', '民族', '家庭情况', '语言', '口味', '工作经验', '早教技能', '客户评价', '自我评价', '技能证书', '证书', '其它', '其他', '工作经历', '个人简介', '个人简历'];
    const isFieldLine = (line) => FIELD_KEYS.some((k) => new RegExp('^' + k + '\\s*[:：]').test(line));

    for (const line of lines) {
      // 出生年份等非经历行不参与经历匹配
      if (/出生|毕业|身份证/.test(line)) continue;
      let m = line.match(EXP_RE) || line.match(EXP_RE_NOW);
      let endYear = '', endMonth = '', body;
      if (m) {
        endYear = /至今|现在|今/.test(m[3]) ? '' : m[3];
        endMonth = m[4] || '';
        body = m[5] || '';
      } else {
        m = line.match(EXP_SINGLE_RE);
        if (!m) {
          // 延续行（如 ①科学领域，②健康领域…）：并入上一条经历
          const last = r.experiences[r.experiences.length - 1];
          if (last && !isFieldLine(line) && !/^\d{4}/.test(line)) last.body += ' ' + line;
          continue;
        }
        // 单时间点：「至今」类写法只当起点
        body = m[3] || '';
      }
      const startYear = m[1], startMonth = m[2] || '';
      body = body.replace(/^[，,、.\s]+/, '').trim();
      if (!body) continue;
      const startTxt = startMonth ? `${startYear}-${String(startMonth).padStart(2, '0')}` : `${startYear}`;
      const endTxt = endYear ? (endMonth ? `${endYear}-${String(endMonth).padStart(2, '0')}` : `${endYear}`) : '';
      const period = endTxt ? `${startTxt}~${endTxt}` : startTxt;
      r.experiences.push({ startYear, startMonth, endYear, endMonth, period, body });
    }
    return r;
  }

  // 组装「自我评价/自我介绍」全文（体重、语言、口味等无独立字段的信息并入此处）
  function buildSelfIntro(r) {
    const parts = [];
    const basics = [];
    if (r.gender) basics.push(r.gender);
    if (r.birth) basics.push(r.birth.replace(/^(\d{4}).*$/, '$1年') + '出生');
    if (r.age) basics.push(r.age + '岁');
    if (r.nativePlace) basics.push(r.nativePlace + '人');
    if (r.nation && r.nation !== '汉') basics.push(r.nation + '族');
    if (r.education) basics.push(r.education + '学历');
    if (basics.length) parts.push(basics.join('，') + '。');
    if (r.weight) parts.push(`体重 ${r.weight}。`);
    if (r.language) parts.push(`语言：${r.language}。`);
    if (r.taste) parts.push(`做菜口味：${r.taste}。`);
    if (r.expYears) parts.push(`家政工作经验 ${r.expYears}。`);
    if (r.eduSkill) parts.push(`早教技能：${r.eduSkill}。`);
    if (r.cert) parts.push(`技能证书：${r.cert}。`);
    if (r.other) parts.push(`其它：${r.other}。`);
    if (r.custEval) parts.push(`客户评价：${r.custEval}。`);
    if (r.selfEval) parts.push(`自我评价：${r.selfEval}。`);
    return parts.join('\n');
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

  // 填一条工作经历：有时间信息就写入月份选择器（只有年份时开始默认 -01、结束默认 -12），没有就留空
  async function fillOneExperience(exp) {
    const btn = findAddExpBtn();
    if (!btn) return false;
    btn.click();
    await sleep(300);
    const rows = expRows();
    const row = rows[rows.length - 1];
    if (!row) return false;
    const startInp = row.querySelector('input[placeholder="开始月份"]');
    const endInp = row.querySelector('input[placeholder="结束月份"]');
    if (exp.startYear && startInp) {
      const ym = `${exp.startYear}-${String(exp.startMonth || '01').padStart(2, '0')}`;
      setNativeValue(startInp, ym);
      startInp.style.outline = '2px solid #67c23a';
    }
    if (exp.endYear && endInp) {
      const ym = `${exp.endYear}-${String(exp.endMonth || '12').padStart(2, '0')}`;
      setNativeValue(endInp, ym);
      endInp.style.outline = '2px solid #67c23a';
    }
    const ta = row.querySelector('textarea');
    if (!ta) return false;
    // 起止时间都写进了日期选择器，内容框就不再重复时间段；否则保留原始时间段表述
    const content = (exp.startYear && exp.endYear) ? exp.body : `${exp.period} ${exp.body}`;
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

  function clickOption(dropdown, text) {
    if (!dropdown) return false;
    const norm = (s) => (s || '').replace(/\s/g, '');
    const items = [...dropdown.querySelectorAll('li')].filter((li) => !li.classList.contains('is-disabled'));
    let li = items.find((i) => norm(i.textContent) === norm(text));
    if (!li) li = items.find((i) => norm(i.textContent).includes(norm(text)) || norm(text).includes(norm(i.textContent)));
    if (!li) return false;
    for (const type of ['mousedown', 'mouseup', 'click']) {
      li.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, view: window }));
    }
    return true;
  }

  // 打开指定 label 的下拉并依次点选 values（单选取第一个）
  async function pickSelect(labelText, values) {
    if (!values || !values.length) return false;
    const item = findFormItem(labelText);
    if (!item) return false;
    const inp = item.querySelector('input');
    if (!inp || inp.disabled) return false;
    closeAllDropdowns();
    await sleep(200);
    inp.click();
    await sleep(400);
    const pops = [...document.querySelectorAll('.el-select-dropdown')].filter((d) => d.offsetWidth > 0);
    const dd = pops[pops.length - 1];
    if (!dd) return false;
    let hit = 0;
    for (const v of values) {
      if (clickOption(dd, v)) hit++;
      await sleep(250);
    }
    closeAllDropdowns();
    await sleep(150);
    return hit > 0;
  }

  // 语言字符串 → 站点选项（含白话→粤语等别名）
  function matchLanguages(langStr) {
    if (!langStr) return [];
    const OPTIONS = ['普通话', '粤语', '客家话', '潮汕话', '英语'];
    const ALIAS = { '白话': '粤语', '广东话': '粤语', '潮州话': '潮汕话', '潮汕': '潮汕话' };
    let s = langStr;
    const found = [];
    for (const [alias, target] of Object.entries(ALIAS)) {
      if (s.includes(alias) && !found.includes(target)) { found.push(target); s = s.split(alias).join(''); }
    }
    for (const opt of OPTIONS) if (s.includes(opt) && !found.includes(opt)) found.push(opt);
    return found;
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

    // 下拉选择项：学历（单选）、语言能力（多选，含白话→粤语别名）、主要工作（单选，按经历关键词推断）
    const ok2 = async (label, vals) => log(`${await pickSelect(label, vals) ? '✅' : '⏭️'} ${label}${vals && vals.length ? '' : '（无数据）'}`);
    if (parsed.education) await ok2('学历情况', [parsed.education]);
    const langs = matchLanguages(parsed.language);
    if (parsed.language) await ok2('语言能力', langs);
    const job = inferJobType(parsed);
    await ok2('主要工作', job ? [job] : []);

    const intro = buildSelfIntro(parsed);
    if (intro) {
      const item = findFormItem('自我评价');
      if (item) {
        const ta = item.querySelector('textarea');
        if (ta) {
          setNativeValue(ta, intro);
          ta.style.outline = '2px solid #67c23a';
          setTimeout(() => (ta.style.outline = ''), 1500);
          log('✅ 自我评价（自动组装自我介绍）');
        } else log('⏭️ 自我评价：未找到输入框');
      } else log('⏭️ 自我评价：字段不存在');
    } else {
      log('⏭️ 自我评价：未解析到可用内容');
    }

    if (parsed.experiences.length) {
      log(`—— 工作经历：共 ${parsed.experiences.length} 条 ——`);
      for (const exp of parsed.experiences) {
        const done = await fillOneExperience(exp);
        log(`${done ? '✅' : '❌'} ${exp.period} ${exp.body.slice(0, 30)}${exp.body.length > 30 ? '…' : ''}`);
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
  };

  const LS = {
    get(k, d) { try { const v = localStorage.getItem('hmrf_' + k); return v === null ? d : JSON.parse(v); } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem('hmrf_' + k, JSON.stringify(v)); } catch (e) {} },
  };
  const clampPos = (x, y, w, h) => ({
    left: Math.min(Math.max(0, x), Math.max(0, window.innerWidth - w)),
    top: Math.min(Math.max(0, y), Math.max(0, window.innerHeight - h)),
  });

  const css = `
    #hmrf-panel, #hmrf-bubble * { box-sizing: border-box; }
    #hmrf-bubble { position: fixed; width: 48px; height: 48px; border-radius: 50%; z-index: 100000;
      background: linear-gradient(135deg, #ffa940, #ff7a18); border: 2px solid #fff;
      box-shadow: 0 2px 10px rgba(255,122,24,.55); display: flex; align-items: center; justify-content: center;
      font-size: 24px; cursor: pointer; user-select: none; }
    #hmrf-bubble:hover { transform: scale(1.08); }
    #hmrf-panel { position: fixed; width: min(420px, 92vw); max-height: 85vh; z-index: 99999; display: none;
      background: #fff; border: 1px solid #dcdfe6; border-radius: 8px; box-shadow: 0 4px 20px rgba(0,0,0,.18);
      font: 13px/1.5 "Microsoft YaHei", sans-serif; color: #303133; flex-direction: column; }
    #hmrf-head { display: flex; justify-content: space-between; align-items: center; padding: 8px 12px;
      background: #409eff; color: #fff; border-radius: 8px 8px 0 0; cursor: move; user-select: none; flex: none; }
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

  function makeDraggable(el, handle, storageKey) {
    handle.onmousedown = (e) => {
      if (e.target.closest('#hmrf-close')) return;
      e.preventDefault();
      const ox = e.clientX - el.offsetLeft, oy = e.clientY - el.offsetTop;
      const move = (ev) => {
        const p = clampPos(ev.clientX - ox, ev.clientY - oy, el.offsetWidth, el.offsetHeight);
        el.style.left = p.left + 'px'; el.style.top = p.top + 'px'; el.style.right = 'auto'; el.style.bottom = 'auto';
      };
      const up = () => {
        document.removeEventListener('mousemove', move);
        document.removeEventListener('mouseup', up);
        if (storageKey) LS.set(storageKey, { left: el.offsetLeft, top: el.offsetTop });
      };
      document.addEventListener('mousemove', move);
      document.addEventListener('mouseup', up);
    };
  }

  function initUI() {
    const style = document.createElement('style');
    style.textContent = css;
    document.head.appendChild(style);

    // 小圆标：默认右下角，可拖，位置记忆
    const bubble = document.createElement('div');
    bubble.id = 'hmrf-bubble';
    bubble.title = '简历自动填写：点击展开';
    bubble.textContent = '🐬';
    document.body.appendChild(bubble);
    const bPos = LS.get('bubble', { left: window.innerWidth - 72, top: window.innerHeight - 72 });
    const bp = clampPos(bPos.left, bPos.top, 48, 48);
    bubble.style.left = bp.left + 'px'; bubble.style.top = bp.top + 'px';
    makeDraggable(bubble, bubble, 'bubble');

    const panel = document.createElement('div');
    panel.id = 'hmrf-panel';
    panel.innerHTML = `
      <div id="hmrf-head"><span>📋 简历自动填写 v0.4.2</span><span id="hmrf-close" style="cursor:pointer" title="收回圆标">✕</span></div>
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

    // 面板：默认出现在圆标左上方，可拖，位置记忆
    function placePanel() {
      const p = LS.get('panel', null);
      const w = panel.offsetWidth || 420, h = panel.offsetHeight || 400;
      const def = clampPos(bp.left - w + 48, bp.top - h - 12, w, h);
      const q = p ? clampPos(p.left, p.top, w, h) : def;
      panel.style.left = q.left + 'px'; panel.style.top = q.top + 'px';
    }

    let panelOpen = false;
    function togglePanel(force) {
      panelOpen = force !== undefined ? force : !panelOpen;
      panel.style.display = panelOpen ? 'flex' : 'none';
      if (panelOpen) placePanel();
    }
    bubble.onclick = () => togglePanel();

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
      log(`解析结果：姓名=${parsed.name || '？'}，经历 ${parsed.experiences.length} 条`);
      await fillAll(parsed, log);
    };
    panel.querySelector('#hmrf-clear').onclick = () => { panel.querySelector('#hmrf-ta').value = ''; logBox.textContent = ''; };
    panel.querySelector('#hmrf-close').onclick = () => togglePanel(false);

    makeDraggable(panel, panel.querySelector('#hmrf-head'), 'panel');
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
