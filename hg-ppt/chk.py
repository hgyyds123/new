import re, sys

p = sys.argv[1]
c = open(p, encoding='utf-8').read()
for m in re.finditer(r'<slide id="(\w+)">', c):
    print('SLIDE', m.group(1))
for m in re.finditer(r'<img[^>]*?/?>', c):
    s = m.group(0)
    src = re.search(r'src="(\w+)"', s)
    w = re.search(r'width="([\d.]+)"', s)
    h = re.search(r'height="([\d.]+)"', s)
    x = re.search(r'topLeftX="([\d.]+)"', s)
    y = re.search(r'topLeftY="([\d.]+)"', s)
    print('IMG', (src.group(1)[:8] if src else '?'), w.group(1) if w else '?', h.group(1) if h else '?',
          '@', x.group(1) if x else '?', y.group(1) if y else '?')
for m in re.finditer(r'<crop[^>]*?/?>', c):
    print('   CROP', m.group(0))
