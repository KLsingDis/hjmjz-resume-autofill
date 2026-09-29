# -*- coding: utf-8 -*-
import json, glob, re, random, hashlib
random.seed(42)
pool = []
for path in glob.glob('texts/*.json'):
    with open(path, encoding='utf-8') as f:
        data = json.load(f)
    for m in data.get('messages', []):
        if m.get('type') == '文本消息':
            t = m.get('content', '')
            if re.search(r'1[3-9]\d{9}', t) and ('岁' in t or '年龄' in t or '姓名' in t):
                pool.append((path, t.strip()))
print('pool:', len(pool))
# 按结构去重采样：取前 80 行结构哈希不同的样本
seen = {}
for path, t in pool:
    lines = [l for l in t.split('\n') if l.strip()]
    sig = hashlib.md5('|'.join(l[:6] for l in lines[:8]).encode()).hexdigest()[:8]
    if sig not in seen:
        seen[sig] = (path, t)
print('distinct sigs:', len(seen))
with open('sampled_resumes.txt', 'w', encoding='utf-8') as out:
    for i, (sig, (path, t)) in enumerate(seen.items()):
        out.write(f'\n{"="*70}\n[{i}] {path}\n{"-"*70}\n{t}\n')
