# Panduan Setup iPhone iOS 27 Zero-Tap (5 Menit, Sekali Saja)

Dengan setup 1 Shortcut + 1 Personal Automation ini, Anda cukup chat WA bot seperti `"bangunin saya jam 05:30"` atau `"cek baterai iPhone"` dan iPhone langsung menjalankannya **tanpa disentuh meski layar terkunci**.

---

## Prasyarat di iPhone
1. Aplikasi **Apple Mail** bawaan login ke akun **`@icloud.com`** Anda.
2. Buka **Settings → Apps → Mail → Mail Accounts → Fetch New Data**:
   - **Push:** ON
   - **iCloud:** pilih **Push**
3. Pastikan di Railway sudah terisi:
   - `IOS_BRIDGE_TOKEN` (token rahasia server Anda)
   - `IOS_ICLOUD_EMAIL` (alamat `@icloud.com` Anda)
   - `PUBLIC_BASE_URL` (domain HTTPS Railway Anda, mis. `https://xxx.up.railway.app`)
   - Google OAuth2 aktif (agar bot bisa mengirim email pemicu `[IOS-CMD]` ke `@icloud.com`).

---

## Langkah 1 — Buat 1 Shortcut: `SuperBot Dispatcher`
Buka aplikasi **Shortcuts (Pintasan)** di iPhone → tekan **`+`** → beri nama **`SuperBot Dispatcher`**, lalu susun aksi berikut:

1. **URL:** `https://<DOMAIN-RAILWAY-ANDA>/api/ios/pending?token=<IOS_BRIDGE_TOKEN>`
2. **Get Contents of URL** (Method: `GET`)
3. **Get Dictionary Value:** key `action` from `Contents of URL` → simpan ke variabel `Action`
4. Tambahkan blok **If** berurutan:
   - **If `Action` is `set_alarm`:**
     - *Get Dictionary Value* `time` → *Create an Alarm* (Time: `time`)
   - **If `Action` is `disable_alarm`:**
     - *Find All Alarms* (where `Is Enabled` is `Yes`) → *Repeat with Each* → *Toggle Alarm* (`Turn` `Repeat Item` `Off`)
   - **If `Action` is `set_timer`:**
     - *Get Dictionary Value* `minutes` → *Start Timer* (`minutes` minutes)
   - **If `Action` is `set_focus`:**
     - *Set Focus* (Turn On/Off sesuai `mode` — mis. Sleep / Kuliah / Do Not Disturb)
   - **If `Action` is `find_phone`:**
     - *Set Volume* ke `100%`
     - *Set Flashlight* → `Turn On`
     - *Vibrate Device*
     - *Speak Text* (*Get Dictionary Value* `message`)
   - **If `Action` is `get_status`:**
     - *Get Battery Status* (Battery Level & Is Charging)
     - *Get Network Details* (Wi-Fi Name)
     - *Get Current Location*
     - **Get Contents of URL** → `POST https://<DOMAIN-RAILWAY-ANDA>/api/ios/report?token=<IOS_BRIDGE_TOKEN>` dengan JSON body: `action: "get_status"`, `battery`, `charging`, `wifi`, `location`.
   - **If `Action` is `add_reminder`:**
     - *Add New Reminder* (Title: *Get Dictionary Value* `label`)

---

## Langkah 2 — Buat 1 Personal Automation (`Run Immediately`)
Di aplikasi **Shortcuts** → tab **Automation (Otomasi)** → **`+`** → **Email**:
- **Sender:** alamat Gmail Anda (pengirim bot)
- **Subject Contains:** `[IOS-CMD]`
- Pilih **Run Immediately (Jalankan Langsung)** *(matikan "Notify When Run" bila ingin senyap)*
- Aksi yang dijalankan: **Run Shortcut → `SuperBot Dispatcher`**

Selesai! Sekarang setiap kali Anda chat WA bot:
- `/alarm 05:30 kuliah` atau VN *"bangunin aku besok jam 5.30"*
- `/timer 25 pomodoro`
- `/focus tidur`
- `/carihp`
- `/cekhp`

iPhone Anda akan langsung mengeksekusinya secara otomatis dalam beberapa detik!

---

## Bonus: Dari iPhone → ke Super-Bot (Siri / Back Tap / Share Sheet)
Buat Shortcut bernama **`Kirim ke SuperBot`** yang mengirim `POST` ke:
`https://<DOMAIN-RAILWAY-ANDA>/api/ios/webhook?token=<IOS_BRIDGE_TOKEN>`
dengan JSON body `{ "text": "<Shortcut Input atau Dictate Text>", "source": "iphone_siri" }`, lalu tampilkan / bacakan `reply` dari responsnya!
