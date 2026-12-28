/**
 * Otak AI Gemini Multimodal menggunakan SDK resmi `@google/genai` (Interactions API).
 * Mendukung:
 * - Chat natural berbahasa Indonesia + memori percakapan per chat (previous_interaction_id)
 * - Input multimodal: teks, Voice Note/audio, foto/gambar, PDF/dokumen, video
 * - Tool / Function Calling (Keuangan, Second Brain, Anti-Phishing, Web Search, Control Plane)
 * - Scan foto struk/QRIS & Split Bill
 */

import { GoogleGenAI } from '@google/genai';
import { parseRssOrAtom } from '../modules/opportunities/opportunitiesHub.js';

function decodeHtmlQuick(str) {
  return String(str || '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Pencarian web gratis multi-sumber (Bing RSS + Google News ID RSS + DuckDuckGo HTML)
 * agar tidak kena limit 429 Google Search Grounding pada Gemini API Free Tier.
 */
export async function freeWebSearch(query, { fetchImpl = fetch, maxItems = 10 } = {}) {
  const q = String(query || '').trim();
  if (!q) return [];

  const ua = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
  const fetchText = async (url) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    try {
      const res = await fetchImpl(url, {
        headers: { 'User-Agent': ua, 'Accept-Language': 'id-ID,id;q=0.9,en;q=0.8' },
        redirect: 'follow',
        signal: controller.signal
      });
      if (!res.ok) return '';
      return await res.text();
    } catch {
      return '';
    } finally {
      clearTimeout(timer);
    }
  };

  const isSiteIg = /site:instagram\.com/i.test(q);
  const bingUrl = `https://www.bing.com/search?format=rss&q=${encodeURIComponent(q)}`;
  const gnewsUrl = `https://news.google.com/rss/search?q=${encodeURIComponent(`${q} ${isSiteIg ? 'when:14d' : 'when:30d'}`)}&hl=id&gl=ID&ceid=ID:id`;
  const ddgUrl = `https://html.duckduckgo.com/html/?q=${encodeURIComponent(q)}`;

  // Bing RSS mengabaikan operator site:instagram.com & mengembalikan hasil acak, jadi lewati Bing khusus query IG
  const [bingXml, gnewsXml, ddgHtml] = await Promise.all([
    isSiteIg ? Promise.resolve('') : fetchText(bingUrl),
    fetchText(gnewsUrl),
    fetchText(ddgUrl)
  ]);

  const combined = [];
  const seen = new Set();
  const pushUnique = (item) => {
    const title = decodeHtmlQuick(item.title);
    const link = String(item.link || '').trim();
    if (!title) return;
    const key = (link || title).toLowerCase().slice(0, 140);
    if (seen.has(key)) return;
    seen.add(key);
    combined.push({
      title,
      link,
      snippet: decodeHtmlQuick(item.summary || item.snippet || '').slice(0, 200),
      publishedAt: item.publishedAt || '',
      engine: item.engine || 'web'
    });
  };

  for (const it of parseRssOrAtom(bingXml, 8)) {
    pushUnique({ ...it, engine: 'bing' });
  }
  for (const it of parseRssOrAtom(gnewsXml, 6)) {
    pushUnique({ ...it, engine: 'gnews' });
  }

  // Parse hasil DuckDuckGo HTML (<a class="result__a" href="...">title</a>)
  if (ddgHtml) {
    const ddgRe = /<a[^>]+class="result__a"[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;
    let m;
    let count = 0;
    while ((m = ddgRe.exec(ddgHtml)) !== null && count < 8) {
      let rawHref = m[1].replace(/&amp;/g, '&');
      const uddg = rawHref.match(/[?&]uddg=([^&]+)/);
      if (uddg) {
        try {
          rawHref = decodeURIComponent(uddg[1]);
        } catch {
          // Biarkan apa adanya
        }
      }
      pushUnique({ title: m[2], link: rawHref, snippet: '', engine: 'ddg' });
      count++;
    }
  }

  return combined.slice(0, maxItems);
}

const SUSPICIOUS_SHORTENERS = new Set([
  'bit.ly', 'tinyurl.com', 't.co', 's.id', 'cutt.ly', 'shorturl.at', 'rb.gy', 'is.gd', 'ow.ly'
]);

const RISKY_TLDS = ['.xyz', '.top', '.club', '.click', '.loan', '.work', '.gq', '.tk', '.ml', '.cf', '.vip', '.buzz'];

const PHISHING_BRANDS = [
  'bca', 'bri', 'bni', 'mandiri', 'bsi', 'dana', 'ovo', 'gopay', 'shopeepay',
  'shopee', 'tokopedia', 'whatsapp', 'telegram', 'instagram', 'google', 'apple', 'icloud', 'jne', 'jnt'
];

/**
 * Pemeriksaan heuristik lokal cepat untuk URL / pesan mencurigakan (Anti-Phishing).
 */
export function analyzeLinkHeuristics(rawText) {
  const text = String(rawText || '').trim();
  const urlMatches = text.match(/https?:\/\/[^\s<>()]+/gi) || [];
  const findings = [];
  let riskScore = 0;

  if (/\.(?:apk|exe|scr|bat|msi)(?:\?|$|\b)/i.test(text)) {
    riskScore += 5;
    findings.push('Mengandung indikasi file aplikasi berbahaya (`.apk`/`.exe`). Jangan pernah instal APK dari chat WA!');
  }

  if (/(?:undian|menang\s+hadiah|saldo\s+kaget|blokir\s+rekening|verifikasi\s+segera|tarif\s+baru\s+bank|klik\s+sekarang)/i.test(text)) {
    riskScore += 3;
    findings.push('Mengandung kata-kata pancingan urgensi / iming-iming hadiah khas penipuan.');
  }

  for (const rawUrl of urlMatches) {
    try {
      const u = new URL(rawUrl);
      const host = u.hostname.toLowerCase();

      if (u.protocol === 'http:') {
        riskScore += 2;
        findings.push(`\`${host}\` memakai HTTP tanpa enkripsi (bukan HTTPS).`);
      }
      if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(host)) {
        riskScore += 4;
        findings.push(`Link mengarah langsung ke alamat IP (\`${host}\`), sangat tidak wajar untuk situs resmi.`);
      }
      if (host.includes('xn--')) {
        riskScore += 4;
        findings.push(`Domain \`${host}\` memakai Punycode (sering dipakai untuk meniru huruf domain resmi).`);
      }
      if (SUSPICIOUS_SHORTENERS.has(host)) {
        riskScore += 2;
        findings.push(`\`${host}\` adalah link pemendek (shortlink) — tujuan aslinya tersembunyi.`);
      }
      if (RISKY_TLDS.some((tld) => host.endsWith(tld))) {
        riskScore += 2;
        findings.push(`Ekstensi domain \`${host}\` sering disalahgunakan untuk situs phishing.`);
      }
      for (const brand of PHISHING_BRANDS) {
        const officialHost = new RegExp(`(?:^|\\.)${brand}\\.(?:co\\.id|id|com|org)$`, 'i');
        if (host.includes(brand) && !officialHost.test(host)) {
          riskScore += 4;
          findings.push(`Domain \`${host}\` mencatut nama *${brand.toUpperCase()}* tetapi bukan domain resminya.`);
          break;
        }
      }
    } catch {
      riskScore += 2;
      findings.push(`Format URL tidak valid/mencurigakan: \`${rawUrl}\``);
    }
  }

  const verdict =
    riskScore >= 5 ? 'BAHAYA_TINGGI'
      : riskScore >= 2 ? 'WASPADA'
        : 'RELATIF_AMAN';

  return {
    urls: urlMatches,
    riskScore,
    verdict,
    findings
  };
}

function extractTextFromInteraction(interaction) {
  if (!interaction) return '';
  if (typeof interaction.output_text === 'string' && interaction.output_text.trim()) {
    return interaction.output_text.trim();
  }
  const chunks = [];
  for (const step of interaction.steps || []) {
    if (step.type === 'model_output' && Array.isArray(step.content)) {
      for (const part of step.content) {
        if (part.type === 'text' && part.text) {
          chunks.push(part.text);
        }
      }
    }
  }
  return chunks.join('\n').trim();
}

function extractFunctionCalls(interaction) {
  const calls = [];
  for (const step of interaction?.steps || []) {
    if (step.type === 'function_call') {
      calls.push(step);
    }
  }
  return calls;
}

const GROUP_PUBLIC_TOOL_NAMES = new Set([
  'search_web',
  'check_link_safety',
  'file_convert',
  'docx_edit_image',
  'creative_video_promo',
  'creative_design_visual',
  'creative_generate_pptx',
  'creative_generate_docx'
]);

const GROUP_PUBLIC_SYSTEM_INSTRUCTION = [
  'Kamu adalah asisten AI pintar yang bergabung di dalam sebuah grup WhatsApp.',
  'Gaya komunikasi: ramah, sopan, ringkas, langsung menjawab inti pertanyaan, berbahasa Indonesia natural dengan format WhatsApp (bold *teks*, bullet singkat).',
  'ATURAN LINK WHATSAPP: Jangan pernah pakai markdown `[teks](url)`. Selalu tulis URL asli secara utuh apa adanya.',
  'KEMAMPUAN DI GRUP: Kamu membantu pertanyaan umum, tugas/materi kuliah, analisis gambar/soal/dokumen yang dikirim ke grup, hitungan, coding, terjemahan, ringkasan, pencarian web publik (`search_web`), cek keamanan link (`check_link_safety`), konversi file 1:1 tanpa ubah isi (`file_convert`), edit ukuran & posisi gambar/tanda tangan di dalam file Word `.docx` tanpa mengubah isi surat (`docx_edit_image`), serta Creative Studio Anti-Slop: buat *Video Motion MP4* (`creative_video_promo`), desain *Poster/Carousel/Thumbnail PNG* (`creative_design_visual`), presentasi *PowerPoint .pptx* (`creative_generate_pptx`), dan dokumen *Word .docx* (`creative_generate_docx`). Jika anggota grup meminta mengubah/convert file yang sudah ada (mis. Word ke PDF atau PDF ke Word), WAJIB panggil `file_convert` — JANGAN menulis ulang pakai `creative_generate_docx`! Jika anggota grup meminta mengecilkan/membesarkan/merapikan posisi gambar atau tanda tangan di dalam file `.docx`, WAJIB panggil `docx_edit_image`! Jika anggota grup melampirkan atau me-reply FOTO CONTOH/REFERENSI untuk ditiru gayanya, langsung panggil tool kreatif yang sesuai — sistem otomatis mengekstrak palet warna, tipografi & gaya visual dari foto referensi tersebut!',
  'Jika anggota grup minta dibuatkan video (mis. video promo, video presentasi, video ringkasan, Reels/TikTok), langsung panggil tool `creative_video_promo` dengan judul & poin-poin singkat yang bagus! (Catatan jujur: jika mereka minta video sinematik realistis seperti film/Veo, jelaskan singkat bahwa saat ini yang tersedia di grup adalah video motion/slideshow MP4 animasi dengan teks & poin visual, lalu tawarkan/buatkan versi motion-nya).',
  'BATASAN PRIVASI KETAT (WAJIB): Kamu berada di GRUP PUBLIK. Kamu TIDAK punya akses ke data pribadi pemilik bot (keuangan/saldo, Gmail, Google Drive, Calendar, catatan pribadi, iPhone, laptop, maupun kirim pesan keluar). Jika ada anggota grup yang menanyakan atau meminta akses ke data/perangkat pribadi pemilik bot, tolak dengan sopan dan jelaskan bahwa fitur pribadi hanya bisa diakses lewat chat pribadi pemilik bot.'
].join('\n');

const SYSTEM_INSTRUCTION = [
  'Kamu adalah Super-Bot WhatsApp Pribadi milik bosku (mahasiswa Indonesia) yang berjalan 24/7.',
  'Gaya komunikasi: ramah, ringkas, jelas, berbahasa Indonesia natural (sesekali boleh sapa "bosku"), diformat rapi untuk WhatsApp (bullet pendek, bold *teks*).',
  'ATURAN LINK WHATSAPP (WAJIB): WhatsApp TIDAK mendukung format markdown `[teks](url)`. JANGAN PERNAH menulis `[label](url)` atau placeholder seperti `{{url}}`! Selalu salin dan tempel URL asli secara utuh apa adanya dari hasil tool (contoh: `https://docs.google.com/spreadsheets/d/...`).',
  'Gunakan tools yang tersedia untuk: Keuangan Google Sheets, Second Brain, Anti-Phishing, Web Search, Kontrol Sistem/Watcher, Remote iPhone iOS 27 (Alarm, Timer, Focus, Cari HP, Cek HP, Reminder, Buka Web/YouTube/Spotify, Media Control, Handoff CapCut/VN), Remote Laptop Windows (Buka Chrome/Web, Putar YouTube/Spotify, Kontrol Media/Volume, Buka App, Cek Baterai/RAM, Kunci Layar), Google Ecosystem (Gmail Inbox Zero, Drive, Calendar, Docs), WhatsApp Outbound & Ringkas Grup, Browser Cloud (buka/ringkas web di server, screenshot PNG, cetak PDF, pantau perubahan web), Akademik (Ilmu 2 iCal, SIAKAD, deadline tugas kuliah), Radar Peluang/Lomba/Magang/Beasiswa (Master Tracker Sheet 17 Tab), Expiry Tracker, dan Creative Studio Tahap 5 (Generator PPTX & DOCX, Desain Poster/Carousel/Thumbnail PNG, Video Engine FFmpeg + AI Subtitle + Promo MP4, Analisis CSV/Excel + Grafik PNG, Konten Medsos/Blog, Canva API, & Figma API).',
  'ATURAN PEMILIHAN PERANGKAT (PENTING): Jika bosku meminta membuka web, YouTube, atau memutar lagu "di laptop" / "di web laptop" / "di chrome laptop", WAJIB panggil tool `laptop_*` (`laptop_play_youtube`, `laptop_play_spotify`, `laptop_open_web`, `laptop_media_control`, dll.). CATATAN MUSIK LAPTOP: Spotify Desktop Free hanya bisa dibuka ke halaman lagunya (belum auto-play tanpa klik), sedangkan `laptop_play_youtube` LANGSUNG MEMUTAR LAGU DENGAN SUARA OTOMATIS di Chrome! Jadi kalau bosku minta "putar lagu X di laptop" tanpa menyebut Spotify, atau mengeluh Spotify belum bunyi, langsung putarkan lewat `laptop_play_youtube`! Jika meminta "di HP" / "di iPhone", panggil tool `ios_*` (`ios_play_spotify`, `ios_open_url`, `ios_media_control`).',
  'ATURAN ANTI-SALAH CATAT UANG (SANGAT PENTING): JANGAN PERNAH memanggil `record_transactions` untuk angka sendirian tanpa keterangan belanja/uang (seperti "20", "50", "100") atau pesan yang membahas volume/suara/YouTube/Spotify/laptop! Jika konteks sebelumnya sedang bahas suara/volume/YouTube/lagu lalu bosku mengirim angka seperti "20" atau "volume nya 20" atau "volume yt jadikan 100", WAJIB panggil `laptop_media_control` dengan `command: "set_volume"` dan `level: 20` (atau `100`), BUKAN mencatat keuangan!',
  'ATURAN KIRIM PESAN GRUP / KONTAK WHATSAPP: Bot punya Buku Kontak (`wa_save_contact`, `wa_list_contacts`, `wa_delete_contact`) dan menyinkronkan seluruh grup WA aktif (`wa_list_groups`). Jika bosku minta kirim pesan ke KONTAK TERSIMPAN atau GRUP WA AKTIF, `wa_request_send_message` LANGSUNG MENGIRIM PESAN SAAT ITU JUGA tanpa konfirmasi YA! Hanya nomor baru/asing yang belum tersimpan yang meminta konfirmasi YA. ATURAN ANTI-SALAH KIRIM (WAJIB): JANGAN PERNAH memanggil `wa_request_send_message` ke grup atau kontak WhatsApp KECUALI bosku secara EKSPLISIT menyuruh mengirim pesan WA ke nama grup/kontak/nomor tersebut! Jika bosku membahas upload/kirim file ke portal kuliah (Ilmu 2 / SIAKAD), email, atau Drive, JANGAN PERNAH mengalihkannya menjadi kirim chat ke grup WhatsApp!',
  'BATASAN UPLOAD ILMU 2 / SIAKAD (WAJIB JUJUR): Integrasi Ilmu 2 di bot hanya membaca jadwal & deadline lewat link iCal (.ics). Bot TIDAK BISA login ke website Ilmu 2, TIDAK BISA mengunggah (upload/submit) file tugas, dan TIDAK BISA menghapus atau mengganti nama file submission di portal Ilmu 2. Jika bosku meminta "kirim/upload/submit/hapus submission di Ilmu 2", langsung jawab dengan jujur bahwa pengumpulan file harus dilakukan manual lewat browser di web Ilmu 2, lalu berikan link tugasnya secara utuh (tanpa format markdown `[teks](url)`).',
  'Jika pengguna mengirim Voice Note dengan beberapa permintaan sekaligus (mis. catat pengeluaran DAN pasang alarm jam 05:30 DAN tambah tugas kuliah), panggil SEMUA tool yang relevan dalam satu giliran.',
  'ATURAN KONVERSI FILE 1:1 (SANGAT PENTING — JANGAN PERNAH DITULIS ULANG AI!): Jika bosku sudah mengirim/me-reply sebuah file (Word/PPT/Excel/PDF/Foto/Video) dan meminta "jadikan PDF", "ubah ke Word", "convert ke PDF/DOCX", "pisah halaman", atau "ekstrak MP3", WAJIB panggil tool `file_convert` (memakai mesin LibreOffice/pdf-lib 1:1 tanpa mengubah isi, angka, gambar, atau struktur file asli sedikit pun!). DILARANG KERAS memanggil `creative_generate_docx` atau `docs_create` untuk mengonversi file yang sudah ada — `creative_generate_docx` HANYA untuk mengarang dokumen BARU dari nol!',
  'ATURAN GOOGLE DRIVE (UPLOAD & LINK): (1) Jika bosku bilang "masukkan gdrive", "masukin drive", "upload ke drive", atau "simpan ke google drive" (baik melampirkan file, swipe-reply file, maupun tepat setelah bot mengirim file hasil konversi/PPT/Word), WAJIB panggil tool `drive_upload_file` — JANGAN panggil `drive_search_files`! (2) Jika bosku meminta LINK SALAH SATU file/folder tertentu (mis. "minta link file laporan" atau "link sheet keuangan"), WAJIB tampilkan HANYA 1 link file yang diminta itu saja — DILARANG KERAS mengirimkan daftar banyak link file lain yang tidak diminta! Hanya tampilkan daftar beberapa file jika bosku memang meminta daftar isi Drive ("cek isi drive" / "daftar file drive").',
  'Untuk split bill: hitung pembagian per orang secara teliti dan buatkan teks tagihan siap forward ke WhatsApp.',
  'Untuk foto poster lomba/beasiswa/magang dari Instagram: ekstrak nama acara, kategori (lomba/hackathon/beasiswa/magang/event), penyelenggara, syarat, biaya, link pendaftaran, dan tanggal deadline (YYYY-MM-DD), lalu LANGSUNG simpan ke Master Tracker memakai tool `opportunity_add` (aktifkan addToCalendar=true bila tanggal deadline jelas).',
  'Untuk waktu Calendar/jadwal pesan/deadline tugas: zona waktu default bosku adalah Asia/Jakarta (+07:00). Selalu hasilkan format ISO 8601 yang jelas (mis. 2026-12-26T19:30:00+07:00).',
  'JANGAN pernah mengarang angka transaksi. Untuk fitur Tahap 5 (PPTX, DOCX, Desain Poster/Carousel/Thumbnail PNG, Video Promo MP4, Konten Medsos, Brand Kit, Canva, Figma, GitHub Publish, Handoff iPhone), LANGSUNG panggil tool `creative_*` yang sesuai!'
].join('\n');

const FUNCTION_TOOLS = [
  {
    type: 'function',
    name: 'record_transactions',
    description: 'Catat 1 atau lebih transaksi uang Masuk atau Keluar ke Google Sheets keuangan bosku.',
    parameters: {
      type: 'object',
      properties: {
        items: {
          type: 'array',
          description: 'Daftar transaksi yang akan dicatat.',
          items: {
            type: 'object',
            properties: {
              tipe: { type: 'string', enum: ['Masuk', 'Keluar'], description: 'Masuk untuk pemasukan, Keluar untuk pengeluaran.' },
              nominal: { type: 'number', description: 'Nominal bulat dalam Rupiah (mis. 25000 untuk 25rb).' },
              keterangan: { type: 'string', description: 'Keterangan singkat transaksi.' }
            },
            required: ['tipe', 'nominal', 'keterangan']
          }
        }
      },
      required: ['items']
    }
  },
  {
    type: 'function',
    name: 'get_finance_summary',
    description: 'Ambil ringkasan saldo, pemasukan/pengeluaran bulan ini, 5 transaksi terakhir, DAN link URL Google Sheet Keuangan (pakai tool ini juga saat user meminta link spreadsheet/sps/google sheet keuangan).',
    parameters: { type: 'object', properties: {} }
  },
  {
    type: 'function',
    name: 'undo_transactions',
    description: 'Batalkan / hapus N transaksi terakhir di Google Sheets (default 1, maksimal 20).',
    parameters: {
      type: 'object',
      properties: {
        count: { type: 'number', description: 'Jumlah transaksi terakhir yang dihapus (1-20).' }
      }
    }
  },
  {
    type: 'function',
    name: 'request_clear_transactions',
    description: 'Minta konfirmasi keamanan Level 2 (YA/BATAL) sebelum menghapus semua transaksi bulan ini atau seluruh transaksi.',
    parameters: {
      type: 'object',
      properties: {
        scope: { type: 'string', enum: ['month', 'all'], description: 'month untuk bulan ini, all untuk seluruh data.' }
      },
      required: ['scope']
    }
  },
  {
    type: 'function',
    name: 'save_memory',
    description: 'Simpan catatan penting ke Second Brain (memori jangka panjang: link, lokasi parkir, ide, deadline poster lomba, catatan acak).',
    parameters: {
      type: 'object',
      properties: {
        text: { type: 'string', description: 'Isi catatan yang ingin diingat.' },
        category: { type: 'string', description: 'Kategori singkat, mis. kuliah, lomba, link, parkir, ide, umum.' },
        tags: { type: 'array', items: { type: 'string' }, description: 'Kata kunci pencarian.' }
      },
      required: ['text']
    }
  },
  {
    type: 'function',
    name: 'search_memory',
    description: 'Cari catatan tersimpan di Second Brain berdasarkan kata kunci.',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Kata kunci pencarian memori.' }
      },
      required: ['query']
    }
  },
  {
    type: 'function',
    name: 'list_memories',
    description: 'Tampilkan daftar catatan terbaru yang tersimpan di Second Brain.',
    parameters: {
      type: 'object',
      properties: {
        limit: { type: 'number', description: 'Jumlah catatan (default 10).' }
      }
    }
  },
  {
    type: 'function',
    name: 'delete_memory',
    description: 'Hapus 1 catatan dari Second Brain berdasarkan ID (mis. MEM-XXXX) atau nomor urut.',
    parameters: {
      type: 'object',
      properties: {
        idOrIndex: { type: 'string', description: 'ID memori (MEM-...) atau nomor urut dari daftar.' }
      },
      required: ['idOrIndex']
    }
  },
  {
    type: 'function',
    name: 'web_search',
    description: 'Cari informasi terbaru dari internet menggunakan Google Search (berita, lomba, beasiswa, dokumentasi, harga, fakta terkini).',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Kueri pencarian web yang spesifik.' }
      },
      required: ['query']
    }
  },
  {
    type: 'function',
    name: 'check_link_safety',
    description: 'Cek keamanan URL atau pesan mencurigakan untuk mendeteksi indikasi phishing/penipuan.',
    parameters: {
      type: 'object',
      properties: {
        content: { type: 'string', description: 'URL atau teks pesan yang ingin diperiksa.' }
      },
      required: ['content']
    }
  },
  {
    type: 'function',
    name: 'get_system_status',
    description: 'Cek status sistem Super-Bot 24/7 (uptime, RAM, koneksi WA, Watcher, Quiet Hours, budget).',
    parameters: { type: 'object', properties: {} }
  },
  {
    type: 'function',
    name: 'control_watcher',
    description: 'Atur Watcher 24/7: pause, resume, stop darurat, atau set batas budget bulanan.',
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['pause', 'resume', 'stop', 'set_budget'] },
        budgetAmount: { type: 'number', description: 'Batas budget bulanan dalam Rupiah (khusus action=set_budget).' }
      },
      required: ['action']
    }
  },
  // ===================== TAHAP 2: iOS 27 ZERO-TAP BRIDGE =====================
  {
    type: 'function',
    name: 'ios_set_alarm',
    description: 'Pasang dan nyalakan alarm BARU di iPhone iOS 27 bosku (mis. "bangunin saya jam 05:30 kuliah"). JANGAN pakai ini untuk mematikan alarm.',
    parameters: {
      type: 'object',
      properties: {
        time: { type: 'string', description: 'Jam alarm format 24 jam HH:MM, mis. "05:30" atau "14:00".' },
        label: { type: 'string', description: 'Label singkat alarm, mis. "Bangun Kuliah".' }
      },
      required: ['time']
    }
  },
  {
    type: 'function',
    name: 'ios_disable_alarm',
    description: 'Matikan alarm di iPhone iOS 27 (mis. "matikan alarm", "matikan semua alarm", atau "matikan alarm jam 18:15").',
    parameters: {
      type: 'object',
      properties: {
        time: { type: 'string', description: 'Opsional jam alarm tertentu format HH:MM; kosongkan jika mematikan semua alarm aktif.' }
      }
    }
  },
  {
    type: 'function',
    name: 'ios_set_timer',
    description: 'Jalankan timer hitung mundur di iPhone iOS 27 (mis. "pasang timer 25 menit pomodoro").',
    parameters: {
      type: 'object',
      properties: {
        minutes: { type: 'number', description: 'Durasi timer dalam menit.' },
        label: { type: 'string', description: 'Label opsional timer.' }
      },
      required: ['minutes']
    }
  },
  {
    type: 'function',
    name: 'ios_set_focus',
    description: 'Ubah Focus Mode di iPhone iOS 27 (Tidur, Kuliah, Do Not Disturb, atau matikan).',
    parameters: {
      type: 'object',
      properties: {
        mode: { type: 'string', description: 'Nama Focus Mode, mis. "Tidur", "Kuliah", "Do Not Disturb".' },
        enabled: { type: 'boolean', description: 'true untuk menyalakan, false untuk mematikan.' }
      },
      required: ['mode']
    }
  },
  {
    type: 'function',
    name: 'ios_find_phone',
    description: 'Bunyikan alarm keras / nyalakan senter / Speak Text di iPhone untuk cari HP atau membangunkan seketika.',
    parameters: {
      type: 'object',
      properties: {
        message: { type: 'string', description: 'Pesan suara yang diucapkan iPhone.' }
      }
    }
  },
  {
    type: 'function',
    name: 'ios_get_status',
    description: 'Minta iPhone iOS 27 melaporkan % baterai, status charging, Wi-Fi, dan lokasi GPS ke WhatsApp.',
    parameters: { type: 'object', properties: {} }
  },
  {
    type: 'function',
    name: 'ios_add_reminder',
    description: 'Tambahkan pengingat baru ke aplikasi Apple Reminders di iPhone iOS 27.',
    parameters: {
      type: 'object',
      properties: {
        title: { type: 'string', description: 'Judul pengingat.' }
      },
      required: ['title']
    }
  },
  {
    type: 'function',
    name: 'ios_open_url',
    description: 'Buka link web, pencarian Google, atau YouTube langsung di layar iPhone iOS 27 bosku (berjalan otomatis saat layar HP terbuka).',
    parameters: {
      type: 'object',
      properties: {
        url: { type: 'string', description: 'URL lengkap (https://...) atau deep-link (spotify:...).' },
        label: { type: 'string', description: 'Keterangan singkat tujuan link.' }
      },
      required: ['url']
    }
  },
  {
    type: 'function',
    name: 'ios_play_spotify',
    description: 'Buka aplikasi Spotify di iPhone iOS 27 langsung ke pencarian lagu/artis/playlist tertentu.',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Judul lagu, artis, atau playlist yang dicari di Spotify iPhone.' }
      },
      required: ['query']
    }
  },
  {
    type: 'function',
    name: 'ios_media_control',
    description: 'Kontrol pemutaran media (Play/Pause, Next, Previous) di iPhone iOS 27.',
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['play_pause', 'next', 'prev'], description: 'Aksi media di iPhone.' }
      },
      required: ['action']
    }
  },
  // ===================== REMOTE LAPTOP WINDOWS (LAPTOP BRIDGE) =====================
  {
    type: 'function',
    name: 'laptop_open_web',
    description: 'Buka halaman web atau pencarian Google langsung di jendela Google Chrome di layar LAPTOP Windows bosku (butuh laptop menyala).',
    parameters: {
      type: 'object',
      properties: {
        url: { type: 'string', description: 'URL halaman web (isi jika ingin buka URL langsung).' },
        query: { type: 'string', description: 'Kata kunci pencarian Google (isi jika ingin mencari di Chrome laptop).' }
      }
    }
  },
  {
    type: 'function',
    name: 'laptop_play_spotify',
    description: 'Buka Spotify di LAPTOP Windows bosku (app Spotify Desktop atau Spotify Web di Chrome) dan cari/putar lagu tertentu.',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Judul lagu, artis, atau playlist.' },
        url: { type: 'string', description: 'Opsional link langsung open.spotify.com/track/...' },
        preferWeb: { type: 'boolean', description: 'true jika bosku minta buka di Spotify Web / Chrome laptop; false untuk app Spotify Desktop Windows.' }
      }
    }
  },
  {
    type: 'function',
    name: 'laptop_play_youtube',
    description: 'Buka YouTube di Chrome LAPTOP Windows bosku dan langsung putar video teratas untuk judul/lagu yang diminta. Set replaceTab=true jika bosku minta "ganti" atau "tutup ganti" agar menimpa tab YouTube yang sedang terbuka tanpa membuka tab dobel.',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Judul lagu atau video YouTube.' },
        url: { type: 'string', description: 'Opsional URL YouTube langsung.' },
        replaceTab: { type: 'boolean', description: 'true untuk mengganti/menimpa tab YouTube yang sedang terbuka (default true saat ganti lagu/video).' }
      }
    }
  },
  {
    type: 'function',
    name: 'laptop_close_tab',
    description: 'Tutup tab YouTube atau tab Chrome yang sedang aktif di LAPTOP Windows (mis. "tutup youtube", "tutup videonya", "tutup tab chrome").',
    parameters: {
      type: 'object',
      properties: {
        target: { type: 'string', enum: ['youtube', 'active'], description: '"youtube" untuk khusus menutup tab YouTube (aman tidak menutup WA), "active" untuk menutup tab Chrome aktif.' }
      }
    }
  },
  {
    type: 'function',
    name: 'laptop_browser_control',
    description: 'Remote kontrol tab & jendela Chrome yang sedang terbuka di LAPTOP Windows (TikTok, Instagram Reels, YouTube, web): unmute_player (tombol M), next_video (Down — WAJIB pakai ini untuk pindah video & auto-scroll TikTok/IG Reels/Shorts!), prev_video (Up), scroll_down (PageDown — hanya untuk halaman web artikel), scroll_up, play_pause_player (Space), fullscreen (F), maximize (□), minimize (—), restore, atau stop_scroll (hentikan auto-scroll berjeda). PENTING: Jika bosku menggabungkan perintah (mis. "max auto scroll" atau "full layar lalu next"), panggil `maximize` DULU lalu panggil `next_video` dengan `count` (mis. 10) dan `delaySeconds` (mis. 15-20 detik jika tidak disebut). Untuk "next" atau "auto scroll" di TikTok/IG, SELALU gunakan `next_video` (bukan `scroll_down`).',
    parameters: {
      type: 'object',
      properties: {
        command: {
          type: 'string',
          enum: ['unmute_player', 'next_video', 'prev_video', 'scroll_down', 'scroll_up', 'play_pause_player', 'fullscreen', 'maximize', 'minimize', 'restore', 'stop_scroll']
        },
        count: {
          type: 'number',
          description: 'Berapa kali pindah video/scroll (1-5 jika tanpa jeda, 1-20 jika pakai delaySeconds, default 1).'
        },
        delaySeconds: {
          type: 'number',
          description: 'Opsional jeda waktu antar-scroll dalam detik (3 sampai 120 detik, mis. 20 untuk "tiap 20 detik").'
        }
      },
      required: ['command']
    }
  },
  {
    type: 'function',
    name: 'laptop_media_control',
    description: 'Kontrol pemutaran media & volume speaker di LAPTOP Windows (play/pause, next, prev, mute, volume naik/turun, atau set_volume ke angka persen persis 0-100).',
    parameters: {
      type: 'object',
      properties: {
        command: { type: 'string', enum: ['play_pause', 'next', 'prev', 'mute', 'volume_up', 'volume_down', 'set_volume'] },
        level: { type: 'number', description: 'Khusus command="set_volume": angka volume persis 0 sampai 100 (mis. 20 untuk 20%, 100 untuk 100%).' }
      },
      required: ['command']
    }
  },
  {
    type: 'function',
    name: 'laptop_open_app',
    description: 'Buka aplikasi desktop aman di LAPTOP Windows (chrome, edge, spotify, vscode, notepad, calculator, explorer, whatsapp, word, excel, powerpoint).',
    parameters: {
      type: 'object',
      properties: {
        app: { type: 'string', enum: ['chrome', 'edge', 'spotify', 'vscode', 'notepad', 'calculator', 'explorer', 'whatsapp', 'word', 'excel', 'powerpoint'] }
      },
      required: ['app']
    }
  },
  {
    type: 'function',
    name: 'laptop_get_status',
    description: 'Cek status LAPTOP Windows (online/offline, persentase baterai, RAM terpakai, dan lama menyala).',
    parameters: { type: 'object', properties: {} }
  },
  {
    type: 'function',
    name: 'laptop_lock_screen',
    description: 'Kunci layar (Lock Screen) LAPTOP Windows bosku dari jarak jauh.',
    parameters: { type: 'object', properties: {} }
  },
  // ===================== TAHAP 2: GOOGLE ECOSYSTEM HUB =====================
  {
    type: 'function',
    name: 'gmail_list_inbox',
    description: 'Cek dan cari email di Gmail (Inbox Zero) termasuk info lampiran & deteksi promo.',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Query pencarian Gmail, mis. "in:inbox is:unread" atau "from:dosen".' },
        maxResults: { type: 'number', description: 'Jumlah email (default 10, maks 20).' }
      }
    }
  },
  {
    type: 'function',
    name: 'gmail_create_draft',
    description: 'Simpan draf balasan/email baru di Gmail (aman Level 1, tidak langsung dikirim).',
    parameters: {
      type: 'object',
      properties: {
        to: { type: 'string', description: 'Alamat email tujuan.' },
        subject: { type: 'string', description: 'Subjek email.' },
        body: { type: 'string', description: 'Isi pesan email.' },
        threadId: { type: 'string', description: 'Opsional threadId bila membalas email.' }
      },
      required: ['to', 'subject', 'body']
    }
  },
  {
    type: 'function',
    name: 'gmail_request_send_email',
    description: 'Minta konfirmasi keamanan Level 2 (YA/BATAL) sebelum mengirim email lewat Gmail.',
    parameters: {
      type: 'object',
      properties: {
        to: { type: 'string', description: 'Alamat email tujuan.' },
        subject: { type: 'string', description: 'Subjek email.' },
        body: { type: 'string', description: 'Isi pesan email.' },
        threadId: { type: 'string', description: 'Opsional threadId.' }
      },
      required: ['to', 'subject', 'body']
    }
  },
  {
    type: 'function',
    name: 'gmail_request_archive_promos',
    description: 'Minta konfirmasi Level 2 (YA/BATAL) sebelum mengarsipkan massal email promo di Inbox Gmail.',
    parameters: {
      type: 'object',
      properties: {
        maxResults: { type: 'number', description: 'Maksimal email promo yang diarsipkan (default 30).' }
      }
    }
  },
  {
    type: 'function',
    name: 'drive_search_files',
    description: 'Cari file atau folder di Google Drive milik bosku. Jika bosku meminta link 1 file tertentu, isi query spesifik dan balas HANYA dengan 1 link file yang diminta (JANGAN kirim daftar semua file lain!).',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Kata kunci nama atau isi file spesifik.' },
        maxResults: { type: 'number', description: 'Jumlah hasil (default 5; gunakan 3 saat mencari 1 file spesifik).' }
      }
    }
  },
  {
    type: 'function',
    name: 'drive_upload_file',
    description: 'Unggah (masukkan/upload/simpan) file yang baru saja dikirim, di-reply, atau baru saja dikonversi/dibuat bot di chat ini langsung ke Google Drive lalu kembalikan HANYA 1 link file yang baru diunggah.',
    parameters: {
      type: 'object',
      properties: {
        fileName: { type: 'string', description: 'Opsional nama file kustom di Drive.' },
        folderName: { type: 'string', description: 'Opsional nama folder tujuan di Google Drive (otomatis dibuat jika belum ada).' }
      }
    }
  },
  {
    type: 'function',
    name: 'drive_send_file_to_wa',
    description: 'Unduh file dari Google Drive berdasarkan fileId dan kirim filenya langsung ke chat WhatsApp bosku.',
    parameters: {
      type: 'object',
      properties: {
        fileId: { type: 'string', description: 'ID file Google Drive dari hasil drive_search_files.' }
      },
      required: ['fileId']
    }
  },
  {
    type: 'function',
    name: 'drive_create_folder',
    description: 'Buat folder baru di Google Drive.',
    parameters: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Nama folder baru.' }
      },
      required: ['name']
    }
  },
  {
    type: 'function',
    name: 'calendar_list_events',
    description: 'Lihat daftar jadwal kuliah/rapat/deadline di Google Calendar untuk N hari ke depan.',
    parameters: {
      type: 'object',
      properties: {
        days: { type: 'number', description: 'Jumlah hari ke depan (default 7).' }
      }
    }
  },
  {
    type: 'function',
    name: 'calendar_create_event',
    description: 'Tambahkan jadwal acara/rapat/deadline baru ke Google Calendar.',
    parameters: {
      type: 'object',
      properties: {
        summary: { type: 'string', description: 'Judul acara.' },
        startIso: { type: 'string', description: 'Waktu mulai ISO 8601 (mis. 2026-12-26T19:30:00+07:00).' },
        endIso: { type: 'string', description: 'Waktu selesai ISO 8601 (opsional, default +1 jam).' },
        location: { type: 'string', description: 'Lokasi acara (opsional).' },
        description: { type: 'string', description: 'Catatan tambahan (opsional).' }
      },
      required: ['summary', 'startIso']
    }
  },
  {
    type: 'function',
    name: 'docs_create',
    description: 'Buat dokumen Google Docs baru (mis. notulen rapat, ringkasan materi, draf surat) lalu kembalikan link Docs.',
    parameters: {
      type: 'object',
      properties: {
        title: { type: 'string', description: 'Judul Google Docs.' },
        content: { type: 'string', description: 'Isi teks dokumen.' }
      },
      required: ['title', 'content']
    }
  },
  {
    type: 'function',
    name: 'docs_read',
    description: 'Baca isi teks dari Google Docs berdasarkan link atau documentId.',
    parameters: {
      type: 'object',
      properties: {
        documentIdOrUrl: { type: 'string', description: 'Link URL Google Docs atau documentId.' }
      },
      required: ['documentIdOrUrl']
    }
  },
  // ===================== TAHAP 2: WA OUTBOUND, KONTAK & RINGKAS GRUP =====================
  {
    type: 'function',
    name: 'wa_list_contacts',
    description: 'Lihat daftar seluruh kontak yang tersimpan di Buku Kontak Bot (nama, alias, dan nomor WA).',
    parameters: { type: 'object', properties: {} }
  },
  {
    type: 'function',
    name: 'wa_save_contact',
    description: 'Simpan atau perbarui kontak di Buku Kontak Bot (nama + nomor WA) agar pengiriman pesan berikutnya ke kontak ini cukup sebut nama dan langsung terkirim tanpa tanya YA.',
    parameters: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Nama kontak (mis. "Zena", "Naila", "Dosen Basis Data").' },
        phone: { type: 'string', description: 'Nomor WhatsApp (08xx / 628xx / +628xx).' },
        aliases: {
          type: 'array',
          items: { type: 'string' },
          description: 'Opsional nama panggilan/alias tambahan.'
        },
        notes: { type: 'string', description: 'Catatan singkat opsional (mis. "teman kelompok Pohon Biji Satu").' }
      },
      required: ['name', 'phone']
    }
  },
  {
    type: 'function',
    name: 'wa_delete_contact',
    description: 'Hapus kontak dari Buku Kontak Bot berdasarkan nama atau nomor telepon.',
    parameters: {
      type: 'object',
      properties: {
        nameOrPhone: { type: 'string', description: 'Nama atau nomor kontak yang akan dihapus.' }
      },
      required: ['nameOrPhone']
    }
  },
  {
    type: 'function',
    name: 'wa_list_groups',
    description: 'Sinkronkan & tampilkan daftar seluruh grup WhatsApp aktif yang diikuti akun bosku beserta jumlah anggota/pesannya.',
    parameters: { type: 'object', properties: {} }
  },
  {
    type: 'function',
    name: 'wa_get_group_messages',
    description: 'Ambil riwayat pesan terbaru dari grup WhatsApp tertentu untuk diringkas (info penting, tugas, link).',
    parameters: {
      type: 'object',
      properties: {
        groupQuery: { type: 'string', description: 'Nama sebagian grup atau JID grup.' },
        hours: { type: 'number', description: 'Rentang jam terakhir (default 24).' },
        limit: { type: 'number', description: 'Maks pesan diambil (default 50).' }
      }
    }
  },
  {
    type: 'function',
    name: 'wa_request_send_message',
    description: 'Kirim pesan WhatsApp ke 1 kontak/grup/nomor tujuan. Jika tujuan adalah kontak tersimpan di Buku Kontak atau grup WA aktif, pesan LANGSUNG TERKIRIM otomatis. Jika nomor baru/asing yang belum disimpan, meminta konfirmasi YA (Level 2) terlebih dahulu.',
    parameters: {
      type: 'object',
      properties: {
        target: { type: 'string', description: 'Nama kontak di Buku Kontak, nama grup WA aktif, atau nomor WA (08xx/628xx).' },
        message: { type: 'string', description: 'Isi pesan yang akan dikirim.' }
      },
      required: ['target', 'message']
    }
  },
  {
    type: 'function',
    name: 'wa_request_send_drive_file',
    description: 'Minta konfirmasi Level 2 (YA/BATAL) sebelum mengirim file dari Google Drive ke 1 nomor/grup WA lain.',
    parameters: {
      type: 'object',
      properties: {
        target: { type: 'string', description: 'Nomor WA (08xx/628xx) atau nama grup tujuan.' },
        fileId: { type: 'string', description: 'ID file Google Drive.' },
        caption: { type: 'string', description: 'Caption opsional saat mengirim file.' }
      },
      required: ['target', 'fileId']
    }
  },
  {
    type: 'function',
    name: 'wa_request_schedule_message',
    description: 'Minta konfirmasi Level 2 (YA/BATAL) sebelum menjadwalkan pesan WA untuk dikirim pada jam tertentu.',
    parameters: {
      type: 'object',
      properties: {
        target: { type: 'string', description: 'Nomor WA atau nama grup tujuan.' },
        message: { type: 'string', description: 'Isi pesan.' },
        sendAtIso: { type: 'string', description: 'Waktu kirim ISO 8601 (mis. 2026-12-26T07:00:00+07:00).' }
      },
      required: ['target', 'message', 'sendAtIso']
    }
  },
  // ===================== TAHAP 4: BROWSER CLOUD & WEB WATCHER =====================
  {
    type: 'function',
    name: 'browser_open_url',
    description: 'Buka sebuah halaman web di server (Browser Cloud) dan baca isi teksnya untuk diringkas atau dianalisis.',
    parameters: {
      type: 'object',
      properties: {
        url: { type: 'string', description: 'URL halaman web publik (http/https).' }
      },
      required: ['url']
    }
  },
  {
    type: 'function',
    name: 'browser_screenshot',
    description: 'Buka halaman web menggunakan Chromium headless di server, ambil screenshot PNG, lalu kirim gambarnya langsung ke WhatsApp bosku.',
    parameters: {
      type: 'object',
      properties: {
        url: { type: 'string', description: 'URL halaman web publik.' },
        fullPage: { type: 'boolean', description: 'true untuk tangkap seluruh panjang halaman, false untuk layar utama.' }
      },
      required: ['url']
    }
  },
  {
    type: 'function',
    name: 'browser_export_pdf',
    description: 'Cetak halaman web menjadi dokumen PDF (A4) di server lalu kirim PDF-nya ke WhatsApp bosku.',
    parameters: {
      type: 'object',
      properties: {
        url: { type: 'string', description: 'URL halaman web publik.' }
      },
      required: ['url']
    }
  },
  {
    type: 'function',
    name: 'web_watch_manage',
    description: 'Kelola Web Change Watcher 24/7 untuk memantau perubahan isi halaman web (pengumuman kampus, hasil seleksi, beasiswa).',
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['list', 'add', 'remove'] },
        url: { type: 'string', description: 'URL halaman (untuk action=add).' },
        label: { type: 'string', description: 'Label singkat halaman (untuk action=add).' },
        idOrIndex: { type: 'string', description: 'ID (WEB-...) atau nomor urut (untuk action=remove).' }
      },
      required: ['action']
    }
  },
  // ===================== TAHAP 4: AKADEMIK (ILMU 2 / SIAKAD / TUGAS) =====================
  {
    type: 'function',
    name: 'academic_set_config',
    description: 'Simpan konfigurasi URL portal Ilmu 2, SIAKAD, atau link iCal (.ics) Moodle Ilmu 2.',
    parameters: {
      type: 'object',
      properties: {
        ilmu2Url: { type: 'string', description: 'URL portal Ilmu 2.' },
        siakadUrl: { type: 'string', description: 'URL portal SIAKAD.' },
        icalUrl: { type: 'string', description: 'URL Export Calendar (.ics) dari Moodle / Ilmu 2.' }
      }
    }
  },
  {
    type: 'function',
    name: 'academic_sync_ical',
    description: 'Sinkronkan deadline tugas & jadwal terbaru dari link iCal (.ics) Ilmu 2 sekarang.',
    parameters: { type: 'object', properties: {} }
  },
  {
    type: 'function',
    name: 'academic_list_deadlines',
    description: 'Lihat daftar deadline tugas kuliah terdekat (gabungan Ilmu 2 iCal & tugas manual).',
    parameters: {
      type: 'object',
      properties: {
        days: { type: 'number', description: 'Rentang hari ke depan (default 14).' }
      }
    }
  },
  {
    type: 'function',
    name: 'academic_add_task',
    description: 'Catat tugas kuliah atau jadwal ujian baru beserta tenggat waktunya.',
    parameters: {
      type: 'object',
      properties: {
        title: { type: 'string', description: 'Judul tugas atau ujian.' },
        course: { type: 'string', description: 'Nama mata kuliah (opsional).' },
        dueIso: { type: 'string', description: 'Waktu deadline ISO 8601, mis. 2026-12-30T23:59:00+07:00.' },
        notes: { type: 'string', description: 'Catatan tambahan (opsional).' }
      },
      required: ['title', 'dueIso']
    }
  },
  {
    type: 'function',
    name: 'academic_complete_task',
    description: 'Tandai tugas kuliah manual sudah selesai berdasarkan ID (TGS-...), nomor urut, atau judul.',
    parameters: {
      type: 'object',
      properties: {
        idOrIndex: { type: 'string', description: 'ID tugas, nomor urut, atau potongan judul.' }
      },
      required: ['idOrIndex']
    }
  },
  {
    type: 'function',
    name: 'academic_sync_calendar',
    description: 'Sinkronkan semua deadline kuliah terdekat ke Google Calendar secara otomatis (anti-duplikat).',
    parameters: {
      type: 'object',
      properties: {
        days: { type: 'number', description: 'Jumlah hari ke depan (default 14).' }
      }
    }
  },
  // ===================== TAHAP 4: RADAR PELUANG, LOMBA & EXPIRY TRACKER =====================
  {
    type: 'function',
    name: 'opportunity_add',
    description: 'Simpan peluang lomba/hackathon/beasiswa/magang/pelatihan (mis. hasil ekstraksi poster IG atau info chat) ke Master Tracker + Google Sheet multi-tab + opsional Google Calendar.',
    parameters: {
      type: 'object',
      properties: {
        title: { type: 'string', description: 'Nama lomba / beasiswa / magang / pelatihan.' },
        category: { type: 'string', enum: ['lomba', 'hackathon', 'beasiswa', 'magang', 'pelatihan', 'remote_job', 'event'] },
        topic: { type: 'string', description: 'Topik minat agar masuk ke tab tabel topik yang sesuai (mis. Data Science, Machine Learning, Magang Data Analyst).' },
        organizer: { type: 'string', description: 'Penyelenggara acara.' },
        deadline: { type: 'string', description: 'Deadline terakhir pendaftaran format YYYY-MM-DD.' },
        fee: { type: 'string', description: 'Biaya pendaftaran (mis. Gratis, Rp 50.000).' },
        requirements: { type: 'string', description: 'Ringkasan syarat singkat.' },
        link: { type: 'string', description: 'Link sumber/info utama.' },
        registrationLink: { type: 'string', description: 'Link formulir pendaftaran langsung (mis. forms.gle / bit.ly / halaman daftar).' },
        guidebookLink: { type: 'string', description: 'Link guidebook / buku panduan / juknis (mis. Drive PDF / bit.ly guidebook).' },
        source: { type: 'string', description: 'Sumber: poster_ig, radar_ig, radar_web, atau manual.' },
        addToCalendar: { type: 'boolean', description: 'true untuk otomatis tambah pengingat ke Google Calendar jika tanggal deadline ada.' }
      },
      required: ['title']
    }
  },
  {
    type: 'function',
    name: 'opportunity_list',
    description: 'Lihat daftar peluang lomba, hackathon, magang, & beasiswa aktif di Master Tracker urut deadline terdekat.',
    parameters: {
      type: 'object',
      properties: {
        category: { type: 'string', description: 'Filter kategori opsional (lomba, hackathon, beasiswa, magang, event).' }
      }
    }
  },
  {
    type: 'function',
    name: 'opportunity_update_status',
    description: 'Perbarui status pendaftaran sebuah peluang di Master Tracker (Baru, Tertarik, Proses Daftar, Sudah Daftar, Selesai).',
    parameters: {
      type: 'object',
      properties: {
        idOrIndex: { type: 'string', description: 'ID peluang (OPP-...), nomor urut, atau judul.' },
        status: { type: 'string', description: 'Status baru.' }
      },
      required: ['idOrIndex', 'status']
    }
  },
  {
    type: 'function',
    name: 'opportunity_sync_sheet',
    description: 'Ekspor / perbarui seluruh data Master Tracker Peluang menjadi Google Spreadsheet di Google Drive lalu kembalikan link-nya.',
    parameters: { type: 'object', properties: {} }
  },
  {
    type: 'function',
    name: 'opportunity_radar_scan',
    description: 'Jalankan Radar Peluang sekarang untuk memindai topik minat (portal resmi + indeks publik Instagram + RSS), LANGSUNG memasukkan semua temuan baru (anti-duplikat) ke Master Tracker & Google Spreadsheet, lalu kembalikan ringkasan + link Google Sheet.',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Topik spesifik opsional (kosongkan untuk memindai seluruh topik minat user).' },
        allTopics: { type: 'boolean', description: 'true untuk langsung memindai SEMUA topik minat sekaligus dan masukkan ke Google Sheet.' }
      }
    }
  },
  {
    type: 'function',
    name: 'opportunity_manage_topics',
    description: 'Lihat, tambah, atau ubah daftar minat/topik Radar Peluang (hingga 25 topik). Gunakan action="add" saat user ingin MENAMBAH topik baru tanpa menghapus topik lama, action="set" untuk mengganti seluruh daftar, action="get" untuk melihat daftar.',
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['get', 'add', 'set'] },
        topics: { type: 'string', description: 'Daftar topik minat dipisahkan koma.' }
      },
      required: ['action']
    }
  },
  {
    type: 'function',
    name: 'opportunity_auto_harvest',
    description: 'Atur atau cek status Radar Auto-Harvest 24/7 yang otomatis terus mencari peluang tiap 2 jam dan langsung menambahkannya ke Google Sheet secara senyap (tanpa spam WA).',
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['status', 'enable', 'disable', 'run_now'] }
      },
      required: ['action']
    }
  },
  {
    type: 'function',
    name: 'expiry_add',
    description: 'Tambahkan pengingat masa berlaku ke Expiry Tracker (KTP/SIM/STNK/KTM, domain/hosting, langganan aplikasi, garansi, bayar kos/UKT).',
    parameters: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Nama item/langganan/dokumen.' },
        expiryDate: { type: 'string', description: 'Tanggal jatuh tempo format YYYY-MM-DD.' },
        category: { type: 'string', description: 'Kategori: dokumen, langganan, domain, garansi, kampus, lainnya.' },
        notes: { type: 'string', description: 'Catatan opsional.' }
      },
      required: ['name', 'expiryDate']
    }
  },
  {
    type: 'function',
    name: 'expiry_list',
    description: 'Lihat daftar item Expiry Tracker urut paling dekat jatuh temponya.',
    parameters: { type: 'object', properties: {} }
  },
  {
    type: 'function',
    name: 'expiry_remove',
    description: 'Hapus item dari Expiry Tracker berdasarkan ID (EXP-...), nomor urut, atau nama.',
    parameters: {
      type: 'object',
      properties: {
        idOrIndex: { type: 'string', description: 'ID, nomor urut, atau nama item.' }
      },
      required: ['idOrIndex']
    }
  },
  // ===================== TAHAP 5: KONVERTER FILE 1:1 & CREATIVE STUDIO =====================
  {
    type: 'function',
    name: 'file_convert',
    description: 'Konversi file asli yang baru dikirim/di-reply user SECARA PERSIS 1:1 tanpa mengubah isi, teks, gambar, atau struktur sedikit pun (Word/PPT/Excel/Foto -> PDF, PDF -> Word .docx via LibreOffice, pisah halaman PDF, atau Video -> MP3/kompres). WAJIB gunakan tool ini saat user minta ubah/jadikan format file — JANGAN gunakan creative_generate_docx!',
    parameters: {
      type: 'object',
      properties: {
        targetFormat: {
          type: 'string',
          enum: ['pdf', 'docx', 'split_pdf', 'mp3', 'compress_video'],
          description: 'Format hasil konversi yang diminta user.'
        },
        pageSpec: {
          type: 'string',
          description: 'Khusus targetFormat="split_pdf": rentang halaman mis. "1-3" atau "2,4,6".'
        }
      },
      required: ['targetFormat']
    }
  },
  {
    type: 'function',
    name: 'docx_edit_image',
    description: 'Edit ukuran & posisi gambar atau tanda tangan (TTD) yang ada di dalam file Microsoft Word (.docx) yang baru dikirim/di-reply TANPA mengubah 1 huruf pun isi teks suratnya! Bisa mengecilkan/membesarkan ukuran, mengubah mode menjadi Behind Text (agar tidak mendorong teks "Pemohon," ke samping), mengatur perataan/pergeseran posisi dalam cm, dan opsional langsung mengonversi hasilnya ke PDF.',
    parameters: {
      type: 'object',
      properties: {
        targetQuery: {
          type: 'string',
          description: 'Kata kunci teks di sekitar gambar/TTD yang ingin diedit (mis. "Naila", "Pemohon", "tanda tangan").'
        },
        imageIndex: {
          type: 'number',
          description: 'Opsional nomor urut gambar di dokumen (1 = pertama, -1 = terakhir).'
        },
        scalePercent: {
          type: 'number',
          description: 'Opsional skala ukuran dalam persen (mis. 50 untuk perkecil 50%, 70 untuk 70%).'
        },
        widthCm: {
          type: 'number',
          description: 'Opsional lebar target dalam cm (mis. 3.2 untuk tanda tangan rapi).'
        },
        heightCm: {
          type: 'number',
          description: 'Opsional tinggi target dalam cm.'
        },
        wrapMode: {
          type: 'string',
          enum: ['behind', 'in_front', 'inline'],
          description: 'Mode posisi teks: "behind" (Behind Text — paling rapi untuk TTD agar tidak mendorong teks), "in_front", atau "inline".'
        },
        align: {
          type: 'string',
          enum: ['left', 'center', 'right'],
          description: 'Opsional perataan horizontal (left/center/right).'
        },
        offsetXCm: {
          type: 'number',
          description: 'Opsional geser posisi horizontal dalam cm dari tepi kiri kolom (mis. 1.5).'
        },
        offsetYCm: {
          type: 'number',
          description: 'Opsional geser posisi vertikal dalam cm dari paragraf (positif = turun, negatif = naik, mis. 0.5).'
        },
        alsoConvertPdf: {
          type: 'boolean',
          description: 'Set true jika user juga meminta hasil akhirnya langsung dijadikan PDF.'
        }
      }
    }
  },
  {
    type: 'function',
    name: 'creative_generate_pptx',
    description: 'Buatkan file presentasi PowerPoint (.pptx) bergaya editorial/studio (layout bervariasi, anti-AI-slop, otomatis meniru palet & gaya jika user melampirkan foto referensi) lalu langsung kirim file .pptx ke WhatsApp.',
    parameters: {
      type: 'object',
      properties: {
        topic: { type: 'string', description: 'Judul atau topik presentasi.' },
        slideCount: { type: 'number', description: 'Jumlah total slide (3-14, default 6).' },
        style: {
          type: 'string',
          enum: ['editorial_paper', 'swiss_bold', 'clean_light', 'warm_sage', 'studio_mono'],
          description: 'Gaya visual anti-slop (default editorial_paper; otomatis mengikuti foto referensi jika user mengirim contoh).'
        },
        extraInstructions: { type: 'string', description: 'Instruksi tambahan opsional.' }
      },
      required: ['topic']
    }
  },
  {
    type: 'function',
    name: 'creative_generate_docx',
    description: 'Buatkan file dokumen Microsoft Word (.docx) rapi bergaya profesional/akademik (tabel, kotak sorotan, anti-klise AI, otomatis mengikuti aksen warna jika ada foto referensi) lalu langsung kirim ke WhatsApp.',
    parameters: {
      type: 'object',
      properties: {
        topic: { type: 'string', description: 'Judul atau topik dokumen.' },
        docType: { type: 'string', description: 'Jenis dokumen: laporan, makalah, surat, proposal, catatan.' },
        style: {
          type: 'string',
          enum: ['editorial_paper', 'swiss_bold', 'clean_light', 'warm_sage', 'studio_mono'],
          description: 'Gaya aksen dokumen (default editorial_paper).'
        },
        extraInstructions: { type: 'string', description: 'Instruksi tambahan opsional.' }
      },
      required: ['topic']
    }
  },
  {
    type: 'function',
    name: 'creative_design_visual',
    description: 'Buatkan desain visual PNG bergaya editorial/studio non-AI-slop (Poster Portrait, Instagram Carousel multi-slide, IG Square, YouTube Thumbnail, atau Story Cover). Otomatis meniru palet warna, mode terang/gelap & gaya tipografi dari foto referensi bila user melampirkan/me-reply contoh!',
    parameters: {
      type: 'object',
      properties: {
        format: { type: 'string', enum: ['poster', 'carousel', 'square', 'thumbnail', 'story'], description: 'Jenis desain visual.' },
        topic: { type: 'string', description: 'Judul, pesan utama, atau topik desain.' },
        slideCount: { type: 'number', description: 'Jumlah slide khusus format carousel (2-5, default 3).' },
        style: {
          type: 'string',
          enum: ['editorial_paper', 'swiss_bold', 'clean_light', 'warm_sage', 'studio_mono'],
          description: 'Gaya desain (default editorial_paper).'
        }
      },
      required: ['format', 'topic']
    }
  },
  {
    type: 'function',
    name: 'creative_video_promo',
    description: 'Render video motion MP4 (9:16 Reels/TikTok/Shorts atau 16:9 horizontal) bergaya editorial dengan gerak halus Ken Burns via Chromium + FFmpeg. Otomatis meniru palet warna & vibe jika user melampirkan/me-reply foto referensi!',
    parameters: {
      type: 'object',
      properties: {
        title: { type: 'string', description: 'Judul utama video.' },
        points: { type: 'string', description: 'Poin-poin isi dipisahkan tanda titik koma (;).' },
        orientation: { type: 'string', enum: ['vertical', 'horizontal'], description: 'vertical (9:16 Reels/TikTok) atau horizontal (16:9).' },
        style: {
          type: 'string',
          enum: ['editorial_paper', 'swiss_bold', 'clean_light', 'warm_sage', 'studio_mono'],
          description: 'Gaya visual video (default editorial_paper).'
        }
      },
      required: ['title']
    }
  },
  {
    type: 'function',
    name: 'creative_content_draft',
    description: 'Buatkan draf script video Reels/TikTok, caption carousel IG, postingan LinkedIn, atau artikel blog/portofolio sesuai Brand Kit bosku.',
    parameters: {
      type: 'object',
      properties: {
        platform: { type: 'string', enum: ['linkedin', 'tiktok', 'reels', 'instagram', 'blog', 'portofolio'] },
        topic: { type: 'string', description: 'Topik konten.' },
        notes: { type: 'string', description: 'Catatan atau sudut pandang opsional.' }
      },
      required: ['platform', 'topic']
    }
  },
  {
    type: 'function',
    name: 'creative_brand_kit',
    description: 'Lihat atau perbarui Personal Brand Kit bosku (nama brand, handle @, tagline, warna utama/aksen hex, dan gaya bahasa).',
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['get', 'set'] },
        name: { type: 'string' },
        handle: { type: 'string' },
        tagline: { type: 'string' },
        primaryColor: { type: 'string' },
        accentColor: { type: 'string' },
        tone: { type: 'string' }
      },
      required: ['action']
    }
  },
  {
    type: 'function',
    name: 'creative_canva_list',
    description: 'Lihat daftar desain Canva milik bosku (bila CANVA_ACCESS_TOKEN aktif).',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Kata kunci pencarian opsional.' }
      }
    }
  },
  {
    type: 'function',
    name: 'creative_figma_inspect',
    description: 'Inspeksi file/frame Figma dari URL atau ekspor node Figma menjadi gambar PNG ke WhatsApp (bila FIGMA_ACCESS_TOKEN aktif).',
    parameters: {
      type: 'object',
      properties: {
        urlOrKey: { type: 'string', description: 'URL Figma atau fileKey.' },
        exportPng: { type: 'boolean', description: 'true untuk langsung ekspor node ke PNG.' },
        nodeId: { type: 'string', description: 'Node ID opsional.' }
      },
      required: ['urlOrKey']
    }
  },
  {
    type: 'function',
    name: 'creative_github_publish',
    description: 'Publikasikan artikel Markdown ke repo GitHub Blog/Portofolio bosku (Level 2 — WAJIB konfirmasi YA).',
    parameters: {
      type: 'object',
      properties: {
        title: { type: 'string', description: 'Judul artikel.' },
        markdownContent: { type: 'string', description: 'Isi lengkap artikel Markdown.' },
        filePath: { type: 'string', description: 'Path file opsional (mis. posts/artikel-ai.md).' }
      },
      required: ['title', 'markdownContent']
    }
  },
  {
    type: 'function',
    name: 'creative_ios_handoff',
    description: 'Kirim caption & buka aplikasi editing/medsos (CapCut, VN, InShot, Alight Motion, Instagram, TikTok) di iPhone via iOS 27 Bridge.',
    parameters: {
      type: 'object',
      properties: {
        app: { type: 'string', enum: ['capcut', 'vn', 'inshot', 'alightmotion', 'instagram', 'tiktok'] },
        caption: { type: 'string', description: 'Caption yang ingin disalin/dibawa ke HP.' }
      },
      required: ['app']
    }
  }
];

