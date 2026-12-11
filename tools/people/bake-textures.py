"""
Bakes the textures of the realistic characters into public/assets/people/ (run offline, once):

  python3 tools/people/bake-textures.py <humans.bin> <mpfb2 src/mpfb/data> <makehuman makehuman/data> <out dir>

  skin.webp / skin-lo.webp        skin detail as a ratio (0.5 = x1) in the body's UV layout: lips, nails, ears,
                                  eyelids, cheeks, knees, palms, mottling. Linear; tinted by the skin colour.
  skin-mask.webp / skin-mask-lo   R eyebrows (with hair strokes), G beard / stubble area, B lips, A scalp (under hair)
  eye.webp                        eyeballs (MakeHuman's CC0 brown eye, iris desaturated and a little larger); A = iris
  lashes.webp                     eyelash strands (alpha; R = root 0 .. tip 1) in the eyelash helper's normalized UVs
  pores.webp, knit.webp, denim.webp, fleece.webp   small tiling normal maps

Features are defined in 3D (head units around the eyes) and rasterized through the mesh's UVs, so they follow the
real face. Needs numpy and Pillow.
"""
import gzip
import json
import math
import os
import struct
import sys

import numpy as np
from PIL import Image

HUMANS, MPFB, MH, OUT = sys.argv[1:5]
os.makedirs(OUT, exist_ok=True)
rng = np.random.default_rng(7)

# ---- humans.bin --------------------------------------------------------------------------------------------------
buf = gzip.open(HUMANS).read()
hl = struct.unpack('<I', buf[4:8])[0]
H = json.loads(buf[8:8 + hl])
base = (8 + hl + 3) & ~3
T = {'u16': np.uint16, 'u8': np.uint8, 'i16': np.int16, 'i8': np.int8, 'f32': np.float32, 'u32': np.uint32}


def blob(n):
    o, l, t = H['blobs'][n]
    return np.frombuffer(buf, dtype=T[t], count=l, offset=base + o)


BODY = 'woman'
pool = blob(H['bodies'][BODY]['pos']).astype(np.float64).reshape(-1, 3) * H['posUnit']
spec = H['bodies'][BODY]['builds']['regular']['spec']
bones = H['bones']
skin_idx = blob('skinIndex').reshape(-1, 4)
skin_w = blob('skinWeight').reshape(-1, 4) / 255.0


def part(name):
    p = H['parts'][name]
    return blob(p['pool']).astype(np.int64), blob(p['uv']).reshape(-1, 2) / 65535.0, blob(p['lods'][0]).reshape(-1, 3).astype(np.int64)


b_pool, b_uv, b_tri = part('body')
P = pool[b_pool]
# smooth vertex normals
N = np.zeros_like(P)
fn = np.cross(P[b_tri[:, 1]] - P[b_tri[:, 0]], P[b_tri[:, 2]] - P[b_tri[:, 0]])
for k in range(3):
    np.add.at(N, b_tri[:, k], fn)
N /= np.linalg.norm(N, axis=1, keepdims=True) + 1e-12
# weight of a bone (by name) per body vertex
BI = {n: i for i, n in enumerate(bones)}


def bone_w(names):
    w = np.zeros(len(b_pool))
    for n in names:
        i = BI[n]
        w += (skin_w[b_pool] * (skin_idx[b_pool] == i)).sum(1)
    return w


