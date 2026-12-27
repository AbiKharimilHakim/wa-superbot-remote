/**
 * Pengelola Menu Utama (0-8), Mode Sesi Aktif, Drop-and-Tanya (media tanpa caption),
 * dan Cache Konteks Swipe-Reply per chat.
 */

export const MENU_MODES = {
  0: { id: 0, icon: '🧠', name: 'Mode Bebas (AI Gemini)', ready: true },
  1: { id: 1, icon: '💰', name: 'Keuangan', ready: true },
  2: { id: 2, icon: '🎓', name: 'Kuliah, LMS & Browser Cloud', ready: true },
  3: { id: 3, icon: '📁', name: 'Google Workspace & Email', ready: true },
  4: { id: 4, icon: '🎨', name: 'Creative Studio (Desain, Video, PPTX/DOCX)', ready: true },
  5: { id: 5, icon: '🚀', name: 'Peluang, Lomba, Karier & Expiry', ready: true },
  6: { id: 6, icon: '📱', name: 'Remote iPhone & Laptop Windows', ready: true },
  7: { id: 7, icon: '📤', name: 'WhatsApp & Komunikasi', ready: true },
  8: { id: 8, icon: '⚙️', name: 'Sistem & Watcher 24/7', ready: true }
};

export class MenuManager {
  constructor({ modeTtlMs = 10 * 60_000, dropTtlMs = 5 * 60_000 } = {}) {
    this.modeTtlMs = modeTtlMs;
    this.dropTtlMs = dropTtlMs;
    this.activeModeByChat = new Map();
    this.menuPromptActive = new Map(); // chatJid -> expiresAt (user baru saja membuka menu utama)
    this.pendingDropByChat = new Map(); // chatJid -> { media, inspected, options, expiresAt }
    this.recentMessagesByChat = new Map(); // chatJid -> Map<msgId, text> (untuk Swipe-Reply)
  }

  getActiveMode(chatJid) {
    const entry = this.activeModeByChat.get(chatJid);
    if (!entry) return 0;
    if (Date.now() > entry.expiresAt) {
      this.activeModeByChat.delete(chatJid);
      return 0;
    }
    // Perpanjang sesi tiap ada aktivitas
    entry.expiresAt = Date.now() + this.modeTtlMs;
    return entry.mode;
  }

  setMode(chatJid, modeNumber) {
    const mode = Number(modeNumber);
    if (!MENU_MODES[mode]) return null;
    this.menuPromptActive.delete(chatJid);
    if (mode === 0) {
      this.activeModeByChat.delete(chatJid);
    } else {
      this.activeModeByChat.set(chatJid, {
        mode,
        expiresAt: Date.now() + this.modeTtlMs
      });
    }
    return MENU_MODES[mode];
  }

  openMainMenu(chatJid) {
    this.menuPromptActive.set(chatJid, Date.now() + this.modeTtlMs);
    const current = MENU_MODES[this.getActiveMode(chatJid)];
    return [
      '🤖 *SUPER-BOT MENU UTAMA*',
      `Mode aktif saat ini: ${current.icon} *${current.name}*`,
      '',
      'Balas angka untuk masuk menu, atau langsung ketik / kirim Voice Note / kirim foto & file:',
      '',
      '1️⃣ 💰 Keuangan *(Catat, Struk/QRIS, Split Bill, Saldo, Link SPS)*',
      '2️⃣ 🎓 Kuliah, LMS & Browser *(Ilmu 2 iCal, Tugas, Kuis, /buka, /ss, /pdfweb, /pantau)*',
      '3️⃣ 📁 Google & Email *(Gmail Inbox Zero, Drive, Docs, Calendar, PDF/ZIP)*',
      '4️⃣ 🎨 Creative Studio *(PPTX, DOCX, Poster/Carousel PNG, FFmpeg+Subtitle, Grafik CSV, Canva/Figma)*',
      '5️⃣ 🚀 Peluang, Lomba & Expiry *(Radar IG/Web, Poster→Tracker+Sheet, CV, Expiry)*',
      '6️⃣ 📱 Remote iPhone & Laptop *(Alarm/Spotify/Web di HP · Chrome/Spotify/YT/Media di Laptop)*',
      '7️⃣ 📤 WA & Komunikasi *(Kirim Pesan/File via YA, Ringkas Grup, Auto-Reply)*',
      '8️⃣ ⚙️ Sistem & Watcher 24/7 *(/status, /pause, /stop, Log)*',
      '0️⃣ 🧠 Mode Bebas AI Gemini *(Default)*',
      '',
      '⚡ *Shortcut:* `/pptx` · `/docx` · `/desain` · `/video` · `/konten` · `/radar` · `/tugas` · `/ss` · `/status`'
    ].join('\n');
  }

