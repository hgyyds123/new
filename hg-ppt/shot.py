# -*- coding: utf-8 -*-
"""截取网站页面截图，作为 PPT 的真实素材。"""
import pathlib
import subprocess
import sys

OUT = pathlib.Path(__file__).resolve().parent
OUT.mkdir(exist_ok=True)

CANDIDATES = [
    r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
    r"C:\Program Files\Microsoft\Edge\Application\msedge.exe",
    r"C:\Program Files\Google\Chrome\Application\chrome.exe",
    r"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe",
]
browser = next((p for p in CANDIDATES if pathlib.Path(p).exists()), None)
if not browser:
    print("NO_BROWSER")
    sys.exit(1)
print("BROWSER:", browser)

PAGES = [
    ("home", "https://hg1.dpdns.org/"),
    ("talkroom", "https://hg1.dpdns.org/talkroom/"),
    ("community", "https://hg1.dpdns.org/community/"),
    ("games", "https://hg1.dpdns.org/gs/"),
    ("developers", "https://developers.hg1.dpdns.org/"),
]
for name, url in PAGES:
    target = OUT / ("shot-%s.png" % name)
    user_data = OUT / ("edge-profile-" + name)
    cmd = [
        browser,
        "--headless",
        "--disable-gpu",
        "--no-first-run",
        "--hide-scrollbars",
        "--force-device-scale-factor=1",
        "--virtual-time-budget=10000",
        "--window-size=1440,1100",
        "--user-data-dir=" + str(user_data),
        "--screenshot=" + str(target),
        url,
    ]
    try:
        proc = subprocess.run(cmd, capture_output=True, timeout=90)
    except Exception as exc:  # noqa: BLE001
        print(name, "ERROR", exc)
        continue
    size = target.stat().st_size if target.exists() else 0
    print(name, size, "rc=", proc.returncode)
    if size == 0:
        print("STDERR:", proc.stderr.decode("utf-8", "replace")[-1500:])
        print("STDOUT:", proc.stdout.decode("utf-8", "replace")[-1500:])
        break
