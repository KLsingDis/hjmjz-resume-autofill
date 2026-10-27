# -*- coding: utf-8 -*-
# M2 fixtures 追加模式（PLAN-v0.6 M2 / 审阅 E4、D9）：
# 从 corpus-persons.jsonl 的阿姨级增量里抽样，追加进 fixtures.json 的 snapshots2 区（不动旧 300 区）。
# 入池跟随 M0 新判定（卡片已抽正文、无手机号简历可入池）；抽样前与旧区按手机号+文本哈希去重。
# 用法：python tools/extend-fixtures.py [--n 150]
# 注意：禁止直接重跑 gen_fixtures.py（全量覆写语义，会毁掉旧基线，见 README 测试数据说明）。
import argparse, hashlib, json, os, random, re, sys

HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PHONE_RE = re.compile(r'1[3-9]\d{9}')

def norm_text(s):
    s = (s or '').translate(dict.fromkeys(map(ord, '\xa0\u200b\u200c\u200d\ufeff'), ' '))
    s = re.split(r'引用：', s)[0]
    return re.sub(r'\s+', '', s)

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--n', type=int, default=150)
    ap.add_argument('--seed', type=int, default=20261027)
    args = ap.parse_args()

    fixtures_path = os.path.join(HERE, 'test', 'fixtures.json')
    data = json.load(open(fixtures_path, encoding='utf-8'))
    old_texts = set()
    old_phones = set()
    for zone in ('snapshots', 'snapshots2', 'gold'):
        for s in data.get(zone) or []:
            t = s.get('text') or ''
            old_texts.add(hashlib.md5(norm_text(t).encode('utf-8')).hexdigest())
            m = PHONE_RE.search(t)
            if m:
                old_phones.add(m.group(0))

    pool = []
    with open(os.path.join(HERE, 'corpus-persons.jsonl'), encoding='utf-8') as f:
        for line in f:
            r = json.loads(line)
            if not r.get('is_new'):
                continue
            h = hashlib.md5(norm_text(r['text']).encode('utf-8')).hexdigest()
            if h in old_texts:
                continue
            if r.get('phone') and r['phone'] in old_phones:
                continue
            pool.append(r)
    print('增量候选（去重后）: %d' % len(pool), file=sys.stderr)

    random.seed(args.seed)
    random.shuffle(pool)
    pick = pool[:args.n]
    data['snapshots2'] = [{
        'id': 'n%d' % (i + 1), 'source': p['group'], 'text': p['text'], 'baseline': None,
    } for i, p in enumerate(pick)]
    json.dump(data, open(fixtures_path, 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
    print('snapshots2 追加 %d 条（下一步：node test/run-tests.js --baseline 固化新区基线）' % len(pick))

if __name__ == '__main__':
    main()
