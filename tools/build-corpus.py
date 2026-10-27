# -*- coding: utf-8 -*-
# M0 语料归一与盘点（PLAN-v0.6 M0；审阅 D1/D2/D3/D4/D16/E3/E10 的落地）
#
# 管线：四种导出格式归一 → 群名映射 → 卡片正文抽取(<title>/<des>) →
#       近重复对齐(同群「首个手机号+日期桶」相似度) → 时间过滤 →
#       简历判定(手机号 OR 关键词集) → 显式排除谓词(保单/订单) →
#       阿姨级汇总(首个手机号去重)
#
# 产物（均 gitignore）：
#   corpus-persons.jsonl  阿姨级全量（旧+新；M1/M2 的直接输入）
#   corpus-inventory.md   双口径盘点表（消息级 / 阿姨级）
#   corpus-spotcheck.txt  随机 50 条「增量」供人工抽检伪增量比例
#
# 复现：python tools/build-corpus.py --new-root <Downloads\texts> --old-root <repo>\texts
# Alpha 快照为累积导出，只读日期最新的一个目录即可。
import argparse, glob, hashlib, html, json, os, random, re, sys
from collections import defaultdict
from datetime import datetime

CUTOFF = 1790726400  # 2026-09-30 08:00 (+08:00)，旧语料（至 2026-09-29）与新语料的分界

RESUME_KEYWORDS = ('姓名', '年龄', '岁', '籍贯', '民族', '学历', '文化', '工作经历', '工作经验',
                   '证书', '类型', '工种', '阿姨', '身高', '语言', '家政', '育婴', '月嫂')

GROUP_ALIAS = {}  # 映射后仍对不上的群名在这里补人工别名（规范化之后的名字 → 规范名）

def canon_group(name):
    """群名归一：剥 数字- / 群聊_ 前缀、hash 后缀、空白与两种括号。"""
    n = re.sub(r'\.json$', '', name)
    n = re.sub(r'^\d+-', '', n)
    n = re.sub(r'^群聊_', '', n)
    n = re.sub(r'-[0-9a-f]{8,}$', '', n)
    n = re.sub(r'[\s（）()]+', '', n)
    return GROUP_ALIAS.get(n, n)

# ---------------- 格式归一 ----------------

def _strip_xml(s):
    return re.sub(r'<[^>]+>', '', s or '')

def extract_card(content):
    """卡片消息抽取 <title>/<des> 正文。返回 (text, is_card)；原始 XML 由调用方保留。"""
    if '<appmsg' not in content and '<?xml' not in content:
        return content, False
    def tag(t):
        m = re.search(r'<%s>(.*?)</%s>' % (t, t), content, re.S)
        if not m:
            return ''
        s = m.group(1)
        s = re.sub(r'<!\[CDATA\[(.*?)\]\]>', r'\1', s, flags=re.S)
        return html.unescape(_strip_xml(s)).strip()
    title, des = tag('title'), tag('des')
    text = '\n'.join(x for x in (title, des) if x)
    return (text, True) if text else (content, False)

def iter_messages(path):
    """归一一条消息为 dict。只产出文本类与卡片类（图片等占位仅计数）。"""
    with open(path, encoding='utf-8') as f:
        data = json.load(f)
    msgs = data.get('messages') or []
    if not msgs:
        return
    keys = set(msgs[0].keys())
    src = os.path.basename(path)
    if 'category' in keys:  # Alpha 导出
        group = canon_group(os.path.basename(os.path.dirname(path)))
        for m in msgs:
            cat = m.get('category')
            text = (m.get('display_text') or m.get('text') or '').strip()
            yield {'group': group, 'mid': str(m.get('platform_message_id') or ''),
                   'ts': (m.get('sent_at_unix_ms') or 0) // 1000,
                   'kind': 'alpha:' + cat, 'text': text, 'src': src}
        return
    if 'localType' in keys or 'formattedTime' in keys:  # WeFlow（带 localId）
        group = canon_group(((data.get('session') or {}).get('name')) or src)
        for m in msgs:
            yield {'group': group, 'mid': str(m.get('platformMessageId') or ''),
                   'ts': int(m.get('createTime') or 0), 'kind': 'weflow:' + str(m.get('type') or '?'),
                   'text': (m.get('content') or '').strip(), 'src': src}
        return
    group = canon_group(((data.get('meta') or {}).get('name')) or src)  # chatlab（字符串/数字类型）
    for m in msgs:
        yield {'group': group, 'mid': str(m.get('platformMessageId') or ''),
               'ts': int(m.get('createTime') or m.get('timestamp') or 0),
               'kind': 'chatlab:%s' % m.get('type'), 'text': (m.get('content') or '').strip(), 'src': src}

