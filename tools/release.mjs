#!/usr/bin/env node
// 一条命令发版：校验版本一致 → 跑门禁 → 升版本号 → 提交 → 推送 → 打 tag → 建 gitee 正式 Release
//
// 用法：
//   node tools/release.mjs patch -m "修：xxx"     # 0.6.0 → 0.6.1
//   node tools/release.mjs minor -m "新增：xxx"   # 0.6.0 → 0.7.0
//   node tools/release.mjs major -m "重构"        # 0.6.0 → 1.0.0
//   node tools/release.mjs 0.6.2 -m "指定版本"    # 直接给版本号
//   附加开关：--dry-run（只看会做什么，不写文件）  --no-push（只提交不推送，也不打 tag/建 Release）
//
// gitee Release 需要仓库根目录的 .gitee-token（私人令牌，projects 权限；已 gitignore）。
// 没有令牌则跳过 Release 步骤（tag 仍会打），可之后在网页端手动从 tag 创建发行版。
//
// 为什么不用 CI 自动发版：篡改猴只认脚本头 @version 变大，"发版"就是一次带版本号的 push。
// 真正值得自动化的是本地这一串动作，所以做成这个脚本。
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import https from 'node:https';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SCRIPT_FILE = 'hejmeng-resume-fill.user.js';
const RAW_URL = 'https://gitee.com/klsing/hjmjz-resume-autofill/raw/master/hejmeng-resume-fill.user.js';

// 需要跟着版本号一起改的地方（每处必须正好命中一次，否则直接报错，避免"以为改了其实没改"）
const BUMP_RULES = [
  { file: SCRIPT_FILE, re: /^\/\/ @version\s+\S+/m, to: (v) => `// @version      ${v}`, what: '脚本头 @version' },
  { file: SCRIPT_FILE, re: /const VERSION = '[^']+'/, to: (v) => `const VERSION = '${v}'`, what: '面板 VERSION 常量' },
  { file: 'README.md', re: /简历自动填写 v\d+\.\d+\.\d+/, to: (v) => `简历自动填写 v${v}`, what: 'README 里的面板版本' },
  { file: 'PLAN-v0.5.md', re: /当前版本 \d+\.\d+\.\d+。/, to: (v) => `当前版本 ${v}。`, what: 'PLAN 的当前版本' },
];

// ---------- 小工具 ----------
const fail = (msg) => { console.error('\n✗ ' + msg + '\n'); process.exit(1); };
const git = (args, opts = {}) =>
  execFileSync('git', args, { cwd: ROOT, encoding: 'utf8', ...opts }).trim();
const run = (cmd, args) => execFileSync(cmd, args, { cwd: ROOT, stdio: 'inherit' });

const parseVersion = (v) => {
  const m = String(v).trim().match(/^(\d+)\.(\d+)\.(\d+)$/);
  if (!m) fail(`版本号格式不对：${v}（期望 x.y.z）`);
  return m.slice(1).map(Number);
};
const cmpVersion = (a, b) => {
  const [a1, a2, a3] = parseVersion(a), [b1, b2, b3] = parseVersion(b);
  return a1 - b1 || a2 - b2 || a3 - b3;
};
const bump = (cur, kind) => {
  const [a, b, c] = parseVersion(cur);
  if (kind === 'major') return `${a + 1}.0.0`;
  if (kind === 'minor') return `${a}.${b + 1}.0`;
  return `${a}.${b}.${c + 1}`;
};

// ---------- 参数 ----------
const argv = process.argv.slice(2);
const flags = argv.filter((x) => x.startsWith('--'));
const rest = argv.filter((x) => !x.startsWith('--'));
const mi = rest.findIndex((x) => x === '-m');
const msgArg = mi >= 0 ? rest[mi + 1] : '';
const target = rest.find((x, i) => !(i === mi || i === mi + 1));
const DRY = flags.includes('--dry-run');
const NO_PUSH = flags.includes('--no-push');
const PUBLISH_CUR = flags.includes('--publish-current');

if (!target && !PUBLISH_CUR) fail('用法：node tools/release.mjs <patch|minor|major|x.y.z> [-m "提交说明"] [--dry-run] [--no-push] | --publish-current');

// ---------- 1. 工作区必须干净（否则发版提交里会混进别的改动） ----------
const dirty = git(['status', '--porcelain']).split('\n').filter((l) => l && !l.startsWith('?? '));
if (dirty.length) fail('工作区有未提交的改动，先提交或 stash 再来发版：\n  ' + dirty.join('\n  '));

