# Pack rendered numbers into a few sprite sheets for the app:
#   public/ber/sheet-<n>-<hash>.webp  and  src/data/ber-numbers.json
# Sheet names carry a content hash, so a cached sheet from an older layout is never reused.
# Sheets keep the published page under its file limit and cut requests.
# Each kit is pasted unchanged at its rendered size; the manifest records
# where it sits so the car renderer can show just that cell.
import glob, hashlib, io, json, os, re, sys
from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
WORK = os.environ.get('BER_WORK', os.path.join(HERE, 'work'))
OUT = os.path.join(WORK, 'out')
ROOT = os.path.join(HERE, '..', '..')
pub = os.path.join(ROOT, 'public', 'ber')
os.makedirs(pub, exist_ok=True)
for old in glob.glob(os.path.join(pub, '*.webp')):
    os.remove(old)

man = json.load(open(os.path.join(OUT, 'manifest.json')))
skip = set(sys.argv[1:])  # ids rejected on review
kits = []
for k, v in sorted(man.items(), key=lambda kv: int(kv[0])):
    f = os.path.join(OUT, k + '.webp')
    # Only single-number kits can go on a car (digit sets and team packs cannot).
    if v.get('status') != 'ok' or k in skip or not os.path.exists(f) or not re.search(r'#\s*[0-9]{1,3}\b', v['title']):
        continue
    kits.append((k, v, Image.open(f).convert('RGBA')))

SHEET_W, SHEET_H, PAD = 2048, 2048, 32  # wide gutters: downscaled (mipmapped) sheets must not pull in neighbouring kits
kits.sort(key=lambda t: -t[2].height)  # shelf packing, tallest first
sheets, cur, data = [], None, {}
x = y = shelf = 0
for k, v, im in kits:
    if cur is None or x + im.width + PAD > SHEET_W:
        x, y, shelf = PAD, y + shelf, 0
    if cur is None or y + im.height + PAD > SHEET_H:
        cur = Image.new('RGBA', (SHEET_W, SHEET_H), (0, 0, 0, 0))
        sheets.append(cur)
        x = y = PAD
        shelf = 0
    cur.paste(im, (x, y))
    data[k] = {'s': len(sheets) - 1, 'x': x, 'y': y, 'w': im.width, 'h': im.height, 'title': v['title'], 'url': v['url']}
    x += im.width + PAD
    shelf = max(shelf, im.height + PAD)

sizes, files = [], []
for old in os.listdir(pub):
    if old.startswith('sheet-') and old.endswith('.webp'):
        os.remove(os.path.join(pub, old))
for i, sh in enumerate(sheets):
    bbox = sh.getbbox() or (0, 0, 1, 1)
    sh = sh.crop((0, 0, SHEET_W, bbox[3] + PAD))
    buf = io.BytesIO()
    sh.save(buf, 'WEBP', quality=86, method=6)
    name = f'sheet-{i}-{hashlib.sha256(buf.getvalue()).hexdigest()[:10]}.webp'
    open(os.path.join(pub, name), 'wb').write(buf.getvalue())
    sizes.append([sh.width, sh.height])
    files.append(name)

out = {'sheets': sizes, 'files': files, 'kits': dict(sorted(data.items(), key=lambda kv: int(kv[0])))}
json.dump(out, open(os.path.join(ROOT, 'src', 'data', 'ber-numbers.json'), 'w'), indent=0, ensure_ascii=False)
print(len(data), 'kits in', len(sheets), 'sheets;', len(man) - len(data), 'not installed')