def iter_root(root):
    """root 下：顶层 *.json + 日期最新的 Alpha导出-*/*/*.json（累积导出，只读最新）。"""
    files = sorted(glob.glob(os.path.join(root, '*.json')))
    alphas = sorted(glob.glob(os.path.join(root, 'Alpha导出-*')))
    if alphas:
        files += sorted(glob.glob(os.path.join(alphas[-1], '*', '*.json')))
    for path in files:
        yield from iter_messages(path)

# ---------------- 文本规范化（仅用于对齐/判重，不改原文） ----------------

_INVIS = dict.fromkeys(map(ord, '\xa0\u200b\u200c\u200d\ufeff'), ' ')

def norm_text(s):
    """判重归一：不可见字符→空格、剥引用尾巴、去全部空白。"""
    s = (s or '').translate(_INVIS)
    s = re.split(r'引用：', s)[0]
    return re.sub(r'\s+', '', s)

def grams(s, n=3):
    return set(s[i:i + n] for i in range(max(1, len(s) - n + 1)))

def similar(a, b, thr=0.6):
    """字符 3-gram Jaccard。长度差太多直接不算，省时间。"""
    if not a or not b:
        return False
    la, lb = len(a), len(b)
    if min(la, lb) / max(la, lb) < 0.5:
        return False
    ga, gb = grams(a), grams(b)
    inter = len(ga & gb)
    return inter / max(1, len(ga | gb)) >= thr

PHONE_RE = re.compile(r'1[3-9]\d{9}')

def first_phone(text):
    m = PHONE_RE.search(text or '')
    return m.group(0) if m else None

def day_bucket(ts):
    return ts // 86400

# ---------------- 判定谓词（全部显式、可复核） ----------------

def is_resume(text):
    if first_phone(text):
        return True
    return sum(1 for k in RESUME_KEYWORDS if k in text) >= 2

def is_batch_table(text):
    """制表符批量表：≥2 个制表符段各自含手机号。"""
    segs = [s for s in re.split(r'[\t]', text) if first_phone(s)]
    return len(segs) >= 2 or (text.count('\t') >= 4 and len(PHONE_RE.findall(text)) >= 2)

def exclusion_reason(text):
    """保单/订单显式排除谓词。返回原因或 None。"""
    if re.search(r'服务性质\s*[:：]', text) and re.search(r'(新签|续签|换签)', text):
        return '保单'
    if re.search(r'(客户姓名|阿姨姓名|阿姨名字)', text) and re.search(r'(身份证号|付款金额)', text):
        return '保单'
    if re.search(r'(【服务地址】|签单难点|下一步跟进动作)', text):
        return '订单需求单'
    if re.search(r'工作内容', text) and re.search(r'(工资|预算|市场价)', text) and '【姓名】' not in text:
        return '订单需求单'
    return None

GROUP_EXCLUDE = {'保险处理': '群属性=保单群', 'AAAA番禺线索群': '群属性=订单群'}

# ---------------- 主流程 ----------------

def collect(root, tag):
    msgs = []
    n_skip = 0
    for m in iter_root(root):
        if not m['text']:
            n_skip += 1  # 图片等占位消息：只计数不入流
            continue
        text, is_card = extract_card(m['text'])
        m['text'], m['is_card'] = text.strip(), is_card
        m['raw'] = m['text'] if is_card else None
        msgs.append(m)
    print('[%s] 消息（有文本/卡片）: %d，占位跳过: %d' % (tag, len(msgs), n_skip), file=sys.stderr)
    return msgs

def dedup_within(msgs):
    """新语料内部去重：先精确哈希，再同 (群, 手机号, 日期桶) 桶内相似度对齐。"""
    by_key = {}
    buckets = defaultdict(list)
    for m in msgs:
        h = hashlib.md5(norm_text(m['text']).encode('utf-8')).hexdigest()
        m['nh'] = h
        if h in by_key:
            by_key[h]['dups'] = by_key[h].get('dups', 0) + 1
            continue
        m['dups'] = 0
        by_key[h] = m
        ph = first_phone(m['text'])
        buckets[(m['group'], ph or 'nop', day_bucket(m['ts']))].append(m)
    kept = list(by_key.values())
    n_sim = 0
    for key, items in buckets.items():
        if len(items) < 2:
            continue
        reps = []
        for m in items:
            if any(similar(norm_text(m['text']), norm_text(r['text'])) for r in reps):
                n_sim += 1
                continue
            reps.append(m)
    return kept, n_sim

