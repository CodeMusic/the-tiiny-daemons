#!/usr/bin/env python3
"""Draws the app's icon and its opening picture: a speech bubble, awake. Original, and made of nothing but this file.

    python3 tools/draw_icon.py

Writes app/assets/icon.png (1024 square, opaque, as the App Store asks) and app/assets/splash.png (the bubble alone).
Python's own library only.
"""
import os
import struct
import zlib

ASSETS = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "app", "assets")

# One letter a square: B the bubble, S its shaded edge, E an eye, G the glint in it, . nothing.
BUBBLE = """
...BBBBBBBBBBBB...
..BBBBBBBBBBBBBB..
.BBBBBBBBBBBBBBBB.
BBBBBBBBBBBBBBBBBB
BBBBBBBBBBBBBBBBBB
BBBBEEEBBBBEEEBBBB
BBBBEGEBBBBEGEBBBB
BBBBEEEBBBBEEEBBBB
BBBBEEEBBBBEEEBBBB
BBBBEEEBBBBEEEBBBB
BBBBBBBBBBBBBBBBBB
SBBBBBBBBBBBBBBBBS
.SBBBBBBBBBBBBBBS.
..SSSBBBBSSSSSSS..
.....BBBB.........
.....BBS..........
.....BS...........
.....S............
""".split()

BEHIND = (0x3B, 0x2A, 0x8C), (0x1B, 0x14, 0x4A)  # indigo, top to bottom
INKS = {
    "B": (0xFF, 0xF4, 0xDC), "S": (0xE2, 0xC7, 0x9A), "E": (0x1B, 0x14, 0x4A), "G": (0x7F, 0xE7, 0xD0),
}


def png(rows, alpha):
    """The bytes of a PNG: each row a list of (r, g, b) or (r, g, b, a)."""
    def chunk(kind, data):
        return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data))
    head = struct.pack(">IIBBBBB", len(rows[0]), len(rows), 8, 6 if alpha else 2, 0, 0, 0)
    body = b"".join(b"\0" + bytes(part for dot in row for part in dot) for row in rows)
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", head) + chunk(b"IDAT", zlib.compress(body, 9)) + chunk(b"IEND", b"")


def ink(x, y, square, left, top):
    """The bubble's colour at a dot, or None."""
    across, down = (x - left) // square, (y - top) // square
    if 0 <= down < len(BUBBLE) and 0 <= across < len(BUBBLE[0]):
        return INKS.get(BUBBLE[down][across])
    return None


def icon(size=1024, square=40):
    left, top = (size - len(BUBBLE[0]) * square) // 2, (size - 16 * square) // 2
    rows = []
    for y in range(size):
        part = y * 12 // size / 11  # the dark falls in steps, as everything else here is square
        behind = tuple(round(a + (b - a) * part) for a, b in zip(*BEHIND))
        rows.append([ink(x, y, square, left, top) or behind for x in range(size)])
    return png(rows, alpha=False)


def splash(square=32):
    wide = len(BUBBLE[0]) * square
    none = (0, 0, 0, 0)
    return png([[(*dot, 255) if (dot := ink(x, y, square, 0, 0)) else none for x in range(wide)]
                for y in range(len(BUBBLE) * square)], alpha=True)


if __name__ == "__main__":
    os.makedirs(ASSETS, exist_ok=True)
    for name, data in (("icon.png", icon()), ("splash.png", splash())):
        with open(os.path.join(ASSETS, name), "wb") as out:
            out.write(data)
        print("app/assets/" + name)
