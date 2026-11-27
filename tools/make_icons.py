"""Draw every extension icon: a Wi-Fi mark with a plus on a rounded tile."""
import math
import pathlib
import struct
import zlib

ICONS = pathlib.Path(__file__).resolve().parent.parent / 'icons'
INDIGO = ((99, 102, 241), (67, 56, 202))
GREY = ((156, 163, 175), (75, 85, 99))
AMBER = ((251, 191, 36), (217, 119, 6))
RED = ((248, 113, 113), (220, 38, 38))
BLUE = ((96, 165, 250), (37, 99, 235))

# file name: (size, top and bottom colour, crossed out)
FILES = {
    'icon-16.png': (16, INDIGO, False),
    'icon-32.png': (32, INDIGO, False),
    'icon-48.png': (48, INDIGO, False),
    'icon-128.png': (128, INDIGO, False),
    'logo.png': (256, INDIGO, False),
    'icon_active2.png': (128, INDIGO, False),
    'icon-offline-48.png': (48, GREY, True),
    'icon-warning-48.png': (48, AMBER, False),
    'icon_logged_out.png': (128, RED, False),
    'icon_no_creds.png': (128, BLUE, False),
}


def segment(x, y, ax, ay, bx, by):
    t = max(0.0, min(1.0, ((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / ((bx - ax) ** 2 + (by - ay) ** 2)))
    return math.hypot(x - ax - t * (bx - ax), y - ay - t * (by - ay))


def tile(x, y, radius=0.23):
    qx, qy = abs(x - 0.5) - (0.5 - radius), abs(y - 0.5) - (0.5 - radius)
    return math.hypot(max(qx, 0), max(qy, 0)) + min(max(qx, qy), 0) - radius


def mark(x, y):
    """Signed distance to the white symbol; negative means inside."""
    cx, cy, half, spread = 0.46, 0.76, 0.052, math.radians(45)
    d = math.hypot(x - cx, y - cy) - 0.075
    for r in (0.23, 0.43):
        if abs(math.atan2(x - cx, cy - y)) <= spread:
            arc = abs(math.hypot(x - cx, y - cy) - r)
        else:
            side = math.copysign(1, x - cx)
            arc = math.hypot(x - cx - side * r * math.sin(spread), y - cy + r * math.cos(spread))
        d = min(d, arc - half)
    plus = min(segment(x, y, 0.70, 0.21, 0.88, 0.21), segment(x, y, 0.79, 0.12, 0.79, 0.30))
    return min(d, plus - 0.036)


def draw(size, colours, crossed):
    top, bottom = colours
    rows = []
    for j in range(size):
        row = bytearray([0])
        for i in range(size):
            x, y = (i + 0.5) / size, (j + 0.5) / size
            inside = max(0.0, min(1.0, 0.5 - tile(x, y) * size))
            d = mark(x, y)
            if crossed:
                slash = segment(x, y, 0.18, 0.18, 0.82, 0.82)
                d = min(max(d, 0.11 - slash), slash - 0.045)
            white = max(0.0, min(1.0, 0.5 - d * size))
            base = [a + (b - a) * y for a, b in zip(top, bottom)]
            row += bytes(round(c + (255 - c) * white) for c in base)
            row.append(round(255 * inside))
        rows.append(bytes(row))
    return b''.join(rows)


def png(size, data):
    def chunk(kind, body):
        return struct.pack('>I', len(body)) + kind + body + struct.pack('>I', zlib.crc32(kind + body))
    header = struct.pack('>IIBBBBB', size, size, 8, 6, 0, 0, 0)
    return b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', header) + chunk(b'IDAT', zlib.compress(data, 9)) + chunk(b'IEND', b'')


for name, (size, colours, crossed) in FILES.items():
    (ICONS / name).write_bytes(png(size, draw(size, colours, crossed)))
    print(name, size)
