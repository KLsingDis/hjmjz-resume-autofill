# -*- coding: utf-8 -*-
# 从语料按手机号去重抽样，生成 fixtures：
#  - 300 条快照（固化基线输出，回归时 diff）
#  - 从快照中挑 60 条结构最典型的进 gold-candidates.txt 供人工精标
import json, glob, re, random
random.seed(20260929)

pool = []
seen_phone = set()
for path in sorted(glob.glob('texts/*.json')):
    data = json.load(open(path, encoding='utf-8'))
    for m in data.get('messages', []):
        if m.get('type') != '文本消息':
            continue
        t = (m.get('content') or '').strip()
        pm = re.search(r'1[3-9]\d{9}', t)
        if not pm or not ('岁' in t or '年龄' in t or '姓名' in t):
            continue
        ph = pm.group(0)
        if ph in seen_phone:
            continue
        seen_phone.add(ph)
        pool.append({'source': path.split('/')[-1], 'text': t})
print('deduped pool:', len(pool))
random.shuffle(pool)
snap = pool[:300]
fixtures = {
  'meta': {'generated': '2026-09-29', 'count': len(snap)},
  'snapshots': [{'id': i, 'source': s['source'], 'text': s['text'], 'baseline': None} for i, s in enumerate(snap)],
  'gold': []
}
import os
os.makedirs('test', exist_ok=True)
json.dump(fixtures, open('test/fixtures.json', 'w', encoding='utf-8'), ensure_ascii=False, indent=1)

cands = []
def take(pred, n):
    cands.extend([s for s in snap if pred(s['text'])][:n])
take(lambda t: re.search(r'类型[:：]', t) and re.search(r'1[3-9]\d{9}', t), 25)
take(lambda t: re.search(r'(电话|联系电话|手机号)[:：]', t), 15)
take(lambda t: re.search(r'(19|20)\d{2}\s*[-\u2014\u2013~\uff5e\u81f3\u5230\u4e00.]', t), 15)
take(lambda t: '姓名' in t and '工作经历' in t, 10)
uniq = list({c['text'][:50]: c for c in cands}.values())[:60]
with open('test/gold-candidates.txt', 'w', encoding='utf-8') as f:
    for i, c in enumerate(uniq):
        f.write('\n===== [%d] %s =====\n%s\n' % (i, c['source'], c['text']))
print('snapshots:', len(snap), '| gold candidates:', len(uniq))
