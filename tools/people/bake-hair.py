"""Hair card textures for the game (public/assets/people/hair-<style>.webp and -lo.webp).

From the MakeHuman hair textures (CC0, as re-packed in the npm package "ara3d-data": a colour texture with alpha
and a grey "dye" map). The game tints the hair with the look's hair colour, so the output is grey:
RGB = the dye map's shading, A = the strands' coverage. Downscaling an alpha-tested texture thins the strands; the
alpha is rescaled so that as many texels pass the game's alpha test (0.5) as in the full-size texture.

usage: python3 tools/people/bake-hair.py <ara3d-data assets> <out dir>
"""
import os
import sys

import numpy as np
from PIL import Image

STYLES = {
    'short02': 'short-m',
    'short03': 'short-f',
    'short04': 'buzz',
    'bob02': 'bob',
    'long01': 'long',
    'ponytail01': 'ponytail',
    'braid01': 'braid',
    'afro01': 'afro',
    'rehmanpolanski_hair_bun_brown': 'bun',
}
SIZE = 512
TEST = 0.5


def load(path):
    im = Image.open(path)
    if im.mode == 'P':
        im = im.convert('RGBA')
    return im


def fit_alpha(a_small, coverage):
    """Scale alpha so that the share of texels >= TEST matches `coverage`."""
    lo, hi = 0.5, 4.0
    for _ in range(30):
        mid = (lo + hi) / 2
        c = np.mean(np.clip(a_small * mid, 0, 1) >= TEST)
        if c < coverage:
            lo = mid
        else:
            hi = mid
    return np.clip(a_small * (lo + hi) / 2, 0, 1)


def dilate(rgb, a, steps=16):
    """Spread the colour of covered texels into the transparent ones (no dark fringes in the mip levels)."""
    cov = a >= 0.05
    rgb = rgb * cov[..., None]
    w = cov.astype(np.float32)
    for _ in range(steps):
        if cov.all():
            break
        acc = np.zeros_like(rgb)
        n = np.zeros_like(w)
        for dy, dx in ((0, 1), (0, -1), (1, 0), (-1, 0)):
            acc += np.roll(np.roll(rgb * w[..., None], dy, 0), dx, 1)
            n += np.roll(np.roll(w, dy, 0), dx, 1)
        grow = (~cov) & (n > 0)
        rgb[grow] = acc[grow] / n[grow][:, None]
        w = np.where(grow, 1.0, w)
        cov = cov | grow
    return rgb


def bake(src_dir, out_dir, file, name):
    base = os.path.join(src_dir, 'textures', 'hair_' + file)
    col = load(base + '.png' if os.path.exists(base + '.png') else base + '.jpg').convert('RGBA')
    dye_path = base + '_dye.png' if os.path.exists(base + '_dye.png') else base + '_dye.jpg'
    dye = load(dye_path).convert('L').resize(col.size, Image.BILINEAR)
    a_full = np.asarray(col, np.float32)[..., 3] / 255.0
    coverage = np.mean(a_full >= TEST)
    for size, suffix in ((SIZE, ''), (SIZE // 2, '-lo')):
        a = np.asarray(col.getchannel('A').resize((size, size), Image.LANCZOS), np.float32) / 255.0
        a = fit_alpha(a, coverage)
        g = np.asarray(dye.resize((size, size), Image.LANCZOS), np.float32) / 255.0
        # shading: keep the dye map's strand detail, lift its darkest parts a little
        g = 0.18 + 0.82 * g
        rgb = dilate(np.repeat(g[..., None], 3, -1), a)
        rgba = np.concatenate([rgb, a[..., None]], -1)
        out = os.path.join(out_dir, f'hair-{name}{suffix}.webp')
        Image.fromarray((np.clip(rgba, 0, 1) * 255).astype(np.uint8), 'RGBA').save(out, quality=85, method=6)
        print(out, os.path.getsize(out), 'bytes, coverage', round(float(coverage), 3))


if __name__ == '__main__':
    src, out = sys.argv[1], sys.argv[2]
    os.makedirs(out, exist_ok=True)
    for f, n in STYLES.items():
        bake(src, out, f, n)
