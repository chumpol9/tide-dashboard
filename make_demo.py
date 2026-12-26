"""สร้างข้อมูลสมมติสำหรับโหมดตัวอย่าง: python3 make_demo.py"""
import json, math, random
from datetime import date, timedelta
from pathlib import Path

R = random.Random(7)
END = date(2026, 12, 25)
days, acts = [], []
KINDS = {1: ("running", 42, 6.1), 3: ("strength_training", 48, 0), 5: ("running", 78, 5.9), 6: ("cycling", 95, 2.4)}
for i in range(90):
    d = END - timedelta(days=89 - i)
    wd, trend = d.weekday(), i / 89
    late = 45 if wd in (5, 6) else 0
    start = round(-50 + late + R.gauss(0, 24))
    total = round(415 + late * .6 + R.gauss(0, 32))
    awake = R.randint(8, 34)
    deep, rem = round(total * R.uniform(.14, .22)), round(total * R.uniform(.18, .26))
    fit = 4 * trend + (R.gauss(0, 1.3))
    worn = i not in (31, 32)
    days.append(dict(date=d.isoformat(), steps=round(8200 + (2600 if wd in KINDS else 0) + R.gauss(0, 1900)) if worn else None,
        stepGoal=9000, rhr=round(55 - fit) if worn else None, hrv=round(52 + 2.2 * fit + R.gauss(0, 4)) if worn else None,
        bbHigh=R.randint(72, 98) if worn else None, bbLow=R.randint(12, 32) if worn else None, stress=R.randint(24, 41) if worn else None,
        sleep=dict(start=start, end=start + total + awake, total=total, deep=deep, rem=rem, light=total - deep - rem,
                   awake=awake, score=min(96, round(60 + total / 20 + R.gauss(0, 5)))) if worn else None))
    if worn and (wd in KINDS and R.random() < .86 or d == END):
        kind, m, pace = KINDS.get(wd, KINDS[1])
        m = round(m * R.uniform(.85, 1.15))
        hr = {"running": 149, "cycling": 134}.get(kind, 112) + R.randint(-6, 6)
        acts.append(dict(date=d.isoformat(), start=1050 if wd < 5 else 390, type=kind, minutes=m, km=round(m / pace, 2) if pace else 0,
            hr=hr, kcal=round(m * hr / 15), load=round(m * hr / 75), vo2max=round(46 + 3 * trend) if kind == "running" else None))
s, a = days[-1]["sleep"], acts[-1]
battery, hr, level = [], [], 31.0
for t in range(0, 1290, 6):
    run = a["start"] <= t < a["start"] + a["minutes"]
    level += .165 * 6 if s["start"] <= t < s["end"] else (-.34 * 6 if run else -.047 * 6)
    level = max(5, min(97, level))
    battery.append([t, round(level)])
    base = 50 + 3 * math.sin(t / 50) if t < s["end"] else a["hr"] if run else 74 + 9 * math.sin(t / 70)
    hr.append([t, round(base + R.gauss(0, 3))])
out = dict(syncedAt="2026-12-25T21:30+07:00", days=days, today=dict(date=END.isoformat(), battery=battery, hr=hr), activities=acts)
Path(__file__).with_name("docs").joinpath("data/demo.json").write_text(json.dumps(out, separators=(",", ":")))
