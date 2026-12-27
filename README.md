# Super-Bot WhatsApp Multitasking & Remote Control 24/7 (`wa-superbot-remote`)

Asisten WhatsApp pribadi serba bisa berbasis **Node.js + Baileys + Gemini API (`@google/genai` Interactions API)** yang berjalan **24/7 di Cloud (Docker / Railway)** dengan remote control **iPhone (iOS Shortcuts Bridge)** dan **Laptop Windows**, terintegrasi ke **Google Ecosystem**, **LMS Akademik**, **Radar Peluang 17-Tab**, **Konverter File (LibreOffice + PDF)**, serta **Creative Studio Anti-Slop**.

---

## Ringkasan Fitur Lengkap (Fase 1 – Fase 5)

### 1. Otak AI Multimodal, Second Brain & Keamanan 3 Level
- **Multimodal Chat & Voice Note:** pahami teks, Voice Note multi-perintah, foto, PDF/dokumen, dan video via Gemini Interactions API.
- **4 Gaya Pakai:** Mode Bebas (`0`), Menu `0`–`8`, **Drop-and-Tanya** (kirim file polos untuk menu aksi kontekstual), dan **Swipe-Reply**.
- **Second Brain:** simpan & cari catatan pribadi, lokasi GPS, dan info penting (`/ingatan`).
- **Anti-Phishing:** analisis heuristik link berbahaya & file `.apk` (`/ceklink`).
- **Keamanan 3 Level:** Level 1 (otomatis), Level 2 (pratinjau + konfirmasi `YA` 60 detik untuk aksi sensitif), Level 3 (Hard-Blocked untuk m-banking, bypass CAPTCHA, spam massal, perintah destruktif).

### 2. Keuangan Fast-Path (0 Token AI) & Google Sheets
- Catat pemasukan/pengeluaran natural (`25rb kopi`, `5jt gaji`), cek saldo (`dana` / `rekap`), undo (`hapus terakhir`), scan foto struk/QRIS, *split bill*, dan **Budget Guard** otomatis (`/budget`).

### 3. Remote Control iPhone (iOS Bridge) & Laptop Windows
- **iPhone (iOS Zero-Tap Shortcuts Bridge):** `/alarm`, `/alarmoff`, `/timer`, `/focus`, `/carihp`, `/cekhp`, buka web/YouTube/Spotify, kontrol media, dan handoff editing (`/handoff capcut`).
- **Laptop Windows (`scripts/laptop-agent.js`):** buka Chrome/URL, putar YouTube/Spotify otomatis, kontrol media & volume persis (`0–100%`), kontrol jendela & auto-scroll TikTok/IG Reels, cek baterai/RAM, dan kunci layar jarak jauh.

### 4. Google Ecosystem Hub (OAuth2)
- **Gmail Inbox Zero:** cek inbox penting, deteksi promo, arsip promo (via `YA`), draf & kirim email.
- **Google Drive, Docs, & Calendar:** cari/upload/kirim file Drive ke WA, buat/baca Docs, lihat & jadwalkan event Calendar.

### 5. WhatsApp Grup, Buku Kontak & Mode Publik Aman (`@tag`)
- **Buku Kontak Bot (`/kontak`):** simpan manual, auto-save kartu kontak WA, impor massal `.vcf` / `.csv`, & sync Google Contacts (`/kontak sync`).
- **Smart Outbound:** kirim langsung ke kontak tersimpan & grup aktif (tetap patuh rate-limit anti-banned 5 detik & 20/jam); nomor baru/asing tetap melewati konfirmasi `YA` + verifikasi `onWhatsApp` & fallback LID.
- **Mode Bot Grup Publik Aman (`/grupai`):** hanya merespons jika di-tag **eksklusif sendirian** (mengabaikan `@all` / `@everyone` / tag ramai-ramai) atau pesan bot di-reply — terisolasi penuh dari data pribadi pemilik bot!
- **Ringkas Grup (`/ringkasgrup`)** & **Auto-Reply terkendali (`/autoreply`)**.

### 6. Browser Cloud, Akademik LMS & Radar Peluang 24/7
- **Browser Cloud (Chromium Headless):** `/buka <url>`, `/ss <url>`, `/pdfweb <url>`, dan **Web Change Watcher** (`/pantau`).
- **Akademik LMS (Moodle iCal `.ics`):** sinkron deadline otomatis ke Google Calendar + pengingat H-24 jam & H-3 jam (`/ilmu2`, `/tugas`, `/kuis`).
- **Radar Peluang 24/7 (Multi-Portal → Google Sheet 17 Tab):** panen senyap 24/7 ke Master Tracker Google Sheet per topik minat (Lomba, Magang, Remote Job, Beasiswa, Pelatihan) lengkap dengan filter anti-kedaluwarsa, biaya, wilayah (`Dalam Negeri` / `Luar Negeri`), dan scanner QR poster.
- **Expiry Tracker:** pengingat masa berlaku langganan/dokumen H-7, H-3, H-1, H-0 (`/expiry`).

### 7. Konverter File Universal & Creative Studio Anti-Slop
- **File Converter (DM & Grup `@tag` / Swipe-Reply):** Word/PPT/Excel → PDF & PDF → Word (via **LibreOffice Headless**), Foto/Gambar → PDF, pisah halaman PDF, Video → MP3, kompres 720p, & AI Auto-Subtitle (`.srt` + burn-in).
- **Creative Studio Anti-Slop + Reference Style-Match:**
  - Buat **Poster / IG Carousel / Thumbnail PNG**, **PowerPoint `.pptx`** (5 variasi layout), **Word `.docx`** (tabel & callout), **Analisis CSV/XLSX + Grafik PNG**, dan **Video Motion MP4** (Ken Burns zoom + fade via FFmpeg).
  - **Style Match dari Foto Referensi:** kirim atau swipe-reply contoh desain → Gemini Vision otomatis mengekstrak palet warna hex, mode terang/gelap, tipografi, dan layout untuk diterapkan ke hasil akhir!

---

## Cara Menjalankan Secara Lokal

1. **Salin konfigurasi environment:**
   ```bash
   cp .env.example .env
   ```
   Isi variabel yang diperlukan (`GEMINI_API_KEY`, `ALLOWED_NUMBERS`, opsional Google OAuth / Apps Script / Bridge Token).
2. **Instal dependensi & jalankan tes:**
   ```bash
   npm install
   npm test
   ```
3. **Jalankan bot:**
   ```bash
   npm start
   ```
4. **Opsional — jalankan agen remote di Laptop Windows:**
   ```bash
   npm run laptop:agent
   ```

Panduan deploy 24/7 ke Docker/Railway tersedia di [DEPLOY.md](DEPLOY.md), setup iPhone di [IOS-SETUP.md](IOS-SETUP.md), dan setup Laptop Windows di [LAPTOP-SETUP.md](LAPTOP-SETUP.md).
