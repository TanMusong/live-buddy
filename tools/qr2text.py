#!/usr/bin/env python3
"""把二维码 PNG 渲染为可扫码的文本图。

用法: python tools/qr2text.py <qr.png> [--quiet 4]
输出两个代码块（浅色/深色主题各一），保证深色模块在任何主题下都是「更暗」的一方，
维持二维码自然极性，便于手机扫描。
"""
import argparse
import sys

from PIL import Image


def find_dark_bbox(dark, w, h):
    xs, ys = [], []
    for x, y in dark:
        xs.append(x)
        ys.append(y)
    if not xs:
        return None
    return min(xs), min(ys), max(xs), max(ys)


def detect_module_size(dark, x0, y0, x1):
    """取包围盒顶行的首个连续深色段（定位符顶边为 7 个模块），推算模块边长。"""
    run = 0
    for x in range(x0, x1 + 1):
        if (x, y0) in dark:
            run += 1
        elif run:
            break
    if run >= 7:
        size = run / 7.0
        if 2.0 <= size <= 30:
            return size
    width = x1 - x0 + 1
    best = None
    for modules in range(21, 62, 4):
        size = width / modules
        err = abs(size - round(size))
        if best is None or err < best[0]:
            best = (err, size)
    return best[1]


def render(grid, black, white, quiet):
    modules_x = len(grid[0])
    blank = white * (modules_x + quiet * 2)
    lines = [blank]
    for row in grid:
        line = white * quiet + ''.join(black if cell else white for cell in row) + white * quiet
        lines.append(line)
    lines.append(blank)
    return '\n'.join(lines)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('png')
    parser.add_argument('--quiet', type=int, default=4)
    args = parser.parse_args()

    img = Image.open(args.png).convert('L')
    w, h = img.size
    px = img.load()
    dark = {(x, y) for y in range(h) for x in range(w) if px[x, y] < 128}

    bbox = find_dark_bbox(dark, w, h)
    if not bbox:
        print('未在图片中找到深色像素', file=sys.stderr)
        sys.exit(1)
    x0, y0, x1, y1 = bbox
    module = detect_module_size(dark, x0, y0, x1)
    modules_x = round((x1 - x0 + 1) / module)
    modules_y = round((y1 - y0 + 1) / module)

    grid = []
    for my in range(modules_y):
        row = []
        for mx in range(modules_x):
            sx = min(int(x0 + (mx + 0.5) * module), w - 1)
            sy = min(int(y0 + (my + 0.5) * module), h - 1)
            row.append((sx, sy) in dark)
        grid.append(row)

    print(f'# QR modules: {modules_x}x{modules_y}, module≈{module:.1f}px')
    print('## 浅色主题（深色方块=深色模块）')
    print(render(grid, '██', '  ', args.quiet))
    print('## 深色主题（空格=深色模块，方块=浅色模块）')
    print(render(grid, '  ', '██', args.quiet))


if __name__ == '__main__':
    main()