def align_old(new_msgs, old_msgs):
    """跨语料对齐：同 (群, 手机号, 日期桶) 桶内相似度命中、或无手机号但精确哈希命中 → 判旧。"""
    old_hashes = set()
    old_buckets = defaultdict(list)
    for m in old_msgs:
        old_hashes.add(m['nh'])
        old_buckets[(m['group'], first_phone(m['text']) or 'nop', day_bucket(m['ts']))].append(norm_text(m['text']))
    n_old = n_hash = 0
    for m in new_msgs:
        if m['nh'] in old_hashes:
            m['is_new'], n_hash = False, n_hash + 1
            continue
        ph = first_phone(m['text']) or 'nop'
        olds = old_buckets.get((m['group'], ph, day_bucket(m['ts'])))
        if olds and any(similar(norm_text(m['text']), o) for o in olds):
            m['is_new'], n_old = False, n_old + 1
        else:
            m['is_new'] = True
    return n_hash, n_old

def main():
    ap = argparse.ArgumentParser()
    here = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    ap.add_argument('--new-root', default=r'C:\Users\KLsing\Downloads\texts')
    ap.add_argument('--old-root', default=os.path.join(here, 'texts'))
    ap.add_argument('--out-dir', default=here)
    ap.add_argument('--spotcheck', type=int, default=50)
    args = ap.parse_args()

    old_msgs = collect(args.old_root, 'old')
    new_msgs = collect(args.new_root, 'new')
    for m in old_msgs:
        m['nh'] = hashlib.md5(norm_text(m['text']).encode('utf-8')).hexdigest()
    new_kept, n_sim = dedup_within(new_msgs)
    n_hash, n_align = align_old(new_kept, old_msgs)
    print('新语料内部去重: 精确哈希 %d 条，桶内相似 %d 条' % (len(new_msgs) - len(new_kept), n_sim), file=sys.stderr)
    print('跨语料对齐判旧: 精确哈希 %d 条，相似对齐 %d 条' % (n_hash, n_align), file=sys.stderr)

    # ---- 分类统计（消息级；增量 = 判新 is_new 且 ts ≥ 分界） ----
    stat = defaultdict(lambda: defaultdict(int))
    excluded_samples = defaultdict(list)
    persons = {}
    for pool, corpus_tag in ((old_msgs, 'old'), (new_kept, 'new')):
        for m in pool:
            g = m['group']
            is_new = bool(m.get('is_new')) and m['ts'] >= CUTOFF
            tag = '增量' if is_new else corpus_tag
            s = stat[(tag, g)]
            s['msgs'] += 1
            if m.get('is_card'):
                s['cards'] += 1
            if g in GROUP_EXCLUDE:
                s['group_excluded'] += 1
                continue
            if not is_resume(m['text']):
                s['not_resume'] += 1
                continue
            reason = exclusion_reason(m['text'])
            if reason:
                s['excluded_' + reason] += 1
                if is_new and len(excluded_samples[reason]) < 10:
                    excluded_samples[reason].append(m['text'][:120])
                continue
            s['resume'] += 1
            if is_batch_table(m['text']):
                s['batch'] += 1
                continue
            ph = first_phone(m['text'])
            key = (g, ph or 'nop:' + m['nh'][:12])
            p = persons.get(key)
            if not p:
                p = persons[key] = {'group': g, 'phone': ph, 'first_ts': m['ts'], 'last_ts': m['ts'],
                                    'msgs': 0, 'is_new': False, 'text': m['text'], 'kinds': set()}
            p['msgs'] += 1
            # 阿姨级「增量」= 在分界之后出现过（转发/重分享也算活跃，不靠对齐判定）
            p['is_new'] = p['is_new'] or m['ts'] >= CUTOFF
            p['first_ts'] = min(p['first_ts'], m['ts'])
            p['last_ts'] = max(p['last_ts'], m['ts'])
            p['kinds'].add(m['kind'].split(':')[0])
            if len(m['text']) > len(p['text']):
                p['text'] = m['text']  # 代表文本取最长（信息量最大）

    # ---- 产物 1：阿姨级 jsonl ----
    out_jsonl = os.path.join(args.out_dir, 'corpus-persons.jsonl')
    rows = sorted(persons.values(), key=lambda p: (p['group'], p['first_ts']))
    with open(out_jsonl, 'w', encoding='utf-8') as f:
        for p in rows:
            f.write(json.dumps({'group': p['group'], 'phone': p['phone'], 'first_ts': p['first_ts'],
                                'last_ts': p['last_ts'], 'msgs': p['msgs'], 'is_new': p['is_new'],
                                'sources': sorted(p['kinds']), 'text': p['text']},
                               ensure_ascii=False) + '\n')

    # ---- 产物 2：盘点表 ----
    groups = sorted({g for _, g in stat.keys()})
    lines = ['# 语料盘点（M0 双口径，一键复现：python tools/build-corpus.py）', '',
             '分界：消息级增量 = 判新（is_new，跨语料对齐未命中旧语料）且 ts ≥ 2026-09-30（+08:00）；'
             '阿姨级增量 = 该阿姨（首个手机号去重）在分界后出现过，与对齐无关。',
             '新语料内部按「精确哈希+同群同手机号同日期桶相似度」去重。',
             '消息级=去重后消息，阿姨级=首个手机号去重（无手机号者按文本哈希单列）。', '',
             '| 群 | 旧消息 | 新文件·判旧 | 增量消息 | 增量·简历类 | 增量·排除(群/保单/订单) | 增量·批量表 | 增量·卡片 | 阿姨级(旧) | 阿姨级(增) |',
             '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |']
    for g in groups:
        so = stat.get(('old', g), {})
        sd = stat.get(('增量', g), {})
        po = sum(1 for p in persons.values() if p['group'] == g and not p['is_new'])
        pn = sum(1 for p in persons.values() if p['group'] == g and p['is_new'])
        lines.append('| %s | %d | %d | %d | %d | %d/%d/%d | %d | %d | %d | %d |' % (
            g, so.get('msgs', 0),
            stat.get(('new', g), {}).get('msgs', 0) - sd.get('msgs', 0),
            sd.get('msgs', 0), sd.get('resume', 0),
            sd.get('group_excluded', 0), sd.get('excluded_保单', 0), sd.get('excluded_订单需求单', 0),
            sd.get('batch', 0), sd.get('cards', 0), po, pn))
    tot_inc = sum(stat.get(('增量', g), {}).get('msgs', 0) for g in groups)
    tot_inc_resume = sum(stat.get(('增量', g), {}).get('resume', 0) for g in groups)
    tot_persons_new = sum(1 for p in persons.values() if p['is_new'])
    lines += ['', '阿姨级合计：%d（其中增量：%d）；增量消息合计：%d，其中简历类：%d' % (
        len(rows), tot_persons_new, tot_inc, tot_inc_resume), '',
              '## 排除谓词抽查样例（前 10/类，仅增量）']
    for reason, samples in sorted(excluded_samples.items()):
        lines.append('### %s' % reason)
        for s in samples:
            lines.append('- %s' % s.replace('\n', ' | '))
    with open(os.path.join(args.out_dir, 'corpus-inventory.md'), 'w', encoding='utf-8') as f:
        f.write('\n'.join(lines))

    # ---- 产物 3：增量抽检样本 ----
    cand = [(p['first_ts'], p['last_ts'], p['group'], p['text']) for p in persons.values() if p['is_new']]
    random.seed(20261027)
    sample = random.sample(cand, min(args.spotcheck, len(cand)))
    with open(os.path.join(args.out_dir, 'corpus-spotcheck.txt'), 'w', encoding='utf-8') as f:
        for t0, t1, g, t in sample:
            f.write('===== %s | first=%s last=%s =====\n%s\n\n' % (
                g, datetime.fromtimestamp(t0).strftime('%Y-%m-%d'),
                datetime.fromtimestamp(t1).strftime('%Y-%m-%d'), t[:600]))
    print('阿姨级: %d（增量 %d）| 增量消息: %d，其中简历类: %d | 抽检样本: %d 条 → corpus-spotcheck.txt' % (
        len(rows), tot_persons_new, tot_inc, tot_inc_resume, len(sample)), file=sys.stderr)

if __name__ == '__main__':
    main()
