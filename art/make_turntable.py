#!/usr/bin/env python3
"""Assemble rendered turntable frames into a looping animated WebP.

    python3 art/make_turntable.py <frames-dir> <out.webp> [fps]

Frames are the frame_NNN.png files written by art/render_netmd_player.py.
Needs Pillow (pip install pillow).
"""
import glob
import os
import sys

from PIL import Image

frames_dir, out = sys.argv[1], sys.argv[2]
fps = float(sys.argv[3]) if len(sys.argv) > 3 else 16

paths = sorted(glob.glob(os.path.join(frames_dir, 'frame_*.png')))
if not paths:
    sys.exit('no frames in ' + frames_dir)
frames = [Image.open(p).convert('RGBA') for p in paths]

# Crop every frame to the area the object covers across the whole turn
boxes = [f.getbbox() for f in frames if f.getbbox()]
pad = 4
left = max(0, min(b[0] for b in boxes) - pad)
top = max(0, min(b[1] for b in boxes) - pad)
right = min(frames[0].width, max(b[2] for b in boxes) + pad)
bottom = min(frames[0].height, max(b[3] for b in boxes) + pad)
frames = [f.crop((left, top, right, bottom)) for f in frames]

# Single-colour line art: flatten the colour to the line colour and round the
# alpha to 16 levels. Visually identical, and it compresses far better.
def simplify(frame):
    alpha = frame.getchannel('A').point(lambda a: min(255, (a + 8) // 17 * 17))
    colour = Image.new('RGBA', frame.size, LINE_RGB)
    colour.putalpha(alpha)
    return colour


LINE_RGB = (34, 211, 238, 255)  # Tailwind cyan-400, as in the Blender scripts
frames = [simplify(f) for f in frames]
# Line art in a single colour: try lossless and lossy, keep the smaller file
candidates = []
for label, options in (('lossless', {'lossless': True, 'quality': 100, 'method': 4}),
                       ('lossy', {'lossless': False, 'quality': 80, 'method': 4})):
    path = out + '.' + label
    frames[0].save(path, format='WEBP', save_all=True, append_images=frames[1:], duration=round(1000 / fps), loop=0, **options)
    candidates.append((os.path.getsize(path), label, path))
size, label, best = min(candidates)
os.replace(best, out)
for _, _, path in candidates:
    if os.path.exists(path):
        os.remove(path)
print('wrote %s (%s): %dx%d, %d frames, %.1fs loop, %d KB' % (out, label, frames[0].width, frames[0].height, len(frames), len(frames) / fps, size // 1024))
