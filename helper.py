"""ตัวรับคำสั่งจากปุ่ม "อัปเดต" บนหน้าเว็บ (ใช้แค่ไลบรารีมาตรฐานของ Python)

  ./tide helper install     ให้เริ่มเองเมื่อล็อกอิน Mac
  ./tide helper uninstall   ถอนการติดตั้ง

ฟังเฉพาะ 127.0.0.1 รับเฉพาะคำขอจากหน้าเว็บใน ORIGIN และสั่งได้อย่างเดียวคือ sync
ส่งกลับเฉพาะไฟล์ที่เข้ารหัสแล้ว
"""
import json
import os
import plistlib
import subprocess
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ORIGIN = "https://chumpol9.github.io"
PORT = 4174
ROOT = Path(__file__).resolve().parent
DATA = ROOT / "docs" / "data" / "garmin.enc.json"
COMMAND = [str(ROOT / "tide"), "sync", "--push"]
LABEL = "com.tide-dashboard.helper"
PLIST = Path.home() / "Library" / "LaunchAgents" / (LABEL + ".plist")
COOLDOWN = 60  # วินาที กันการกดรัวจน Garmin จำกัดคำขอ

lock = threading.Lock()
last_success = 0.0


def sync():
    """คืน (สถานะ HTTP, ข้อมูล JSON)"""
    global last_success
    if not lock.acquire(blocking=False):
        return 409, {"error": "กำลังอัปเดตอยู่แล้ว รอสักครู่"}
    try:
        if time.monotonic() - last_success > COOLDOWN or not last_success:
            env = dict(os.environ, PYTHONIOENCODING="utf-8", GIT_TERMINAL_PROMPT="0")
            run = subprocess.run(COMMAND, cwd=str(ROOT), env=env, stdin=subprocess.DEVNULL,
                                 stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=600)
            if run.returncode:
                lines = run.stderr.decode("utf-8", "replace").strip().splitlines()
                print("\n".join(lines[-20:]), file=sys.stderr, flush=True)
                return 500, {"error": lines[-1][:300] if lines else "sync ไม่สำเร็จ"}
            last_success = time.monotonic()
        return 200, json.loads(DATA.read_text())
    except subprocess.TimeoutExpired:
        return 500, {"error": "ใช้เวลานานเกินไป ลองใหม่อีกครั้ง"}
    finally:
        lock.release()


class Handler(BaseHTTPRequestHandler):
    def allowed(self):
        # ตรวจ Host ด้วย กันเว็บอื่นชี้โดเมนของตัวเองมาที่เครื่องนี้
        return (self.headers.get("Origin") == ORIGIN
                and self.headers.get("Host") == "127.0.0.1:%d" % PORT
                and self.path == "/sync")

    def reply(self, status, body=None):
        data = b"" if body is None else json.dumps(body).encode()
        self.send_response(status)
        self.send_header("Access-Control-Allow-Origin", ORIGIN)
        self.send_header("Vary", "Origin")
        if self.command == "OPTIONS":
            self.send_header("Access-Control-Allow-Methods", "POST")
            self.send_header("Access-Control-Allow-Headers", "X-Tide")
            self.send_header("Access-Control-Allow-Private-Network", "true")
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_OPTIONS(self):
        self.reply(204) if self.allowed() else self.send_error(403)

    def do_POST(self):
        # X-Tide บังคับให้เบราว์เซอร์ถามสิทธิ์ (preflight) ก่อนเสมอ
        if self.allowed() and self.headers.get("X-Tide") == "1":
            self.reply(*sync())
        else:
            self.send_error(403)

    def log_message(self, *args):
        pass


def launchctl(*args):
    return subprocess.run(["launchctl", *args], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL).returncode


def uninstall():
    launchctl("bootout", "gui/%d/%s" % (os.getuid(), LABEL))
    if PLIST.exists():
        PLIST.unlink()


def install():
    uninstall()
    (ROOT / ".cache").mkdir(mode=0o700, exist_ok=True)
    PLIST.parent.mkdir(exist_ok=True)
    PLIST.write_bytes(plistlib.dumps({
        "Label": LABEL,
        "ProgramArguments": ["/usr/bin/python3", str(ROOT / "helper.py"), "serve"],
        "RunAtLoad": True,
        "KeepAlive": True,
        "StandardErrorPath": str(ROOT / ".cache" / "helper.log"),
    }))
    for _ in range(10):  # bootout อาจยังปิดตัวเก่าไม่เสร็จ
        if launchctl("bootstrap", "gui/%d" % os.getuid(), str(PLIST)) == 0:
            return print("ติดตั้งแล้ว ปุ่มอัปเดตบนเว็บพร้อมใช้")
        time.sleep(0.5)
    sys.exit("ติดตั้งไม่สำเร็จ")


if __name__ == "__main__":
    action = sys.argv[1] if len(sys.argv) == 2 else ""
    if action == "serve":
        ThreadingHTTPServer(("127.0.0.1", PORT), Handler).serve_forever()
    elif action == "install":
        install()
    elif action == "uninstall":
        uninstall()
        print("ถอนการติดตั้งแล้ว")
    else:
        sys.exit(__doc__)
