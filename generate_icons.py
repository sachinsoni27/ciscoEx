"""
Generate PNG icons for the Cisco NetAcad Chrome extension.
Uses only stdlib (no Pillow needed) — draws a network topology icon.
"""
import struct
import zlib
import math


def create_png(width, height, pixels):
    """Create a PNG file from RGBA pixel data."""
    def png_chunk(chunk_type, data):
        c = chunk_type + data
        return struct.pack('>I', len(data)) + c + struct.pack('>I', zlib.crc32(c) & 0xffffffff)

    # IHDR
    ihdr_data = struct.pack('>IIBBBBB', width, height, 8, 2, 0, 0, 0)  # 8-bit RGB
    ihdr = png_chunk(b'IHDR', struct.pack('>II', width, height) + bytes([8, 2, 0, 0, 0]))

    # Image data (RGB, no alpha for simplicity)
    raw = b''
    for y in range(height):
        raw += b'\x00'  # filter type none
        for x in range(width):
            r, g, b = pixels[y][x]
            raw += bytes([r, g, b])

    idat = png_chunk(b'IDAT', zlib.compress(raw, 9))
    iend = png_chunk(b'IEND', b'')

    return b'\x89PNG\r\n\x1a\n' + ihdr + idat + iend


def lerp(a, b, t):
    return a + (b - a) * t


def draw_icon(size):
    """Draw a network topology icon of given size."""
    pixels = [[(10, 25, 15)] * size for _ in range(size)]

    cx, cy = size / 2, size / 2

    # Background gradient
    for y in range(size):
        for x in range(size):
            t = (x + y) / (size * 2)
            r = int(lerp(0, 0, t))
            g = int(lerp(30, 60, t))
            b = int(lerp(15, 35, t))
            pixels[y][x] = (r, g, b)

    def draw_circle(cx, cy, radius, color, aa=True):
        ix, iy = int(cx), int(cy)
        ir = int(radius) + 2
        for py in range(max(0, iy - ir), min(size, iy + ir + 1)):
            for px in range(max(0, ix - ir), min(size, ix + ir + 1)):
                dist = math.sqrt((px - cx) ** 2 + (py - cy) ** 2)
                if dist <= radius:
                    alpha = 1.0
                    if aa and dist > radius - 1.2:
                        alpha = radius - dist
                    r = int(pixels[py][px][0] * (1 - alpha) + color[0] * alpha)
                    g = int(pixels[py][px][1] * (1 - alpha) + color[1] * alpha)
                    b = int(pixels[py][px][2] * (1 - alpha) + color[2] * alpha)
                    pixels[py][px] = (r, g, b)

    def draw_line(x1, y1, x2, y2, color, width=1.5):
        """Draw an anti-aliased line."""
        steps = max(abs(int(x2 - x1)), abs(int(y2 - y1))) * 3
        if steps == 0:
            return
        for i in range(steps + 1):
            t = i / steps
            lx = x1 + (x2 - x1) * t
            ly = y1 + (y2 - y1) * t
            draw_circle(lx, ly, width, color, aa=True)

    # Draw connection lines first (behind nodes)
    outer_r = size * 0.33
    line_color = (0, 160, 90)
    line_w = max(1.0, size * 0.035)

    for angle_deg in [0, 90, 180, 270]:
        angle = math.radians(angle_deg)
        nx = cx + outer_r * math.cos(angle)
        ny = cy + outer_r * math.sin(angle)
        draw_line(cx, cy, nx, ny, line_color, line_w)

    # Outer nodes (cyan)
    outer_node_r = size * 0.07
    for angle_deg in [0, 90, 180, 270]:
        angle = math.radians(angle_deg)
        nx = cx + outer_r * math.cos(angle)
        ny = cy + outer_r * math.sin(angle)
        draw_circle(nx, ny, outer_node_r + 1, (0, 60, 80))   # shadow
        draw_circle(nx, ny, outer_node_r, (0, 188, 212))

    # Center node glow
    draw_circle(cx, cy, size * 0.14, (0, 80, 40))  # glow
    draw_circle(cx, cy, size * 0.11, (0, 230, 118))

    return pixels


def save_icon(path, size):
    pixels = draw_icon(size)
    png_data = create_png(size, size, pixels)
    with open(path, 'wb') as f:
        f.write(png_data)
    print(f"Created: {path} ({size}x{size})")


if __name__ == '__main__':
    import os
    icons_dir = r'd:\ciscoEx\icons'
    images_dir = r'd:\ciscoEx\images'
    os.makedirs(icons_dir, exist_ok=True)
    os.makedirs(images_dir, exist_ok=True)
    save_icon(os.path.join(icons_dir, 'icon16.png'), 16)
    save_icon(os.path.join(icons_dir, 'icon48.png'), 48)
    save_icon(os.path.join(icons_dir, 'icon128.png'), 128)
    save_icon(os.path.join(images_dir, 'icon-48.png'), 48)
    print("All icons created!")
