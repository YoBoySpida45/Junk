# BIG EVIL Racing number kits

Car numbers in `public/ber/` come from [BIG EVIL Racing + Designs](https://bigevilracing.com/)
(Chad Mikosz and contributors), licensed
[CC BY-NC-ND 3.0](https://creativecommons.org/licenses/by-nc-nd/3.0/). Only the kits the
CSV links (`ber_asset_url`) are used. For each kit, the number layers of its Photoshop
file are rendered as drawn onto a transparent background, trimmed and scaled for the app;
the kit's preview background and watermark layers are hidden. The simulator is free and
non-commercial, and credits the kits in Rosters → Numbers, on each car and in
History → Data details.

Rebuild (needs network access to bigevilracing.com):

```bash
pip install psd-tools scipy
(cd scripts/ber-numbers && npm install --no-save node-unrar-js@2.0.2)
python3 -I scripts/ber-numbers/list_assets.py
python3 -I scripts/ber-numbers/fetch.py        # sequential, resumable; writes work/out
python3 -I scripts/ber-numbers/install.py      # packs sprite sheets into public/ber + src/data/ber-numbers.json
```