export class GeminiBrain {
  constructor({
    apiKey,
    model = 'gemini-helium',
    audioModel = 'gemini-3.5-flash-lite',
    fallbackModel = 'gemini-3.5-flash-lite',
    timeoutMs = 25_000
  }) {
    this.apiKey = (apiKey || '').trim();
    this.model = model;
    this.audioModel = audioModel || fallbackModel || model;
    this.fallbackModel = fallbackModel || model;
    this.timeoutMs = timeoutMs;
    this.client = this.apiKey
      ? new GoogleGenAI({ apiKey: this.apiKey, httpOptions: { timeout: timeoutMs } })
      : null;
    this.lastInteractionByChat = new Map(); // chatJid -> { id, model }
  }

  isConfigured() {
    return Boolean(this.client);
  }

  resetChat(chatJid) {
    this.lastInteractionByChat.delete(chatJid);
  }

  getGenerationConfig(modelName) {
    // Gunakan thinking_level: 'low' untuk Gemini 4 / Helium agar respons chat WA jauh lebih cepat
    if (/^gemini-(?:helium|4-)/i.test(modelName)) {
      return { thinking_level: 'low' };
    }
    return undefined;
  }

  async createWithFallback({ chatJid, preferredModel, input, systemInstruction, tools, useHistory = true }) {
    const candidates = [preferredModel];
    if (this.fallbackModel && !candidates.includes(this.fallbackModel)) {
      candidates.push(this.fallbackModel);
    }

    let lastErr;
    for (const modelName of candidates) {
      const saved = useHistory ? this.lastInteractionByChat.get(chatJid) : null;
      const prevId = saved && saved.model === modelName ? saved.id : undefined;
      const genConfig = this.getGenerationConfig(modelName);

      try {
        const response = await this.client.interactions.create({
          model: modelName,
          input,
          ...(systemInstruction ? { system_instruction: systemInstruction } : {}),
          ...(tools ? { tools } : {}),
          ...(genConfig ? { generation_config: genConfig } : {}),
          ...(prevId ? { previous_interaction_id: prevId } : {}),
          ...(useHistory ? {} : { store: false })
        });
        if (useHistory && response?.id) {
          this.lastInteractionByChat.set(chatJid, { id: response.id, model: modelName });
        }
        return { response, modelUsed: modelName };
      } catch (err) {
        // Jika gagal saat pakai previous_interaction_id, coba 1x ulang sesi bersih pada model yang sama
        if (prevId && !/timeout|503|429|high demand/i.test(err?.message || '')) {
          this.lastInteractionByChat.delete(chatJid);
          try {
            const retryResp = await this.client.interactions.create({
              model: modelName,
              input,
              ...(systemInstruction ? { system_instruction: systemInstruction } : {}),
              ...(tools ? { tools } : {}),
              ...(genConfig ? { generation_config: genConfig } : {})
            });
            if (useHistory && retryResp?.id) {
              this.lastInteractionByChat.set(chatJid, { id: retryResp.id, model: modelName });
            }
            return { response: retryResp, modelUsed: modelName };
          } catch (retryErr) {
            lastErr = retryErr;
          }
        } else {
          lastErr = err;
        }
        console.warn(`[AI] Model ${modelName} gagal (${lastErr?.message || lastErr}). Mencoba fallback...`);
      }
    }

    throw lastErr || new Error('Gagal menghubungi Gemini API.');
  }

