"""Generate a 1024x1024 source icon (teal rounded square + pulse glyph) using stdlib only."""
import math
import os
import struct
import zlib

SIZE = 1024
OUT = os.path.join(os.path.dirname(__file__), "..", "src-tauri", "icons", "source.png")
os.makedirs(os.path.dirname(OUT), exist_ok=True)

# Pulse polyline in normalized coordinates.
PTS = [(0.17, 0.55), (0.35, 0.55), (0.44, 0.32), (0.56, 0.75), (0.65, 0.55), (0.83, 0.55)]
SEGS = [(PTS[i][0] * SIZE, PTS[i][1] * SIZE, PTS[i + 1][0] * SIZE, PTS[i + 1][1] * SIZE) for i in range(len(PTS) - 1)]
LINE_HALF = 30.0
LINE_FEATHER = 3.0
RADIUS = 210.0
FEATHER = 3.0

def dist_seg(px, py, x1, y1, x2, y2):
    dx = x2 - x1
    dy = y2 - y1
    l2 = dx * dx + dy * dy
    if l2 == 0:
        return math.hypot(px - x1, py - y1)
    t = ((px - x1) * dx + (py - y1) * dy) / l2
    t = max(0.0, min(1.0, t))
    return math.hypot(px - (x1 + t * dx), py - (y1 + t * dy))

def in_round_rect(x, y, inset):
    lo = inset
    hi = SIZE - inset
    r = max(1.0, RADIUS - inset)
    cx = min(max(x, lo + r), hi - r)
    cy = min(max(y, lo + r), hi - r)
    return math.hypot(x - cx, y - cy) <= r

rows = []
for y in range(SIZE):
    row = bytearray()
    for x in range(SIZE):
        px = x + 0.5
        py = y + 0.5
        # outer rounded square coverage via 3x3 supersampling at edges
        inside = in_round_rect(px, py, 0)
        if not inside:
            row.extend((0, 0, 0, 0))
            continue
        # rounded corner anti-aliasing: sample 4 points
        cover = 0
        for ox, oy in ((-0.25, -0.25), (0.25, -0.25), (-0.25, 0.25), (0.25, 0.25)):
            if in_round_rect(px + ox, py + oy, 0):
                cover += 1
        alpha = int(255 * cover / 4)
        # vertical gradient #0f766e -> #0d9488
        t = y / (SIZE - 1)
        r = int(15 + (13 - 15) * t)
        g = int(118 + (148 - 118) * t)
        b = int(110 + (136 - 110) * t)
        # glyph
        d = min(dist_seg(px, py, *s) for s in SEGS)
        if d < LINE_HALF + LINE_FEATHER:
            a = 1.0 if d <= LINE_HALF else max(0.0, (LINE_HALF + LINE_FEATHER - d) / LINE_FEATHER)
            # clamp to interior of rounded square slightly
            r = int(r + (255 - r) * a)
            g = int(g + (255 - g) * a)
            b = int(b + (255 - b) * a)
        row.extend((r, g, b, alpha))
    rows.append(bytes(row))

def chunk(kind, data):
    return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data) & 0xFFFFFFFF)

raw = b"".join(b"\x00" + row for row in rows)
png = b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", SIZE, SIZE, 8, 6, 0, 0, 0)) + chunk(b"IDAT", zlib.compress(raw, 9)) + chunk(b"IEND", b"")
with open(OUT, "wb") as f:
    f.write(png)
print("wrote", OUT, len(png), "bytes")
