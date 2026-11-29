# Renders the app icon and writes every size the builds need.
#   python3 art/render_app_icon.py
#
# The icon: the chrome MD from the logo (src/renderer/assets/logo.svg) on a
# near-black tile lit with teal from behind, and a cyan edge brightest at the top.
#
# The background is computed here rather than drawn as an SVG gradient: a dark
# gradient over a large area has too few 8-bit shades and shows rings, so it's
# blended in linear light at full precision and dithered by +-1 shade before
# being saved. The letters and edge are SVG, rasterised by headless Chrome.
#
# Writes:
#   build/icons/icons.icns      macOS: Apple's icon grid (tile inset, soft shadow)
#   build/icons/icon.ico        Windows: tile fills the square, no shadow
#   build/icons/NxN.png         Linux (electron-builder reads the folder)
#   static/icons/256x256.png    window icon on Windows and Linux
#   art/app-icon.png            1024 px master (macOS version), for docs and the style guide
#
# Needs Python 3 with numpy and Pillow, Google Chrome, and on macOS iconutil.
import os
import re
import shutil
import subprocess
import sys
import tempfile

import numpy as np
from PIL import Image, ImageFilter

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CHROME = os.environ.get('CHROME', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome')
N = 1024
TILE_X, TILE_SIZE, TILE_R = 100, 824, 185   # Apple's macOS icon grid at 1024
LIGHT = (0x0f, 0x46, 0x52)                  # teal light behind the letters
DARK = (0x04, 0x09, 0x0c)                   # tile edges
LIGHT_AT = (0.5, 0.42)                      # light centre, as a fraction of the tile
LIGHT_REACH = 0.7                           # radius of the light, as a fraction of the tile

FOREGROUND = '''<!doctype html><html><head><style>html,body{margin:0;background:transparent}</style></head><body>
<svg width="1024" height="1024" viewBox="0 0 1024 1024"><defs>
<linearGradient id="chrome" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffffff"/><stop offset=".48" stop-color="#cfd5db"/><stop offset=".5" stop-color="#7d868f"/><stop offset=".62" stop-color="#b7bec6"/><stop offset="1" stop-color="#eef1f3"/></linearGradient>
<linearGradient id="edge" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#67e8f9" stop-opacity=".55"/><stop offset="1" stop-color="#22d3ee" stop-opacity=".12"/></linearGradient>
<filter id="lift" x="-30%" y="-40%" width="160%" height="200%"><feDropShadow dx="0" dy="6" stdDeviation="8" flood-color="#000" flood-opacity=".45"/></filter>
</defs>
<rect x="102.5" y="102.5" width="819" height="819" rx="182.5" fill="none" stroke="url(#edge)" stroke-width="5"/>
<path d="MD_PATH" transform="translate(512 512) scale(19) translate(-67.95 -8.39)" fill="url(#chrome)" filter="url(#lift)"/>
</svg></body></html>'''


def logo_md_path():
    svg = open(os.path.join(ROOT, 'src/renderer/assets/logo.svg')).read()
    return re.search(r'<path d="([^"]+)" id="MD"', svg).group(1)


def render_foreground(tmp):
    html = os.path.join(tmp, 'fg.html')
    png = os.path.join(tmp, 'fg.png')
    open(html, 'w').write(FOREGROUND.replace('MD_PATH', logo_md_path()))
    subprocess.run([CHROME, '--headless=new', '--disable-gpu', '--hide-scrollbars', '--default-background-color=00000000',
                    '--force-device-scale-factor=1', f'--window-size={N},{N}', f'--screenshot={png}', 'file://' + html],
                   check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    return Image.open(png).convert('RGBA')


def tile_mask(ss=4):
    yy, xx = np.mgrid[0:N * ss, 0:N * ss].astype(np.float64) / ss + 0.5 / ss
    lo, hi = TILE_X + TILE_R, TILE_X + TILE_SIZE - TILE_R
    d = np.hypot(xx - np.clip(xx, lo, hi), yy - np.clip(yy, lo, hi))
    inside = (d <= TILE_R) & (xx >= TILE_X) & (xx <= TILE_X + TILE_SIZE) & (yy >= TILE_X) & (yy <= TILE_X + TILE_SIZE)
    return inside.reshape(N, ss, N, ss).mean(axis=(1, 3))


def to_linear(c):
    c = np.asarray(c, float) / 255
    return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)


def to_srgb(c):
    return np.where(c <= 0.0031308, c * 12.92, 1.055 * np.maximum(c, 0) ** (1 / 2.4) - 0.055) * 255


def background(mask):
    y, x = np.mgrid[0:N, 0:N].astype(np.float64) + 0.5
    cx, cy = TILE_X + TILE_SIZE * LIGHT_AT[0], TILE_X + TILE_SIZE * LIGHT_AT[1]
    t = np.clip(np.hypot(x - cx, y - cy) / (TILE_SIZE * LIGHT_REACH), 0, 1)
    ease = (t * t * (3 - 2 * t))[..., None]
    colour = to_srgb(to_linear(LIGHT) * (1 - ease) + to_linear(DARK) * ease)
    rng = np.random.default_rng(7)
    colour = colour + (rng.random((N, N, 1)) - rng.random((N, N, 1)))   # triangular dither, +-1 shade
    rgb = np.clip(np.round(colour), 0, 255).astype(np.uint8)
    return Image.fromarray(np.dstack([rgb, (mask * 255).round().astype(np.uint8)]))


def main():
    tmp = tempfile.mkdtemp()
    try:
        fg = render_foreground(tmp)
        mask = tile_mask()
        tile = background(mask)
        tile.alpha_composite(fg)

        shadow = Image.new('RGBA', (N, N), (0, 0, 0, 255))
        shadow.putalpha(Image.fromarray((mask * 255 * 0.38).astype(np.uint8)).filter(ImageFilter.GaussianBlur(14)))
        mac = Image.new('RGBA', (N, N), (0, 0, 0, 0))
        mac.alpha_composite(shadow, (0, 12))
        mac.alpha_composite(tile)

        edge = TILE_X - 4
        flat = tile.crop((edge, edge, N - edge, N - edge)).resize((N, N), Image.LANCZOS)

        icons = os.path.join(ROOT, 'build/icons')
        os.makedirs(icons, exist_ok=True)
        mac.save(os.path.join(ROOT, 'art/app-icon.png'))

        iconset = os.path.join(tmp, 'icon.iconset')
        os.makedirs(iconset)
        for size in (16, 32, 128, 256, 512):
            mac.resize((size, size), Image.LANCZOS).save(os.path.join(iconset, f'icon_{size}x{size}.png'))
            mac.resize((size * 2, size * 2), Image.LANCZOS).save(os.path.join(iconset, f'icon_{size}x{size}@2x.png'))
        if shutil.which('iconutil'):
            subprocess.run(['iconutil', '-c', 'icns', iconset, '-o', os.path.join(icons, 'icons.icns')], check=True)
        else:
            print('iconutil not found (macOS only): icons.icns not updated', file=sys.stderr)

        flat.save(os.path.join(icons, 'icon.ico'), sizes=[(s, s) for s in (16, 24, 32, 48, 64, 128, 256)])
        for size in (16, 32, 48, 64, 128, 256, 512, 1024):
            flat.resize((size, size), Image.LANCZOS).save(os.path.join(icons, f'{size}x{size}.png'))
        flat.resize((256, 256), Image.LANCZOS).save(os.path.join(ROOT, 'static/icons/256x256.png'))
        print('Wrote build/icons (icns, ico, PNGs), static/icons/256x256.png and art/app-icon.png')
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


if __name__ == '__main__':
    main()