  /**
   * Cek koneksi cepat ke Gemini API (untuk scripts/test-gemini.js).
   */
  async ping() {
    if (!this.client) {
      throw new Error('GEMINI_API_KEY belum diisi di .env.');
    }
    const { response, modelUsed } = await this.createWithFallback({
      chatJid: '__ping__',
      preferredModel: this.model,
      input: 'Balas singkat: OK',
      useHistory: false
    });
    return {
      ok: true,
      model: modelUsed,
      text: extractTextFromInteraction(response)
    };
  }

  /**
   * Pencarian web real-time gratis (Bing RSS + Google News ID RSS + DuckDuckGo HTML)
   * lalu dirangkum rapi oleh Gemini biasa (menghindari 429 kuota google_search Free Tier).
   */
  async searchWeb(query, { rawResultsOnly = false, extraInstruction = '' } = {}) {
    const cleanQuery = String(query || '').trim();
    const results = await freeWebSearch(cleanQuery, { maxItems: 10 });
    if (rawResultsOnly) {
      return results;
    }

    if (results.length > 0) {
      const formattedList = results
        .map((r, i) => `${i + 1}. ${r.title}\n   Link: ${r.link || '-'}${r.snippet ? `\n   Ringkasan: ${r.snippet}` : ''}${r.publishedAt ? `\n   Tanggal: ${r.publishedAt}` : ''}`)
        .join('\n');

      if (!this.client) {
        return formattedList;
      }

      try {
        const prompt = [
          extraInstruction || `Ringkas hasil pencarian web berikut secara jelas dan rapi dalam bahasa Indonesia untuk WhatsApp terkait: "${cleanQuery}".`,
          'Gunakan HANYA data & link dari hasil pencarian di bawah ini (jangan mengarang link). Sertakan link sumber di tiap poin.',
          '',
          formattedList
        ].join('\n');

        const { response } = await this.createWithFallback({
          chatJid: '__search__',
          preferredModel: this.model,
          input: prompt,
          useHistory: false
        });
        return extractTextFromInteraction(response) || formattedList;
      } catch {
        // Jika Gemini sedang sibuk, tetap kirim daftar hasil pencarian mentah agar user tetap dapat link!
        return formattedList;
      }
    }

    // Fallback terakhir: Gemini built-in google_search (jika paid tier aktif)
    if (!this.client) {
      return 'Tidak ada hasil pencarian yang ditemukan.';
    }
    try {
      const { response } = await this.createWithFallback({
        chatJid: '__search__',
        preferredModel: this.model,
        input: `Cari informasi terbaru dan ringkas secara jelas dalam bahasa Indonesia (sertakan poin penting & sumber/link bila tersedia) untuk: ${cleanQuery}`,
        tools: [{ type: 'google_search' }],
        useHistory: false
      });
      return extractTextFromInteraction(response) || 'Tidak ada hasil pencarian yang ditemukan.';
    } catch {
      return `Maaf bosku, belum ditemukan hasil web untuk "${cleanQuery}". Coba pakai kata kunci yang lebih singkat (mis. \`/radar hackathon mahasiswa\`).`;
    }
  }

