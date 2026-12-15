# Write work/assets.json: every distinct BIG EVIL Racing kit linked by the CSV.
import csv, json, os, re
HERE = os.path.dirname(os.path.abspath(__file__))
WORK = os.environ.get('BER_WORK', os.path.join(HERE, 'work'))
os.makedirs(WORK, exist_ok=True)
rows = csv.DictReader(open(os.path.join(HERE, '..', '..', 'data', 'nascar_simulator_2008_2012_2016_2019_2026.csv'), encoding='utf-8'))
seen = {}
for r in rows:
    u = r['ber_asset_url']
    m = re.search(r'/viewdownload/([^/]+)/(\d+)-', u or '')
    if m and u not in seen:
        seen[u] = {'url': u, 'id': m.group(2), 'cat': m.group(1), 'title': r['ber_asset_title'], 'series': r['ber_asset_series'], 'year': r['ber_asset_year']}
json.dump(list(seen.values()), open(os.path.join(WORK, 'assets.json'), 'w'), indent=0)
print(len(seen), 'kits')
