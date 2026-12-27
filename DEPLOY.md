# Panduan Deploy 24/7 ke Cloud (Laptop Boleh Mati Total)

Proyek ini sudah dilengkapi `Dockerfile`, `railway.json`, `docker-compose.yml`, dan endpoint `/health` sehingga siap dijalankan 24 jam nonstop di **Railway**, **Koyeb**, atau **VPS Linux**.

> **PENTING sebelum menyalakan bot di cloud:**
> Pastikan bot di laptop sudah dimatikan terlebih dahulu (agar tidak terjadi login ganda pada nomor bot `087894591183`).

---

## Opsi A — Deploy ke Railway (Paling Mudah & Direkomendasikan)

1. **Upload folder proyek ini ke GitHub (Private Repo)**
   - File `.env` dan `auth_info/` sudah masuk `.gitignore`, sehingga token & sesi WhatsApp **aman tidak ikut ter-upload**.
2. **Buka [railway.com](https://railway.com) → New Project → Deploy from GitHub Repo**
   - Pilih repo `wa-keuangan-sheets` Anda. Railway otomatis membaca `Dockerfile` dan `railway.json`.
3. **Tambahkan Persistent Volume (WAJIB agar sesi WA tidak hilang saat restart)**
   - Klik service bot Anda → tab **Volumes** → **Add Volume**
   - **Mount Path:** `/data`
4. **Isi Environment Variables (tab Variables — salin nilainya dari file `.env` lokal Anda):**
   ```env
   APPS_SCRIPT_URL=<salin APPS_SCRIPT_URL dari file .env lokal Anda>
   APPS_SCRIPT_TOKEN=<salin APPS_SCRIPT_TOKEN dari file .env lokal Anda>
   PAIRING_PHONE_NUMBER=6287894591183
   ALLOWED_NUMBERS=6281200000001
   ALLOW_SELF_CHAT=true
   AUTH_DIR=/data/auth_info
   TIMEZONE=Asia/Jakarta
   ```
5. **Tautkan Nomor Bot (`087894591183`) Sekali Saja**
   - Buka tab **Deploy Logs** di Railway.
   - Salin **Pairing Code 8 digit** yang muncul di log (`🔑 PAIRING CODE WHATSAPP (6287894591183): XXXX-XXXX`).
   - Masukkan di WhatsApp HP nomor bot (`087894591183`) → **Perangkat Tertaut → Tautkan Perangkat → Tautkan dengan nomor telepon**.
   - Setelah muncul `✅ WhatsApp terhubung!`, sesi tersimpan permanen di `/data/auth_info`. **Laptop Anda sekarang boleh dimatikan total!**

---

## Opsi B — Deploy ke VPS Linux (Oracle Free Tier / DigitalOcean / Biznet Gio / dll.)

1. Upload/clone proyek ini ke VPS (termasuk folder `auth_info` jika tidak ingin pairing ulang, atau kosongkan untuk pairing baru) dan buat file `.env`.
2. Jalankan 1 perintah:
   ```bash
   docker compose up -d --build
   ```
3. Cek log untuk melihat Pairing Code atau status terhubung:
   ```bash
   docker compose logs -f
   ```
Bot akan otomatis menyala terus (`restart: unless-stopped`) 24 jam penuh walau VPS di-reboot.