// ---------- 2. 当前版本 + 一致性 ----------
const src = readFileSync(path.join(ROOT, SCRIPT_FILE), 'utf8');
const header = (src.match(/^\/\/ @version\s+(\S+)/m) || [])[1];
const panel = (src.match(/const VERSION = '([^']+)'/) || [])[1];
if (!header || !panel) fail(`在 ${SCRIPT_FILE} 里找不到 @version 或 VERSION 常量`);
if (header !== panel) fail(`版本号已经不一致：@version ${header} ≠ 面板 VERSION ${panel}，先手工修一致`);

// ---------- 3. 算出新版本 ----------
const next = PUBLISH_CUR ? header : (['patch', 'minor', 'major'].includes(target) ? bump(header, target) : target);
if (!/^\d+\.\d+\.\d+$/.test(next)) fail(`新版本号格式不对：${next}`);
if (!PUBLISH_CUR && cmpVersion(next, header) <= 0) fail(`新版本（${next}）必须大于当前版本（${header}）`);

const branch = git(['rev-parse', '--abbrev-ref', 'HEAD']);
const message = /^v?\d+\.\d+\.\d+\s/.test(msgArg) ? msgArg : `v${next} ${msgArg || '发版'}`;

console.log(`仓库      : ${ROOT}`);
console.log(`分支      : ${branch}`);
console.log(`当前版本  : ${header}`);
console.log(`新版本    : ${next}`);
console.log(`提交说明  : ${message}`);
console.log(`推送      : ${NO_PUSH ? '否（--no-push）' : '是'}`);
console.log(`模式      : ${DRY ? 'dry-run（不写文件）' : '正式执行'}\n`);

// ---------- 4. 门禁 ----------
console.log('— 门禁：语法检查 —');
run('node', ['--check', SCRIPT_FILE]);
console.log('\n— 门禁：纯逻辑用例（含内置 3 示例断言）—');
run('node', ['test/format-cases.js']);
if (existsSync(path.join(ROOT, 'test/fixtures.json'))) {
  console.log('\n— 门禁：快照回归 + 金标准 —');
  run('node', ['test/run-tests.js']);
} else {
  console.log('\n（跳过 test/run-tests.js：本机没有 test/fixtures.json 快照集，只跑了纯逻辑用例）');
}
console.log('');

// ---------- 5. 改版本号 ----------
if (!PUBLISH_CUR) {
  const touched = new Set();
  for (const rule of BUMP_RULES) {
    const file = path.join(ROOT, rule.file);
    const text = readFileSync(file, 'utf8');
    const matches = text.match(new RegExp(rule.re.source, rule.re.flags.includes('g') ? 'g' : rule.re.flags + 'g'));
    if (!matches || matches.length !== 1) {
      fail(`${rule.file} 里的「${rule.what}」命中 ${matches ? matches.length : 0} 处，应该是 1 处，请检查文件格式`);
    }
    const updated = text.replace(rule.re, rule.to(next));
    if (updated === text) fail(`${rule.file} 的「${rule.what}」替换后没变化，检查规则`);
    if (!DRY) writeFileSync(file, updated);
    touched.add(rule.file);
    console.log(`${DRY ? '将改' : '已改'} ${rule.file} → ${rule.what}`);
  }

  if (DRY) {
    console.log('\n（dry-run 结束：没有写文件、没有提交、没有推送）');
    process.exit(0);
  }

  // ---------- 6. 提交 + 推送 ----------
  console.log('');
  execFileSync('git', ['add', ...touched], { cwd: ROOT, stdio: 'inherit' });
  execFileSync('git', ['commit', '-m', message], { cwd: ROOT, stdio: 'inherit' });
} else if (DRY) {
  console.log('\n（dry-run 结束：将对当前版本打 tag 并建 Release）');
  process.exit(0);
}
const sha = git(['rev-parse', '--short', 'HEAD']);

