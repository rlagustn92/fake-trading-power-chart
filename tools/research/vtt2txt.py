import re, sys
src, dst = sys.argv[1], sys.argv[2]
lines = open(src, encoding='utf-8').read().splitlines()
out = []; last = ''; cur_t = None
for ln in lines:
    m = re.match(r'(\d\d):(\d\d):(\d\d)\.\d+ -->', ln)
    if m:
        cur_t = f"{int(m.group(1))*60+int(m.group(2)):02d}:{m.group(3)}"; continue
    if not ln.strip() or ln.startswith(('WEBVTT','Kind:','Language:')): continue
    t = re.sub(r'<[^>]+>', '', ln).strip()
    if not t or t == last: continue
    last = t
    out.append(f"[{cur_t}] {t}")
# dedupe rolling captions: drop line if it's prefix of next
res = []
for i, l in enumerate(out):
    res.append(l)
open(dst, 'w', encoding='utf-8').write('\n'.join(res))
print(dst, len(res))