  isMenuPromptOpen(chatJid) {
    const exp = this.menuPromptActive.get(chatJid);
    if (!exp) return false;
    if (Date.now() > exp) {
      this.menuPromptActive.delete(chatJid);
      return false;
    }
    return true;
  }

  formatModeGuide(modeNumber) {
    switch (modeNumber) {
      case 0:
        return [
          '🧠 *Mode Bebas (AI Gemini) aktif!*',
          'Silakan ketik bebas, kirim *Voice Note*, foto, atau PDF. Catatan uang seperti `25rb kopi` tetap otomatis tercatat instan.'
        ].join('\n');
      case 1:
        return [
          '💰 *Mode Keuangan aktif (10 menit)*',
          '• Catat cepat: `11 kopi`, `25rb makan`, `5jt gaji`',
          '• Kirim *foto struk / bukti QRIS* untuk catat otomatis atau *split bill*',
          '• Cek saldo: `dana` / `rekap` · Undo: `hapus terakhir`',
          '• Budget Guard: `/budget 1500000` · Panduan lengkap: `menu keuangan`',
          '• Ketik `0` atau `menu` untuk keluar mode.'
        ].join('\n');
      case 2:
        return [
          '🎓 *Mode Kuliah, LMS & Browser Cloud aktif!*',
          '• *Ilmu 2 / Tugas:* `/tugas`, `/ilmu2` (set iCal `.ics` biar deadline terpantau 24/7), `/ilmu2 sync`, `/ilmu2 kalender`',
          '• *Tambah Tugas:* `/tugas tambah Makalah AI | 2026-12-30 23:59 | Kecerdasan Buatan` atau cukup kirim VN!',
          '• *Browser Cloud:* `/buka <url>` (ringkas web), `/ss <url>` (kirim screenshot), `/pdfweb <url>` (cetak PDF)',
          '• *Web Watcher:* `/pantau <url> [nama]` (kabari otomatis kalau halaman pengumuman berubah)',
          '• *Belajar Cepat:* `/kuis <topik>`, kirim PDF/slide materi, atau kirim rekaman VN kelas jadi notulen',
          '• Ketik `0` atau `menu` untuk kembali.'
        ].join('\n');
      case 3:
        return [
          '📁 *Mode Google Ecosystem & Email aktif!*',
          '• Gmail: `/email` (cek inbox penting), _"buat draft balasan email..."_, _"bersihkan email promo"_',
          '• Google Drive: `/drive <nama>` (cari & kirim file ke WA), kirim file polos → pilih `5` Upload ke Drive',
          '• Google Calendar: `/jadwal` atau _"jadwalkan rapat besok jam 19.30"_',
          '• Google Docs: _"buatkan notulen di Google Docs dari VN/teks ini"_',
          '• Olah File: kirim PDF/ZIP polos → pilih `6` Inspeksi Halaman PDF / Daftar Isi ZIP',
          '• Ketik `0` atau `menu` untuk kembali.'
        ].join('\n');
      case 4:
        return [
          '🎨 *Mode Creative Studio & Data Suite (Tahap 5) aktif!*',
          '• *Presentasi & Dokumen:* `/pptx <topik>` (file `.pptx`) · `/docx <topik>` (file `.docx`)',
          '• *Desain Visual PNG:* `/desain poster <judul>` · `/desain carousel <topik>` · `/desain thumbnail <judul>`',
          '• *Analisis Data + Grafik:* kirim file `.csv` / `.xlsx` ke sini → pilih `7` (Statistik + Insight + Grafik PNG!)',
          '• *Video Engine 24/7 (FFmpeg):* kirim video → pilih `4` AI Auto-Subtitle, `5` Ekstrak MP3, `6` Kompres 720p · atau buat video promo: `/video promo Judul | Poin 1; Poin 2`',
          '• *Konten & Brand Kit:* `/konten linkedin <topik>` · `/konten tiktok <topik>` · `/brand` · `/handoff capcut <caption opsional>`',
          '• *Integrasi API:* `/canva` · `/figma <url>` · `/publish <judul> | <isi>` *(Approval `YA`)*',
          '• Ketik `0` atau `menu` untuk kembali.'
        ].join('\n');
      case 5:
        return [
          '🚀 *Mode Peluang, Lomba, Karier & Expiry aktif!*',
          '• *Radar 3 Jalur Aman:* `/radar` atau `/radar hackathon AI` (cari di portal resmi + indeks publik IG + RSS)',
          '• *Atur Minat/RSS:* `/radar topik hackathon AI, beasiswa S1` · `/radar rss <url>`',
          '• *Poster IG → Tracker:* kirim screenshot poster lomba/magang/beasiswa → balas `3` (otomatis masuk Master Tracker + Calendar!)',
          '• *Master Tracker:* `/peluang` (daftar deadline) · `/peluang sheet` (ekspor/sync ke Google Sheet di Drive!)',
          '• *Expiry Tracker:* `/expiry` · `/expiry tambah Spotify | 2027-01-15 | langganan` (pengingat H-7, H-3, H-1, H-0)',
          '• *Karier:* kirim CV (PDF) + deskripsi loker → review CV, *cover letter*, & simulasi *mock interview*',
          '• Ketik `0` atau `menu` untuk kembali.'
        ].join('\n');
      case 6:
        return [
          '📱💻 *Mode Remote iPhone & Laptop Windows aktif!*',
          '*Di iPhone (iOS 27 Zero-Tap):*',
          '• `/alarm 05:30 kuliah` · `/alarmoff` · `/timer 25` · `/focus tidur`',
          '• `/carihp` · `/cekhp` · `/hp buka <url/cari>` · `/hp spotify <lagu>` · `/hp yt <judul>` · `/hp media play`',
          '',
          '*Di Laptop Windows (saat laptop nyala):*',
          '• `/laptop` — cek status online/offline laptop',
          '• `/laptop buka <url/kata kunci>` — buka langsung di Chrome laptop',
          '• `/laptop spotify <lagu>` (atau `/laptop spotify web <lagu>`) — buka Spotify di laptop',
          '• `/laptop yt <lagu/video>` — langsung putar video YouTube di Chrome laptop',
          '• `/laptop media <play|next|prev|mute|vol+|vol->` — kontrol lagu & volume',
          '• `/laptop app <chrome|spotify|vscode|...>` · `/laptop status` · `/laptop lock`',
          '• Ketik `0` atau `menu` untuk kembali.'
        ].join('\n');
      case 7:
        return [
          '📤 *Mode WhatsApp & Komunikasi aktif!*',
          '• `/kontak` — lihat Buku Kontak Bot (`/kontak tambah <nama> <nomor>` · `/kontak hapus <nama>`)',
          '• `/grup` — lihat daftar seluruh grup WA tempat bot bergabung',
          '• `/grupai on` / `/grupai off` — aktifkan/matikan bot menjawab saat di-tag `@SUPERBOTTTTTT` atau di-reply di grup *(Mode Publik Aman)*',
          '• `/ringkasgrup <nama grup>` — ringkas info penting, tugas & link grup',
          '• Kirim pesan/file: ke *Kontak Tersimpan / Grup WA* → *langsung terkirim otomatis* · ke *nomor baru/asing* → konfirmasi `ya` dulu *(tetap ada anti-ban rate-limit)*',
          '• Pesan terjadwal: _"jadwalkan pesan ke Zena besok jam 07.00..."_',
          '• `/autoreply on <pesan>` / `/autoreply off` — balasan sopan otomatis',
          '• Ketik `0` atau `menu` untuk kembali.'
        ].join('\n');
      case 8:
        return [
          '⚙️ *Control Plane & Watcher 24/7*',
          'Perintah yang siap dipakai sekarang:',
          '• `/status` — cek kondisi sistem, RAM, uptime, WA, Gemini & Watcher',
          '• `/pagi` — jalankan *Morning Briefing* sekarang',
          '• `/tidur` — makro malam (rekap hari ini + mode tenang)',
          '• `/pause` / `/resume` — jeda atau aktifkan kembali Watcher',
          '• `/stop` — tombol darurat matikan semua watcher & batalkan pending',
          '• `/log` — lihat 10 audit log keamanan terakhir',
          '• `/budget <nominal>` — atur batas pengeluaran bulanan'
        ].join('\n');
      default:
        return this.openMainMenu(null);
    }
  }