// ---------- 7. 打 tag + gitee 正式 Release ----------
// 更新日志：上一版本 tag 以来的提交列表（提交信息经脱敏约定，不含个人信息）
const TAG = `v${next}`;
const prevTag = (() => {
  const prev = git(['tag', '-l', 'v[0-9]*'])
    .split('\n').filter(Boolean)
    .map((t) => t.slice(1))
    .filter((v) => cmpVersion(v, next) < 0)
    .sort(cmpVersion).pop();
  return prev ? `v${prev}` : '';
})();
const changeList = prevTag ? git(['log', '--pretty=- %s', `${prevTag}..HEAD`]) : '';
const notes = [
  `和家盟家政员简历自动填写 ${TAG}`,
  '',
  `安装/更新：${RAW_URL}`,
  '',
  '## 更新内容',
  changeList || '- （首个版本）',
].join('\n');

// gitee OpenAPI：POST 建 Release；已存在（重复发版同一版本）时 PATCH 更新内容
async function createGiteeRelease() {
  const token = readFileSync(path.join(ROOT, '.gitee-token'), 'utf8').trim();
  const api = (method, p, params) => new Promise((resolve, reject) => {
    const body = new URLSearchParams({ access_token: token, ...params }).toString();
    const req = https.request({
      hostname: 'gitee.com',
      path: `/api/v5/repos/klsing/hjmjz-resume-autofill${p}`,
      method,
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'Content-Length': Buffer.byteLength(body) },
    }, (res) => {
      let d = '';
      res.on('data', (c) => { d += c; });
      res.on('end', () => { try { resolve({ status: res.statusCode, json: JSON.parse(d) }); } catch { resolve({ status: res.statusCode, json: { raw: d } }); } });
    });
    req.on('error', reject);
    req.end(body);
  });
  const params = { tag_name: TAG, target_commitish: branch, name: notes.split('\n')[0], body: notes };
  let r = await api('POST', '/releases', params);
  if (r.json && r.json.tag_name) { console.log(`✓ gitee Release 已建：${r.json.html_url || TAG}`); return; }
  const existed = r.json && r.json.messages && r.json.messages.some((m) => /已存在|存在/.test(m));
  if (!existed) fail(`gitee Release 创建失败（HTTP ${r.status}）：${r.json.raw || JSON.stringify(r.json)}\n（tag 已推送，可到网页端手动从 ${TAG} 创建发行版）`);
  const list = await api('GET', '/releases', { per_page: 30 });
  const hit = (Array.isArray(list.json) ? list.json : []).find((x) => x.tag_name === TAG);
  if (!hit) fail(`gitee 上找不到 ${TAG} 的已有 Release，请网页端检查`);
  r = await api('PATCH', `/releases/${hit.id}`, params);
  if (r.json && r.json.tag_name) console.log(`✓ gitee Release 内容已更新：${TAG}`);
  else fail(`gitee Release 更新失败（HTTP ${r.status}）：${JSON.stringify(r.json)}`);
}

const pushEnv = { ...process.env, HMRF_RELEASING: '1' };
if (NO_PUSH) {
  console.log(`\n✓ 已提交 ${sha}（--no-push，未推送/打tag/建Release）。手动： git push origin ${branch} && git tag -a ${TAG} -m … && git push origin ${TAG}`);
} else {
  if (!PUBLISH_CUR) {
    console.log(`\n— 推送 origin/${branch} —`);
    execFileSync('git', ['push', 'origin', branch], { cwd: ROOT, stdio: 'inherit', env: pushEnv });
  }
  const hasTag = !!git(['tag', '-l', TAG]);
  if (!hasTag) {
    console.log(`\n— 打 tag ${TAG} 并推送 —`);
    execFileSync('git', ['tag', '-a', TAG, '-m', notes], { cwd: ROOT, stdio: 'inherit' });
  } else {
    console.log(`\n— tag ${TAG} 已存在，直接推送并同步 Release —`);
  }
  execFileSync('git', ['push', 'origin', TAG], { cwd: ROOT, stdio: 'inherit', env: pushEnv });
  if (existsSync(path.join(ROOT, '.gitee-token'))) {
    console.log('\n— 创建 gitee 正式 Release —');
    await createGiteeRelease();
  } else {
    console.log('\n（无 .gitee-token，跳过 gitee Release；可之后在网页端从该 tag 创建发行版）');
  }
  console.log(`\n✓ 发版完成：${TAG}（提交 ${sha}）已推送到 origin/${branch}`);
}

console.log(`\n安装/更新链接：${RAW_URL}`);
console.log('篡改猴会自动按新 @version 更新；想立刻确认：管理面板 → 该脚本 → 检查脚本更新。');
