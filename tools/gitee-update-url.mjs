// 生成 Gitee 私有仓库的脚本安装/更新链接（令牌只留本机，不写进仓库）
// 用法：
//   node tools/gitee-update-url.mjs                 # 用 .gitee-token 里的令牌打印安装链接
//   node tools/gitee-update-url.mjs --verify        # 顺便把链接拉一遍，确认能拿到脚本与版本号
//   node tools/gitee-update-url.mjs --token=xxxx    # 直接给令牌（会写进命令行历史，不推荐）
//
// 令牌从哪来：Gitee → 右上角头像 → 设置 → 安全设置 → 私人令牌 → 生成新令牌（勾选 projects 权限）
// 背景：私有仓库的 raw 文件需要认证，Gitee 官方文档给的是 Authorization: Bearer 头，
//       而篡改猴的更新检查只能发普通 GET，所以要用会认 ?access_token= 参数的 API raw 路由。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OWNER = 'klsing';
const REPO = 'hjmjz-resume-autofill';
const FILE = 'hejmeng-resume-fill.user.js';
const BRANCH = 'master';
const TOKEN_FILE = path.join(ROOT, '.gitee-token');
const LOCAL_SCRIPT = path.join(ROOT, FILE);

function readToken() {
  const arg = process.argv.find((a) => a.startsWith('--token='));
  if (arg) return arg.slice('--token='.length).trim();
  if (!fs.existsSync(TOKEN_FILE)) {
    console.error(`找不到令牌文件：${TOKEN_FILE}\n先按 README「自动更新」一节的步骤创建私人令牌，再把它单独一行写进这个文件。`);
    process.exit(2);
  }
  const token = fs.readFileSync(TOKEN_FILE, 'utf8').trim();
  if (!token) {
    console.error(`${TOKEN_FILE} 是空的`);
    process.exit(2);
  }
  return token;
}

// API raw 路由（认 access_token 参数）；两种 ref 写法都试，取第一个能拿到脚本的
function candidateUrls(token) {
  const base = `https://gitee.com/api/v5/repos/${OWNER}/${REPO}/raw`;
  return [
    `${base}/${FILE}?access_token=${encodeURIComponent(token)}`,
    `${base}/${BRANCH}/${FILE}?access_token=${encodeURIComponent(token)}`,
    `${base}/${FILE}?ref=${BRANCH}&access_token=${encodeURIComponent(token)}`,
  ];
}

function localVersion() {
  const src = fs.readFileSync(LOCAL_SCRIPT, 'utf8');
  return (src.match(/^\/\/\s*@version\s+(\S+)/m) || [])[1] || '?';
}

const token = readToken();
const urls = candidateUrls(token);
const verify = process.argv.includes('--verify');

if (!verify) {
  console.log('本地脚本版本：' + localVersion());
  console.log('\n把这个链接粘到浏览器地址栏打开，篡改猴会弹出安装/更新（必须用链接安装，手工粘贴的脚本没有更新地址）：\n');
  console.log(urls[0]);
  console.log('\n想先自检能不能下载：node tools/gitee-update-url.mjs --verify');
  process.exit(0);
}

let ok = false;
for (const url of urls) {
  let res;
  try {
    res = await fetch(url, { redirect: 'follow' });
  } catch (e) {
    console.log(`× 请求失败：${e.message}`);
    continue;
  }
  const body = res.ok ? await res.text() : '';
  const looksLikeScript = body.startsWith('// ==UserScript==');
  const remoteVersion = (body.match(/^\/\/\s*@version\s+(\S+)/m) || [])[1] || '';
  console.log(`${res.ok && looksLikeScript ? '✓' : '×'} HTTP ${res.status} ${looksLikeScript ? `拿到脚本，远端版本 ${remoteVersion}` : (body.slice(0, 120).replace(/\s+/g, ' ') || '(空响应)')}`);
  console.log('  ' + url.replace(encodeURIComponent(token), '<令牌>'));
  if (res.ok && looksLikeScript) { ok = true; break; }
}
if (!ok) {
  console.error('\n没有拿到脚本。排查：1) 令牌是否有 projects 权限 2) 仓库名/分支是否正确 3) 令牌是否已过期或被吊销');
  process.exit(1);
}
console.log(`\n可以安装/更新（本地版本 ${localVersion()}）。`);