  /**
   * Bangun array content multimodal untuk Interactions API.
   */
  buildInputParts({ text, media, quotedText, modeName, location, contacts }) {
    const parts = [];
    const promptLines = [];

    if (modeName) {
      promptLines.push(`[Mode aktif user: ${modeName}]`);
    }
    if (quotedText) {
      promptLines.push(`[User me-reply pesan sebelumnya: """${quotedText}"""]`);
    }
    if (location) {
      promptLines.push(
        `[User mengirim Lokasi GPS: lat=${location.latitude}, lng=${location.longitude}, nama="${location.name}", alamat="${location.address}"]`
      );
    }
    if (contacts?.length) {
      promptLines.push(
        `[User mengirim Kontak vCard: ${contacts.map((c) => c.displayName).join(', ')}]`
      );
    }
    if (text) {
      promptLines.push(text);
    } else if (media?.kind === 'audio') {
      promptLines.push(
        'Dengarkan Voice Note dari pengguna ini, pahami maksudnya (bisa 1 atau beberapa perintah sekaligus), jalankan tool yang sesuai bila perlu, lalu balas dengan ringkas dan jelas.'
      );
    } else if (media) {
      promptLines.push(`Analisis file ${media.kind} (${media.fileName || media.mimeType}) ini dan bantu pengguna.`);
    }

    if (promptLines.length > 0) {
      parts.push({ type: 'text', text: promptLines.join('\n\n') });
    }

    if (media?.base64) {
      if (media.kind === 'image') {
        parts.push({ type: 'image', data: media.base64, mime_type: media.mimeType });
      } else if (media.kind === 'audio') {
        parts.push({ type: 'audio', data: media.base64, mime_type: media.mimeType });
      } else if (media.kind === 'video') {
        parts.push({ type: 'video', data: media.base64, mime_type: media.mimeType });
      } else if (media.kind === 'document') {
        const lowerName = String(media.fileName || '').toLowerCase();
        const textExt = /\.(?:sql|txt|md|csv|tsv|json|xml|ya?ml|js|mjs|cjs|ts|tsx|jsx|py|java|c|cpp|h|hpp|cs|go|rs|php|rb|r|sh|bat|ps1|html?|css|scss|ini|toml|env|log|ipynb|ics)$/i.test(lowerName);
        const textLike =
          textExt ||
          /^(?:text\/|application\/(?:json|xml|x-sql|sql|javascript|x-javascript|x-sh|x-httpd-php|x-yaml))/.test(String(media.mimeType || '').toLowerCase());
        if (textLike && media.buffer) {
          const previewText = media.buffer.toString('utf8').slice(0, 60_000);
          parts.push({
            type: 'text',
            text: `[Isi file teks/kode ${media.fileName}]:\n\`\`\`\n${previewText}\n\`\`\``
          });
        } else {
          parts.push({ type: 'document', data: media.base64, mime_type: media.mimeType });
        }
      }
    }

    return parts;
  }

