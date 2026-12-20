"""生成 Tauri 需要的图标：白底 + 蓝色三线表意象。"""
import os
from PIL import Image, ImageDraw

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "src-tauri", "icons")
os.makedirs(OUT, exist_ok=True)

BLUE = (11, 107, 203, 255)
INK = (28, 36, 48, 255)
PAPER = (255, 255, 255, 255)


def draw(size):
    scale = size / 32
    img = Image.new("RGBA", (size, size), PAPER)
    d = ImageDraw.Draw(img)
    # 圆角底
    radius = int(6 * scale)
    d.rounded_rectangle([0, 0, size - 1, size - 1], radius=radius, outline=(214, 223, 233, 255), width=max(1, int(scale)))
    # 三线表的上下粗线
    thick = max(2, int(2.2 * scale))
    d.rectangle([int(6 * scale), int(8 * scale), int(26 * scale), int(8 * scale) + thick], fill=INK)
    d.rectangle([int(6 * scale), int(24 * scale), int(26 * scale), int(24 * scale) + thick], fill=INK)
    # 中间细线
    d.rectangle([int(6 * scale), int(15 * scale), int(26 * scale), int(15 * scale) + max(1, int(scale))], fill=INK)
    # 数据柱（蓝色，代表系数列）
    bar_w = max(1, int(1.6 * scale))
    for i, h in enumerate((6, 9, 4)):
        x = int((10 + i * 5) * scale)
        d.rectangle([x, int((20 - h) * scale), x + bar_w, int(20 * scale)], fill=BLUE)
    return img


sizes = {
    "32x32.png": 32,
    "128x128.png": 128,
    "128x128@2x.png": 256,
    "icon.png": 512,
}
for name, size in sizes.items():
    draw(size).save(os.path.join(OUT, name))

# Windows .ico：多尺寸内嵌
base = draw(256)
base.save(os.path.join(OUT, "icon.ico"), sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)])

print("已生成:", ", ".join(sorted(os.listdir(OUT))))