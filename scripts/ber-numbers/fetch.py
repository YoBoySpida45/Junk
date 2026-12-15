# Usage: python3 -I fetch.py [asset ids...]   (after list_assets.py; needs psd-tools, scipy, node-unrar-js)
# Download each BER number kit once (sequentially, politely), render it, record a manifest.
import json, os, subprocess, sys, time, glob, shutil, urllib.request
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from render import render
HERE = os.path.dirname(os.path.abspath(__file__))
WORK = os.environ.get('BER_WORK', os.path.join(HERE, 'work'))
OUT, TMP = os.path.join(WORK, 'out'), os.path.join(WORK, 'tmp')
os.makedirs(OUT, exist_ok=True)
man_path = os.path.join(OUT, 'manifest.json')
man = json.load(open(man_path)) if os.path.exists(man_path) else {}
assets = json.load(open(os.path.join(WORK, 'assets.json')))
only = set(sys.argv[1:])
for a in assets:
    if only and a['id'] not in only: continue
    if a['id'] in man and man[a['id']].get('status') in ('ok', 'empty'): continue
    shutil.rmtree(TMP, ignore_errors=True); os.makedirs(TMP)
    fin = a['url'].replace('/viewdownload/', '/finish/')
    rec = {'title': a['title'], 'cat': a['cat'], 'series': a['series'], 'year': a['year'], 'url': a['url']}
    try:
        req = urllib.request.Request(fin, headers={'User-Agent': 'Mozilla/5.0'})
        with urllib.request.urlopen(req, timeout=90) as r:
            data = r.read(60_000_000)
            ctype = r.headers.get('Content-Type', '')
        arc = os.path.join(TMP, 'a.bin'); open(arc, 'wb').write(data)
        x = os.path.join(TMP, 'x'); os.makedirs(x)
        if data[:4] == b'8BPS':  # a bare Photoshop file
            open(os.path.join(x, 'k__0__kit.psd'), 'wb').write(data)
        elif data[:4] == b'Rar!':
            subprocess.run(['node', os.path.join(HERE, 'extract.cjs'), arc, x, 'k'], check=True, capture_output=True, timeout=180)
        elif data[:2] == b'PK':
            import zipfile
            with zipfile.ZipFile(arc) as z:
                for i, n in enumerate(z.namelist()):
                    if n.lower().endswith(('.psd', '.png')) and z.getinfo(n).file_size < 40e6:
                        open(os.path.join(x, f'k__{i}__' + os.path.basename(n).replace('/', '_')), 'wb').write(z.read(n))
        else:
            rec.update(status='unknown_archive', ctype=ctype); man[a['id']] = rec; continue
        psds = sorted(glob.glob(os.path.join(x, '*.psd')), key=os.path.getsize, reverse=True)
        rec['files'] = [os.path.basename(p) for p in glob.glob(os.path.join(x, '*'))]
        if not psds:
            rec['status'] = 'nopsd'
        else:
            rec.update(render(psds[0], os.path.join(OUT, a['id'] + '.webp')))
            rec['psd'] = os.path.basename(psds[0])
    except Exception as e:
        rec.update(status='error', error=str(e)[:200])
    man[a['id']] = rec
    json.dump(man, open(man_path, 'w'), indent=1)
    print(a['id'], rec.get('status'), rec.get('coverage'), flush=True)
    time.sleep(0.6)
shutil.rmtree(TMP, ignore_errors=True)
json.dump(man, open(man_path, 'w'), indent=1)
