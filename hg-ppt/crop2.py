# -*- coding: utf-8 -*-
"""裁出心理关怀、支援中心与更新日志的页面素材。"""
import pathlib

from PIL import Image

D = pathlib.Path(__file__).resolve().parent


def crop(src, box, dst, scale=1):
    im = Image.open(D / src).convert("RGB")
    part = im.crop(box)
    if scale != 1:
        part = part.resize((int(part.width * scale), int(part.height * scale)), Image.LANCZOS)
    part.save(D / dst)
    print(dst, part.size)


crop("shot-care.png", (0, 0, 962, 1000), "c-carepage.png", 0.5)
crop("shot-care.png", (0, 960, 962, 2110), "c-hotlines.png", 0.5)
crop("shot-support.png", (0, 0, 962, 1250), "c-support.png", 0.5)
crop("shot-updates.png", (0, 0, 962, 1600), "c-updates.png", 0.5)
