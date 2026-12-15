# Render a BER number PSD to a transparent, trimmed WebP: hide the preview
# background and watermark layers, keep the number layers as the author drew them.
import json, re, sys
from psd_tools import PSDImage
from PIL import Image

HIDE = re.compile(r'background|^bg$|\bbed\b|bed ?/|apex|\bber\b|watermark|big ?evil|preview|template|guide|^layer 0$', re.I)

def render(src, dst, max_w=240, max_h=170):
    psd = PSDImage.open(src)
    W, H = psd.width, psd.height
    hidden = []
    for layer in psd:  # top level
        full = layer.bbox == (0, 0, W, H) or (layer.width >= W * 0.98 and layer.height >= H * 0.98)
        near_full = layer.width >= W * 0.9 and layer.height >= H * 0.9
        if HIDE.search(layer.name or '') or (layer.kind in ('pixel', 'solidcolorfill', 'gradientfill', 'patternfill') and near_full) or (layer.kind == 'shape' and full):
            layer.visible = False
            hidden.append(layer.name)
    img = psd.composite(force=True, ignore_preview=True)
    if img is None:
        return {'status': 'empty', 'hidden': hidden}
    img = img.convert('RGBA')
    bbox = img.getchannel('A').point(lambda a: 255 if a > 8 else 0).getbbox()
    if not bbox:
        return {'status': 'empty', 'hidden': hidden}
    img = img.crop(bbox)
    cov = img.getchannel('A').point(lambda a: 1 if a > 8 else 0).histogram()[1] / (img.width * img.height)
    img.thumbnail((max_w, max_h), Image.LANCZOS)
    img.save(dst, 'WEBP', quality=86, method=6)
    return {'status': 'ok', 'w': img.width, 'h': img.height, 'coverage': round(cov, 3), 'hidden': hidden, 'canvas': [W, H]}

if __name__ == '__main__':
    print(json.dumps(render(sys.argv[1], sys.argv[2])))
