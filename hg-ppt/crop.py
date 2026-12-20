# -*- coding: utf-8 -*-
"""从整页截图裁出 PPT 需要的局部素材，并取色。"""
import pathlib
import sys

from PIL import Image

D = pathlib.Path(__file__).resolve().parent


def crop(src, box, dst, scale=1):
    im = Image.open(D / src).convert("RGB")
    part = im.crop(box)
    if scale != 1:
        part = part.resize((int(part.width * scale), int(part.height * scale)), Image.LANCZOS)
    part.save(D / dst)
    print(dst, part.size)
    return part


crop("shot-home.png", (0, 0, 962, 700), "c-hero.png", 0.5)
crop("shot-home.png", (28, 890, 934, 1410), "c-talkroom.png", 0.5)
crop("shot-home.png", (28, 1440, 934, 1950), "c-community.png", 0.5)
crop("shot-home.png", (28, 1965, 934, 2520), "c-games.png", 0.5)
crop("shot-home.png", (28, 2535, 934, 3050), "c-care.png", 0.5)
crop("shot-home.png", (28, 3125, 934, 3640), "c-dev.png", 0.5)
crop("shot-home.png", (28, 3775, 934, 4270), "c-account.png", 0.5)
crop("shot-home.png", (28, 4770, 934, 5270), "c-apk.png", 0.5)
crop("shot-games.png", (40, 1060, 922, 1920), "c-gamelist.png", 0.5)
crop("shot-developers.png", (0, 0, 962, 1500), "c-devtop.png", 0.5)
crop("shot-home.png", (36, 32, 102, 98), "c-logo.png", 1)

home = Image.open(D / "shot-home.png").convert("RGB")
dev = Image.open(D / "shot-developers.png").convert("RGB")
samples = {
    "home_bg": home.getpixel((6, 700)),
    "home_card": home.getpixel((200, 1000)),
    "home_icon_tile": home.getpixel((480, 1000)),
    "home_btn": home.getpixel((440, 1310)),
    "home_text": home.getpixel((70, 470)),
    "dev_bg": dev.getpixel((6, 700)),
}
for k, v in samples.items():
    print(k, "#%02X%02X%02X" % v, v)
