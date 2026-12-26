# /// script
# requires-python = ">=3.12"
# dependencies = ["garminconnect==0.3.23", "cryptography>=44", "keyring>=25"]
# ///
"""ดึงข้อมูลจาก Garmin Connect เข้ารหัส แล้วเขียนลง docs/data/garmin.enc.json

  ./tide login        ล็อกอิน Garmin (ครั้งแรก หรือเมื่อ token หมดอายุ)
  ./tide passphrase   ตั้งรหัสผ่านสำหรับเปิด dashboard
  ./tide sync         ดึงข้อมูลและเข้ารหัส
  ./tide sync --push  ทำเหมือน sync แล้ว commit และ push เฉพาะไฟล์ข้อมูล
"""
import argparse
import base64
import getpass
import json
import os
import subprocess
import sys
import time
from datetime import date, datetime, timedelta
from pathlib import Path

import keyring
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.kdf.pbkdf2 import PBKDF2HMAC

ROOT = Path(__file__).resolve().parent
CACHE = ROOT / ".cache" / "days.json"
OUT = ROOT / "docs" / "data" / "garmin.enc.json"
TOKENS = "~/.garminconnect"
SERVICE = "tide-dashboard"
ITERATIONS = 600_000
MIN_PASSPHRASE = 14
DAYS = 90
REFRESH_DAYS = 3  # วันล่าสุดที่ดึงซ้ำทุกครั้ง เพราะนาฬิกาอาจ sync ย้อนหลัง


# ---------- เข้ารหัส ----------
def encrypt(data: dict, passphrase: str, previous: dict | None = None) -> dict:
    """AES-256-GCM, คีย์จาก PBKDF2-SHA256; ฝั่งเว็บถอดด้วย WebCrypto

    ใช้ salt เดิมถ้ามี เพื่อให้เบราว์เซอร์ที่จำคีย์ไว้ยังเปิดได้ ส่วน iv สุ่มใหม่ทุกครั้ง
    """
    salt = base64.b64decode(previous["salt"]) if previous else os.urandom(16)
    iv = os.urandom(12)
    key = PBKDF2HMAC(hashes.SHA256(), 32, salt, ITERATIONS).derive(passphrase.encode())
    plain = json.dumps(data, ensure_ascii=False, separators=(",", ":")).encode()
    b64 = lambda b: base64.b64encode(b).decode()
    return {"v": 1, "iterations": ITERATIONS, "salt": b64(salt), "iv": b64(iv),
            "ciphertext": b64(AESGCM(key).encrypt(iv, plain, None))}


# ---------- แปลงข้อมูล Garmin ----------
def minute_of_day(ms: float, day: str) -> int:
    midnight = datetime.fromisoformat(day)
    return round((datetime.fromtimestamp(ms / 1000) - midnight).total_seconds() / 60)


def parse_day(day: str, stats: dict, sleep: dict) -> dict:
    stats, sleep = stats or {}, sleep or {}
    dto = sleep.get("dailySleepDTO") or {}
    out = {
        "date": day,
        "steps": stats.get("totalSteps"),
        "stepGoal": stats.get("dailyStepGoal"),
        "rhr": stats.get("restingHeartRate") or sleep.get("restingHeartRate"),
        "hrv": sleep.get("avgOvernightHrv"),
        "bbHigh": stats.get("bodyBatteryHighestValue"),
        "bbLow": stats.get("bodyBatteryLowestValue"),
        "sleep": None,
    }
    stress = stats.get("averageStressLevel")
    out["stress"] = stress if stress is not None and stress >= 0 else None
    start, end = dto.get("sleepStartTimestampGMT"), dto.get("sleepEndTimestampGMT")
    if start and end and dto.get("sleepTimeSeconds"):
        mins = lambda k: round((dto.get(k) or 0) / 60)
        out["sleep"] = {
            # นาทีเทียบกับเที่ยงคืนของวันที่ตื่น (ค่าติดลบคือเข้านอนก่อนเที่ยงคืน)
            "start": minute_of_day(start, day), "end": minute_of_day(end, day),
            "total": mins("sleepTimeSeconds"), "deep": mins("deepSleepSeconds"),
            "light": mins("lightSleepSeconds"), "rem": mins("remSleepSeconds"),
            "awake": mins("awakeSleepSeconds"),
            "score": ((dto.get("sleepScores") or {}).get("overall") or {}).get("value"),
        }
    return out


def parse_activity(a: dict) -> dict:
    """ไม่เก็บพิกัด GPS ชื่อสถานที่ หรือ id ของกิจกรรม"""
    start = a["startTimeLocal"]
    num = lambda k: a.get(k) or 0
    return {
        "date": start[:10], "start": int(start[11:13]) * 60 + int(start[14:16]),
        "type": (a.get("activityType") or {}).get("typeKey") or "other",
        "minutes": round(num("duration") / 60), "km": round(num("distance") / 1000, 2),
        "hr": round(num("averageHR")) or None, "kcal": round(num("calories")) or None,
        "load": round(num("activityTrainingLoad")) or None,
        "vo2max": a.get("vO2MaxValue"),
    }


