# -*- coding: utf-8 -*-
import re
from collections import Counter
text = open('sampled_resumes.txt', encoding='utf-8').read()
pats = {
 'YYYY-MM': r'\b(19|20)\d{2}[-/.](0?[1-9]|1[0-2])\b',
 'YYYY年M月-YYYY年M月': r'(19|20)\d{2}\s*年\s*\d{1,2}\s*月[^0-9]{0,3}[-—–~～至到]',
 'YYYY-YYYY': r'(19|20)\d{2}\s*[-—–~～至到]\s*(19|20)?\d{2}',
 'YY年M月(两位年)': r'[^0-9]\d{2}\s*年\s*\d{1,2}\s*月',
 '斜杠日期': r'(19|20)\d{2}/\d{1,2}',
 '至今/到现在': r'至今|到现在|迄今',
 '中文数字月': r'\d{4}年(一|二|两|三|四|五|六|七|八|九|十|十一|十二)月',
 '号/日起': r'\d{4}\s*年?\s*\d{1,2}\s*月?\s*[号日]\s*[-—–~～至到]',
}
for name, p in pats.items():
    print(f'{name}: {len(re.findall(p, text))}')
# 经历起始行的实际样子（采样）
starts = Counter()
for line in text.split('\n'):
    l = line.strip()
    if re.match(r'^[（(【\[\d①-⑩]*\s*(19|20)\d{2}', l) and len(l) > 12:
        starts[l[:28]] += 1
print('--- 经历起始行 top30 ---')
for s, c in starts.most_common(30):
    print(c, s)
