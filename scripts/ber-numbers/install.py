# Copy rendered numbers into the app: public/ber/<id>.webp and src/data/ber-numbers.json.
import json, os, shutil, sys
HERE = os.path.dirname(os.path.abspath(__file__))
WORK = os.environ.get('BER_WORK', os.path.join(HERE, 'work'))
OUT = os.path.join(WORK, 'out')
ROOT = os.path.join(HERE, '..', '..')
pub = os.path.join(ROOT, 'public', 'ber')
os.makedirs(pub, exist_ok=True)
man = json.load(open(os.path.join(OUT, 'manifest.json')))
skip = set(sys.argv[1:])  # ids rejected on review
data = {}
for k, v in sorted(man.items(), key=lambda kv: int(kv[0])):
    f = os.path.join(OUT, k + '.webp')
    if v.get('status') == 'ok' and k not in skip and os.path.exists(f):
        shutil.copyfile(f, os.path.join(pub, k + '.webp'))
        data[k] = {'w': v['w'], 'h': v['h'], 'title': v['title'], 'url': v['url']}
json.dump(data, open(os.path.join(ROOT, 'src', 'data', 'ber-numbers.json'), 'w'), indent=0, ensure_ascii=False)
print(len(data), 'installed;', len(man) - len(data), 'not installed')