# ---- rasterize per-vertex data into UV space ------------------------------------------------------------------------
def rasterize(S, uv, tri, attrs):
    """attrs: (nverts, C) array → (S, S, C) image + coverage mask; pixel row = (1 - v) * S."""
    C = attrs.shape[1]
    img = np.zeros((S, S, C), np.float32)
    cov = np.zeros((S, S), bool)
    px = uv[:, 0] * S - 0.5
    py = (1 - uv[:, 1]) * S - 0.5
    for a, b, c in tri:
        xs = np.array([px[a], px[b], px[c]])
        ys = np.array([py[a], py[b], py[c]])
        x0 = max(0, int(math.floor(xs.min())))
        x1 = min(S - 1, int(math.ceil(xs.max())))
        y0 = max(0, int(math.floor(ys.min())))
        y1 = min(S - 1, int(math.ceil(ys.max())))
        if x1 < x0 or y1 < y0:
            continue
        gx, gy = np.meshgrid(np.arange(x0, x1 + 1), np.arange(y0, y1 + 1))
        d = (ys[1] - ys[2]) * (xs[0] - xs[2]) + (xs[2] - xs[1]) * (ys[0] - ys[2])
        if abs(d) < 1e-12:
            continue
        l0 = ((ys[1] - ys[2]) * (gx - xs[2]) + (xs[2] - xs[1]) * (gy - ys[2])) / d
        l1 = ((ys[2] - ys[0]) * (gx - xs[2]) + (xs[0] - xs[2]) * (gy - ys[2])) / d
        l2 = 1 - l0 - l1
        e = -0.02
        m = (l0 >= e) & (l1 >= e) & (l2 >= e)
        if not m.any():
            continue
        val = l0[m, None] * attrs[a] + l1[m, None] * attrs[b] + l2[m, None] * attrs[c]
        img[gy[m], gx[m]] = val
        cov[gy[m], gx[m]] = True
    return img, cov


def dilate(img, cov, steps=12):
    """grow the covered area outwards (mip-map / filtering padding)."""
    img = img.copy()
    cov = cov.copy()
    for _ in range(steps):
        acc = np.zeros_like(img)
        cnt = np.zeros(cov.shape, np.float32)
        for dy, dx in ((1, 0), (-1, 0), (0, 1), (0, -1), (1, 1), (-1, -1), (1, -1), (-1, 1)):
            sh = np.roll(np.roll(cov, dy, 0), dx, 1)
            acc += np.roll(np.roll(img, dy, 0), dx, 1) * sh[..., None]
            cnt += sh
        grow = (~cov) & (cnt > 0)
        img[grow] = acc[grow] / cnt[grow, None]
        cov = cov | grow
    return img


# ---- noise ----------------------------------------------------------------------------------------------------------
def hash3(i, j, k):
    h = np.sin(i * 127.1 + j * 311.7 + k * 74.7) * 43758.5453
    return h - np.floor(h)


def vnoise(p, scale):
    q = p / scale
    i = np.floor(q)
    f = q - i
    f = f * f * (3 - 2 * f)
    out = 0
    for dx in (0, 1):
        for dy in (0, 1):
            for dz in (0, 1):
                w = (f[..., 0] if dx else 1 - f[..., 0]) * (f[..., 1] if dy else 1 - f[..., 1]) * (f[..., 2] if dz else 1 - f[..., 2])
                out = out + w * hash3(i[..., 0] + dx, i[..., 1] + dy, i[..., 2] + dz)
    return out  # 0..1