def parse_intraday(day: str, stress: dict, heart: dict) -> dict:
    stress, heart = stress or {}, heart or {}
    index = 2  # ปกติแต่ละแถวคือ [timestamp, status, level, version]
    descriptors = (stress.get("bodyBatteryValueDescriptorsDTOList")
                   or stress.get("bodyBatteryValueDescriptorDTOList") or [])
    for d in descriptors:
        if d.get("bodyBatteryValueDescriptorKey") == "bodyBatteryLevel":
            index = d["bodyBatteryValueDescriptorIndex"]
    battery = [[minute_of_day(r[0], day), r[index]]
               for r in stress.get("bodyBatteryValuesArray") or []
               if len(r) > index and r[index] is not None]
    hr = [[minute_of_day(r[0], day), r[1]]
          for r in heart.get("heartRateValues") or [] if r[1]]
    return {"date": day, "battery": battery[::2] if len(battery) > 300 else battery,
            "hr": hr[::3] if len(hr) > 300 else hr}


# ---------- คำสั่ง ----------
def garmin(interactive: bool = False):
    from garminconnect import (Garmin, GarminConnectAuthenticationError,
                               GarminConnectTooManyRequestsError)
    if interactive:
        email = input("อีเมล Garmin: ").strip()
        api = Garmin(email, getpass.getpass("รหัสผ่าน Garmin (ไม่แสดงบนจอ): "),
                     prompt_mfa=lambda: input("รหัส MFA: ").strip())
        try:
            api.login()
        except GarminConnectAuthenticationError:
            sys.exit("Garmin ไม่รับอีเมล รหัสผ่าน หรือรหัส MFA นี้")
        except GarminConnectTooManyRequestsError:
            sys.exit("Garmin จำกัดการล็อกอินชั่วคราว รอสักชั่วโมงแล้วลองใหม่")
        api.client.dump(TOKENS)
        return api
    api = Garmin()
    try:
        api.login(TOKENS)
    except GarminConnectAuthenticationError:
        sys.exit("ยังไม่ได้ล็อกอิน หรือ token หมดอายุ: รัน ./tide login")
    return api


def cmd_login(_):
    garmin(interactive=True)
    print(f"ล็อกอินสำเร็จ เก็บ token ไว้ที่ {TOKENS} ในเครื่องนี้เท่านั้น")


def cmd_passphrase(_):
    first = getpass.getpass(f"รหัสผ่านเปิด dashboard (อย่างน้อย {MIN_PASSPHRASE} ตัว): ")
    if len(first) < MIN_PASSPHRASE:
        sys.exit("สั้นเกินไป ไฟล์ที่เข้ารหัสอยู่บนเว็บสาธารณะ คนอื่นลองเดารหัสได้ไม่จำกัดครั้ง")
    if first != getpass.getpass("พิมพ์อีกครั้ง: "):
        sys.exit("รหัสสองครั้งไม่ตรงกัน")
    keyring.set_password(SERVICE, "passphrase", first)
    print("บันทึกใน Keychain แล้ว")


def collect(api) -> dict:
    from garminconnect import GarminConnectTooManyRequestsError
    cache = json.loads(CACHE.read_text()) if CACHE.exists() else {}
    CACHE.parent.mkdir(mode=0o700, exist_ok=True)
    today = date.today()
    wanted = [(today - timedelta(days=i)).isoformat() for i in range(DAYS)]
    todo = [d for i, d in enumerate(wanted) if i < REFRESH_DAYS or d not in cache]
    try:
        for n, day in enumerate(todo, 1):
            print(f"\rดึงข้อมูลรายวัน {n}/{len(todo)}", end="", flush=True)
            cache[day] = parse_day(day, api.get_stats(day), api.get_sleep_data(day))
            fd = os.open(CACHE, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
            with os.fdopen(fd, "w") as f:
                json.dump(cache, f)
            time.sleep(0.4)
        print()
        activities = api.get_activities_by_date(wanted[-1], wanted[0])
        intraday = parse_intraday(wanted[0], api.get_stress_data(wanted[0]),
                                  api.get_heart_rates(wanted[0]))
    except GarminConnectTooManyRequestsError:
        sys.exit("\nGarmin จำกัดจำนวนคำขอ เก็บส่วนที่ดึงได้ไว้แล้ว รอสักชั่วโมงแล้วรัน sync ใหม่")
    return {"syncedAt": datetime.now().astimezone().isoformat(timespec="minutes"),
            "days": [cache[d] for d in sorted(wanted)], "today": intraday,
            "activities": sorted(map(parse_activity, activities),
                                 key=lambda a: (a["date"], a["start"]))}


def cmd_sync(args):
    passphrase = keyring.get_password(SERVICE, "passphrase")
    if not passphrase:
        sys.exit("ยังไม่ได้ตั้งรหัสผ่าน: รัน ./tide passphrase")
    data = collect(garmin())
    previous = json.loads(OUT.read_text()) if OUT.exists() else None
    OUT.write_text(json.dumps(encrypt(data, passphrase, previous)))
    print(f"เข้ารหัสแล้ว: {OUT.relative_to(ROOT)} ({len(data['activities'])} กิจกรรม)")
    if args.push:
        path = str(OUT.relative_to(ROOT))
        git = lambda *a: subprocess.run(["git", *a], cwd=ROOT, check=True)
        git("add", "--", path)
        git("commit", "-m", "Update encrypted data", "--", path)
        git("push")


def main():
    p = argparse.ArgumentParser(prog="./tide", description=__doc__,
                                formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = p.add_subparsers(required=True)
    sub.add_parser("login").set_defaults(run=cmd_login)
    sub.add_parser("passphrase").set_defaults(run=cmd_passphrase)
    s = sub.add_parser("sync")
    s.add_argument("--push", action="store_true")
    s.set_defaults(run=cmd_sync)
    args = p.parse_args()
    args.run(args)


if __name__ == "__main__":
    main()
