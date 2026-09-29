# -*- coding: utf-8 -*-
import re
from collections import Counter
text = open('sampled_resumes.txt', encoding='utf-8').read()
blocks = text.split('='*70)
# 常见「字段：」标签统计（冒号前 2-8 个中文/字母）
labels = Counter()
for m in re.finditer(r'([^\n:：]{1,10})[:：]', text):
    lab = m.group(1).strip()
    if lab and not lab.startswith('[') and len(lab) <= 10:
        labels[lab] += 1
print('--- 高频字段标签 ---')
for lab, c in labels.most_common(80):
    print(c, lab)