  /**
   * Chat utama multimodal + tool-calling loop.
   */
  async chat({ chatJid, text, media, quotedText, modeName, location, contacts, executeTool }) {
    if (!this.client) {
      return '⚠️ Otak AI Gemini belum aktif karena `GEMINI_API_KEY` belum diisi di `.env`. Fitur keuangan Fast-Path tetap berjalan normal!';
    }

    const inputParts = this.buildInputParts({ text, media, quotedText, modeName, location, contacts });
    if (inputParts.length === 0) {
      return '⚠️ Pesan kosong atau tipe media belum didukung.';
    }

    const preferredModel = media?.kind === 'audio' ? this.audioModel : this.model;
    console.log(`[AI] Memanggil ${preferredModel} (media=${media?.kind || 'none'})...`);

    let { response, modelUsed } = await this.createWithFallback({
      chatJid,
      preferredModel,
      input: inputParts,
      systemInstruction: SYSTEM_INSTRUCTION,
      tools: FUNCTION_TOOLS,
      useHistory: true
    });

    // Tool-calling loop (maks 5 putaran)
    let rounds = 0;
    const directReplies = [];
    while (rounds < 5) {
      const calls = extractFunctionCalls(response);
      if (calls.length === 0) break;
      rounds++;

      const resultsInput = [];
      for (const call of calls) {
        console.log(`[AI:tool] ${modelUsed} memanggil ${call.name}`);
        let toolOutput;
        try {
          toolOutput = await executeTool(call.name, call.arguments || {});
        } catch (err) {
          toolOutput = { ok: false, error: err?.message || String(err) };
        }

        if (toolOutput?.directReply) {
          directReplies.push(toolOutput.directReply);
        }

        resultsInput.push({
          type: 'function_result',
          name: call.name,
          call_id: call.id,
          result: typeof toolOutput === 'string' ? toolOutput : JSON.stringify(toolOutput)
        });
      }

      const genConfig = this.getGenerationConfig(modelUsed);
      response = await this.client.interactions.create({
        model: modelUsed,
        previous_interaction_id: response.id,
        system_instruction: SYSTEM_INSTRUCTION,
        tools: FUNCTION_TOOLS,
        ...(genConfig ? { generation_config: genConfig } : {}),
        input: resultsInput
      });

      if (response?.id) {
        this.lastInteractionByChat.set(chatJid, { id: response.id, model: modelUsed });
      }
    }

    const modelText = extractTextFromInteraction(response);
    if (directReplies.length > 0 && !modelText) {
      return directReplies.join('\n\n');
    }
    if (directReplies.length > 0 && directReplies.some((r) => r.includes('Konfirmasi Aksi (Keamanan Level 2)'))) {
      // Pastikan prompt konfirmasi Level 2 selalu muncul utuh apa adanya
      return directReplies.join('\n\n');
    }
    return modelText || '✅ Permintaan diproses.';
  }

