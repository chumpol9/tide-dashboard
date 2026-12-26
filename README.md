# Tide

Dashboard ส่วนตัวจากข้อมูล Garmin Connect: Body Battery, การนอน, HRV, ชีพจร, ก้าวเดิน และการออกกำลังกาย

```
Garmin Connect ──▶ ./tide sync (เครื่องคุณ) ──เข้ารหัส──▶ GitHub Pages ──รหัสผ่าน──▶ เบราว์เซอร์
```

## เริ่มใช้งาน

ต้องมี macOS และ `python3` (ส่วนที่เหลือสคริปต์เตรียมให้ในโฟลเดอร์นี้)

```bash
./tide setup        # ครั้งแรก: ทำทุกขั้นด้านล่างให้ต่อกัน
./tide login        # ล็อกอิน Garmin รองรับ MFA
./tide passphrase   # ตั้งรหัสผ่านเปิด dashboard เก็บใน Keychain
./tide sync         # ดึง 90 วันล่าสุดและเข้ารหัส
./tide sync --push  # ดึงแล้วส่งขึ้น GitHub
```

## ปุ่มอัปเดตบนเว็บ

```bash
./tide helper install     # เริ่มเองเมื่อล็อกอิน Mac
./tide helper uninstall   # ถอนออก
```

ปุ่มจะสั่งโปรแกรมที่ฟังอยู่บน `127.0.0.1:4174` ของ Mac ให้ sync โปรแกรมรับเฉพาะคำขอจาก `ORIGIN` ใน `helper.py` บนเครื่องอื่นปุ่มจะโหลดข้อมูลล่าสุดบนเว็บแทน ถ้าย้ายโฟลเดอร์โปรเจกต์ ให้รัน install ใหม่

ดูในเครื่อง: `python3 -m http.server 4173 --bind 127.0.0.1 --directory docs` แล้วเปิด http://localhost:4173 (`?demo` คือข้อมูลสมมติ)

เปิดเว็บ: Settings → Pages → Deploy from a branch → `main` และ `/docs`

## ความเป็นส่วนตัว

- รหัสผ่าน Garmin ไม่ถูกบันทึก ส่วน token อยู่ที่ `~/.garminconnect` ในเครื่องเท่านั้น
- ไฟล์บนเว็บเข้ารหัสด้วย AES-256-GCM และคีย์จาก PBKDF2-SHA256 600,000 รอบ
- ใครก็ดาวน์โหลดไฟล์เข้ารหัสไปลองเดารหัสได้ และ git เก็บไฟล์เวอร์ชันเก่าไว้ ควรใช้รหัสผ่านยาวแบบสุ่ม การเปลี่ยนรหัสภายหลังไม่คุ้มครองไฟล์เก่า
- ไม่ดึงพิกัด GPS และไม่เก็บชื่อกิจกรรม
- ข้อมูลที่ยังไม่เข้ารหัสอยู่ใน `.cache/` ซึ่ง git ไม่ติดตาม

## ข้อจำกัด

ใช้ไลบรารี [python-garminconnect](https://github.com/cyberjunky/python-garminconnect) ซึ่งไม่ใช่ API ทางการของ Garmin จึงอาจหยุดทำงานเมื่อ Garmin เปลี่ยนระบบ

ฟอนต์ Anuphan ใช้สัญญาอนุญาต SIL OFL 1.1