  // ===================== DROP-AND-TANYA =====================

  stageDroppedMedia(chatJid, { media, inspected }) {
    // Bersihkan media sebelumnya jika ada
    this.clearDroppedMedia(chatJid);

    let options;
    let header;
    if (inspected.kind === 'image') {
      header = '📎 *Foto diterima!* Mau diapakan bosku?';
      options = [
        { key: '1', label: 'Catat Keuangan (Scan Struk / Bukti QRIS)', action: 'receipt_record' },
        { key: '2', label: 'Split Bill (hitung patungan — balas: 2 4 untuk 4 orang)', action: 'split_bill' },
        { key: '3', label: 'Baca Poster IG / OCR → Simpan ke Master Tracker Peluang + Calendar', action: 'ocr_extract' },
        { key: '4', label: 'Jelaskan / Analisis Foto dengan AI Gemini', action: 'ai_analyze' },
        { key: '5', label: 'Upload Foto ini ke Google Drive', action: 'upload_drive' },
        { key: '6', label: 'Ubah Foto ini jadi PDF (Gambar → PDF)', action: 'image_to_pdf' }
      ];
    } else if (inspected.kind === 'document') {
      header = `📎 *Dokumen diterima:* \`${inspected.fileName}\`\nMau diapakan bosku?`;
      const isPdf = String(inspected.fileName || '').toLowerCase().endsWith('.pdf');
      options = [
        { key: '1', label: 'Ringkas poin-poin penting', action: 'doc_summarize' },
        { key: '2', label: 'Buat 5 soal kuis latihan dari dokumen ini', action: 'doc_quiz' },
        { key: '3', label: 'Analisis mendalam / ekstrak tabel & data', action: 'doc_analyze' },
        { key: '4', label: 'Simpan ringkasannya ke Second Brain (Memori)', action: 'doc_save_memory' },
        { key: '5', label: 'Upload Dokumen ini ke Google Drive', action: 'upload_drive' },
        { key: '6', label: 'Inspeksi file (jumlah halaman PDF / daftar isi ZIP)', action: 'doc_inspect_file' },
        { key: '7', label: 'Analisis Data CSV/Excel + Buat Grafik PNG otomatis', action: 'doc_analyze_chart' },
        { key: '8', label: isPdf ? 'Ubah PDF → Word (.docx)' : 'Ubah ke PDF (Word / PPT / Excel → PDF)', action: 'doc_convert' }
      ];
    } else if (inspected.kind === 'video') {
      header = `📎 *Video diterima* (${inspected.seconds || '?'} detik). Mau diapakan bosku?`;
      options = [
        { key: '1', label: 'Ringkas isi & transkrip video dengan AI', action: 'video_summarize' },
        { key: '2', label: 'Buatkan ide hook, caption IG/TikTok & hashtag', action: 'video_caption' },
        { key: '3', label: 'Simpan catatan tentang video ke Second Brain', action: 'video_save_memory' },
        { key: '4', label: 'AI Auto-Subtitle (.srt + tempel langsung ke video MP4)', action: 'video_subtitle' },
        { key: '5', label: 'Ekstrak Audio MP3 dari video ini', action: 'video_mp3' },
        { key: '6', label: 'Kompres video ukuran ringan (720p siap kirim WA)', action: 'video_compress' },
        { key: '7', label: 'Handoff buka di CapCut iPhone (iOS 27 Bridge)', action: 'video_handoff' }
      ];
    } else {
      return null;
    }

    this.pendingDropByChat.set(chatJid, {
      media,
      inspected,
      options,
      expiresAt: Date.now() + this.dropTtlMs
    });

    const lines = [header, ''];
    for (const opt of options) {
      lines.push(`${opt.key}️⃣ ${opt.label}`);
    }
    lines.push('', 'Balas angkanya (mis. `1`) atau ketik perintah bebas untuk file ini, atau balas `batal`.');
    return lines.join('\n');
  }