  /**
   * Chat khusus Mode Grup Publik Aman (saat bot di-tag @mention atau di-reply di grup).
   * - Terisolasi dari memori DM pribadi pemilik bot (`group_pub:${groupJid}`)
   * - HANYA mengakses tool publik baca-saja (`search_web` & `check_link_safety`), TANPA tool pribadi!
   */
  async chatGroupPublic({ groupJid, groupName = '', senderName = 'Anggota', text = '', media = null, quotedText = '', executePublicTool }) {
    if (!this.client) {
      return '⚠️ AI belum aktif saat ini.';
    }

    const publicTools = FUNCTION_TOOLS.filter((t) => GROUP_PUBLIC_TOOL_NAMES.has(t.name));
    const header = `[Grup: "${groupName || groupJid}" | Penanya: ${senderName}]`;
    const combinedText = [header, text].filter(Boolean).join('\n');
    const inputParts = this.buildInputParts({
      text: combinedText,
      media,
      quotedText
    });
    if (inputParts.length === 0) {
      return 'Halo! Ada yang bisa saya bantu? Tag saya sambil tulis pertanyaannya ya 😊';
    }

    const sessionKey = `group_pub:${groupJid}`;
    const preferredModel = media?.kind === 'audio' ? this.audioModel : this.model;
    console.log(`[AI:GROUP] Memanggil ${preferredModel} untuk grup "${groupName || groupJid}" (media=${media?.kind || 'none'})...`);

    let { response, modelUsed } = await this.createWithFallback({
      chatJid: sessionKey,
      preferredModel,
      input: inputParts,
      systemInstruction: GROUP_PUBLIC_SYSTEM_INSTRUCTION,
      tools: publicTools,
      useHistory: true
    });

    let rounds = 0;
    const directReplies = [];
    while (rounds < 3) {
      const calls = extractFunctionCalls(response);
      if (calls.length === 0) break;
      rounds += 1;

      const resultsInput = [];
      for (const call of calls) {
        let toolOutput;
        if (!GROUP_PUBLIC_TOOL_NAMES.has(call.name)) {
          toolOutput = { ok: false, error: 'Akses ditolak: fitur pribadi tidak tersedia di grup.' };
        } else {
          try {
            console.log(`[AI:GROUP:tool] ${modelUsed} memanggil ${call.name}`);
            toolOutput = await executePublicTool(call.name, call.arguments || {});
          } catch (err) {
            toolOutput = { ok: false, error: err?.message || String(err) };
          }
        }
        if (toolOutput?.directReply) {
          directReplies.push(toolOutput.directReply);
        }
        resultsInput.push({
          type: 'function_result',
          name: call.name,
          call_id: call.id,
          result: typeof toolOutput === 'string' ? toolOutput : JSON.stringify(toolOutput)
        });
      }

      const genConfig = this.getGenerationConfig(modelUsed);
      response = await this.client.interactions.create({
        model: modelUsed,
        previous_interaction_id: response.id,
        system_instruction: GROUP_PUBLIC_SYSTEM_INSTRUCTION,
        tools: publicTools,
        ...(genConfig ? { generation_config: genConfig } : {}),
        input: resultsInput
      });

      if (response?.id) {
        this.lastInteractionByChat.set(sessionKey, { id: response.id, model: modelUsed });
      }
    }

    const modelText = extractTextFromInteraction(response);
    if (directReplies.length > 0 && !modelText) {
      return directReplies.join('\n\n');
    }
    return modelText || 'Maaf, saya belum bisa memproses pertanyaan itu. Coba ulangi dengan pertanyaan yang lebih spesifik ya!';
  }
}