def smooth(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def mask_tex(name, S):
    im = Image.open(os.path.join(MPFB, 'textures', name)).convert('L').resize((S, S), Image.BILINEAR)
    return np.asarray(im, np.float32) / 255.0


# ---- the lid margins: where the eyelashes grow -----------------------------------------------------------------------
def eye_rims():
    """Points along the upper and lower lid margins: the roots of the eyelash helper's strips (they sit on the lids)."""
    l_pool, _, _ = part('lashes')
    L = pool[l_pool]
    e_pool, _, _ = part('eyes')
    E = pool[e_pool]
    bodyHead = P[(P[:, 1] > spec['eyeY'] - 0.05) & (P[:, 1] < spec['eyeY'] + 0.05) & (P[:, 2] > spec['eyeZ'] - 0.02)]
    d = np.array([np.min(np.linalg.norm(bodyHead - v, axis=1)) for v in L])
    roots = L[d < 0.0008]
    upper, lower = [], []
    for side in (1, -1):
        c = E[E[:, 0] * side > 0].mean(0)
        mine = roots[roots[:, 0] * side > 0]
        for sel, out in ((mine[:, 1] > c[1], upper), (mine[:, 1] <= c[1], lower)):
            r = mine[sel]
            if len(r) < 4:
                continue
            # the roots zigzag between the strip's rows: a smooth curve through them
            xs = np.linspace(r[:, 0].min(), r[:, 0].max(), 80)
            ys = np.polyval(np.polyfit(r[:, 0], r[:, 1], 3), xs)
            zs = np.polyval(np.polyfit(r[:, 0], r[:, 2], 3), xs)
            out.extend(np.stack([xs, ys, zs], 1))
    print('lid margins', len(upper), len(lower))
    return np.array(upper), np.array(lower)


def dist_to(p, pts, region):
    """Distance (m) from every texel position in `region` to the nearest of `pts` (inf elsewhere)."""
    out = np.full(p.shape[:2], np.inf, np.float32)
    idx = np.nonzero(region)
    q = p[idx]
    best = np.full(len(q), np.inf)
    for i in range(0, len(pts), 64):
        d = np.linalg.norm(q[:, None, :] - pts[None, i:i + 64, :], axis=-1).min(1)
        best = np.minimum(best, d)
    out[idx] = best
    return out


# ---- skin -----------------------------------------------------------------------------------------------------------
def bake_skin(S):
    u = spec['headH']
    eyeY = spec['eyeY']
    eyeZ = spec['eyeZ']
    e_pool, e_uv, e_tri = part('eyes')
    E = pool[e_pool]
    ex = E[E[:, 0] > 0][:, 0].mean() / u
    attrs = np.concatenate([P, N], 1)
    img, cov = rasterize(S, b_uv, b_tri, attrs)
    # bone weights for hands / feet / knees / elbows
    hand_w = bone_w(['handL', 'handR', 'fingL', 'fingR'])
    wimg, _ = rasterize(S, b_uv, b_tri, hand_w[:, None])
    p = img[..., :3]
    n = img[..., 3:6]
    X = p[..., 0] / u
    Y = (p[..., 1] - eyeY) / u
    Z = (p[..., 2] - eyeZ) / u
    aX = np.abs(X)
    head = smooth(-0.62, -0.52, Y) * cov
    front = smooth(-0.1, 0.35, n[..., 2])

    def g(d, s):
        return np.exp(-(d * d) / (s * s))

    ratio = np.ones((S, S, 3), np.float32)

    def mul(rgb, amount):
        for c in range(3):
            ratio[..., c] *= 1 + (rgb[c] - 1) * amount

    # mottling (3D noise: no UV seams)
    n1 = vnoise(p, 0.035) - 0.5
    n2 = vnoise(p + 3.1, 0.009) - 0.5
    n3 = vnoise(p + 7.7, 0.0025) - 0.5
    ratio[..., 0] *= 1 + 0.05 * n1 + 0.03 * n2 + 0.025 * n3
    ratio[..., 1] *= 1 + 0.04 * n1 + 0.035 * n2 + 0.025 * n3
    ratio[..., 2] *= 1 + 0.03 * n1 + 0.035 * n2 + 0.025 * n3
    # face: cheeks, nose, under the eyes, chin
    cheek = g(aX - 0.2, 0.1) * g(Y + 0.15, 0.09) * front * head
    mul((1.0, 0.86, 0.86), 0.9 * cheek)
    nose = g(X, 0.05) * g(Y + 0.15, 0.06) * smooth(0.1, 0.22, Z) * head
    mul((1.0, 0.86, 0.86), 0.75 * nose)
    # the nose's tip and wings a little redder still
    tip = g(aX - 0.03, 0.04) * g(Y + 0.2, 0.035) * smooth(0.14, 0.24, Z) * head
    mul((1.0, 0.88, 0.88), 0.6 * tip)
    under = g(aX - ex, 0.05) * g(Y + 0.07, 0.025) * front * head
    mul((0.93, 0.9, 0.94), 0.8 * under)
    chin = g(X, 0.08) * g(Y + 0.42, 0.05) * front * head
    mul((1.0, 0.93, 0.92), 0.5 * chin)
    # eye sockets: a soft darkening at the inner corners
    inner = g(aX - (ex - 0.06), 0.03) * g(Y, 0.035) * head
    mul((0.9, 0.86, 0.88), 0.6 * inner)
    # masks from MPFB (same UV layout)
    lips = mask_tex('mpfb_lips.jpg', S)
    lids = mask_tex('mpfb_eyelids.jpg', S)
    ears = mask_tex('mpfb_ears.jpg', S)
    nails = np.maximum(mask_tex('mpfb_fingernails.jpg', S), mask_tex('mpfb_toenails.jpg', S))
    mul((0.94, 0.86, 0.87), lids)
    mul((1.0, 0.84, 0.82), ears * 0.9)
    # eyelids: a soft shadow in the upper lid's crease, a dark line along the lashes (lower lid: fainter)
    up_pts, lo_pts = eye_rims()
    near_eyes = (g(aX - ex, 0.12) > 0.05) & (np.abs(Y) < 0.12) & (head > 0)
    d_up = dist_to(p, up_pts, near_eyes)
    d_lo = dist_to(p, lo_pts, near_eyes)
    upper_side = d_up < d_lo
    lash = np.exp(-(d_up / 0.0012) ** 2) * upper_side
    mul((0.42, 0.36, 0.37), 0.8 * lash)
    mul((0.6, 0.55, 0.56), 0.45 * np.exp(-(d_lo / 0.0008) ** 2) * (~upper_side))
    crease = np.exp(-((d_up - 0.006) / 0.004) ** 2) * upper_side * front
    mul((0.86, 0.8, 0.86), 0.55 * crease)
    lipsS = smooth(0.15, 0.7, lips)
    mul((0.9, 0.6, 0.62), lipsS)
    # lips: darker where they meet and at the corners, a lighter fuller middle of the lower lip, fine vertical lines
    mouthY = -0.29
    face = smooth(-0.3, -0.15, Z) * head
    seam = g(Y - mouthY, 0.008) * smooth(0.135, 0.1, aX) * face
    mul((0.72, 0.58, 0.6), 0.8 * seam)
    corner = g(aX - 0.115, 0.02) * g(Y - mouthY, 0.02) * face
    mul((0.8, 0.7, 0.72), 0.6 * corner)
    fuller = g(X, 0.06) * g(Y - (mouthY - 0.035), 0.018) * lipsS
    mul((1.1, 1.06, 1.06), 0.8 * fuller)
    lines = vnoise(np.stack([X * 90.0, Y * 6.0, np.zeros_like(X)], -1), 1.0) - 0.5
    for c in range(3):
        ratio[..., c] *= 1 + 0.1 * lines * lipsS
    mul((1.2, 1.1, 1.08), nails)
    # knees, elbows, knuckles: a little darker and redder
    for j in ('kneeL', 'kneeR'):
        jp = np.array(H['bodies'][BODY]['builds']['regular']['joints'][BI[j] * 3:BI[j] * 3 + 3])
        d = np.linalg.norm(p - (jp + np.array([0, 0, 0.04])), axis=-1)
        mul((0.95, 0.88, 0.87), 0.6 * g(d, 0.05) * cov)
    for j in ('elbowL', 'elbowR'):
        jp = np.array(H['bodies'][BODY]['builds']['regular']['joints'][BI[j] * 3:BI[j] * 3 + 3])
        d = np.linalg.norm(p - (jp + np.array([0, 0, -0.03])), axis=-1)
        mul((0.95, 0.9, 0.88), 0.5 * g(d, 0.035) * cov)
    # palms and soles: lighter (most visible on dark skin)
    hw = wimg[..., 0]
    side = np.sign(p[..., 0])
    palm = hw * smooth(0.0, -0.6, n[..., 0] * side)
    mul((1.22, 1.12, 1.05), palm)
    sole = smooth(-0.3, -0.8, n[..., 1]) * smooth(0.06, 0.02, p[..., 1])
    mul((1.25, 1.14, 1.06), sole)
    out = np.clip(ratio * 0.5, 0, 1)
    out = dilate(out, cov)

    # ---- mask: R brows, G beard, B lips ---------------------------------------------------------------------------
    t = (aX - 0.055) / (ex + 0.2 - 0.055)
    arch = np.where(t < 0.62, 0.105 + 0.04 * np.sin(np.clip(t / 0.62, 0, 1) * math.pi / 2), 0.145 - 0.06 * np.clip((t - 0.62) / 0.38, 0, 1) ** 1.4)
    halfT = 0.024 * (1 - 0.6 * np.clip(t, 0, 1)) + 0.0045
    dy = Y - arch
    brow = smooth(halfT + 0.008, halfT - 0.006, np.abs(dy)) * smooth(-0.06, 0.04, t) * smooth(1.06, 0.9, t) * front * head
    # hair strokes: inner hairs point up, the rest outwards along the arch
    # (turning smoothly: a sudden change of direction draws chevrons)
    ang = np.interp(t, [0.0, 0.22, 0.42, 0.62, 1.0], [1.15, 0.62, 0.16, 0.12, -0.01])
    ca = np.cos(ang)
    sa = np.sin(ang)
    along = aX * ca + Y * sa
    across = -aX * sa + Y * ca
    q = np.stack([across * 420.0, along * 70.0, np.zeros_like(across)], -1)
    strokes = vnoise(q, 1.0)
    strokes = smooth(0.3, 0.75, strokes)
    browA = brow * (0.72 + 0.28 * strokes) * smooth(0.0, 0.25, brow + 0.05)
    # beard / stubble area: lower face and the front of the neck, not the lips
    noseB = -0.2
    mouthY = -0.29
    top = np.where(aX < 0.1, noseB - 0.012, noseB - 0.03 - 0.25 * np.clip(aX - 0.1, 0, 1))
    beard = smooth(top + 0.012, top - 0.025, Y) * smooth(-0.78, -0.62, Y) * (1 - lipsS)
    # under the jaw only the front of the neck; nothing behind the ears or on the nape
    beard *= np.where(Y < -0.47, smooth(-0.1, 0.25, n[..., 2] + 0.25), 1.0)
    beard *= smooth(0.42, 0.3, aX) * smooth(-0.6, -0.3, n[..., 2])
    beard *= cov * (Y > -0.9)
    stub = vnoise(p, 0.0012)
    beardA = beard * (0.55 + 0.45 * stub)
    # scalp: where hair grows (tinted by the hair colour under hair cards: no skin shows between them)
    zc = -0.45
    th = np.abs(np.arctan2(X, Z - zc))
    knots = np.array([[0.0, 0.36], [0.6, 0.28], [1.2, 0.14], [1.6, 0.06], [2.1, -0.08], [2.6, -0.3], [math.pi, -0.4]])
    line = np.interp(th, knots[:, 0], knots[:, 1])
    scalp = smooth(line - 0.015, line + 0.05, Y) * cov
    mask = np.stack([browA, beardA, lipsS * cov, scalp], -1).astype(np.float32)
    mask = dilate(mask, cov, 6)
    return out, mask


# ---- eyes -------------------------------------------------------------------------------------------------------------
def bake_eye():
    im = Image.open(os.path.join(MH, 'eyes', 'materials', 'brown_eye.png')).convert('RGB').resize((512, 512), Image.LANCZOS)
    a = np.asarray(im, np.float32) / 255.0
    S = a.shape[0]
    yy, xx = np.mgrid[0:S, 0:S] / S
    # the two irises: saturated dark red regions
    r, g_, b = a[..., 0], a[..., 1], a[..., 2]
    sat = r - (g_ + b) / 2
    out = a.copy()
    alpha = np.zeros((S, S), np.float32)
    # a larger iris (13%): sample the iris area from closer to its centre, the sclera around it is pushed out a little
    GROW = 1.13
    for cx, cy in ((148 / 512, 362 / 512), (362 / 512, 152 / 512)):
        near = ((xx - cx) ** 2 + (yy - cy) ** 2) < 0.14 ** 2
        w = np.clip(sat * 4, 0, 1) * near
        mx = (xx * w).sum() / w.sum()
        my = (yy * w).sum() / w.sum()
        rad = np.sqrt((w > 0.5).sum() / math.pi) / S
        d = np.sqrt((xx - mx) ** 2 + (yy - my) ** 2)
        f = np.where(d < rad * GROW, 1 / GROW, 1 / GROW + (1 - 1 / GROW) * smooth(rad * GROW, rad * GROW + 0.04, d))
        sx = (mx + (xx - mx) * f) * S
        sy = (my + (yy - my) * f) * S
        x0 = np.clip(np.floor(sx).astype(int), 0, S - 2)
        y0 = np.clip(np.floor(sy).astype(int), 0, S - 2)
        fx = (sx - x0)[..., None]
        fy = (sy - y0)[..., None]
        warped = (a[y0, x0] * (1 - fx) * (1 - fy) + a[y0, x0 + 1] * fx * (1 - fy) + a[y0 + 1, x0] * (1 - fx) * fy + a[y0 + 1, x0 + 1] * fx * fy)
        sel = (d < rad * GROW + 0.04)[..., None]
        a = np.where(sel, warped, a)
    r, g_, b = a[..., 0], a[..., 1], a[..., 2]
    sat = r - (g_ + b) / 2
    out = a.copy()
    for cx, cy in ((148 / 512, 362 / 512), (362 / 512, 152 / 512)):
        near = ((xx - cx) ** 2 + (yy - cy) ** 2) < 0.14 ** 2
        w = np.clip(sat * 4, 0, 1) * near
        mx = (xx * w).sum() / w.sum()
        my = (yy * w).sum() / w.sum()
        d = np.sqrt((xx - mx) ** 2 + (yy - my) ** 2)
        # iris radius: where the red ends
        rad = np.sqrt((w > 0.5).sum() / math.pi) / S
        m = smooth(rad + 0.008, rad - 0.004, d)
        lum = (0.3 * r + 0.59 * g_ + 0.11 * b)
        # normalize the iris luminance: mean 0.5
        mean = (lum * (m > 0.5)).sum() / max(1, (m > 0.5).sum())
        gray = np.clip(lum / (2 * mean) * 0.5 + 0.02, 0, 1)
        # radial fibres and a darker limbal ring
        ring = smooth(rad * 0.82, rad, d) * 0.45
        gray = gray * (1 - ring)
        for c in range(3):
            out[..., c] = out[..., c] * (1 - m) + gray * m
        alpha = np.maximum(alpha, m)
        print('iris', round(mx, 4), round(my, 4), 'radius', round(rad, 4))
    # a whiter, cleaner sclera
    scl = 1 - alpha
    for c in range(3):
        out[..., c] = out[..., c] * (1 - 0.35 * scl) + (out[..., c] * 0.4 + 0.6 * np.array([0.95, 0.93, 0.9])[c]) * 0.35 * scl
    rgba = np.concatenate([out, alpha[..., None]], -1)
    Image.fromarray((np.clip(rgba, 0, 1) * 255).astype(np.uint8), 'RGBA').save(os.path.join(OUT, 'eye.webp'), quality=90, method=6, exact=True)


# ---- eyelashes --------------------------------------------------------------------------------------------------------
def bake_lashes(S=512):
    l_pool, l_uv, l_tri = part('lashes')
    L = pool[l_pool]
    # distance of every lash vertex to the body (the eyelid): roots are on the lid
    bodyHead = P[(P[:, 1] > spec['eyeY'] - 0.05) & (P[:, 1] < spec['eyeY'] + 0.05) & (P[:, 2] > spec['eyeZ'] - 0.02)]
    d = np.array([np.min(np.linalg.norm(bodyHead - v, axis=1)) for v in L])
    # components (four strips) → t: 0 at the root .. 1 at the tip, s: along the lid 0..1
    n = len(L)
    parent = list(range(n))

    def find(i):
        while parent[i] != i:
            parent[i] = parent[parent[i]]
            i = parent[i]
        return i

    for a, b, c in l_tri:
        for x, y in ((a, b), (b, c)):
            ra, rb = find(x), find(y)
            if ra != rb:
                parent[ra] = rb
    comp = np.array([find(i) for i in range(n)])
    t = np.zeros(n)
    s = np.zeros(n)
    for cid in np.unique(comp):
        m = comp == cid
        dd = d[m]
        t[m] = (dd - dd.min()) / (dd.max() - dd.min() + 1e-9)
        x = L[m][:, 0]
        s[m] = (x - x.min()) / (x.max() - x.min() + 1e-9)
        print('lash strip', m.sum(), 'verts, x', round(x.min(), 3), round(x.max(), 3), 'root dist', round(dd.min() * 1000, 1), 'mm .. ', round(dd.max() * 1000, 1))
    # upper or lower lid: the strip's centre above or below its eye's centre
    e_pool, _, _ = part('eyes')
    E = pool[e_pool]
    up = np.zeros(n)
    for cid in np.unique(comp):
        m = comp == cid
        c = L[m].mean(0)
        eye = E[E[:, 0] * np.sign(c[0]) > 0].mean(0)
        up[m] = 1.0 if c[1] > eye[1] else 0.0
        print('  strip at x', round(c[0], 3), 'upper' if up[m][0] else 'lower')
    img, cov = rasterize(S, l_uv, l_tri, np.stack([t, s, up], 1))
    tt = img[..., 0]
    ss = img[..., 1]
    upper = img[..., 2] > 0.5
    # strands: tapered hairs at random places along the lid, curling a little; the upper lid's long and dense, the
    # lower lid's short, sparse and fine
    alpha = np.zeros((S, S), np.float32)
    for is_up, K, l0, l1, w0, w1, strength in ((True, 130, 0.72, 1.0, 0.005, 0.0085, 1.0), (False, 40, 0.3, 0.55, 0.003, 0.0055, 0.7)):
        a_side = np.zeros((S, S), np.float32)
        for k in range(K):
            s0 = rng.uniform(0.03, 0.97)
            ln = rng.uniform(l0, l1) * (0.72 + 0.28 * math.sin(s0 * math.pi))
            curl = rng.uniform(-0.04, 0.04)
            width = rng.uniform(w0, w1)
            sc = s0 + curl * tt * tt + (s0 - 0.5) * 0.12 * tt
            w = width * (1 - 0.8 * np.clip(tt / ln, 0, 1))
            a = smooth(w, w * 0.3, np.abs(ss - sc)) * smooth(ln, ln - 0.15, tt)
            a_side = np.maximum(a_side, a)
        alpha = np.where(upper == is_up, a_side * strength, alpha)
    alpha *= cov
    alpha = dilate(alpha[..., None], cov, 4)[..., 0]
    # R: root (0) .. tip (1), so the material can shorten the lashes (men's, children's); G, B: dark
    rgba = np.zeros((S, S, 4), np.float32)
    rgba[..., 0] = dilate(tt[..., None], cov, 4)[..., 0]
    rgba[..., 1:3] = 0.06
    rgba[..., 3] = alpha
    Image.fromarray((np.clip(rgba, 0, 1) * 255).astype(np.uint8), 'RGBA').save(os.path.join(OUT, 'lashes.webp'), quality=90, method=6, exact=True)


# ---- tiling normal maps -----------------------------------------------------------------------------------------------
def height_to_normal(h, strength):
    dx = (np.roll(h, -1, 1) - np.roll(h, 1, 1)) * 0.5 * strength
    dy = (np.roll(h, -1, 0) - np.roll(h, 1, 0)) * 0.5 * strength
    n = np.stack([-dx, dy, np.ones_like(h)], -1)
    n /= np.linalg.norm(n, axis=-1, keepdims=True)
    return ((n * 0.5 + 0.5) * 255).astype(np.uint8)


def tile_noise(S, cells, seed):
    """periodic value noise"""
    r = np.random.default_rng(seed).random((cells, cells))
    y, x = np.mgrid[0:S, 0:S] / S * cells
    i = np.floor(x).astype(int)
    j = np.floor(y).astype(int)
    fx = x - i
    fy = y - j
    fx = fx * fx * (3 - 2 * fx)
    fy = fy * fy * (3 - 2 * fy)
    a = r[j % cells, i % cells]
    b = r[j % cells, (i + 1) % cells]
    c = r[(j + 1) % cells, i % cells]
    d = r[(j + 1) % cells, (i + 1) % cells]
    return (a * (1 - fx) + b * fx) * (1 - fy) + (c * (1 - fx) + d * fx) * fy


def bake_fabrics():
    S = 256
    y, x = np.mgrid[0:S, 0:S] / S
    # jersey knit: columns of small V stitches
    cols, rows = 16, 22
    cx = (x * cols) % 1
    cy = (y * rows) % 1
    v = np.abs(cx - 0.5) * 2
    stitch = np.sin(np.clip(1 - np.abs(v - (1 - cy) * 0.6 - 0.2) * 2.2, 0, 1) * math.pi / 2)
    knit = stitch * 0.8 + 0.2 * tile_noise(S, 32, 1)
    Image.fromarray(height_to_normal(knit, 3.0)).save(os.path.join(OUT, 'knit.webp'), quality=88, method=6)
    # denim twill: diagonal ribs + slub noise
    tw = 0.5 + 0.5 * np.sin((x * 40 + y * 40) * 2 * math.pi)
    slub = tile_noise(S, 8, 2) * 0.5 + tile_noise(S, 64, 3) * 0.5
    den = tw * 0.7 + slub * 0.3
    Image.fromarray(height_to_normal(den, 2.5)).save(os.path.join(OUT, 'denim.webp'), quality=88, method=6)
    # fleece: soft fuzz
    fl = tile_noise(S, 16, 4) * 0.5 + tile_noise(S, 64, 5) * 0.35 + tile_noise(S, 128, 6) * 0.15
    Image.fromarray(height_to_normal(fl, 4.0)).save(os.path.join(OUT, 'fleece.webp'), quality=88, method=6)
    # skin pores
    po = tile_noise(S, 96, 7)
    po = 1 - smooth(0.0, 0.35, po) * 0.6 - 0.4 * tile_noise(S, 24, 8)
    Image.fromarray(height_to_normal(po, 1.5)).save(os.path.join(OUT, 'pores.webp'), quality=88, method=6)


if __name__ == '__main__':
    # BAKE_ONLY=lashes,skin,... bakes only those maps
    ONLY = set(filter(None, os.environ.get('BAKE_ONLY', '').split(',')))
    want = lambda k: not ONLY or k in ONLY
    if want('fabrics'):
        bake_fabrics()
    if want('eye'):
        bake_eye()
    if want('lashes'):
        bake_lashes()
    for S, suffix in ((2048, ''), (1024, '-lo')) if want('skin') else ():
        skin, mask = bake_skin(S)
        Image.fromarray((skin * 255).astype(np.uint8), 'RGB').save(os.path.join(OUT, f'skin{suffix}.webp'), quality=88, method=6)
        Image.fromarray((np.clip(mask, 0, 1) * 255).astype(np.uint8), 'RGBA').save(os.path.join(OUT, f'skin-mask{suffix}.webp'), quality=88, method=6, exact=True)
        print('skin', S)
    # half-size copies for the light network tier (the skin maps are baked at both sizes above)
    for name in ('eye', 'lashes', 'knit', 'denim', 'fleece', 'pores'):
        if not os.path.exists(os.path.join(OUT, name + '.webp')):
            continue
        im = Image.open(os.path.join(OUT, name + '.webp'))
        im.load()
        im.resize((im.size[0] // 2, im.size[1] // 2), Image.LANCZOS).save(os.path.join(OUT, name + '-lo.webp'), quality=82, method=6)
    for f in sorted(os.listdir(OUT)):
        print(f, os.path.getsize(os.path.join(OUT, f)) // 1024, 'KiB')
