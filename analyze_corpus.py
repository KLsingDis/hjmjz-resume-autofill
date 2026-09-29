# -*- coding: utf-8 -*-
import json, glob, re, sys
io = sys.stdout
for path in sorted(glob.glob('texts/*.json')):
    with open(path, encoding='utf-8') as f:
        data = json.load(f)
    msgs = data.get('messages', [])
    types = {}
    texts = []
    for m in msgs:
        t = m.get('type', '?')
        types[t] = types.get(t, 0) + 1
        if t == '文本消息':
            texts.append(m.get('content', ''))
    print('=' * 60)
    print(path, '| msgs:', len(msgs), '| types:', types)
    # 简历类消息粗筛：含手机号 或 姓名+年龄+籍贯 组合
    resume_like = [t for t in texts if re.search(r'1[3-9]\d{9}', t) and ('姓名' in t or '年龄' in t or '岁' in t or '手机' in t or '电话' in t)]
    print('resume-like (含手机号+线索):', len(resume_like))
    exp_like = [t for t in texts if re.search(r'(20|19)\d{2}\s*年?\s*\d{0,2}\s*月?\s*[-—–~～至到]', t)]
    print('含时间段行:', len(exp_like))