  getPendingDrop(chatJid) {
    const entry = this.pendingDropByChat.get(chatJid);
    if (!entry) return null;
    if (Date.now() > entry.expiresAt) {
      this.clearDroppedMedia(chatJid);
      return null;
    }
    return entry;
  }

  consumePendingDrop(chatJid) {
    const entry = this.getPendingDrop(chatJid);
    if (!entry) return null;
    this.pendingDropByChat.delete(chatJid);
    return entry;
  }

  clearDroppedMedia(chatJid) {
    const entry = this.pendingDropByChat.get(chatJid);
    if (entry) {
      entry.media?.cleanup?.();
      this.pendingDropByChat.delete(chatJid);
    }
  }

  // ===================== SWIPE-REPLY CACHE =====================

  rememberMessage(chatJid, msgId, text) {
    if (!chatJid || !msgId || !text) return;
    let map = this.recentMessagesByChat.get(chatJid);
    if (!map) {
      map = new Map();
      this.recentMessagesByChat.set(chatJid, map);
    }
    map.set(msgId, String(text).slice(0, 1500));
    if (map.size > 30) {
      const oldest = map.keys().next().value;
      map.delete(oldest);
    }
  }

  resolveQuotedText(chatJid, quoted) {
    if (!quoted) return '';
    if (quoted.stanzaId) {
      const cached = this.recentMessagesByChat.get(chatJid)?.get(quoted.stanzaId);
      if (cached) return cached;
    }
    return quoted.text || '';
  }
}
