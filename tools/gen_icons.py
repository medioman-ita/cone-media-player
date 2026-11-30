"""Genera le icone PNG dell'app (senza dipendenze esterne)."""
import struct, zlib, sys, os

def png(size, path):
    r = size // 5
    rows = []
    for y in range(size):
        row = bytearray([0])
        for x in range(size):
            # quadrato arrotondato arancione
            cx = min(max(x, r), size - 1 - r); cy = min(max(y, r), size - 1 - r)
            inside = (x - cx) ** 2 + (y - cy) ** 2 <= r * r
            px = (0, 0, 0, 0)
            if inside:
                px = (255, 136, 0, 255)
                # triangolo bianco "play"
                ax, ay1, ay2, bx = size * .38, size * .28, size * .72, size * .74
                if ax <= x <= bx:
                    half = (ay2 - ay1) / 2 * (1 - (x - ax) / (bx - ax))
                    if abs(y - size / 2) <= half:
                        px = (255, 255, 255, 255)
            row += bytes(px)
        rows.append(bytes(row))
    raw = zlib.compress(b''.join(rows), 9)
    def chunk(t, d): return struct.pack('>I', len(d)) + t + d + struct.pack('>I', zlib.crc32(t + d) & 0xffffffff)
    data = b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', size, size, 8, 6, 0, 0, 0)) + chunk(b'IDAT', raw) + chunk(b'IEND', b'')
    open(path, 'wb').write(data)

out = sys.argv[1] if len(sys.argv) > 1 else 'tvplayer'
png(80, os.path.join(out, 'icon.png'))
png(130, os.path.join(out, 'largeIcon.png'))
png(160, os.path.join(out, 'icon160.png'))
