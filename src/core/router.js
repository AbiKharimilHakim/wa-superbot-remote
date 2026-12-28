/**
 * Router 3 Lapis Prioritas Super-Bot WhatsApp Multitasking:
 * 1. Keamanan Level 3 (Hard-Block) & Pending Approval (YA/BATAL Level 2)
 * 2. Pending Drop-and-Tanya, Control Plane (/status, /stop, /pagi, /tidur, /cari, dll.), Menu 0-8, & Finance Fast-Path (0 token AI)
 * 3. Gemini Multimodal Brain (Bahasa Natural, Voice Note Multi-Perintah, Foto Struk/Poster, Dokumen, Swipe-Reply)
 */

import { parseMessage, parseNominal } from '../modules/finance/parser.js';
import {
  formatClearReply,
  formatErrorReply,
  formatHelpReply,
  formatRecordedReply,
  formatRupiah,
  formatSummaryReply,
  formatUndoReply
} from '../modules/finance/formatter.js';
import { analyzeLinkHeuristics, freeWebSearch } from './geminiBrain.js';
import { MENU_MODES } from './menuManager.js';
import { inspectPdf, inspectZipBuffer } from '../modules/googleHub/fileProcessor.js';
import { resolveYouTubeWatchUrl, resolveSpotifyTrackUrl } from '../modules/laptopBridge/laptopBridge.js';
import { scanPosterQrCodes } from '../modules/opportunities/qrPosterScanner.js';
import { detectConversionIntent } from '../modules/creativeStudio/fileConverter.js';

function formatLinkSafetyReport(analysis) {
  const badge =
    analysis.verdict === 'BAHAYA_TINGGI' ? '🚨 *BAHAYA TINGGI — JANGAN DIKLIK!*'
      : analysis.verdict === 'WASPADA' ? '⚠️ *WASPADA — PERIKSA ULANG!*'
        : '✅ *RELATIF AMAN* (tetap hati-hati sebelum memasukkan data pribadi)';

  const lines = ['🛡️ *HASIL CEK KEAMANAN LINK (Anti-Phishing)*', '', badge];

  if (analysis.urls.length > 0) {
    lines.push('', `🔗 Link ditemukan: ${analysis.urls.slice(0, 3).join(', ')}`);
  }

  if (analysis.findings.length > 0) {
    lines.push('', '🔎 *Temuan:*');
    analysis.findings.forEach((f) => lines.push(`• ${f}`));
  } else {
    lines.push('', '• Tidak ditemukan pola phishing, domain tiruan, atau file `.apk` berbahaya.');
  }

  return lines.join('\n');
}

function formatMemoriesList(memories, title = '🧠 *SECOND BRAIN (Catatan Tersimpan)*') {
  if (!memories || memories.length === 0) {
    return `${title}\n\nBelum ada catatan tersimpan. Cukup bilang _"ingat kalau ..."_, atau kirim foto poster/lokasi untuk disimpan!`;
  }
  const lines = [title, ''];
  memories.forEach((m, i) => {
    const tagStr = m.tags?.length ? ` (#${m.tags.join(' #')})` : '';
    const dateStr = (m.createdAt || '').slice(0, 10);
    lines.push(`${i + 1}. *[${m.category}]* ${m.text}${tagStr}`);
    lines.push(`   _${m.id} • ${dateStr}_`);
  });
  lines.push('', 'Hapus catatan: `/hapus_ingatan <nomor atau ID>`');
  return lines.join('\n');
}

export class SuperBotRouter {
  constructor({
    config,
    store,
    sheets,
    brain,
    approvalGate,
    menuManager,
    watcher,
    iosBridge = null,
    laptopBridge = null,
    googleHub = null,
    waComms = null,
    browserCloud = null,
    academicHub = null,
    opportunitiesHub = null,
    creativeStudio = null,
    searchWebFn = null,
    sendTextToChat = null,
    sendDocumentToChat = null,
    sendImageToChat = null,
    sendVideoToChat = null,
    sendAudioToChat = null,
    getConnectionState
  }) {
    this.config = config;
    this.store = store;
    this.sheets = sheets;
    this.brain = brain;
    this.approvalGate = approvalGate;
    this.menuManager = menuManager;
    this.watcher = watcher;
    this.iosBridge = iosBridge;
    this.laptopBridge = laptopBridge;
    this.googleHub = googleHub;
    this.waComms = waComms;
    this.browserCloud = browserCloud;
    this.academicHub = academicHub;
    this.opportunitiesHub = opportunitiesHub;
    this.creativeStudio = creativeStudio;
    this.searchWebFn = searchWebFn || ((q) => freeWebSearch(q, { maxItems: 6 }));
    this.sendTextToChat = sendTextToChat;
    this.sendDocumentToChat = sendDocumentToChat;
    this.sendImageToChat = sendImageToChat;
    this.sendVideoToChat = sendVideoToChat;
    this.sendAudioToChat = sendAudioToChat;
    this.getConnectionState = getConnectionState || (() => 'unknown');
    this.lastMediaByChat = new Map(); // cache file terakhir per chat (15 menit) untuk konversi 1:1 akurat
  }

  rememberRecentMedia(chatJid, media) {
    if (!chatJid || !media?.buffer) return;
    if (media.buffer.length > 25 * 1024 * 1024) return;
    this.lastMediaByChat.set(chatJid, {
      buffer: Buffer.from(media.buffer),
      fileName: media.fileName || 'file',
      mimeType: media.mimeType || 'application/octet-stream',
      kind: media.kind || 'document',
      expiresAt: Date.now() + 15 * 60_000
    });
    if (this.lastMediaByChat.size > 12) {
      const oldestKey = this.lastMediaByChat.keys().next().value;
      this.lastMediaByChat.delete(oldestKey);
    }
  }

  getRecentMedia(chatJid) {
    const entry = this.lastMediaByChat.get(chatJid);
    if (!entry) return null;
    if (Date.now() > entry.expiresAt) {
      this.lastMediaByChat.delete(chatJid);
      return null;
    }
    return entry;
  }

  /**
   * Pindai semua QR Code di foto poster (Registration + Guidebook) & buka Linktree otomatis bila QR mengarah ke Linktree.
   */
  async buildPosterQrContext(imageBuffer) {
    try {
      const qrs = await scanPosterQrCodes(imageBuffer);
      if (!qrs || qrs.length === 0) return '';

      const lines = ['[QR Code Terdeteksi Otomatis di Gambar Poster — WAJIB pakai link persis ini untuk registrationLink/guidebookLink:]'];
      for (let i = 0; i < qrs.length; i++) {
        const q = qrs[i];
        lines.push(`${i + 1}. (${q.position}, tipe=${q.kind}) -> ${q.data}`);
        if (q.kind === 'link_hub' && this.opportunitiesHub) {
          const expanded = await this.opportunitiesHub.expandLinkHubIfNeeded(q.data, {
            browserCloud: this.browserCloud
          });
          if (expanded.registrationLink) {
            lines.push(`   ↳ Link Pendaftar (dari dalam Linktree): ${expanded.registrationLink}`);
          }
          if (expanded.guidebookLink) {
            lines.push(`   ↳ Link Guidebook (dari dalam Linktree): ${expanded.guidebookLink}`);
          }
        }
      }
      return lines.join('\n');
    } catch {
      return '';
    }
  }

  formatIosEnqueueReply(title, res) {
    const lines = [`📱 *${title}*`, `• ID Perintah : \`${res.command.id}\``];
    if (res.delivery.emailPush) {
      lines.push('• Pemicu Push : 🟢 Email `[IOS-CMD]` terkirim ke `@icloud.com` (iPhone otomatis jalan ~3–10 detik)');
    } else {
      lines.push('• Antrean     : 🟡 Tersimpan di endpoint `/api/ios/pending`');
      if (res.delivery.notes?.length) {
        lines.push(`• Catatan     : ${res.delivery.notes[0]}`);
      }
    }
    if (res.delivery.pushover) {
      lines.push('• Critical Alert : 🚨 Pushover sirene terkirim (tembus Silent/DND)');
    }
    return lines.join('\n');
  }

  formatLaptopEnqueueReply(title, res) {
    const lines = [`💻 *${title}*`, `• ID Perintah : \`${res.command.id}\``];
    if (res.online) {
      lines.push('• Status Laptop: 🟢 *Online* — langsung dijalankan di laptop ~1–3 detik!');
    } else {
      lines.push('• Status Laptop: 🔴 *Offline / sedang mati*');
      lines.push('• Catatan      : Perintah diantrekan (berlaku 5 menit) dan akan jalan otomatis jika laptop segera menyala. Atau bilang _"buka di HP"_ agar langsung terbuka di iPhone!');
    }
    return lines.join('\n');
  }

  buildStatusReply() {
    const memMb = (process.memoryUsage().rss / (1024 * 1024)).toFixed(1);
    const uptimeMin = Math.floor(process.uptime() / 60);
    const hours = Math.floor(uptimeMin / 60);
    const mins = uptimeMin % 60;
    const w = this.watcher.getStatusSummary();
    const memoryCount = this.store.getAllMemories().length;
    const logCount = this.store.getAuditLogs(200).length;
    const ios = this.iosBridge?.getStatusSummary?.();
    const laptop = this.laptopBridge?.getStatusSummary?.();
    const groupsCount = this.waComms?.listKnownGroups?.().length || 0;
    const autoReplyOn = this.waComms?.getAutoReplyState?.().enabled || false;
    const browserStat = this.browserCloud?.getStatusSummary?.();
    const acadStat = this.academicHub?.getPortalConfig?.();
    const oppStat = this.opportunitiesHub?.getStatusSummary?.();

    const watcherStatus = w.emergencyStopped
      ? '🛑 STOP DARURAT (ketik `/resume` untuk aktifkan lagi)'
      : w.paused
        ? '⏸️ Dijeda (`/resume` untuk lanjut)'
        : w.quietNow
          ? `🌙 Aktif (sedang Quiet Hours ${w.quietWindow})`
          : '🟢 Aktif 24/7';

    const iosStatus = !ios?.configured
      ? '🔴 Belum diisi IOS_BRIDGE_TOKEN'
      : ios.autoPushReady
        ? `🟢 Siap Zero-Tap (${ios.icloudEmail}, antre: ${ios.pendingCount})`
        : `🟡 Endpoint aktif (antre: ${ios.pendingCount}; isi IOS_ICLOUD_EMAIL + Google OAuth untuk auto-push)`;

    const browserStatus = browserStat?.chromiumAvailable
      ? `🟢 Chromium Siap · ${browserStat.watchCount} web dipantau`
      : `🟡 Mode HTTP (Chromium belum terdeteksi) · ${browserStat?.watchCount || 0} web dipantau`;

    const academicStatus = acadStat?.icalUrl
      ? `🟢 Ilmu 2 iCal aktif (${acadStat.cachedIcalCount} event, ${acadStat.activeManualTasks} tugas manual)`
      : `🟡 Belum set iCal Ilmu 2 (${acadStat?.activeManualTasks || 0} tugas manual) · ketik \`/ilmu2\``;

    const laptopStatus = !laptop?.configured
      ? '🔴 Belum aktif'
      : laptop.online
        ? `🟢 Online (${laptop.hostname || 'Windows'})`
        : '⚪ Offline (laptop mati / agen belum jalan)';

    const csStat = this.creativeStudio?.getStatusSummary?.();
    const creativeStatus = csStat
      ? `🟢 PPTX/DOCX/CSV · Desain PNG ${csStat.design?.builtInRenderer ? 'ON' : 'OFF'} · FFmpeg ${csStat.video?.ffmpegAvailable ? 'ON' : 'OFF'}${csStat.design?.canvaApiConfigured ? ' · Canva' : ''}${csStat.design?.figmaApiConfigured ? ' · Figma' : ''}`
      : '⚪ Nonaktif';

    return [
      '⚙️ *STATUS SUPER-BOT 24/7 (FASE 5)*',
      '',
      `• WhatsApp      : ${this.getConnectionState()}`,
      `• Otak AI       : ${this.brain.isConfigured() ? `🟢 Gemini (\`${this.brain.model}\` / audio: \`${this.brain.audioModel}\`)` : '🔴 Belum diisi GEMINI_API_KEY'}`,
      `• Google Sheets : ${this.sheets.isConfigured() ? '🟢 Terkonfigurasi' : '🔴 Belum diisi APPS_SCRIPT_URL'}`,
      `• Google Hub    : ${this.googleHub?.isConfigured?.() ? '🟢 Gmail, Drive, Docs, Calendar aktif' : '🟡 Belum setup OAuth (`npm run setup:google`)'}`,
      `• iOS 27 Bridge : ${iosStatus}`,
      `• Laptop Bridge : ${laptopStatus}`,
      `• Browser Cloud : ${browserStatus}`,
      `• Akademik LMS  : ${academicStatus}`,
      `• Peluang/Expiry: ${oppStat?.opportunitiesCount || 0} peluang · ${oppStat?.expiryCount || 0} expiry · ${oppStat?.rssFeedsCount || 0} RSS`,
      `• CreativeStudio: ${creativeStatus}`,
      `• WA Comms      : ${groupsCount} grup terpantau · Auto-Reply: ${autoReplyOn ? '🟢 ON' : 'OFF'}`,
      `• Watcher 24/7  : ${watcherStatus} (${w.registeredCount} modul)`,
      `• Briefing Pagi : ${w.morningBriefing}`,
      `• Budget Guard  : ${w.monthlyBudgetLimit > 0 ? formatRupiah(w.monthlyBudgetLimit) + '/bln' : 'Nonaktif (`/budget <nominal>`)'}`,
      `• Second Brain  : ${memoryCount} catatan tersimpan`,
      `• Audit Log     : ${logCount} entri tercatat`,
      `• Server        : RAM ${memMb} MB · Uptime ${hours}j ${mins}m`
    ].join('\n');
  }

  /**
   * Executor untuk semua tool yang bisa dipanggil Gemini Function Calling.
   */
  async executeTool(chatJid, name, args = {}, ctx = {}) {
    if (name === 'record_transactions') {
      const rawItems = Array.isArray(args.items) ? args.items : [];
      const items = rawItems
        .map((it) => ({
          tipe: it.tipe === 'Masuk' ? 'Masuk' : 'Keluar',
          nominal: Math.round(Number(it.nominal) || 0),
          keterangan: String(it.keterangan || '-').trim(),
          pesanAsli: `[AI/Multimodal] ${it.tipe}: ${it.nominal} ${it.keterangan}`
        }))
        .filter((it) => it.nominal > 0);

      if (items.length === 0) {
        return { ok: false, error: 'Tidak ada nominal transaksi valid.' };
      }

      const res = await this.sheets.addTransactions(items);
      const budgetAlert = this.watcher.evaluateBudgetGuard(res.summary);
      this.store.appendAuditLog({
        level: 'LEVEL_1',
        module: 'finance',
        action: 'ai_record_transactions',
        status: 'ok',
        chatJid,
        detail: `${items.length} transaksi (${items.map((i) => `${i.tipe} ${i.nominal}`).join(', ')})`
      });
      return {
        ok: true,
        recorded: res.recorded,
        summary: res.summary,
        budgetAlert,
        formatted: formatRecordedReply(res.recorded, res.summary) + (budgetAlert ? `\n\n${budgetAlert}` : '')
      };
    }

    if (name === 'get_finance_summary') {
      const res = await this.sheets.getSummary();
      return {
        ok: true,
        spreadsheetUrl: this.config.financeSheetUrl || null,
        summary: res.summary,
        recent: res.recent
      };
    }

    if (name === 'undo_transactions') {
      const count = Math.max(1, Math.min(20, Number(args.count) || 1));
      const res = await this.sheets.undoLast(count);
      return { ok: true, deletedItems: res.deletedItems || [res.deleted], summary: res.summary };
    }

    if (name === 'request_clear_transactions') {
      const scope = args.scope === 'all' ? 'all' : 'month';
      const label = scope === 'all' ? '*SEMUA transaksi*' : '*semua transaksi BULAN INI*';
      const promptMsg = this.approvalGate.requestApproval({
        chatJid,
        module: 'finance',
        action: `clear_${scope}`,
        preview: `Menghapus ${label} di Google Sheet Keuangan.`,
        execute: async () => {
          const res = scope === 'all' ? await this.sheets.clearAll() : await this.sheets.clearMonth();
          return formatClearReply(res);
        }
      });
      return { ok: true, awaitingConfirmation: true, directReply: promptMsg };
    }

    if (name === 'save_memory') {
      const entry = this.store.addMemory({
        text: args.text,
        category: args.category || 'umum',
        tags: args.tags || [],
        sourceType: 'ai'
      });
      return { ok: true, memory: entry };
    }

    if (name === 'search_memory') {
      const results = this.store.searchMemories(args.query || '', 10);
      return { ok: true, count: results.length, results };
    }

    if (name === 'list_memories') {
      const limit = Math.max(1, Math.min(25, Number(args.limit) || 10));
      const results = this.store.getAllMemories().slice(0, limit);
      return { ok: true, count: results.length, results };
    }

    if (name === 'delete_memory') {
      const removed = this.store.deleteMemory(args.idOrIndex);
      if (!removed) return { ok: false, error: 'Catatan dengan ID/nomor tersebut tidak ditemukan.' };
      return { ok: true, removed };
    }

    if (name === 'web_search') {
      const text = await this.brain.searchWeb(args.query || '');
      return { ok: true, result: text };
    }

    if (name === 'check_link_safety') {
      const heuristic = analyzeLinkHeuristics(args.content || '');
      return { ok: true, heuristic };
    }

    if (name === 'get_system_status') {
      return { ok: true, statusText: this.buildStatusReply(), watcher: this.watcher.getStatusSummary() };
    }

    if (name === 'control_watcher') {
      if (args.action === 'pause') {
        this.watcher.pause(chatJid);
        return { ok: true, message: 'Watcher 24/7 dijeda.' };
      }
      if (args.action === 'resume') {
        this.watcher.resume(chatJid);
        return { ok: true, message: 'Watcher 24/7 diaktifkan kembali.' };
      }
      if (args.action === 'stop') {
        this.watcher.emergencyStop(chatJid);
        this.approvalGate.clearAll();
        return { ok: true, message: 'Tombol darurat /stop aktif: semua watcher & pending dihentikan.' };
      }
      if (args.action === 'set_budget') {
        const val = this.watcher.setMonthlyBudgetLimit(args.budgetAmount);
        return { ok: true, monthlyBudgetLimit: val };
      }
      return { ok: false, error: 'Aksi watcher tidak dikenal.' };
    }

    // ===================== TAHAP 2: iOS 27 ZERO-TAP TOOLS =====================
    if (name === 'ios_set_alarm') {
      if (!this.iosBridge) return { ok: false, error: 'Modul iOS Bridge tidak aktif.' };
      const res = await this.iosBridge.enqueueCommand({
        action: 'set_alarm',
        params: { time: String(args.time || '06:00').trim(), label: String(args.label || 'Alarm Super-Bot').trim() },
        chatJid
      });
      return { ok: true, ...res, formatted: this.formatIosEnqueueReply(`Alarm iPhone ${res.command.time} (${res.command.label})`, res) };
    }

    if (name === 'ios_disable_alarm') {
      if (!this.iosBridge) return { ok: false, error: 'Modul iOS Bridge tidak aktif.' };
      const time = String(args.time || '').trim();
      const res = await this.iosBridge.enqueueCommand({
        action: 'disable_alarm',
        params: { time, enabled: false },
        chatJid
      });
      const label = time ? `Matikan Alarm iPhone ${time}` : 'Matikan Semua Alarm Aktif iPhone';
      return { ok: true, ...res, formatted: this.formatIosEnqueueReply(label, res) };
    }

    if (name === 'ios_set_timer') {
      if (!this.iosBridge) return { ok: false, error: 'Modul iOS Bridge tidak aktif.' };
      const minutes = Math.max(1, Number(args.minutes) || 5);
      const res = await this.iosBridge.enqueueCommand({
        action: 'set_timer',
        params: { minutes, label: String(args.label || `Timer ${minutes} menit`).trim() },
        chatJid
      });
      return { ok: true, ...res, formatted: this.formatIosEnqueueReply(`Timer iPhone ${minutes} menit`, res) };
    }

    if (name === 'ios_set_focus') {
      if (!this.iosBridge) return { ok: false, error: 'Modul iOS Bridge tidak aktif.' };
      const mode = String(args.mode || 'Do Not Disturb').trim();
      const enabled = args.enabled !== undefined ? Boolean(args.enabled) : !/^(off|mati|matikan)$/i.test(mode);
      const res = await this.iosBridge.enqueueCommand({
        action: 'set_focus',
        params: { mode, enabled },
        chatJid
      });
      return { ok: true, ...res, formatted: this.formatIosEnqueueReply(`Focus Mode iPhone: ${mode} (${enabled ? 'ON' : 'OFF'})`, res) };
    }

    if (name === 'ios_find_phone') {
      if (!this.iosBridge) return { ok: false, error: 'Modul iOS Bridge tidak aktif.' };
      const res = await this.iosBridge.enqueueCommand({
        action: 'find_phone',
        params: { message: String(args.message || 'Bangun bosku! Super-Bot memanggil iPhone kamu!').trim() },
        chatJid
      });
      return { ok: true, ...res, formatted: this.formatIosEnqueueReply('Ping / Cari iPhone', res) };
    }

    if (name === 'ios_get_status') {
      if (!this.iosBridge) return { ok: false, error: 'Modul iOS Bridge tidak aktif.' };
      const res = await this.iosBridge.enqueueCommand({ action: 'get_status', params: {}, chatJid });
      return { ok: true, ...res, formatted: this.formatIosEnqueueReply('Minta Status Baterai, Wi-Fi & Lokasi iPhone', res) };
    }

    if (name === 'ios_add_reminder') {
      if (!this.iosBridge) return { ok: false, error: 'Modul iOS Bridge tidak aktif.' };
      const title = String(args.title || '').trim();
      const res = await this.iosBridge.enqueueCommand({
        action: 'add_reminder',
        params: { title, label: title },
        chatJid
      });
      return { ok: true, ...res, formatted: this.formatIosEnqueueReply(`Apple Reminder: ${title}`, res) };
    }

    if (name === 'ios_open_url') {
      if (!this.iosBridge) return { ok: false, error: 'Modul iOS Bridge tidak aktif.' };
      const rawUrl = String(args.url || '').trim();
      const url = /^(?:https?:|spotify:|youtube:)/i.test(rawUrl) ? rawUrl : `https://${rawUrl}`;
      const label = String(args.label || url).trim();
      const res = await this.iosBridge.enqueueCommand({
        action: 'open_url',
        params: { url, label },
        chatJid
      });
      return { ok: true, ...res, formatted: this.formatIosEnqueueReply(`Buka di iPhone: ${label}`, res) };
    }

    if (name === 'ios_play_spotify') {
      if (!this.iosBridge) return { ok: false, error: 'Modul iOS Bridge tidak aktif.' };
      const q = String(args.query || '').trim();
      const url = `spotify:search:${encodeURIComponent(q)}`;
      const res = await this.iosBridge.enqueueCommand({
        action: 'open_url',
        params: { url, label: `Spotify: ${q}`, openApp: 'Spotify' },
        chatJid
      });
      return { ok: true, ...res, formatted: this.formatIosEnqueueReply(`Buka Spotify iPhone: "${q}"`, res) };
    }

    if (name === 'ios_media_control') {
      if (!this.iosBridge) return { ok: false, error: 'Modul iOS Bridge tidak aktif.' };
      const mediaAction = String(args.action || 'play_pause').trim();
      const res = await this.iosBridge.enqueueCommand({
        action: 'media_control',
        params: { mediaAction, mode: mediaAction },
        chatJid
      });
      return { ok: true, ...res, formatted: this.formatIosEnqueueReply(`Kontrol Media iPhone: ${mediaAction}`, res) };
    }

    // ===================== REMOTE LAPTOP WINDOWS TOOLS =====================
    if (name === 'laptop_open_web') {
      if (!this.laptopBridge) return { ok: false, error: 'Modul Laptop Bridge tidak aktif.' };
      const url = String(args.url || '').trim();
      const query = String(args.query || '').trim();
      const isSearch = !url && Boolean(query);
      const res = this.laptopBridge.enqueueCommand({
        action: isSearch ? 'search_web' : 'open_url',
        params: isSearch ? { query } : { url: /^https?:\/\//i.test(url) ? url : `https://${url}` },
        chatJid
      });
      return {
        ok: true,
        ...res,
        formatted: this.formatLaptopEnqueueReply(isSearch ? `Cari di Chrome Laptop: "${query}"` : `Buka di Chrome Laptop: ${url}`, res)
      };
    }

    if (name === 'laptop_play_spotify') {
      if (!this.laptopBridge) return { ok: false, error: 'Modul Laptop Bridge tidak aktif.' };
      const query = String(args.query || '').trim();
      let url = String(args.url || '').trim();
      const preferWeb = Boolean(args.preferWeb);
      if (!url && query) {
        url = await resolveSpotifyTrackUrl(query);
      }
      const res = this.laptopBridge.enqueueCommand({
        action: 'play_spotify',
        params: { query, url, preferWeb },
        chatJid
      });
      const targetLabel = preferWeb ? 'Spotify Web (Chrome Laptop)' : 'Spotify Laptop';
      const note =
        '\n\n💡 _Catatan: Spotify Desktop Free hanya membuka halaman lagunya (perlu 1 klik Play di layar). Kalau mau **langsung bunyi otomatis tanpa klik**, kirim `/laptop yt ' +
        (query || 'judul lagu') +
        '`!_';
      return {
        ok: true,
        ...res,
        formatted: this.formatLaptopEnqueueReply(`Buka ${targetLabel}: "${query || url}"`, res) + note
      };
    }

    if (name === 'laptop_play_youtube') {
      if (!this.laptopBridge) return { ok: false, error: 'Modul Laptop Bridge tidak aktif.' };
      const query = String(args.query || '').trim();
      let url = String(args.url || '').trim();
      const replaceTab = args.replaceTab !== undefined ? Boolean(args.replaceTab) : true;
      if (!url && query) {
        url = await resolveYouTubeWatchUrl(query);
      }
      const res = this.laptopBridge.enqueueCommand({
        action: 'play_youtube',
        params: { query, url, replaceTab },
        chatJid
      });
      return {
        ok: true,
        ...res,
        formatted: this.formatLaptopEnqueueReply(`Putar YouTube di Chrome Laptop: "${query || url}"`, res)
      };
    }

    if (name === 'laptop_close_tab') {
      if (!this.laptopBridge) return { ok: false, error: 'Modul Laptop Bridge tidak aktif.' };
      const target = args.target === 'active' ? 'active' : 'youtube';
      const res = this.laptopBridge.enqueueCommand({
        action: 'close_tab',
        params: { target },
        chatJid
      });
      return {
        ok: true,
        ...res,
        formatted: this.formatLaptopEnqueueReply(target === 'youtube' ? 'Tutup Tab YouTube di Laptop' : 'Tutup Tab Chrome Aktif di Laptop', res)
      };
    }

    if (name === 'laptop_browser_control') {
      if (!this.laptopBridge) return { ok: false, error: 'Modul Laptop Bridge tidak aktif.' };
      const command = String(args.command || 'next_video').trim();
      const rawDelay = Math.round(Number(args.delaySeconds) || 0);
      const delaySeconds = rawDelay > 0 ? Math.max(3, Math.min(120, rawDelay)) : 0;
      const maxCount = delaySeconds > 0 ? 20 : 5;
      const count = Math.max(1, Math.min(maxCount, Math.round(Number(args.count) || 1)));
      const res = this.laptopBridge.enqueueCommand({
        action: 'browser_control',
        params: { command, count, delaySeconds },
        chatJid
      });
      const detail =
        command === 'stop_scroll'
          ? 'Hentikan Auto-Scroll Laptop'
          : delaySeconds > 0
            ? `Auto-Scroll Chrome: ${command} (${count}x tiap ${delaySeconds} detik)`
            : `Remote Chrome Laptop: ${command}${count > 1 ? ` (${count}x)` : ''}`;
      return {
        ok: true,
        ...res,
        formatted: this.formatLaptopEnqueueReply(detail, res)
      };
    }

    if (name === 'laptop_media_control') {
      if (!this.laptopBridge) return { ok: false, error: 'Modul Laptop Bridge tidak aktif.' };
      const command = String(args.command || 'play_pause').trim();
      const level = command === 'set_volume' ? Math.max(0, Math.min(100, Math.round(Number(args.level ?? 50)))) : undefined;
      const res = this.laptopBridge.enqueueCommand({
        action: 'media_control',
        params: command === 'set_volume' ? { command, level } : { command },
        chatJid
      });
      const label = command === 'set_volume' ? `Atur Volume Laptop ke ${level}%` : `Kontrol Media Laptop: ${command}`;
      return {
        ok: true,
        ...res,
        formatted: this.formatLaptopEnqueueReply(label, res)
      };
    }

    if (name === 'laptop_open_app') {
      if (!this.laptopBridge) return { ok: false, error: 'Modul Laptop Bridge tidak aktif.' };
      const app = String(args.app || '').toLowerCase().trim();
      const res = this.laptopBridge.enqueueCommand({
        action: 'open_app',
        params: { app },
        chatJid
      });
      return {
        ok: true,
        ...res,
        formatted: this.formatLaptopEnqueueReply(`Buka Aplikasi Laptop: ${app}`, res)
      };
    }

    if (name === 'laptop_get_status') {
      if (!this.laptopBridge) return { ok: false, error: 'Modul Laptop Bridge tidak aktif.' };
      const status = this.laptopBridge.getStatusSummary();
      if (!status.online) {
        return { ok: true, online: false, status, message: 'Laptop Windows sedang offline / mati.' };
      }
      const res = this.laptopBridge.enqueueCommand({ action: 'get_status', params: {}, chatJid });
      return {
        ok: true,
        ...res,
        formatted: this.formatLaptopEnqueueReply('Minta Status Baterai & RAM Laptop', res)
      };
    }

    if (name === 'laptop_lock_screen') {
      if (!this.laptopBridge) return { ok: false, error: 'Modul Laptop Bridge tidak aktif.' };
      const res = this.laptopBridge.enqueueCommand({ action: 'lock_screen', params: {}, chatJid });
      return {
        ok: true,
        ...res,
        formatted: this.formatLaptopEnqueueReply('Kunci Layar Laptop Windows', res)
      };
    }

    // ===================== TAHAP 2: GOOGLE ECOSYSTEM TOOLS =====================
    if (name === 'gmail_list_inbox') {
      if (!this.googleHub) return { ok: false, error: 'Modul Google Hub tidak aktif.' };
      const emails = await this.googleHub.listInbox({
        query: args.query || 'in:inbox',
        maxResults: args.maxResults || 10
      });
      return { ok: true, count: emails.length, emails };
    }

    if (name === 'gmail_create_draft') {
      if (!this.googleHub) return { ok: false, error: 'Modul Google Hub tidak aktif.' };
      return await this.googleHub.createDraft(args);
    }

    if (name === 'gmail_request_send_email') {
      if (!this.googleHub) return { ok: false, error: 'Modul Google Hub tidak aktif.' };
      const preview = [
        '📧 *Kirim Email via Gmail*',
        `• Kepada : ${args.to}`,
        `• Subjek : ${args.subject}`,
        `• Isi    : ${String(args.body || '').slice(0, 300)}`
      ].join('\n');
      const promptMsg = this.approvalGate.requestApproval({
        chatJid,
        module: 'googleHub',
        action: 'gmail_send',
        preview,
        execute: async () => {
          const res = await this.googleHub.sendEmail(args);
          return `✅ Email berhasil dikirim ke *${res.to}*!\n• Subjek: ${res.subject}`;
        }
      });
      return { ok: true, awaitingConfirmation: true, directReply: promptMsg };
    }

    if (name === 'gmail_request_archive_promos') {
      if (!this.googleHub) return { ok: false, error: 'Modul Google Hub tidak aktif.' };
      const maxResults = Math.max(1, Math.min(100, Number(args.maxResults) || 30));
      const promptMsg = this.approvalGate.requestApproval({
        chatJid,
        module: 'googleHub',
        action: 'gmail_archive_promos',
        preview: `Mengarsipkan hingga *${maxResults} email promo* dari Inbox Gmail (Inbox Zero).`,
        execute: async () => {
          const res = await this.googleHub.archivePromotions(maxResults);
          return `✅ Inbox Zero beres! *${res.archivedCount} email promo* berhasil diarsipkan.`;
        }
      });
      return { ok: true, awaitingConfirmation: true, directReply: promptMsg };
    }

    if (name === 'drive_search_files') {
      if (!this.googleHub) return { ok: false, error: 'Modul Google Hub tidak aktif.' };
      const files = await this.googleHub.searchDriveFiles({
        query: args.query || '',
        maxResults: args.maxResults || 10
      });
      return { ok: true, count: files.length, files };
    }

    if (name === 'drive_send_file_to_wa') {
      if (!this.googleHub) return { ok: false, error: 'Modul Google Hub tidak aktif.' };
      const file = await this.googleHub.downloadDriveFile(args.fileId, this.config.maxMediaMb * 1024 * 1024);
      if (this.sendDocumentToChat) {
        await this.sendDocumentToChat(chatJid, {
          buffer: file.buffer,
          fileName: file.name,
          mimeType: file.mimeType,
          caption: `📁 Dari Google Drive: *${file.name}*`
        });
      }
      return { ok: true, sent: true, name: file.name, sizeKb: Math.round(file.size / 1024), link: file.webViewLink };
    }

    if (name === 'drive_create_folder') {
      if (!this.googleHub) return { ok: false, error: 'Modul Google Hub tidak aktif.' };
      const folder = await this.googleHub.createDriveFolder({ name: args.name });
      return { ok: true, folder };
    }

    if (name === 'drive_upload_file') {
      if (!this.googleHub?.isConfigured?.()) {
        return { ok: false, error: 'Google Drive belum terhubung.' };
      }
      const sourceMedia =
        (ctx?.sourceMedia?.buffer ? ctx.sourceMedia : null) ||
        this.getRecentMedia(chatJid);
      if (!sourceMedia?.buffer) {
        return { ok: false, error: 'Tidak ada file yang ditemukan untuk diunggah. Kirim atau swipe-reply filenya lalu bilang "masukkan gdrive".' };
      }

      let folderId;
      let folderLabel = '';
      if (args.folderName) {
        const cleanFolder = String(args.folderName).trim();
        const found = await this.googleHub.searchDriveFiles({ query: cleanFolder, maxResults: 5 }).catch(() => []);
        const matchFolder = found.find(
          (f) => f.mimeType === 'application/vnd.google-apps.folder' && f.name.toLowerCase() === cleanFolder.toLowerCase()
        ) || found.find((f) => f.mimeType === 'application/vnd.google-apps.folder');
        if (matchFolder) {
          folderId = matchFolder.id;
          folderLabel = matchFolder.name;
        } else {
          const created = await this.googleHub.createDriveFolder({ name: cleanFolder });
          folderId = created.id;
          folderLabel = created.name;
        }
      }

      const finalName = String(args.fileName || sourceMedia.fileName || `upload-${Date.now()}`).trim();
      const uploaded = await this.googleHub.uploadDriveFile({
        buffer: sourceMedia.buffer,
        fileName: finalName,
        mimeType: sourceMedia.mimeType || 'application/octet-stream',
        ...(folderId ? { folderId } : {})
      });
      const sizeKb = Math.max(1, Math.round(sourceMedia.buffer.length / 1024));
      return {
        ok: true,
        file: uploaded,
        directReply: [
          '✅ *Berhasil dimasukkan ke Google Drive!*',
          `• File   : *${uploaded.name}* (${sizeKb} KB)`,
          folderLabel ? `• Folder : *${folderLabel}*` : '',
          `• Link   : ${uploaded.webViewLink}`
        ].filter(Boolean).join('\n')
      };
    }

    if (name === 'calendar_list_events') {
      if (!this.googleHub) return { ok: false, error: 'Modul Google Hub tidak aktif.' };
      const events = await this.googleHub.listCalendarEvents({ days: args.days || 7 });
      return { ok: true, count: events.length, events };
    }

    if (name === 'calendar_create_event') {
      if (!this.googleHub) return { ok: false, error: 'Modul Google Hub tidak aktif.' };
      return await this.googleHub.createCalendarEvent(args);
    }

    if (name === 'docs_create') {
      if (!this.googleHub) return { ok: false, error: 'Modul Google Hub tidak aktif.' };
      return await this.googleHub.createDocument({ title: args.title, content: args.content });
    }

    if (name === 'docs_read') {
      if (!this.googleHub) return { ok: false, error: 'Modul Google Hub tidak aktif.' };
      return await this.googleHub.readDocument(args.documentIdOrUrl);
    }

    // ===================== TAHAP 2: WA OUTBOUND, KONTAK & RINGKAS GRUP =====================
    if (name === 'wa_list_contacts') {
      if (!this.waComms) return { ok: false, error: 'Modul WA Comms tidak aktif.' };
      const contacts = this.waComms.listContacts();
      return { ok: true, count: contacts.length, contacts };
    }

    if (name === 'wa_save_contact') {
      if (!this.waComms) return { ok: false, error: 'Modul WA Comms tidak aktif.' };
      try {
        const saved = this.waComms.saveContact({
          name: args.name,
          phone: args.phone,
          aliases: args.aliases || [],
          notes: args.notes || ''
        });
        return {
          ok: true,
          contact: saved,
          note: `Kontak "${saved.name}" (${saved.phone}) tersimpan di Buku Kontak. Pengiriman pesan berikutnya ke kontak ini akan langsung dikirim tanpa konfirmasi YA.`
        };
      } catch (err) {
        return { ok: false, error: err?.message || String(err) };
      }
    }

    if (name === 'wa_delete_contact') {
      if (!this.waComms) return { ok: false, error: 'Modul WA Comms tidak aktif.' };
      const removed = this.waComms.deleteContact(args.nameOrPhone);
      if (!removed) return { ok: false, error: `Kontak "${args.nameOrPhone}" tidak ditemukan di Buku Kontak.` };
      return { ok: true, removed };
    }

    if (name === 'wa_list_groups') {
      if (!this.waComms) return { ok: false, error: 'Modul WA Comms tidak aktif.' };
      await this.waComms.refreshParticipatingGroups().catch(() => {});
      const groups = this.waComms.listKnownGroups();
      return { ok: true, count: groups.length, groups };
    }

    if (name === 'wa_get_group_messages') {
      if (!this.waComms) return { ok: false, error: 'Modul WA Comms tidak aktif.' };
      let data = this.waComms.getGroupMessages(args.groupQuery || '', {
        limit: args.limit || 50,
        hours: args.hours || 24
      });
      if (!data) {
        await this.waComms.refreshParticipatingGroups().catch(() => {});
        data = this.waComms.getGroupMessages(args.groupQuery || '', {
          limit: args.limit || 50,
          hours: args.hours || 24
        });
      }
      if (!data) {
        return { ok: false, error: 'Grup tidak ditemukan di daftar grup WhatsApp akun ini.' };
      }
      return { ok: true, groupName: data.name, count: data.messages.length, messages: data.messages };
    }

    if (name === 'wa_request_send_message') {
      if (!this.waComms) return { ok: false, error: 'Modul WA Comms tidak aktif.' };
      const resolved = await this.waComms.resolveTargetAsync(args.target);
      if (!resolved) {
        return { ok: false, error: `Tujuan "${args.target}" tidak dikenali. Gunakan nama kontak tersimpan, nama grup aktif tempat bot bergabung, atau nomor WA (08xx/628xx).` };
      }
      if (resolved.notRegistered) {
        return { ok: false, error: resolved.error };
      }

      // Guard anti-salah kirim: direct-send (tanpa YA) HANYA jika target tersimpan/grup DAN
      // pesan user saat ini memang secara eksplisit menyebut nama kontak/grup/nomor tujuan (bukan konteks upload Ilmu 2!).
      const userTextLower = String(ctx?.userText || '').toLowerCase();
      const targetExplicitlyNamed = (() => {
        if (!userTextLower) return true; // Pemanggilan tool langsung / unit test
        if (/\b(?:ilmu\s*2|ilmu2|siakad|moodle|submission)\b/i.test(userTextLower) && !/\b(?:grup|group|wa|whatsapp)\b/i.test(userTextLower)) {
          return false;
        }
        const labelClean = String(resolved.label || '')
          .toLowerCase()
          .replace(/^grup\s*"?|"$/g, '')
          .replace(/\s*\(\d+\)\s*$/, '')
          .trim();
        const rawTargetLower = String(args.target || '').toLowerCase().trim();
        const candidateNames = [
          labelClean,
          rawTargetLower,
          ...(Array.isArray(resolved.contact?.aliases) ? resolved.contact.aliases.map((a) => String(a).toLowerCase()) : [])
        ].filter((s) => s.length >= 2);
        if (candidateNames.some((n) => userTextLower.includes(n))) return true;
        // Cek kecocokan minimal 1 kata bermakna dari nama grup/kontak (panjang >= 3 huruf)
        const tokens = labelClean.split(/\s+/).filter((t) => t.length >= 3);
        if (tokens.some((t) => userTextLower.includes(t))) return true;
        if (resolved.isGroup && /\b(?:grup|group)\b/i.test(userTextLower)) return true;
        return false;
      })();

      // Kontak tersimpan di Buku Kontak atau Grup WA aktif (yang disebut eksplisit) -> LANGSUNG KIRIM tanpa tanya YA!
      if (resolved.trusted && targetExplicitlyNamed) {
        try {
          await this.waComms.sendOutboundText({
            targetJid: resolved.jid,
            text: args.message,
            waitForDelay: true
          });
          this.store?.appendAuditLog({
            level: 'LEVEL_1',
            module: 'waComms',
            action: 'send_message_trusted',
            status: 'sent',
            chatJid,
            detail: `${resolved.label}: ${String(args.message || '').slice(0, 140)}`
          });
          return {
            ok: true,
            sentDirectly: true,
            target: resolved.label,
            messagePreview: String(args.message || '').slice(0, 300)
          };
        } catch (err) {
          return { ok: false, error: `Gagal mengirim pesan ke ${resolved.label}: ${err?.message || String(err)}` };
        }
      }

      // Nomor asing/baru yang belum disimpan di Buku Kontak -> tetap pakai Keamanan Level 2 (YA)
      const preview = [
        '📤 *Kirim Pesan WhatsApp (Nomor Baru)*',
        `• Tujuan : *${resolved.label}*`,
        `• Pesan  : ${String(args.message || '').slice(0, 400)}`,
        '',
        '_Tip: Simpan ke Buku Kontak (`/kontak tambah <nama> <nomor>`) supaya lain kali langsung terkirim tanpa tanya `ya`._'
      ].join('\n');
      const promptMsg = this.approvalGate.requestApproval({
        chatJid,
        module: 'waComms',
        action: 'send_message',
        preview,
        execute: async () => {
          await this.waComms.sendOutboundText({ targetJid: resolved.jid, text: args.message, waitForDelay: true });
          return `✅ Pesan berhasil dikirim ke *${resolved.label}*!`;
        }
      });
      return { ok: true, awaitingConfirmation: true, directReply: promptMsg };
    }

    if (name === 'wa_request_send_drive_file') {
      if (!this.waComms || !this.googleHub) {
        return { ok: false, error: 'Butuh modul WA Comms & Google Drive aktif.' };
      }
      const resolved = await this.waComms.resolveTargetAsync(args.target);
      if (!resolved) {
        return { ok: false, error: `Tujuan "${args.target}" tidak dikenali.` };
      }
      if (resolved.notRegistered) {
        return { ok: false, error: resolved.error };
      }

      if (resolved.trusted) {
        try {
          const file = await this.googleHub.downloadDriveFile(args.fileId, this.config.maxMediaMb * 1024 * 1024);
          await this.waComms.sendOutboundDocument({
            targetJid: resolved.jid,
            buffer: file.buffer,
            fileName: file.name,
            mimeType: file.mimeType,
            caption: args.caption || '',
            waitForDelay: true
          });
          return { ok: true, sentDirectly: true, target: resolved.label, fileName: file.name };
        } catch (err) {
          return { ok: false, error: `Gagal mengirim file ke ${resolved.label}: ${err?.message || String(err)}` };
        }
      }

      const preview = [
        '📤 *Kirim File Google Drive ke WhatsApp (Nomor Baru)*',
        `• Tujuan  : *${resolved.label}*`,
        `• File ID : \`${args.fileId}\``,
        args.caption ? `• Caption : ${args.caption}` : ''
      ].filter(Boolean).join('\n');
      const promptMsg = this.approvalGate.requestApproval({
        chatJid,
        module: 'waComms',
        action: 'send_drive_file',
        preview,
        execute: async () => {
          const file = await this.googleHub.downloadDriveFile(args.fileId, this.config.maxMediaMb * 1024 * 1024);
          await this.waComms.sendOutboundDocument({
            targetJid: resolved.jid,
            buffer: file.buffer,
            fileName: file.name,
            mimeType: file.mimeType,
            caption: args.caption || '',
            waitForDelay: true
          });
          return `✅ File *${file.name}* berhasil dikirim ke *${resolved.label}*!`;
        }
      });
      return { ok: true, awaitingConfirmation: true, directReply: promptMsg };
    }

    if (name === 'wa_request_schedule_message') {
      if (!this.waComms) return { ok: false, error: 'Modul WA Comms tidak aktif.' };
      const resolved = await this.waComms.resolveTargetAsync(args.target);
      if (!resolved) {
        return { ok: false, error: `Tujuan "${args.target}" tidak dikenali.` };
      }
      if (resolved.notRegistered) {
        return { ok: false, error: resolved.error };
      }
      if (resolved.trusted) {
        const item = this.waComms.scheduleMessage({
          targetJid: resolved.jid,
          targetLabel: resolved.label,
          text: args.message,
          sendAtIso: args.sendAtIso
        });
        return { ok: true, scheduledDirectly: true, item };
      }
      const preview = [
        '⏰ *Jadwalkan Pesan WhatsApp*',
        `• Tujuan : *${resolved.label}*`,
        `• Waktu  : ${args.sendAtIso}`,
        `• Pesan  : ${String(args.message || '').slice(0, 300)}`
      ].join('\n');
      const promptMsg = this.approvalGate.requestApproval({
        chatJid,
        module: 'waComms',
        action: 'schedule_message',
        preview,
        execute: async () => {
          const item = this.waComms.scheduleMessage({
            targetJid: resolved.jid,
            targetLabel: resolved.label,
            text: args.message,
            sendAtIso: args.sendAtIso
          });
          return `✅ Pesan terjadwal (\`${item.id}\`) untuk *${resolved.label}* pada ${item.sendAt}!`;
        }
      });
      return { ok: true, awaitingConfirmation: true, directReply: promptMsg };
    }

    // ===================== TAHAP 4: BROWSER CLOUD & WEB WATCHER TOOLS =====================
    if (name === 'browser_open_url') {
      if (!this.browserCloud) return { ok: false, error: 'Modul Browser Cloud tidak aktif.' };
      const page = await this.browserCloud.openPage(args.url, { maxChars: 9000 });
      return { ok: true, ...page };
    }

    if (name === 'browser_screenshot') {
      if (!this.browserCloud) return { ok: false, error: 'Modul Browser Cloud tidak aktif.' };
      const shot = await this.browserCloud.takeScreenshot(args.url, { fullPage: Boolean(args.fullPage) });
      if (this.sendImageToChat) {
        const warn = shot.challengeDetected ? '\n⚠️ Halaman tampak menampilkan verifikasi anti-bot/CAPTCHA.' : '';
        await this.sendImageToChat(chatJid, {
          buffer: shot.buffer,
          caption: `🌐 *Screenshot:* ${shot.title}\n🔗 ${shot.finalUrl}${warn}`
        });
      }
      return {
        ok: true,
        sentImage: true,
        title: shot.title,
        finalUrl: shot.finalUrl,
        challengeDetected: shot.challengeDetected
      };
    }

    if (name === 'browser_export_pdf') {
      if (!this.browserCloud) return { ok: false, error: 'Modul Browser Cloud tidak aktif.' };
      const pdf = await this.browserCloud.exportPdf(args.url);
      if (this.sendDocumentToChat) {
        await this.sendDocumentToChat(chatJid, {
          buffer: pdf.buffer,
          fileName: pdf.fileName,
          mimeType: pdf.mimeType,
          caption: `📄 *PDF Halaman Web:* ${pdf.title}\n🔗 ${pdf.finalUrl}`
        });
      }
      return {
        ok: true,
        sentPdf: true,
        title: pdf.title,
        fileName: pdf.fileName,
        finalUrl: pdf.finalUrl
      };
    }

    if (name === 'web_watch_manage') {
      if (!this.browserCloud) return { ok: false, error: 'Modul Browser Cloud tidak aktif.' };
      if (args.action === 'list') {
        const list = this.browserCloud.listWatches();
        return { ok: true, count: list.length, watches: list };
      }
      if (args.action === 'add') {
        const res = await this.browserCloud.addWatch({ url: args.url, label: args.label || '' });
        return { ok: true, ...res };
      }
      if (args.action === 'remove') {
        const removed = this.browserCloud.removeWatch(args.idOrIndex);
        if (!removed) return { ok: false, error: 'Halaman pantauan tidak ditemukan.' };
        return { ok: true, removed };
      }
      return { ok: false, error: 'Aksi web_watch_manage tidak dikenal.' };
    }

    // ===================== TAHAP 4: AKADEMIK (ILMU 2 / SIAKAD) TOOLS =====================
    if (name === 'academic_set_config') {
      if (!this.academicHub) return { ok: false, error: 'Modul Akademik tidak aktif.' };
      const cfg = this.academicHub.setPortalConfig({
        ilmu2Url: args.ilmu2Url,
        siakadUrl: args.siakadUrl,
        icalUrl: args.icalUrl
      });
      return { ok: true, config: cfg };
    }

    if (name === 'academic_sync_ical') {
      if (!this.academicHub) return { ok: false, error: 'Modul Akademik tidak aktif.' };
      return await this.academicHub.syncIcal();
    }

    if (name === 'academic_list_deadlines') {
      if (!this.academicHub) return { ok: false, error: 'Modul Akademik tidak aktif.' };
      const list = this.academicHub.listUpcomingDeadlines({ days: args.days || 14 });
      return { ok: true, count: list.length, deadlines: list };
    }

    if (name === 'academic_add_task') {
      if (!this.academicHub) return { ok: false, error: 'Modul Akademik tidak aktif.' };
      const task = this.academicHub.addManualTask({
        title: args.title,
        course: args.course || '',
        dueIso: args.dueIso,
        notes: args.notes || ''
      });
      return { ok: true, task };
    }

    if (name === 'academic_complete_task') {
      if (!this.academicHub) return { ok: false, error: 'Modul Akademik tidak aktif.' };
      const done = this.academicHub.completeTask(args.idOrIndex);
      if (!done) return { ok: false, error: 'Tugas tidak ditemukan.' };
      return { ok: true, task: done };
    }

    if (name === 'academic_sync_calendar') {
      if (!this.academicHub || !this.googleHub) return { ok: false, error: 'Modul Akademik / Google Calendar tidak aktif.' };
      return await this.academicHub.syncToGoogleCalendar(this.googleHub, { days: args.days || 14 });
    }

    // ===================== TAHAP 4: PELUANG, RADAR & EXPIRY TOOLS =====================
    if (name === 'opportunity_add') {
      if (!this.opportunitiesHub) return { ok: false, error: 'Modul Peluang tidak aktif.' };
      const item = this.opportunitiesHub.addOpportunity(args);
      let calendarLink = null;
      let sheetUrl = null;
      if (args.addToCalendar && item.deadline && this.googleHub?.isConfigured?.()) {
        try {
          const ev = await this.googleHub.createCalendarEvent({
            summary: `[Deadline ${item.category.toUpperCase()}] ${item.title}`,
            startIso: `${item.deadline}T09:00:00+07:00`,
            endIso: `${item.deadline}T10:00:00+07:00`,
            description: `Penyelenggara: ${item.organizer || '-'}\nBiaya: ${item.fee || '-'}\nLink Pendaftar: ${item.registrationLink || item.link || '-'}\nLink Guidebook: ${item.guidebookLink || '-'}\nSyarat:\n${item.requirements || '-'}`
          });
          calendarLink = ev.link || null;
        } catch {
          // Abaikan jika calendar gagal sementara
        }
      }
      if (this.googleHub?.isConfigured?.()) {
        try {
          const synced = await this.opportunitiesHub.syncMasterSheet(this.googleHub);
          sheetUrl = synced.url || null;
        } catch {
          // Abaikan jika sync Sheet gagal sementara
        }
      }
      return { ok: true, opportunity: item, calendarLink, sheetUrl };
    }

    if (name === 'opportunity_list') {
      if (!this.opportunitiesHub) return { ok: false, error: 'Modul Peluang tidak aktif.' };
      const list = this.opportunitiesHub.listOpportunities({ category: args.category || '' });
      return { ok: true, count: list.length, opportunities: list };
    }

    if (name === 'opportunity_update_status') {
      if (!this.opportunitiesHub) return { ok: false, error: 'Modul Peluang tidak aktif.' };
      const updated = this.opportunitiesHub.updateOpportunityStatus(args.idOrIndex, args.status);
      if (!updated) return { ok: false, error: 'Peluang tidak ditemukan.' };
      return { ok: true, opportunity: updated };
    }

    if (name === 'opportunity_sync_sheet') {
      if (!this.opportunitiesHub || !this.googleHub) return { ok: false, error: 'Modul Peluang / Google Drive tidak aktif.' };
      const res = await this.opportunitiesHub.syncMasterSheet(this.googleHub);
      const tabInfo = res.sheetCount ? `\n• Jumlah tab tabel: *${res.sheetCount} tab* (Ringkasan + All Lomba + All Magang + per topik)` : '';
      return {
        ...res,
        directReply: [
          '📊 *Google Sheet Master Tracker Peluang (Siap Buka!)*',
          `• Peluang aktif : *${res.count} peluang* (semua deadline ≥ hari ini)${tabInfo}`,
          `• 🔗 Link Sheet : ${res.url}`,
          '',
          'Ketik `/radar` kapan saja untuk panen peluang baru sekarang, atau biarkan bot update otomatis tiap 2 jam!'
        ].join('\n')
      };
    }

    if (name === 'opportunity_radar_scan') {
      if (!this.opportunitiesHub) return { ok: false, error: 'Modul Peluang tidak aktif.' };
      const allCount = this.opportunitiesHub.getRadarTopics().length;
      const res = await this.opportunitiesHub.autoHarvestToSheet({
        searchFn: this.searchWebFn,
        googleHub: this.googleHub,
        brain: this.brain,
        browserCloud: this.browserCloud,
        topicsOverride: args.query ? [args.query] : null,
        maxTopicsPerRun: args.allTopics ? Math.min(25, Math.max(4, allCount)) : Math.min(8, Math.max(4, allCount)),
        includeInstagram: true
      });
      const lines = [
        '🚀 *RADAR PELUANG SELESAI & MASUK GOOGLE SHEET!*',
        `• Topik dipindai : ${res.scannedTopics.join(', ')}`,
        `• Temuan valid   : *+${res.addedCount} peluang* (wajib deadline ≥ hari ini)`,
        res.skippedExpiredCount ? `• Dibuang/lampau : ${res.skippedExpiredCount} kandidat lewat/tanpa tanggal` : '',
        res.prunedCount ? `• Dibersihkan    : ${res.prunedCount} baris lama dihapus dari Sheet` : '',
        `• Total di Sheet : *${res.totalCount} peluang aktif*`
      ].filter(Boolean);
      if (res.sheetUrl) {
        lines.push(`• 📊 Link Sheet  : ${res.sheetUrl}`);
      }
      if (res.addedSample?.length > 0) {
        lines.push('', '✨ *Contoh temuan terbaru:*');
        res.addedSample.forEach((it, i) => {
          lines.push(`${i + 1}. [${it.category.toUpperCase()}] *${it.title}*`);
        });
      }
      lines.push('', '🤖 _Radar Auto-Harvest 24/7 aktif — bot terus mencari tiap 2 jam & otomatis menambah ke Google Sheet tanpa spam WA!_');
      return { ok: true, ...res, directReply: lines.join('\n') };
    }

    if (name === 'opportunity_manage_topics') {
      if (!this.opportunitiesHub) return { ok: false, error: 'Modul Peluang tidak aktif.' };
      if (args.action === 'add' && args.topics) {
        const topics = this.opportunitiesHub.addRadarTopics(args.topics);
        return {
          ok: true,
          topics,
          formatted: `✅ *Minat Radar ditambahkan (total ${topics.length} topik):*\n${topics.map((t, i) => `${i + 1}. ${t}`).join('\n')}\n\nBot otomatis terus mencari semua topik ini tiap 2 jam dan memasukkannya ke Google Sheet!`
        };
      }
      if (args.action === 'set' && args.topics) {
        const topics = this.opportunitiesHub.setRadarTopics(args.topics);
        return {
          ok: true,
          topics,
          formatted: `✅ *Minat Radar Peluang diperbarui (${topics.length} topik):*\n${topics.map((t, i) => `${i + 1}. ${t}`).join('\n')}\n\nBot otomatis terus mencari semua topik ini tiap 2 jam dan memasukkannya ke Google Sheet!`
        };
      }
      const topics = this.opportunitiesHub.getRadarTopics();
      return {
        ok: true,
        topics,
        formatted: `🎯 *Minat Radar Peluang saat ini (${topics.length} topik):*\n${topics.map((t, i) => `${i + 1}. ${t}`).join('\n')}\n\nTambah: \`/radar tambah topik baru\` · Ganti semua: \`/radar topik ...\``
      };
    }

    if (name === 'opportunity_auto_harvest') {
      if (!this.opportunitiesHub) return { ok: false, error: 'Modul Peluang tidak aktif.' };
      if (args.action === 'enable') {
        this.opportunitiesHub.setAutoHarvestEnabled(true);
        return { ok: true, enabled: true, formatted: '✅ *Radar Auto-Harvest 24/7 AKTIF!* Bot otomatis mencari peluang tiap 2 jam dan langsung menambah ke Google Sheet tanpa spam WA.' };
      }
      if (args.action === 'disable') {
        this.opportunitiesHub.setAutoHarvestEnabled(false);
        return { ok: true, enabled: false, formatted: '⏸️ *Radar Auto-Harvest 24/7 dijeda.* Ketik `/radar auto on` untuk menyalakan lagi.' };
      }
      if (args.action === 'run_now') {
        const allCount = this.opportunitiesHub.getRadarTopics().length;
        const res = await this.opportunitiesHub.autoHarvestToSheet({
          searchFn: this.searchWebFn,
          googleHub: this.googleHub,
          brain: this.brain,
          browserCloud: this.browserCloud,
          maxTopicsPerRun: Math.min(25, Math.max(4, allCount)),
          includeInstagram: true
        });
        return {
          ok: true,
          ...res,
          formatted: `✅ *Panen Radar selesai!*\n• Ditambahkan : *+${res.addedCount} peluang baru*\n• Total Sheet : *${res.totalCount} baris*${res.sheetUrl ? `\n• 📊 Google Sheet: ${res.sheetUrl}` : ''}`
        };
      }
      const st = this.opportunitiesHub.getStatusSummary();
      return {
        ok: true,
        status: st,
        formatted: [
          '🤖 *STATUS RADAR AUTO-HARVEST 24/7*',
          `• Status         : ${st.autoHarvestEnabled ? '🟢 AKTIF (panen tiap 2 jam senyap ke Sheet)' : '⏸️ Nonaktif'}`,
          `• Jumlah Topik   : ${st.radarTopicsCount} topik`,
          `• Total di Sheet : ${st.opportunitiesCount} peluang`,
          `• Panen Terakhir : ${st.lastHarvestAt ? `${st.lastHarvestAt.replace('T', ' ').slice(0, 16)} (+${st.lastHarvestAdded} baru)` : 'Belum pernah'}`,
          st.masterSheetUrl ? `• 📊 Google Sheet: ${st.masterSheetUrl}` : '• 📊 Google Sheet: Ketik `/radar` atau `/peluang sheet` untuk membuat.'
        ].join('\n')
      };
    }

    if (name === 'expiry_add') {
      if (!this.opportunitiesHub) return { ok: false, error: 'Modul Expiry Tracker tidak aktif.' };
      const item = this.opportunitiesHub.addExpiry(args);
      return { ok: true, item };
    }

    if (name === 'expiry_list') {
      if (!this.opportunitiesHub) return { ok: false, error: 'Modul Expiry Tracker tidak aktif.' };
      const items = this.opportunitiesHub.listExpiries();
      return { ok: true, count: items.length, items };
    }

    if (name === 'expiry_remove') {
      if (!this.opportunitiesHub) return { ok: false, error: 'Modul Expiry Tracker tidak aktif.' };
      const removed = this.opportunitiesHub.removeExpiry(args.idOrIndex);
      if (!removed) return { ok: false, error: 'Item expiry tidak ditemukan.' };
      return { ok: true, removed };
    }

    // ===================== TAHAP 5: KONVERTER FILE 1:1 & CREATIVE STUDIO =====================
    if (name === 'file_convert') {
      if (!this.creativeStudio?.converter) return { ok: false, error: 'Modul Konverter File tidak aktif.' };
      const sourceMedia =
        (ctx?.sourceMedia?.buffer ? ctx.sourceMedia : null) ||
        this.getRecentMedia(chatJid);
      if (!sourceMedia?.buffer) {
        return { ok: false, error: 'Belum ada file yang ditemukan untuk dikonversi. Silakan kirim atau reply file aslinya lalu ketik "ubah ke pdf" / "ubah ke word".' };
      }
      const fmtMap = {
        pdf: sourceMedia.kind === 'image' ? 'image_to_pdf' : 'to_pdf',
        docx: 'to_docx',
        split_pdf: 'split_pdf',
        mp3: 'to_mp3',
        compress_video: 'compress_video'
      };
      const intent = fmtMap[String(args.targetFormat || '').toLowerCase()];
      if (!intent) return { ok: false, error: `Format target "${args.targetFormat}" tidak didukung.` };
      try {
        const out = await this.creativeStudio.converter.convertByIntent({
          intent,
          pageSpec: args.pageSpec || '',
          media: sourceMedia,
          videoEngine: this.creativeStudio.video
        });
        await this.deliverConvertedFile(chatJid, out);
        return {
          ok: true,
          fileName: out.fileName,
          directReply: `✅ Konversi persis 1:1 selesai tanpa mengubah isi! File *${out.fileName}* (${out.sizeKb || '?'} KB) sudah dikirim ke chat ini.`
        };
      } catch (err) {
        return { ok: false, error: err?.message || String(err) };
      }
    }

    if (name === 'docx_edit_image') {
      if (!this.creativeStudio?.docxEditor) return { ok: false, error: 'Modul Editor Gambar DOCX tidak aktif.' };
      const sourceMedia =
        (ctx?.sourceMedia?.buffer ? ctx.sourceMedia : null) ||
        this.getRecentMedia(chatJid);
      if (!sourceMedia?.buffer) {
        return { ok: false, error: 'Belum ada file Word (.docx) yang ditemukan. Kirim atau swipe-reply file .docx aslinya lalu suruh kecilkan/rapikan gambarnya ya bosku!' };
      }
      const lowerName = String(sourceMedia.fileName || '').toLowerCase();
      if (!lowerName.endsWith('.docx') && !String(sourceMedia.mimeType || '').includes('wordprocessingml')) {
        return {
          ok: false,
          error: `File "${sourceMedia.fileName}" bukan format Word (.docx). Kirim file .docx aslinya ya (atau ubah PDF ke Word dulu dengan ketik "jadikan word") supaya gambar/TTD bisa dikecilkan & digeser posisinya!`
        };
      }
      try {
        const edited = this.creativeStudio.docxEditor.editDocxImage({
          buffer: sourceMedia.buffer,
          fileName: sourceMedia.fileName,
          targetQuery: args.targetQuery || '',
          imageIndex: Number.isInteger(args.imageIndex) ? args.imageIndex : null,
          scalePercent: args.scalePercent ?? null,
          widthCm: args.widthCm ?? null,
          heightCm: args.heightCm ?? null,
          wrapMode: args.wrapMode || 'behind',
          align: args.align || '',
          offsetXCm: args.offsetXCm ?? null,
          offsetYCm: args.offsetYCm ?? null
        });
        this.rememberRecentMedia(chatJid, {
          buffer: edited.buffer,
          fileName: edited.fileName,
          mimeType: edited.mimeType,
          kind: 'document'
        });
        if (this.sendDocumentToChat) {
          await this.sendDocumentToChat(chatJid, {
            buffer: edited.buffer,
            fileName: edited.fileName,
            mimeType: edited.mimeType,
            caption: `✍️ *Gambar/TTD di Word dirapikan!* (Gambar #${edited.editedImageIndex}/${edited.totalImages})\n• Ukuran : ${edited.beforeSizeCm} → *${edited.afterSizeCm}*\n• Mode   : *${edited.wrapMode === 'behind' ? 'Behind Text' : edited.wrapMode}* (isi surat 100% utuh)`
          });
        }
        if (args.alsoConvertPdf && this.creativeStudio.converter) {
          const pdfOut = await this.creativeStudio.converter.officeToPdf({
            buffer: edited.buffer,
            fileName: edited.fileName
          });
          if (this.sendDocumentToChat) {
            await this.sendDocumentToChat(chatJid, {
              buffer: pdfOut.buffer,
              fileName: pdfOut.fileName,
              mimeType: pdfOut.mimeType,
              caption: `📄 *Versi PDF hasil rapikan siap!* (\`${pdfOut.fileName}\` · ${pdfOut.sizeKb} KB)`
            });
          }
        }
        return {
          ok: true,
          fileName: edited.fileName,
          beforeSizeCm: edited.beforeSizeCm,
          afterSizeCm: edited.afterSizeCm,
          directReply: `✅ Gambar #${edited.editedImageIndex} sudah dikecilkan & dirapikan (${edited.beforeSizeCm} → *${edited.afterSizeCm}*, mode *Behind Text*) tanpa mengubah isi surat! Kalau posisi masih perlu digeser sedikit, tinggal balas mis. _"geser turun 0.5 cm"_ atau _"geser kanan 1 cm"_.`
        };
      } catch (err) {
        return { ok: false, error: err?.message || String(err) };
      }
    }

    const refMedia = ctx?.referenceMedia?.kind === 'image' ? ctx.referenceMedia : null;

    if (name === 'creative_generate_pptx') {
      if (!this.creativeStudio) return { ok: false, error: 'Modul Creative Studio tidak aktif.' };
      const res = await this.creativeStudio.docs.generatePptxFromTopic({
        topic: args.topic,
        slideCount: args.slideCount || 6,
        theme: args.style || args.theme || 'editorial_paper',
        extraInstructions: args.extraInstructions || '',
        referenceMedia: refMedia
      });
      if (this.sendDocumentToChat) {
        this.rememberRecentMedia(chatJid, { buffer: res.buffer, fileName: res.fileName, mimeType: res.mimeType, kind: 'document' });
        const styleTag = res.matchedFromReference ? ' · ✨ Style Match dari Referensi' : (res.styleUsed ? ` · ${res.styleUsed}` : '');
        await this.sendDocumentToChat(chatJid, {
          buffer: res.buffer,
          fileName: res.fileName,
          mimeType: res.mimeType,
          caption: `📽️ *Presentasi PowerPoint siap!* (${res.slideCount} slide${styleTag})\nTopik: *${args.topic}*`
        });
        return {
          ok: true,
          fileName: res.fileName,
          slideCount: res.slideCount,
          matchedFromReference: res.matchedFromReference,
          directReply: `✅ Presentasi *${res.fileName}* (${res.slideCount} slide${styleTag}) sudah dikirim langsung ke chat ini ya bosku!`
        };
      }
      return { ok: true, fileName: res.fileName, slideCount: res.slideCount, matchedFromReference: res.matchedFromReference };
    }

    if (name === 'creative_generate_docx') {
      if (!this.creativeStudio) return { ok: false, error: 'Modul Creative Studio tidak aktif.' };
      const res = await this.creativeStudio.docs.generateDocxFromTopic({
        topic: args.topic,
        docType: args.docType || 'laporan',
        extraInstructions: args.extraInstructions || '',
        stylePreset: args.style || 'editorial_paper',
        referenceMedia: refMedia
      });
      if (this.sendDocumentToChat) {
        this.rememberRecentMedia(chatJid, { buffer: res.buffer, fileName: res.fileName, mimeType: res.mimeType, kind: 'document' });
        const styleTag = res.matchedFromReference ? ' · ✨ Style Match dari Referensi' : '';
        await this.sendDocumentToChat(chatJid, {
          buffer: res.buffer,
          fileName: res.fileName,
          mimeType: res.mimeType,
          caption: `📝 *Dokumen Word siap!* (${res.sectionCount} bagian${styleTag})\nTopik: *${args.topic}*`
        });
        return {
          ok: true,
          fileName: res.fileName,
          sectionCount: res.sectionCount,
          directReply: `✅ Dokumen Word *${res.fileName}* (${res.sectionCount} bagian${styleTag}) sudah dikirim langsung ke chat ini ya bosku!`
        };
      }
      return { ok: true, fileName: res.fileName, sectionCount: res.sectionCount };
    }

    if (name === 'creative_design_visual') {
      if (!this.creativeStudio) return { ok: false, error: 'Modul Creative Studio tidak aktif.' };
      const brandKit = this.creativeStudio.content.getBrandKit();
      const res = await this.creativeStudio.design.createVisualDesign({
        format: args.format || 'poster',
        topic: args.topic,
        slideCount: args.slideCount || (args.format === 'carousel' ? 3 : 1),
        brandKit,
        stylePreset: args.style || 'editorial_paper',
        referenceMedia: refMedia
      });
      if (this.sendImageToChat) {
        const styleTag = res.matchedFromReference ? ' · ✨ Style Match Referensi' : (res.styleUsed ? ` · ${res.styleUsed}` : '');
        for (const img of res.images) {
          await this.sendImageToChat(chatJid, {
            buffer: img.buffer,
            caption: `🎨 *${res.presetLabel}* (${img.slideIndex}/${res.images.length}${styleTag}) — ${img.headline}`
          });
        }
        return {
          ok: true,
          count: res.images.length,
          matchedFromReference: res.matchedFromReference,
          directReply: `✅ *${res.images.length} desain PNG (${res.presetLabel}${styleTag})* sudah selesai dirender & dikirim ke chat ini!`
        };
      }
      return { ok: true, format: res.format, count: res.images.length, matchedFromReference: res.matchedFromReference };
    }

    if (name === 'creative_video_promo') {
      if (!this.creativeStudio) return { ok: false, error: 'Modul Creative Studio tidak aktif.' };
      const brandKit = this.creativeStudio.content.getBrandKit();
      const res = await this.creativeStudio.video.renderPromoMotionVideo({
        title: args.title,
        points: args.points || '',
        orientation: args.orientation || 'vertical',
        brandKit,
        stylePreset: args.style || 'editorial_paper',
        referenceMedia: refMedia
      });
      if (this.sendVideoToChat) {
        const styleTag = res.matchedFromReference ? ' · ✨ Style Match Referensi' : (res.styleUsed ? ` · ${res.styleUsed}` : '');
        await this.sendVideoToChat(chatJid, {
          buffer: res.buffer,
          fileName: res.fileName,
          caption: `🎬 *Video Motion MP4 siap!* (${res.durationSeconds} dtk · ${res.orientation}${styleTag})\nJudul: *${args.title}*`
        });
        return {
          ok: true,
          fileName: res.fileName,
          durationSeconds: res.durationSeconds,
          matchedFromReference: res.matchedFromReference,
          directReply: `✅ Video *${res.fileName}* (${res.durationSeconds} detik${styleTag}) sudah selesai dirender & dikirim!`
        };
      }
      return { ok: true, fileName: res.fileName, durationSeconds: res.durationSeconds, matchedFromReference: res.matchedFromReference };
    }

    if (name === 'creative_content_draft') {
      if (!this.creativeStudio) return { ok: false, error: 'Modul Creative Studio tidak aktif.' };
      const draft = await this.creativeStudio.content.generateContentDraft({
        platform: args.platform || 'linkedin',
        topic: args.topic,
        notes: args.notes || ''
      });
      return {
        ok: true,
        draft,
        directReply: `✍️ *DRAF KONTEN ${draft.platform.toUpperCase()}* (\`${draft.id}\`)\n\n${draft.body}\n\n💡 _Mau lanjut edit di HP? Ketik \`/handoff capcut\` atau \`/handoff instagram\`._`
      };
    }

    if (name === 'creative_brand_kit') {
      if (!this.creativeStudio) return { ok: false, error: 'Modul Creative Studio tidak aktif.' };
      const kit = args.action === 'set'
        ? this.creativeStudio.content.updateBrandKit(args)
        : this.creativeStudio.content.getBrandKit();
      return {
        ok: true,
        brandKit: kit,
        directReply: [
          '🎨 *PERSONAL BRAND KIT*',
          `• Nama Brand : *${kit.name}*`,
          `• Handle     : ${kit.handle}`,
          `• Tagline    : ${kit.tagline}`,
          `• Warna      : Primer \`${kit.primaryColor}\` · Aksen \`${kit.accentColor}\``,
          `• Gaya Teks  : ${kit.tone}`
        ].join('\n')
      };
    }

    if (name === 'creative_canva_list') {
      if (!this.creativeStudio) return { ok: false, error: 'Modul Creative Studio tidak aktif.' };
      const res = await this.creativeStudio.design.listCanvaDesigns(args.query || '');
      if (!res.ok) return res;
      if (res.items.length === 0) return { ok: true, directReply: '🎨 Belum ada desain Canva yang cocok dengan pencarian itu.' };
      const lines = [`🎨 *DESAIN CANVA (${res.items.length})*`, ''];
      res.items.forEach((d, i) => {
        lines.push(`${i + 1}. *${d.title}* (\`${d.id}\`)`);
        if (d.editUrl) lines.push(`   🔗 ${d.editUrl}`);
      });
      return { ok: true, items: res.items, directReply: lines.join('\n') };
    }

    if (name === 'creative_figma_inspect') {
      if (!this.creativeStudio) return { ok: false, error: 'Modul Creative Studio tidak aktif.' };
      if (args.exportPng) {
        const exported = await this.creativeStudio.design.exportFigmaNodePng(args.urlOrKey, args.nodeId || '');
        if (this.sendImageToChat) {
          await this.sendImageToChat(chatJid, {
            buffer: exported.buffer,
            caption: `🎨 *Ekspor PNG Figma* (\`${exported.nodeId}\`)`
          });
          return { ok: true, directReply: `✅ Frame Figma (\`${exported.nodeId}\`) sudah diekspor ke PNG dan dikirim!` };
        }
        return { ok: true, fileName: exported.fileName };
      }
      const info = await this.creativeStudio.design.inspectFigmaFile(args.urlOrKey);
      if (!info.ok) return info;
      const lines = [`🎨 *FIGMA FILE: ${info.name}* (\`${info.fileKey}\`)`, ''];
      info.pages.forEach((p, i) => {
        lines.push(`${i + 1}. Halaman *${p.name}* (${p.frames.length} frame)`);
        p.frames.slice(0, 5).forEach((f) => lines.push(`   • ${f.name} (\`${f.id}\`)`));
      });
      lines.push('', 'Ekspor PNG: `/figma export <url-figma> <nodeId>`');
      return { ok: true, info, directReply: lines.join('\n') };
    }

    if (name === 'creative_github_publish') {
      if (!this.creativeStudio) return { ok: false, error: 'Modul Creative Studio tidak aktif.' };
      if (!this.creativeStudio.content.isGithubConfigured()) {
        return { ok: false, error: 'GITHUB_TOKEN & GITHUB_BLOG_REPO belum diset di Railway.' };
      }
      const title = String(args.title || 'Artikel Baru').trim();
      const markdownContent = String(args.markdownContent || '').trim();
      const filePath = String(args.filePath || '').trim();
      const prompt = this.approvalGate.requestApproval({
        chatJid,
        module: 'creativeStudio',
        action: 'github_publish',
        preview: `Publikasi Artikel ke GitHub (${this.config.githubBlogRepo})\n• Judul: *${title}*\n• Path : \`${filePath || 'posts/otomatis.md'}\`\n• Cuplikan: _"${markdownContent.slice(0, 120)}..."_`,
        execute: async () => {
          const pub = await this.creativeStudio.content.publishMarkdownToGithub({ filePath, title, markdownContent });
          return `✅ *Artikel berhasil dipublikasikan ke GitHub!*\n• Path : \`${pub.path}\`\n• Link : ${pub.htmlUrl}`;
        }
      });
      return { ok: true, requiresApproval: true, directReply: prompt };
    }

    if (name === 'creative_ios_handoff') {
      if (!this.creativeStudio) return { ok: false, error: 'Modul Creative Studio tidak aktif.' };
      const res = await this.creativeStudio.content.handoffToIphone({
        app: args.app || 'capcut',
        caption: args.caption || ''
      });
      return {
        ok: true,
        directReply: this.formatIosEnqueueReply(`Handoff Creative → ${res.appName}`, res.queued)
      };
    }

    return { ok: false, error: `Tool "${name}" belum tersedia.` };
  }

  /**
   * Menangani pilihan angka atau perintah bebas pada media yang sedang di-stage (Drop-and-Tanya).
   */
  async handlePendingDropReply(chatJid, text, pendingDrop) {
    const trimmed = text.trim();
    if (/^(batal|cancel|tidak|gak|ga|no)$/i.test(trimmed)) {
      this.menuManager.clearDroppedMedia(chatJid);
      return '✅ Oke bosku, file dibatalkan dan dihapus dari penyimpanan sementara.';
    }

    // Jika user ketik slash command atau menu, bersihkan drop dan biarkan command jalan
    if (trimmed.startsWith('/') || /^(menu|help|bantuan)$/i.test(trimmed)) {
      this.menuManager.clearDroppedMedia(chatJid);
      return null;
    }

    const consumed = this.menuManager.consumePendingDrop(chatJid);
    const { media, inspected, options } = consumed;

    try {
      const splitMatch = trimmed.match(/^2(?:\s+(\d+))?$/);
      const exactOpt = options.find((o) => o.key === trimmed.split(/\s+/)[0]);
      let prompt = trimmed;

      if (exactOpt) {
        switch (exactOpt.action) {
          case 'receipt_record':
            prompt =
              'Ini adalah foto struk belanja atau bukti transfer/QRIS. Baca nama toko/merchant, rincian penting, dan total nominal akhirnya (Rupiah bulat), lalu LANGSUNG panggil tool `record_transactions` untuk mencatatnya ke Google Sheets (Keluar jika belanja/transfer keluar, Masuk jika terima uang). Laporkan hasilnya rapi dengan gaya bosku.';
            break;
          case 'split_bill': {
            const people = splitMatch?.[1] ? Number(splitMatch[1]) : null;
            prompt = people
              ? `Ini adalah foto struk/tagihan. Hitung Split Bill untuk ${people} orang secara teliti (cek pajak/service bila ada), tampilkan rincian total & jatah per orang, lalu buatkan teks tagihan singkat siap forward ke grup WA.`
              : 'Ini adalah foto struk/tagihan. Baca semua item dan total akhirnya, lalu tanyakan mau dibagi berapa orang (atau berikan simulasi patungan untuk 2, 3, dan 4 orang sekaligus).';
            break;
          }
          case 'ocr_extract': {
            let qrHint = '';
            if (media?.buffer) {
              qrHint = await this.buildPosterQrContext(media.buffer);
            }
            prompt =
              'Baca semua teks penting pada gambar ini (OCR). Jika ini poster lomba/hackathon/beasiswa/magang/pelatihan (mis. dari Instagram), ekstrak rapi: Nama Acara, Kategori, Topik Minat (sesuaikan dengan tab Lomba/Magang/Beasiswa/Pelatihan), Penyelenggara, Biaya, Link Pendaftar (registrationLink), Link Guidebook (guidebookLink), Deadline Terakhir Pendaftaran (YYYY-MM-DD), dan Ringkasan/Syarat berbentuk 3 poin (`- Kegiatan: ...\\n- Bidang/Syarat: ...\\n- Benefit/Hadiah: ...`), lalu LANGSUNG simpan ke Master Tracker memakai tool `opportunity_add` (set source="poster_ig" dan addToCalendar=true bila tanggal deadline >= hari ini; jika deadline di poster sudah lewat hari ini, beri peringatan jelas kepada bosku!). Jika bukan poster peluang, simpan teks pentingnya ke Second Brain memakai tool `save_memory`.' +
              (qrHint ? `\n\n${qrHint}` : '');
            break;
          }
          case 'ai_analyze':
            prompt = 'Jelaskan dan analisis isi foto ini secara jelas dan terstruktur.';
            break;
          case 'doc_summarize':
            prompt = `Ringkas dokumen "${inspected.fileName}" ini menjadi poin-poin penting yang mudah dipelajari.`;
            break;
          case 'doc_quiz':
            prompt = `Buat 5 soal kuis latihan (campuran pilihan ganda & isian singkat) berdasarkan dokumen "${inspected.fileName}" ini tanpa langsung membocorkan kunci jawabannya di awal (taruh kunci jawaban singkat di bagian paling bawah).`;
            break;
          case 'doc_analyze':
            prompt = `Lakukan analisis mendalam terhadap dokumen "${inspected.fileName}" ini (angka, struktur, temuan utama, dan saran tindak lanjut).`;
            break;
          case 'doc_save_memory':
            prompt = `Ringkas inti dokumen "${inspected.fileName}" dalam 2-3 kalimat lalu simpan ke Second Brain memakai tool \`save_memory\`.`;
            break;
          case 'video_summarize':
            prompt = 'Tonton/dengarkan video ini, buat transkrip/ringkasan poin pentingnya secara terstruktur.';
            break;
          case 'video_caption':
            prompt = 'Analisis video ini lalu buatkan 3 ide hook pembuka, caption menarik untuk IG Reels/TikTok, dan hashtag relevan.';
            break;
          case 'video_save_memory':
            prompt = 'Ringkas isi video ini dalam 2 kalimat lalu simpan ke Second Brain memakai tool `save_memory`.';
            break;
          case 'doc_analyze_chart': {
            if (!this.creativeStudio) return '⚠️ Modul Creative Studio / Analisis Data tidak aktif.';
            const res = await this.creativeStudio.docs.analyzeDataAndRenderChart({
              buffer: media.buffer,
              fileName: media.fileName || 'data.csv'
            });
            if (res.chartPng && this.sendImageToChat) {
              await this.sendImageToChat(chatJid, {
                buffer: res.chartPng,
                caption: `📊 *Grafik Otomatis:* ${res.analysis.chartSpec?.title || media.fileName}`
              });
            }
            return res.reportText;
          }
          case 'video_subtitle': {
            if (!this.creativeStudio) return '⚠️ Modul Video Engine tidak aktif.';
            const res = await this.creativeStudio.video.addAiSubtitles(media.buffer, {
              burnIn: true,
              baseName: media.fileName || 'video'
            });
            if (res.videoBuffer && this.sendVideoToChat) {
              await this.sendVideoToChat(chatJid, {
                buffer: res.videoBuffer,
                fileName: res.videoFileName,
                caption: '🎬 *Video dengan AI Auto-Subtitle siap!*'
              });
            }
            if (res.srtBuffer && this.sendDocumentToChat) {
              await this.sendDocumentToChat(chatJid, {
                buffer: res.srtBuffer,
                fileName: res.srtFileName,
                mimeType: 'application/x-subrip',
                caption: '📝 File subtitle `.srt` (bisa diimpor ke CapCut / Premiere / YouTube).'
              });
            }
            return `✅ *AI Auto-Subtitle selesai!*\nVideo bersubtitle & file \`${res.srtFileName}\` sudah dikirim ke chat ini.`;
          }
          case 'video_mp3': {
            if (!this.creativeStudio) return '⚠️ Modul Video Engine tidak aktif.';
            const res = await this.creativeStudio.video.extractMp3(media.buffer, media.fileName || 'audio');
            if (this.sendAudioToChat) {
              await this.sendAudioToChat(chatJid, { buffer: res.buffer, mimeType: res.mimeType });
            } else if (this.sendDocumentToChat) {
              await this.sendDocumentToChat(chatJid, {
                buffer: res.buffer,
                fileName: res.fileName,
                mimeType: res.mimeType,
                caption: `🎵 Audio MP3 diekstrak dari video.`
              });
            }
            return `✅ Audio *${res.fileName}* (${Math.round(res.buffer.length / 1024)} KB) berhasil diekstrak!`;
          }
          case 'video_compress': {
            if (!this.creativeStudio) return '⚠️ Modul Video Engine tidak aktif.';
            const res = await this.creativeStudio.video.compressVideo(media.buffer, media.fileName || 'video');
            if (this.sendVideoToChat) {
              await this.sendVideoToChat(chatJid, {
                buffer: res.buffer,
                fileName: res.fileName,
                caption: `🗜️ *Video dikompres:* ${res.originalKb} KB → *${res.compressedKb} KB* (720p)`
              });
            }
            return `✅ Video berhasil dikompres dari ${res.originalKb} KB menjadi *${res.compressedKb} KB*!`;
          }
          case 'video_handoff': {
            if (!this.creativeStudio) return '⚠️ Modul Creative Studio tidak aktif.';
            const res = await this.creativeStudio.content.handoffToIphone({ app: 'capcut', caption: '' });
            return this.formatIosEnqueueReply(`Handoff Video → ${res.appName}`, res.queued);
          }
          case 'upload_drive': {
            if (!this.googleHub?.isConfigured?.()) {
              return '⚠️ Google Drive belum dihubungkan. Jalankan `npm run setup:google` sekali untuk mengaktifkan upload Drive!';
            }
            const uploaded = await this.googleHub.uploadDriveFile({
              buffer: media.buffer,
              fileName: media.fileName || `upload-${Date.now()}`,
              mimeType: media.mimeType
            });
            return `✅ *Berhasil diunggah ke Google Drive!*\n• Nama : ${uploaded.name}\n• Link : ${uploaded.webViewLink}`;
          }
          case 'image_to_pdf': {
            if (!this.creativeStudio?.converter) return '⚠️ Modul Konverter File tidak aktif.';
            const res = await this.creativeStudio.converter.imageToPdf({
              buffer: media.buffer,
              fileName: media.fileName || 'foto.jpg',
              mimeType: media.mimeType
            });
            if (this.sendDocumentToChat) {
              await this.sendDocumentToChat(chatJid, {
                buffer: res.buffer,
                fileName: res.fileName,
                mimeType: res.mimeType,
                caption: `📄 *Foto → PDF selesai!* (\`${res.fileName}\` · ${res.sizeKb} KB)`
              });
              return null;
            }
            return `✅ Foto berhasil diubah ke PDF: *${res.fileName}* (${res.sizeKb} KB).`;
          }
          case 'doc_convert': {
            if (!this.creativeStudio?.converter) return '⚠️ Modul Konverter File tidak aktif.';
            const isPdf = String(media.fileName || '').toLowerCase().endsWith('.pdf');
            const res = isPdf
              ? await this.creativeStudio.converter.pdfToDocx({ buffer: media.buffer, fileName: media.fileName })
              : await this.creativeStudio.converter.officeToPdf({ buffer: media.buffer, fileName: media.fileName });
            if (this.sendDocumentToChat) {
              await this.sendDocumentToChat(chatJid, {
                buffer: res.buffer,
                fileName: res.fileName,
                mimeType: res.mimeType,
                caption: isPdf
                  ? `📝 *PDF → Word selesai!* (\`${res.fileName}\` · ${res.sizeKb} KB)`
                  : `📄 *Konversi ke PDF selesai!* (\`${res.fileName}\` · ${res.sizeKb} KB)`
              });
              return null;
            }
            return `✅ Konversi selesai: *${res.fileName}* (${res.sizeKb} KB).`;
          }
          case 'doc_inspect_file': {
            const lowerName = String(media.fileName || '').toLowerCase();
            if (media.mimeType === 'application/pdf' || lowerName.endsWith('.pdf')) {
              const info = await inspectPdf(media.buffer);
              return [
                `📄 *INSPEKSI PDF: ${media.fileName}*`,
                `• Halaman : ${info.pageCount} halaman`,
                `• Ukuran  : ${info.sizeKb} KB`,
                info.title ? `• Judul   : ${info.title}` : '',
                info.author ? `• Penulis : ${info.author}` : ''
              ].filter(Boolean).join('\n');
            }
            if (media.mimeType.includes('zip') || lowerName.endsWith('.zip')) {
              const entries = inspectZipBuffer(media.buffer);
              const lines = [`🗜️ *ISI ARSIP ZIP: ${media.fileName}* (${entries.length} item)`, ''];
              entries.slice(0, 20).forEach((e, i) => {
                lines.push(`${i + 1}. ${e.isDirectory ? '📁' : '📄'} ${e.name}${e.isDirectory ? '' : ` (${e.sizeKb} KB)`}`);
              });
              if (entries.length > 20) lines.push(`...dan ${entries.length - 20} item lainnya.`);
              return lines.join('\n');
            }
            return `📄 *Info File:* \`${media.fileName}\`\n• Tipe: ${media.mimeType}\n• Ukuran: ${(media.sizeBytes / 1024).toFixed(1)} KB`;
          }
          default:
            prompt = trimmed;
        }
      } else {
        // Jika user mengetik perintah bebas setelah drop file (mis. "ubah ke pdf" / "ubah ke word" / "ambil halaman 1-3")
        const convIntent = detectConversionIntent(trimmed, {
          mediaKind: media.kind || inspected.kind,
          fileName: media.fileName || inspected.fileName
        });
        if (convIntent && this.creativeStudio?.converter) {
          const out = await this.creativeStudio.converter.convertByIntent({
            intent: convIntent.intent,
            pageSpec: convIntent.pageSpec || '',
            media,
            videoEngine: this.creativeStudio.video
          });
          await this.deliverConvertedFile(chatJid, out);
          return null;
        }
      }

      return await this.brain.chat({
        chatJid,
        text: prompt,
        media,
        modeName: MENU_MODES[this.menuManager.getActiveMode(chatJid)]?.name,
        executeTool: (name, args) => this.executeTool(chatJid, name, args, { referenceMedia: media, sourceMedia: media, userText: trimmed })
      });
    } finally {
      media?.cleanup?.();
    }
  }

  /**
   * Menangani slash commands, makro 1 kata, dan Menu 0-8.
   */
  async handleControlAndMenu(chatJid, text) {
    const trimmed = text.trim();
    const lower = trimmed.toLowerCase();

    // Link langsung Google Sheet Keuangan (Fast-Path)
    if (/^(?:\/sheet|\/sps|(?:minta\s+|kasih\s+|kirim\s+|bagi\s+|cek\s+)?link\s+(?:sheet|sheets|google\s+sheet|spreadsheet|sps)(?:\s+keuangan|\s+uang)?)$/i.test(lower)) {
      if (!this.config.financeSheetUrl) {
        return '⚠️ Link Google Sheet Keuangan (`FINANCE_SHEET_URL`) belum diisi di konfigurasi server.';
      }
      return `📊 *Link Google Sheet Keuangan Bosku:*\n${this.config.financeSheetUrl}`;
    }

    // Menu utama
    if (/^(menu|help|bantuan|start)$/i.test(lower)) {
      return this.menuManager.openMainMenu(chatJid);
    }

    // Pilihan angka menu 0-8 saat menu terbuka, atau ketik "0" untuk kembali ke Mode Bebas
    if (/^[0-8]$/.test(trimmed)) {
      const digit = Number(trimmed);
      if (this.menuManager.isMenuPromptOpen(chatJid) || (digit === 0 && this.menuManager.getActiveMode(chatJid) !== 0)) {
        this.menuManager.setMode(chatJid, digit);
        return this.menuManager.formatModeGuide(digit);
      }
    }

    // Control Plane commands
    if (lower === '/status') {
      return this.buildStatusReply();
    }

    if (lower === '/stop') {
      this.watcher.emergencyStop(chatJid);
      const cleared = this.approvalGate.clearAll();
      this.menuManager.clearDroppedMedia(chatJid);
      return `🛑 *TOMBOL DARURAT AKTIF (/stop)*\n\n• Seluruh Watcher 24/7 dihentikan.\n• ${cleared} permintaan konfirmasi tertunda dibatalkan.\n\nKetik \`/resume\` kapan saja jika ingin menyalakan kembali Watcher.`;
    }

    if (lower === '/pause') {
      this.watcher.pause(chatJid);
      return '⏸️ Watcher 24/7 dijeda bosku. Ketik `/resume` untuk mengaktifkan lagi.';
    }

    if (lower === '/resume') {
      this.watcher.resume(chatJid);
      return '▶️ Watcher 24/7 aktif kembali bosku!';
    }

    if (lower === '/reset') {
      this.brain.resetChat(chatJid);
      this.menuManager.setMode(chatJid, 0);
      return '🔄 Konteks obrolan AI Gemini sudah di-reset ke sesi baru (Mode Bebas).';
    }

    if (lower === '/log' || lower === '/logs') {
      const logs = this.store.getAuditLogs(10);
      if (logs.length === 0) return '📋 Belum ada catatan di Audit Log.';
      const lines = ['📋 *10 AUDIT LOG TERAKHIR*', ''];
      logs.forEach((l, i) => {
        const ts = l.timestamp.replace('T', ' ').slice(0, 19);
        lines.push(`${i + 1}. \`[${l.level}]\` ${l.module}.${l.action} → *${l.status}*`);
        lines.push(`   _${ts}${l.detail ? ` • ${l.detail.slice(0, 70)}` : ''}_`);
      });
      return lines.join('\n');
    }

    // Budget Guard command: /budget atau /budget 1500000 atau /budget 1,5jt
    const budgetMatch = trimmed.match(/^\/budget(?:\s+(.+))?$/i);
    if (budgetMatch) {
      const rawArg = (budgetMatch[1] || '').trim();
      if (!rawArg) {
        const current = this.watcher.getMonthlyBudgetLimit();
        return current > 0
          ? `💰 Batas *Budget Guard* bulanan saat ini: *${formatRupiah(current)}*.\nUbah dengan \`/budget 1500000\` atau matikan dengan \`/budget 0\`.`
          : '💰 *Budget Guard* belum aktif. Aktifkan dengan contoh: `/budget 1500000` atau `/budget 1,5jt`.';
      }
      if (rawArg === '0' || /^(off|mati|nonaktif)$/i.test(rawArg)) {
        this.watcher.setMonthlyBudgetLimit(0);
        return '✅ *Budget Guard* bulanan dinonaktifkan.';
      }
      const m = rawArg.match(/^(?:rp\.?\s*)?(\d+(?:[.,]\d+)*)\s*(rb|ribu|k|jt|juta)?$/i);
      const parsed = m ? parseNominal(m[1], m[2], { hasCurrencyPrefix: true }) : null;
      if (!parsed) {
        return '⚠️ Format nominal budget tidak valid. Contoh: `/budget 1500000` atau `/budget 1,5jt`.';
      }
      this.watcher.setMonthlyBudgetLimit(parsed);
      return `✅ *Budget Guard* diset ke *${formatRupiah(parsed)}/bulan*.\nBot akan mengingatkan otomatis saat pengeluaran bulan ini menyentuh 80% dan 100%.`;
    }

    // Makro 1 Kata: /pagi, /tidur, /kuliah
    if (lower === '/pagi') {
      return await this.watcher.buildMorningBriefing();
    }

    if (lower === '/tidur') {
      const lines = ['🌙 *MAKRO TIDUR AKTIF*', 'Selamat istirahat bosku!'];
      if (this.sheets.isConfigured()) {
        try {
          const res = await this.sheets.getSummary();
          lines.push(
            '',
            `💰 Sisa dana: *${formatRupiah(res.summary.saldo)}*`,
            `📊 Pengeluaran bulan ini: ${formatRupiah(res.summary.keluarBulanIni)}`
          );
        } catch {
          // Lewati jika sheet sedang tidak terjangkau
        }
      }
      const w = this.watcher.getStatusSummary();
      if (this.iosBridge?.isConfigured?.()) {
        const res = await this.iosBridge.enqueueCommand({
          action: 'set_focus',
          params: { mode: 'Tidur', enabled: true },
          chatJid
        });
        lines.push('', `📱 Focus Mode *Tidur* iPhone: ${res.delivery.emailPush ? '🟢 Push terkirim' : '🟡 Masuk antrean iOS'}`);
      } else {
        lines.push('', '📱 _Tips: isi `IOS_BRIDGE_TOKEN` + `IOS_ICLOUD_EMAIL` agar Focus Mode Tidur iPhone otomatis aktif!_');
      }
      lines.push(`🔕 Quiet Hours: ${w.quietWindow}`);
      return lines.join('\n');
    }

    if (lower === '/kuliah') {
      const kuliahNotes = this.store.searchMemories('kuliah', 5);
      const lines = [
        '🎓 *MAKRO KULIAH*',
        '• Kirim PDF/slide materi → langsung diringkas atau dibuatkan kuis latihan.',
        '• Kirim rekaman/VN kelas → langsung dibuatkan notulen rapi.'
      ];
      if (this.iosBridge?.isConfigured?.()) {
        const res = await this.iosBridge.enqueueCommand({
          action: 'set_focus',
          params: { mode: 'Kuliah', enabled: true },
          chatJid
        });
        lines.push(`• 📱 Focus Mode *Kuliah* iPhone: ${res.delivery.emailPush ? '🟢 Push terkirim' : '🟡 Masuk antrean iOS'}`);
      }
      if (this.googleHub?.isConfigured?.()) {
        try {
          const events = await this.googleHub.listCalendarEvents({ days: 1, maxResults: 5 });
          if (events.length > 0) {
            lines.push('', '📅 *Jadwal Hari Ini (Calendar):*');
            events.forEach((ev, i) => lines.push(`${i + 1}. ${String(ev.start).replace('T', ' ').slice(11, 16)} — *${ev.summary}*`));
          }
        } catch {
          // Abaikan
        }
      }
      if (this.academicHub) {
        const deadlines = this.academicHub.listUpcomingDeadlines({ days: 7 }).slice(0, 5);
        if (deadlines.length > 0) {
          lines.push('', '⏰ *Deadline Kuliah (7 Hari ke Depan):*');
          deadlines.forEach((d, i) => {
            const c = d.course ? `[${d.course}] ` : '';
            lines.push(`${i + 1}. ${c}*${d.title}* — ${d.formattedDue} _(${d.remaining})_`);
          });
        }
      }
      if (kuliahNotes.length > 0) {
        lines.push('', '📝 *Catatan Kuliah Terakhir:*');
        kuliahNotes.forEach((n, i) => lines.push(`${i + 1}. ${n.text}`));
      }
      return lines.join('\n');
    }

    // ===================== TAHAP 2 SLASH COMMANDS =====================
    // iOS 27 Zero-Tap shortcuts
    if (lower === '/ios') {
      const ios = this.iosBridge?.getStatusSummary?.();
      if (!ios?.configured) {
        return '📱 *iOS 27 Bridge* belum aktif (`IOS_BRIDGE_TOKEN` belum diisi di Railway).';
      }
      const endpoint = ios.publicBaseUrl
        ? `${ios.publicBaseUrl}/api/ios/pending?token=<IOS_BRIDGE_TOKEN>`
        : 'https://<DOMAIN-RAILWAY>/api/ios/pending?token=<IOS_BRIDGE_TOKEN>';
      return [
        '📱 *STATUS iOS 27 ZERO-TAP BRIDGE*',
        '',
        `• Endpoint    : \`${endpoint}\``,
        `• iCloud Push : ${ios.icloudEmail || 'Belum diisi (`IOS_ICLOUD_EMAIL`)'}`,
        `• Auto-Push   : ${ios.autoPushReady ? '🟢 Aktif' : '🟡 Butuh IOS_ICLOUD_EMAIL + Google OAuth'}`,
        `• Pushover    : ${ios.pushoverReady ? '🟢 Aktif' : 'Opsional (nonaktif)'}`,
        `• Antrean     : ${ios.pendingCount} perintah menunggu`,
        '',
        'Perintah cepat: `/alarm 05:30 kuliah` · `/timer 25` · `/focus tidur` · `/carihp` · `/cekhp`'
      ].join('\n');
    }

    const alarmMatch = trimmed.match(/^\/alarm\s+(\d{1,2}[:.]\d{2})(?:\s+(.+))?$/i);
    if (alarmMatch) {
      const time = alarmMatch[1].replace('.', ':').padStart(5, '0');
      const label = (alarmMatch[2] || 'Alarm Super-Bot').trim();
      const res = await this.iosBridge.enqueueCommand({ action: 'set_alarm', params: { time, label }, chatJid });
      return this.formatIosEnqueueReply(`Alarm iPhone ${time} (${label})`, res);
    }

    const alarmOffMatch = trimmed.match(/^\/alarmoff(?:\s+(\d{1,2}[:.]\d{2}))?$/i);
    if (alarmOffMatch) {
      const time = alarmOffMatch[1] ? alarmOffMatch[1].replace('.', ':').padStart(5, '0') : '';
      const res = await this.iosBridge.enqueueCommand({ action: 'disable_alarm', params: { time, enabled: false }, chatJid });
      return this.formatIosEnqueueReply(time ? `Matikan Alarm iPhone ${time}` : 'Matikan Semua Alarm Aktif iPhone', res);
    }

    const timerMatch = trimmed.match(/^\/timer\s+(\d+)(?:\s+(.+))?$/i);
    if (timerMatch) {
      const minutes = Math.max(1, Number(timerMatch[1]));
      const label = (timerMatch[2] || `Timer ${minutes} menit`).trim();
      const res = await this.iosBridge.enqueueCommand({ action: 'set_timer', params: { minutes, label }, chatJid });
      return this.formatIosEnqueueReply(`Timer iPhone ${minutes} menit`, res);
    }

    const focusMatch = trimmed.match(/^\/focus\s+(.+)$/i);
    if (focusMatch) {
      const mode = focusMatch[1].trim();
      const enabled = !/^(off|mati|matikan)$/i.test(mode);
      const res = await this.iosBridge.enqueueCommand({ action: 'set_focus', params: { mode, enabled }, chatJid });
      return this.formatIosEnqueueReply(`Focus Mode iPhone: ${mode} (${enabled ? 'ON' : 'OFF'})`, res);
    }

    if (lower === '/carihp' || lower === '/pinghp') {
      const res = await this.iosBridge.enqueueCommand({
        action: 'find_phone',
        params: { message: 'Bangun bosku! Super-Bot sedang mencari iPhone kamu!' },
        chatJid
      });
      return this.formatIosEnqueueReply('Ping / Cari iPhone', res);
    }

    if (lower === '/cekhp') {
      const res = await this.iosBridge.enqueueCommand({ action: 'get_status', params: {}, chatJid });
      return this.formatIosEnqueueReply('Minta Laporan Baterai, Wi-Fi & Lokasi iPhone', res);
    }

    // Remote iPhone cepat: /hp buka, /hp spotify, /hp yt, /hp media
    const hpMatch = trimmed.match(/^\/hp\s+(buka|web|spotify|yt|youtube|media)\s+(.+)$/i);
    if (hpMatch) {
      if (!this.iosBridge) return '⚠️ Modul iOS Bridge tidak aktif.';
      const sub = hpMatch[1].toLowerCase();
      const val = hpMatch[2].trim();
      if (sub === 'spotify') {
        const res = await this.iosBridge.enqueueCommand({
          action: 'open_url',
          params: { url: `spotify:search:${encodeURIComponent(val)}`, label: `Spotify: ${val}`, openApp: 'Spotify' },
          chatJid
        });
        return this.formatIosEnqueueReply(`Buka Spotify iPhone: "${val}"`, res);
      }
      if (sub === 'yt' || sub === 'youtube') {
        const url = /^https?:\/\//i.test(val) ? val : `https://www.youtube.com/results?search_query=${encodeURIComponent(val)}`;
        const res = await this.iosBridge.enqueueCommand({
          action: 'open_url',
          params: { url, label: `YouTube: ${val}`, openApp: 'YouTube' },
          chatJid
        });
        return this.formatIosEnqueueReply(`Buka YouTube iPhone: "${val}"`, res);
      }
      if (sub === 'media') {
        const map = { play: 'play_pause', pause: 'play_pause', next: 'next', prev: 'prev', back: 'prev' };
        const mediaAction = map[val.toLowerCase()] || 'play_pause';
        const res = await this.iosBridge.enqueueCommand({
          action: 'media_control',
          params: { mediaAction, mode: mediaAction },
          chatJid
        });
        return this.formatIosEnqueueReply(`Kontrol Media iPhone: ${mediaAction}`, res);
      }
      const isUrl = /^(?:https?:\/\/|[a-z0-9-]+\.[a-z]{2,})/i.test(val) && !/\s/.test(val);
      const url = isUrl
        ? (/^https?:\/\//i.test(val) ? val : `https://${val}`)
        : `https://www.google.com/search?q=${encodeURIComponent(val)}`;
      const res = await this.iosBridge.enqueueCommand({
        action: 'open_url',
        params: { url, label: val },
        chatJid
      });
      return this.formatIosEnqueueReply(`Buka di Browser iPhone: ${val}`, res);
    }

    // Remote Laptop Windows: /laptop ...
    const laptopMatch = trimmed.match(/^\/laptop(?:\s+(.+))?$/i);
    if (laptopMatch) {
      if (!this.laptopBridge) return '⚠️ Modul Laptop Bridge tidak aktif.';
      const arg = (laptopMatch[1] || '').trim();
      if (!arg) {
        const st = this.laptopBridge.getStatusSummary();
        return [
          '💻 *STATUS LAPTOP BRIDGE (WINDOWS)*',
          '',
          `• Status  : ${st.online ? `🟢 Online (${st.hostname || 'Windows'})` : '🔴 Offline (laptop mati / agen belum jalan)'}`,
          `• Antrean : ${st.pendingCount} perintah`,
          '',
          'Perintah cepat:',
          '• `/laptop buka <url atau kata kunci>` — buka di Chrome laptop',
          '• `/laptop spotify <lagu>` — buka Spotify Desktop laptop',
          '• `/laptop spotify web <lagu>` — buka Spotify Web di Chrome laptop',
          '• `/laptop yt <judul>` — langsung putar YouTube di Chrome laptop',
          '• `/laptop media <play|next|prev|mute|vol+|vol->`',
          '• `/laptop app <chrome|spotify|vscode|...>` · `/laptop status` · `/laptop lock`'
        ].join('\n');
      }
      const bukaM = arg.match(/^(?:buka|web|chrome)\s+(.+)$/i);
      if (bukaM) {
        const val = bukaM[1].trim();
        const isUrl = /^(?:https?:\/\/|[a-z0-9-]+\.[a-z]{2,})/i.test(val) && !/\s/.test(val);
        const res = this.laptopBridge.enqueueCommand({
          action: isUrl ? 'open_url' : 'search_web',
          params: isUrl ? { url: /^https?:\/\//i.test(val) ? val : `https://${val}` } : { query: val },
          chatJid
        });
        return this.formatLaptopEnqueueReply(`Buka di Chrome Laptop: ${val}`, res);
      }
      const spotM = arg.match(/^spotify\s+(?:(web)\s+)?(.+)$/i);
      if (spotM) {
        const preferWeb = Boolean(spotM[1]);
        const q = spotM[2].trim();
        const resolvedUrl = await resolveSpotifyTrackUrl(q);
        const res = this.laptopBridge.enqueueCommand({
          action: 'play_spotify',
          params: { query: q, url: resolvedUrl, preferWeb },
          chatJid
        });
        return (
          this.formatLaptopEnqueueReply(`Spotify ${preferWeb ? 'Web ' : ''}Laptop: "${q}"`, res) +
          `\n\n💡 _Catatan: Spotify Free hanya membuka halaman lagunya. Untuk auto-play suara langsung tanpa klik, coba \`/laptop yt ${q}\`!_`
        );
      }
      const ytM = arg.match(/^(?:yt|youtube)\s+(.+)$/i);
      if (ytM) {
        const q = ytM[1].trim();
        const isUrl = /^https?:\/\//i.test(q);
        const resolvedUrl = isUrl ? q : await resolveYouTubeWatchUrl(q);
        const res = this.laptopBridge.enqueueCommand({
          action: 'play_youtube',
          params: { query: q, url: resolvedUrl, replaceTab: true },
          chatJid
        });
        return this.formatLaptopEnqueueReply(`Putar YouTube Laptop: "${q}"`, res);
      }
      if (/^(?:tutup|close)(?:\s+(yt|youtube|tab))?$/i.test(arg)) {
        const isTab = /\btab$/i.test(arg);
        const target = isTab ? 'active' : 'youtube';
        const res = this.laptopBridge.enqueueCommand({
          action: 'close_tab',
          params: { target },
          chatJid
        });
        return this.formatLaptopEnqueueReply(isTab ? 'Tutup Tab Chrome Aktif' : 'Tutup Tab YouTube di Laptop', res);
      }
      const ctrlM = arg.match(/^(unmute|next|prev|scroll|bawah|atas|full|fullscreen|max|maximize|min|minimize|restore|stop)(?:\s+(\d+)x?)?(?:\s+(\d+)(?:s|detik|d)?)?$/i);
      if (ctrlM) {
        const kw = ctrlM[1].toLowerCase();
        const rawDelay = ctrlM[3] ? Number(ctrlM[3]) : 0;
        const delaySeconds = rawDelay > 0 ? Math.max(3, Math.min(120, rawDelay)) : 0;
        const maxCount = delaySeconds > 0 ? 20 : 5;
        const count = Math.max(1, Math.min(maxCount, Number(ctrlM[2] || 1)));
        const cmdMap = {
          unmute: 'unmute_player',
          next: 'next_video',
          prev: 'prev_video',
          scroll: 'scroll_down',
          bawah: 'scroll_down',
          atas: 'scroll_up',
          full: 'fullscreen',
          fullscreen: 'fullscreen',
          max: 'maximize',
          maximize: 'maximize',
          min: 'minimize',
          minimize: 'minimize',
          restore: 'restore',
          stop: 'stop_scroll'
        };
        const command = cmdMap[kw] || 'next_video';
        const res = this.laptopBridge.enqueueCommand({
          action: 'browser_control',
          params: { command, count, delaySeconds },
          chatJid
        });
        const label =
          command === 'stop_scroll'
            ? 'Hentikan Auto-Scroll Laptop'
            : delaySeconds > 0
              ? `Auto-Scroll Chrome: ${command} (${count}x tiap ${delaySeconds} detik)`
              : `Remote Chrome Laptop: ${command}${count > 1 ? ` (${count}x)` : ''}`;
        return this.formatLaptopEnqueueReply(label, res);
      }
      if (/^(?:reels|ig\s+reels)$/i.test(arg)) {
        const res = this.laptopBridge.enqueueCommand({
          action: 'open_url',
          params: { url: 'https://www.instagram.com/reels/' },
          chatJid
        });
        return this.formatLaptopEnqueueReply('Buka Instagram Reels di Chrome Laptop', res);
      }
      const mediaM = arg.match(/^(?:media|vol|volume)\s+(\S+)$/i);
      if (mediaM) {
        const rawVal = mediaM[1].toLowerCase().replace(/%$/, '');
        if (/^\d{1,3}$/.test(rawVal)) {
          const level = Math.max(0, Math.min(100, Number(rawVal)));
          const res = this.laptopBridge.enqueueCommand({
            action: 'media_control',
            params: { command: 'set_volume', level },
            chatJid
          });
          return this.formatLaptopEnqueueReply(`Atur Volume Laptop ke ${level}%`, res);
        }
        const map = {
          play: 'play_pause', pause: 'play_pause', toggle: 'play_pause',
          next: 'next', prev: 'prev', back: 'prev',
          mute: 'mute', 'vol+': 'volume_up', up: 'volume_up', 'vol-': 'volume_down', down: 'volume_down'
        };
        const command = map[rawVal];
        if (!command) return '⚠️ Pilih: `0-100`, `play`, `pause`, `next`, `prev`, `mute`, `vol+`, atau `vol-`.';
        const res = this.laptopBridge.enqueueCommand({ action: 'media_control', params: { command }, chatJid });
        return this.formatLaptopEnqueueReply(`Kontrol Media Laptop: ${command}`, res);
      }
      const appM = arg.match(/^app\s+(\S+)$/i);
      if (appM) {
        const res = this.laptopBridge.enqueueCommand({ action: 'open_app', params: { app: appM[1].toLowerCase() }, chatJid });
        return this.formatLaptopEnqueueReply(`Buka Aplikasi Laptop: ${appM[1]}`, res);
      }
      if (/^status$/i.test(arg)) {
        const res = this.laptopBridge.enqueueCommand({ action: 'get_status', params: {}, chatJid });
        return this.formatLaptopEnqueueReply('Minta Status Baterai & RAM Laptop', res);
      }
      if (/^lock$/i.test(arg)) {
        const res = this.laptopBridge.enqueueCommand({ action: 'lock_screen', params: {}, chatJid });
        return this.formatLaptopEnqueueReply('Kunci Layar Laptop Windows', res);
      }
      return '⚠️ Perintah `/laptop` tidak dikenali. Ketik `/laptop` untuk melihat daftar perintah.';
    }

    // Google Hub shortcuts: /email, /drive, /jadwal
    const emailMatch = trimmed.match(/^\/(?:email|gmail|inbox)(?:\s+(.+))?$/i);
    if (emailMatch) {
      if (!this.googleHub?.isConfigured?.()) {
        return '📧 Gmail belum terhubung. Jalankan `npm run setup:google` sekali untuk menghubungkan Google Ecosystem!';
      }
      const q = (emailMatch[1] || 'in:inbox').trim();
      const emails = await this.googleHub.listInbox({ query: q, maxResults: 8 });
      if (emails.length === 0) return `📧 Tidak ada email ditemukan untuk: \`${q}\`.`;
      const lines = [`📧 *INBOX GMAIL (${emails.length} terbaru)*`, ''];
      emails.forEach((em, i) => {
        const badge = em.isPromo ? '🏷️' : em.unread ? '🔵' : '⚪';
        const att = em.attachments.length > 0 ? ` 📎(${em.attachments.length})` : '';
        lines.push(`${i + 1}. ${badge} *${em.subject}*${att}`);
        lines.push(`   _${em.from.split('<')[0].trim()}_`);
      });
      lines.push('', 'Tip: *Swipe-Reply* pesan ini lalu bilang _"buat draft balasan nomor 1..."_ atau _"bersihkan email promo"_.');
      return lines.join('\n');
    }

    const driveMatch = trimmed.match(/^\/drive(?:\s+(.+))?$/i);
    if (driveMatch) {
      if (!this.googleHub?.isConfigured?.()) {
        return '📁 Google Drive belum terhubung. Jalankan `npm run setup:google` sekali untuk menghubungkan Google Ecosystem!';
      }
      const q = (driveMatch[1] || '').trim();
      const files = await this.googleHub.searchDriveFiles({ query: q, maxResults: 8 });
      if (files.length === 0) return `📁 Tidak ada file ditemukan di Google Drive untuk: \`${q || 'terbaru'}\`.`;
      const lines = [`📁 *GOOGLE DRIVE (${q ? `Cari: ${q}` : 'File Terbaru'})*`, ''];
      files.forEach((f, i) => {
        lines.push(`${i + 1}. *${f.name}*`);
        lines.push(`   ID: \`${f.id}\``);
      });
      lines.push('', 'Tip: *Swipe-Reply* pesan ini lalu bilang _"kirim nomor 1 ke sini"_ atau _"kirim nomor 2 ke grup X"_.');
      return lines.join('\n');
    }

    const jadwalMatch = trimmed.match(/^\/(?:jadwal|calendar|kalender)(?:\s+(\d+))?$/i);
    if (jadwalMatch) {
      if (!this.googleHub?.isConfigured?.()) {
        return '📅 Google Calendar belum terhubung. Jalankan `npm run setup:google` sekali untuk menghubungkan Google Ecosystem!';
      }
      const days = Number(jadwalMatch[1] || 7);
      const events = await this.googleHub.listCalendarEvents({ days, maxResults: 12 });
      if (events.length === 0) return `📅 Tidak ada jadwal di Google Calendar untuk ${days} hari ke depan.`;
      const lines = [`📅 *JADWAL ${days} HARI KE DEPAN*`, ''];
      events.forEach((ev, i) => {
        const start = String(ev.start || '').replace('T', ' ').slice(0, 16);
        lines.push(`${i + 1}. \`${start}\` — *${ev.summary}*${ev.location ? ` (${ev.location})` : ''}`);
      });
      return lines.join('\n');
    }

    // WA Comms shortcuts: /kontak, /grup, /ringkasgrup, /autoreply
    const kontakMatch = trimmed.match(/^\/(?:kontak|contacts?)(?:\s+(.+))?$/i);
    if (kontakMatch) {
      if (!this.waComms) return '⚠️ Modul WA Comms tidak aktif.';
      const arg = (kontakMatch[1] || '').trim();
      if (/^sync$/i.test(arg)) {
        if (!this.googleHub?.isConfigured?.()) {
          return '⚠️ Google belum terhubung. Kirim saja file `.vcf` ekspor kontak dari iPhone/Google Contacts langsung ke chat ini untuk impor otomatis semuanya!';
        }
        try {
          const gContacts = await this.googleHub.listGoogleContacts();
          const res = this.waComms.importBulkContacts(gContacts, { source: 'google_contacts' });
          return [
            `✅ *Sinkron Google Contacts selesai!*`,
            `• Kontak baru    : ${res.importedCount}`,
            `• Diperbarui     : ${res.updatedCount}`,
            `• Total Buku Bot : *${res.totalContacts} kontak*`,
            res.sampleNames.length ? `• Contoh         : ${res.sampleNames.join(', ')}` : ''
          ].filter(Boolean).join('\n');
        } catch (err) {
          const msg = String(err?.message || err);
          if (/insufficient|scope|403|permission|not been used|disabled/i.test(msg)) {
            return [
              '⚠️ Token Google saat ini belum memiliki izin *Google Contacts* (`contacts.readonly`).',
              '',
              'Cara paling cepat tanpa perlu login ulang (10 detik, semua kontak langsung masuk):',
              '• *Dari iPhone:* buka app *Contacts* → *Lists* → tekan tahan *All Contacts* → *Export* → kirim file `.vcf` ke chat ini!',
              '• *Dari Google Contacts:* buka `contacts.google.com` → *Export* (vCard / CSV) → kirim filenya ke chat ini!'
            ].join('\n');
          }
          return `⚠️ Gagal sinkron Google Contacts: ${msg}`;
        }
      }

      if (!arg || /^list$/i.test(arg)) {
        const contacts = this.waComms.listContacts();
        if (contacts.length === 0) {
          return [
            '📒 *BUKU KONTAK BOT (Kosong)*',
            '',
            'Cara simpan semua kontak sekaligus (otomatis, tanpa ketik satu-satu):',
            '• *Dari iPhone:* Contacts → Lists → tahan *All Contacts* → *Export* → kirim file `.vcf` ke chat ini',
            '• *Dari Google Contacts:* `contacts.google.com` → *Export* → kirim file `.vcf`/`.csv` ke chat ini',
            '• *Share Kontak WA:* tekan 📎 → *Kontak* → pilih teman lalu kirim ke chat ini',
            '• *Manual:* `/kontak tambah Budi 081200000002`'
          ].join('\n');
        }
        const lines = [`📒 *BUKU KONTAK BOT (${contacts.length})*`, ''];
        contacts.slice(0, 40).forEach((c, i) => {
          const aliasText = c.aliases?.length ? ` _(${c.aliases.join(', ')})_` : '';
          lines.push(`${i + 1}. *${c.name}*${aliasText} — \`${c.phone}\``);
        });
        if (contacts.length > 40) {
          lines.push(`...dan ${contacts.length - 40} kontak lainnya.`);
        }
        lines.push('', 'Tambah: `/kontak tambah <nama> <nomor>` · Sync Google: `/kontak sync` · Hapus: `/kontak hapus <nama>`');
        return lines.join('\n');
      }

      const delM = arg.match(/^(?:hapus|del|rm|remove)\s+(.+)$/i);
      if (delM) {
        const removed = this.waComms.deleteContact(delM[1].trim());
        if (!removed) return `⚠️ Kontak \`${delM[1].trim()}\` tidak ditemukan di Buku Kontak.`;
        return `🗑️ Kontak *${removed.name}* (\`${removed.phone}\`) dihapus dari Buku Kontak.`;
      }

      const addBody = arg.replace(/^(?:tambah|simpan|add|save)\s+/i, '').trim();
      const phoneMatch = addBody.match(/(\+?\d[\d\s\-()]{7,}\d)\s*$/);
      if (!phoneMatch) {
        return '⚠️ Format: `/kontak tambah <nama> <nomor WA>`\nContoh: `/kontak tambah Budi 081200000002`';
      }
      const rawPhone = phoneMatch[1].trim();
      const rawName = addBody.slice(0, phoneMatch.index).trim();
      if (!rawName) {
        return '⚠️ Sertakan nama kontaknya ya bosku. Contoh: `/kontak tambah Budi 081200000002`';
      }
      try {
        const saved = this.waComms.saveContact({ name: rawName, phone: rawPhone });
        return [
          `✅ *Kontak tersimpan di Buku Kontak!*`,
          `• Nama  : *${saved.name}*`,
          `• Nomor : \`${saved.phone}\``,
          '',
          `Sekarang bosku bisa langsung bilang _"kirim pesan ke ${saved.name} bilang ..."_ — langsung terkirim otomatis tanpa tanya \`ya\`!`
        ].join('\n');
      } catch (err) {
        return `⚠️ ${err?.message || String(err)}`;
      }
    }

    if (lower === '/grup' || lower === '/groups') {
      await this.waComms?.refreshParticipatingGroups?.({ force: true }).catch(() => {});
      const groups = this.waComms?.listKnownGroups?.() || [];
      if (groups.length === 0) {
        return '📤 Belum ada grup WhatsApp yang ditemukan di akun ini.';
      }
      const lines = [`📤 *GRUP WHATSAPP AKTIF (${groups.length})*`, ''];
      groups.slice(0, 40).forEach((g, i) => {
        const meta = g.messageCount > 0
          ? `${g.messageCount} pesan tersimpan`
          : (g.participantsCount ? `${g.participantsCount} anggota` : 'tersinkron');
        lines.push(`${i + 1}. *${g.name}* (${meta})`);
      });
      if (groups.length > 40) {
        lines.push(`...dan ${groups.length - 40} grup lainnya.`);
      }
      lines.push('', 'Ringkas obrolan grup: `/ringkasgrup <nama grup>`');
      return lines.join('\n');
    }

    const sumGroupMatch = trimmed.match(/^\/ringkasgrup(?:\s+(.+))?$/i);
    if (sumGroupMatch) {
      const query = (sumGroupMatch[1] || '').trim();
      const data = this.waComms?.getGroupMessages?.(query, { limit: 60, hours: 24 });
      if (!data || data.messages.length === 0) {
        return '📤 Belum ada pesan 24 jam terakhir untuk grup tersebut. Ketik `/grup` untuk melihat grup yang tersedia.';
      }
      const transcript = data.messages
        .map((m) => `[${m.at.slice(11, 16)}] ${m.sender}: ${m.text}`)
        .join('\n');
      return await this.brain.chat({
        chatJid,
        text: `Ringkas obrolan grup WhatsApp "${data.name}" berikut menjadi poin terstruktur: (1) Pengumuman/Info Penting, (2) Tugas/Deadline, (3) Link/File Penting, (4) Kesimpulan singkat.\n\n${transcript}`,
        modeName: 'WhatsApp & Komunikasi',
        executeTool: (name, args) => this.executeTool(chatJid, name, args)
      });
    }

    const groupAiMatch = trimmed.match(/^\/grupai(?:\s+(on|off)(?:\s+(.+))?)?$/i);
    if (groupAiMatch) {
      if (!this.waComms) return '⚠️ Modul WA Comms tidak aktif.';
      const toggle = groupAiMatch[1]?.toLowerCase();
      const groupQuery = (groupAiMatch[2] || '').trim();
      if (!toggle) {
        const st = this.waComms.getGroupAiState();
        return [
          `🤖 *MODE BOT GRUP (@TAG / REPLY): ${st.enabled ? '🟢 AKTIF' : '🔴 NONAKTIF'}*`,
          '',
          '• Saat aktif, bot akan menjawab jika ada yang *tag `@SUPERBOTTTTTT`* atau *reply pesan bot* di grup.',
          '• Privasi bosku 100% aman: di grup bot HANYA bisa menjawab pertanyaan umum, tugas/materi, cari web, & cek link (tidak bisa buka keuangan, Gmail, Drive, HP/laptop, maupun catatan pribadi bosku).',
          '',
          'Atur: `/grupai on` · `/grupai off` · `/grupai off <nama grup>`'
        ].join('\n');
      }
      const enabled = toggle === 'on';
      if (groupQuery) {
        await this.waComms.refreshParticipatingGroups().catch(() => {});
        const grp = this.waComms.findGroup(groupQuery);
        if (!grp) return `⚠️ Grup "${groupQuery}" tidak ditemukan. Cek daftar grup dengan \`/grup\`.`;
        this.waComms.setGroupAi({ enabled, groupJid: grp.jid });
        return enabled
          ? `🤖 Mode jawab \`@tag\` di grup *${grp.name}* *DIAKTIFKAN*.`
          : `🤖 Mode jawab \`@tag\` di grup *${grp.name}* *DIMATIKAN*.`;
      }
      this.waComms.setGroupAi({ enabled });
      return enabled
        ? '🤖 *Mode Bot Grup (`@tag` / Reply) AKTIF!* Bot siap menjawab pertanyaan di grup saat di-tag (privasi bosku tetap terkunci penuh).'
        : '🤖 *Mode Bot Grup (`@tag` / Reply) DIMATIKAN.* Bot kembali diam total di semua grup.';
    }

    const autoReplyMatch = trimmed.match(/^\/autoreply\s+(on|off)(?:\s+(.+))?$/i);
    if (autoReplyMatch) {
      const enabled = autoReplyMatch[1].toLowerCase() === 'on';
      const customMsg = (autoReplyMatch[2] || '').trim();
      const state = this.waComms.setAutoReply({ enabled, message: customMsg || undefined });
      return enabled
        ? `🤖 *Auto-Reply AKTIF* (maks 1x per 3 jam per pengirim DM asing).\nPesan: _"${state.message}"_`
        : '🤖 *Auto-Reply DIMATIKAN.*';
    }

    // ===================== TAHAP 4 SLASH COMMANDS =====================
    // Browser Cloud: /buka, /web, /ss, /screenshot, /pdfweb, /pantau
    const openWebMatch = trimmed.match(/^\/(?:buka|web)\s+(\S+)(?:\s+(.+))?$/i);
    if (openWebMatch) {
      if (!this.browserCloud) return '⚠️ Modul Browser Cloud tidak aktif.';
      const targetUrl = openWebMatch[1].trim();
      const extraAsk = (openWebMatch[2] || '').trim();
      const page = await this.browserCloud.openPage(targetUrl, { maxChars: 9000 });
      if (page.challengeDetected) {
        return `🛡️ *Halaman memiliki proteksi Anti-Bot / CAPTCHA*\n• Judul : ${page.title}\n• URL   : ${page.finalUrl}\n\nBot tidak melewati CAPTCHA demi keamanan. Silakan buka langsung dari browser HP bosku.`;
      }
      if (!this.brain.isConfigured()) {
        return `🌐 *${page.title}*\n🔗 ${page.finalUrl}\n\n${page.text.slice(0, 1500)}`;
      }
      const instruction = extraAsk
        ? `Berdasarkan isi halaman web "${page.title}" (${page.finalUrl}), jawab permintaan bosku: "${extraAsk}"\n\nIsi halaman:\n${page.text}`
        : `Ringkas isi halaman web "${page.title}" (${page.finalUrl}) secara terstruktur dalam poin-poin penting (bahasa Indonesia ringkas untuk WA).\n\nIsi halaman:\n${page.text}`;
      return await this.brain.chat({
        chatJid,
        text: instruction,
        modeName: 'Browser Cloud',
        executeTool: (name, args) => this.executeTool(chatJid, name, args)
      });
    }

    const ssMatch = trimmed.match(/^\/(?:ss|screenshot)\s+(?:(full)\s+)?(\S+)$/i);
    if (ssMatch) {
      if (!this.browserCloud) return '⚠️ Modul Browser Cloud tidak aktif.';
      const fullPage = Boolean(ssMatch[1]);
      const targetUrl = ssMatch[2].trim();
      const shot = await this.browserCloud.takeScreenshot(targetUrl, { fullPage });
      if (this.sendImageToChat) {
        const warn = shot.challengeDetected ? '\n⚠️ Halaman tampak menampilkan verifikasi anti-bot/CAPTCHA.' : '';
        await this.sendImageToChat(chatJid, {
          buffer: shot.buffer,
          caption: `🌐 *Screenshot${fullPage ? ' Full' : ''}:* ${shot.title}\n🔗 ${shot.finalUrl}${warn}`
        });
        return null;
      }
      return `✅ Screenshot *${shot.title}* berhasil diambil (${Math.round(shot.buffer.length / 1024)} KB).`;
    }

    const pdfWebMatch = trimmed.match(/^\/pdfweb\s+(\S+)$/i);
    if (pdfWebMatch) {
      if (!this.browserCloud) return '⚠️ Modul Browser Cloud tidak aktif.';
      const pdf = await this.browserCloud.exportPdf(pdfWebMatch[1].trim());
      if (this.sendDocumentToChat) {
        await this.sendDocumentToChat(chatJid, {
          buffer: pdf.buffer,
          fileName: pdf.fileName,
          mimeType: pdf.mimeType,
          caption: `📄 *PDF Halaman Web:* ${pdf.title}\n🔗 ${pdf.finalUrl}`
        });
        return null;
      }
      return `✅ PDF *${pdf.fileName}* siap (${Math.round(pdf.buffer.length / 1024)} KB).`;
    }

    const watchMatch = trimmed.match(/^\/pantau(?:\s+(.+))?$/i);
    if (watchMatch) {
      if (!this.browserCloud) return '⚠️ Modul Web Watcher tidak aktif.';
      const arg = (watchMatch[1] || '').trim();
      if (!arg || /^list$/i.test(arg)) {
        const list = this.browserCloud.listWatches();
        if (list.length === 0) {
          return '👁️ *WEB CHANGE WATCHER*\nBelum ada halaman yang dipantau.\n\nTambah pantauan: `/pantau <url> [nama]`\nContoh: `/pantau https://kampus.ac.id/pengumuman Pengumuman Kampus`';
        }
        const lines = [`👁️ *HALAMAN WEB DIPANTAU (${list.length})*`, ''];
        list.forEach((w, i) => {
          lines.push(`${i + 1}. *${w.label}* (\`${w.id}\`)`);
          lines.push(`   🔗 ${w.url}`);
        });
        lines.push('', 'Hapus pantauan: `/pantau hapus <nomor/ID>`');
        return lines.join('\n');
      }
      const delM = arg.match(/^(?:hapus|del|rm|remove)\s+(.+)$/i);
      if (delM) {
        const removed = this.browserCloud.removeWatch(delM[1].trim());
        if (!removed) return '⚠️ Halaman pantauan tidak ditemukan.';
        return `🗑️ Pantauan web dihapus: *${removed.label}* (${removed.url})`;
      }
      const [rawUrl, ...labelParts] = arg.split(/\s+/);
      const res = await this.browserCloud.addWatch({ url: rawUrl, label: labelParts.join(' ') });
      return res.alreadyExists
        ? `👁️ Halaman tersebut sudah dipantau: *${res.watch.label}* (\`${res.watch.id}\`).`
        : `✅ *Web Change Watcher aktif!*\n• Label : *${res.watch.label}*\n• URL   : ${res.watch.url}\n• ID    : \`${res.watch.id}\`\n\nBot akan langsung mengabari WA jika isi halaman ini berubah!`;
    }

    // Akademik: /ilmu2, /siakad, /tugas, /kuis
    const ilmu2Match = trimmed.match(/^\/ilmu2(?:\s+(.+))?$/i);
    if (ilmu2Match) {
      if (!this.academicHub) return '⚠️ Modul Akademik tidak aktif.';
      const arg = (ilmu2Match[1] || '').trim();
      if (!arg) {
        const cfg = this.academicHub.getPortalConfig();
        return [
          '🎓 *STATUS AKADEMIK (ILMU 2 & SIAKAD)*',
          '',
          `• Portal Ilmu 2 : ${cfg.ilmu2Url || '_Belum diset_ (`/ilmu2 seturl <url>`)'}`,
          `• Portal SIAKAD : ${cfg.siakadUrl || '_Belum diset_ (`/siakad seturl <url>`)'}`,
          `• iCal Ilmu 2   : ${cfg.icalUrl ? `🟢 Terhubung (${cfg.cachedIcalCount} event)` : '🟡 Belum diset'}`,
          `• Tugas Manual  : ${cfg.activeManualTasks} aktif`,
          '',
          '📌 *Cara hubungkan deadline Ilmu 2 otomatis 24/7 (tanpa password):*',
          '1. Buka Ilmu 2 → menu *Calendar* → *Export Calendar*',
          '2. Pilih *All events* & *Recent and next 60 days* → klik *Get Calendar URL*',
          '3. Kirim ke sini: `/ilmu2 setical <tempel-link>`',
          '',
          'Perintah cepat: `/tugas` · `/ilmu2 sync` · `/ilmu2 kalender`'
        ].join('\n');
      }
      const setIcal = arg.match(/^setical\s+(\S+)$/i);
      if (setIcal) {
        this.academicHub.setPortalConfig({ icalUrl: setIcal[1].trim() });
        try {
          const synced = await this.academicHub.syncIcal();
          return `✅ *Link iCal Ilmu 2 tersimpan & tersinkron!*\n• Total event terbaca: ${synced.totalEvents}\n• Deadline terdekat (30 hari): *${synced.upcomingCount}*\n\nKetik \`/tugas\` untuk melihat daftarnya, atau \`/ilmu2 kalender\` untuk sinkron ke Google Calendar.`;
        } catch (err) {
          return `✅ Link iCal tersimpan, tapi sinkronisasi awal gagal: ${err.message}`;
        }
      }
      const setUrl = arg.match(/^seturl\s+(\S+)$/i);
      if (setUrl) {
        const cfg = this.academicHub.setPortalConfig({ ilmu2Url: setUrl[1].trim() });
        return `✅ URL Portal Ilmu 2 tersimpan: ${cfg.ilmu2Url}`;
      }
      if (/^sync$/i.test(arg)) {
        const synced = await this.academicHub.syncIcal();
        return `🔄 *Sinkronisasi Ilmu 2 selesai!*\n• Total event: ${synced.totalEvents}\n• Deadline 30 hari ke depan: *${synced.upcomingCount}*\nKetik \`/tugas\` untuk lihat detailnya.`;
      }
      if (/^(?:kalender|calendar)$/i.test(arg)) {
        const synced = await this.academicHub.syncToGoogleCalendar(this.googleHub, { days: 21 });
        return synced.syncedCount === 0
          ? '📅 Semua deadline Ilmu 2 terdekat sudah sinkron di Google Calendar (tidak ada yang baru).'
          : `✅ *${synced.syncedCount} deadline kuliah* berhasil ditambahkan ke Google Calendar!`;
      }
      return '⚠️ Sub-perintah `/ilmu2` tidak dikenal. Pakai: `/ilmu2`, `/ilmu2 setical <url>`, `/ilmu2 seturl <url>`, `/ilmu2 sync`, atau `/ilmu2 kalender`.';
    }

    const siakadMatch = trimmed.match(/^\/siakad(?:\s+(.+))?$/i);
    if (siakadMatch) {
      if (!this.academicHub) return '⚠️ Modul Akademik tidak aktif.';
      const arg = (siakadMatch[1] || '').trim();
      const setUrl = arg.match(/^seturl\s+(\S+)$/i);
      if (setUrl) {
        const cfg = this.academicHub.setPortalConfig({ siakadUrl: setUrl[1].trim() });
        return `✅ URL Portal SIAKAD tersimpan: ${cfg.siakadUrl}`;
      }
      const cfg = this.academicHub.getPortalConfig();
      if (!cfg.siakadUrl) {
        return '🎓 URL SIAKAD belum diset. Simpan dulu dengan:\n`/siakad seturl https://siakad.kampusmu.ac.id`';
      }
      if (/^(?:ss|screenshot)$/i.test(arg) && this.browserCloud) {
        const shot = await this.browserCloud.takeScreenshot(cfg.siakadUrl);
        if (this.sendImageToChat) {
          await this.sendImageToChat(chatJid, {
            buffer: shot.buffer,
            caption: `🎓 *Portal SIAKAD:* ${shot.title}\n🔗 ${shot.finalUrl}`
          });
          return null;
        }
      }
      return `🎓 *Portal SIAKAD Bosku:*\n🔗 ${cfg.siakadUrl}\n\nKetik \`/siakad ss\` untuk cek screenshot halaman portalnya sekarang.`;
    }

    const tugasMatch = trimmed.match(/^\/tugas(?:\s+(.+))?$/i);
    if (tugasMatch) {
      if (!this.academicHub) return '⚠️ Modul Akademik tidak aktif.';
      const arg = (tugasMatch[1] || '').trim();
      if (!arg || /^\d+$/.test(arg)) {
        const days = arg ? Number(arg) : 14;
        const list = this.academicHub.listUpcomingDeadlines({ days });
        if (list.length === 0) {
          return `🎓 *DEADLINE TUGAS (${days} HARI KE DEPAN)*\nBelum ada deadline tercatat.\n\n• Tambah manual: \`/tugas tambah Laporan Basis Data | 2026-12-30 23:59 | Basis Data\`\n• Atau hubungkan Ilmu 2 iCal: \`/ilmu2\``;
        }
        const lines = [`🎓 *DEADLINE TUGAS & KULIAH (${list.length})*`, ''];
        list.forEach((d, i) => {
          const src = d.source === 'ilmu2' ? '🌐 Ilmu 2' : `📝 \`${d.id}\``;
          const c = d.course ? `[${d.course}] ` : '';
          lines.push(`${i + 1}. ${c}*${d.title}*`);
          lines.push(`   📅 ${d.formattedDue} _(${d.remaining})_ · ${src}`);
        });
        lines.push('', 'Tandai selesai: `/tugas selesai <nomor/ID>`');
        return lines.join('\n');
      }
      const addM = arg.match(/^(?:tambah|add)\s+(.+)$/i);
      if (addM) {
        const parts = addM[1].split('|').map((s) => s.trim());
        if (parts.length < 2) {
          return '⚠️ Format: `/tugas tambah <Judul Tugas> | <YYYY-MM-DD HH:MM> | [Matkul]`\nContoh: `/tugas tambah Makalah AI | 2026-12-30 23:59 | AI`';
        }
        const rawDue = parts[1].includes('T')
          ? parts[1]
          : /^\d{4}-\d{2}-\d{2}\s+\d{1,2}:\d{2}$/.test(parts[1])
            ? `${parts[1].replace(/\s+/, 'T')}:00+07:00`
            : /^\d{4}-\d{2}-\d{2}$/.test(parts[1])
              ? `${parts[1]}T23:59:00+07:00`
              : parts[1];
        const task = this.academicHub.addManualTask({
          title: parts[0],
          dueIso: rawDue,
          course: parts[2] || ''
        });
        return `✅ *Tugas kuliah dicatat!* (\`${task.id}\`)\n• Judul   : *${task.title}*${task.course ? `\n• Matkul  : ${task.course}` : ''}\n• Deadline: ${parts[1]}\n\nBot akan mengingatkan otomatis di H-1 & H-3 jam!`;
      }
      const doneM = arg.match(/^(?:selesai|done|hapus)\s+(.+)$/i);
      if (doneM) {
        const task = this.academicHub.completeTask(doneM[1].trim());
        if (!task) return '⚠️ Tugas manual tersebut tidak ditemukan.';
        return `✅ Mantap bosku! Tugas *${task.title}* ditandai selesai.`;
      }
      return '⚠️ Format `/tugas`: ketik `/tugas`, `/tugas tambah Judul | YYYY-MM-DD HH:MM | Matkul`, atau `/tugas selesai <ID>`.';
    }

    const kuisMatch = trimmed.match(/^\/kuis\s+(.+)$/i);
    if (kuisMatch) {
      if (!this.brain.isConfigured()) return '⚠️ Fitur `/kuis` butuh `GEMINI_API_KEY`.';
      const topic = kuisMatch[1].trim();
      return await this.brain.chat({
        chatJid,
        text: `Buatkan 5 soal kuis latihan ujian tingkat mahasiswa tentang "${topic}" (3 pilihan ganda + 2 isian singkat). Taruh kunci jawaban & pembahasan ringkas di bagian paling bawah agar bisa dipakai latihan dulu.`,
        modeName: 'Kuliah & LMS',
        executeTool: (name, args) => this.executeTool(chatJid, name, args)
      });
    }

    // Radar Peluang, Lomba, Magang, Beasiswa: /radar, /peluang, /lomba
    const radarMatch = trimmed.match(/^\/radar(?:\s+(.+))?$/i);
    if (radarMatch) {
      if (!this.opportunitiesHub) return '⚠️ Modul Radar Peluang tidak aktif.';
      const arg = (radarMatch[1] || '').trim();
      if (/^topik$/i.test(arg)) {
        const topics = this.opportunitiesHub.getRadarTopics();
        return `🎯 *Minat Radar Peluang saat ini (${topics.length} topik):*\n${topics.map((t, i) => `${i + 1}. ${t}`).join('\n')}\n\nTambah: \`/radar tambah topik1, topik2\`\nGanti semua: \`/radar topik topik1, topik2\`\nReset ke 14 tab terstruktur (Lomba/Magang/Beasiswa/Pelatihan): \`/radar preset\``;
      }
      if (/^(?:preset|reset)$/i.test(arg)) {
        const topics = this.opportunitiesHub.applyDefaultStructuredTopics();
        const synced = this.googleHub?.isConfigured?.() ? await this.opportunitiesHub.syncMasterSheet(this.googleHub) : null;
        return [
          `✅ *Struktur 14 Tab Terstruktur aktif!*`,
          topics.map((t, i) => `${i + 1}. ${t}`).join('\n'),
          synced?.url ? `\n📊 Google Sheet diperbarui (${synced.sheetCount} tab): ${synced.url}` : '',
          '\nKetik `/radar` untuk langsung panen info terbaru ke semua tab!'
        ].filter(Boolean).join('\n');
      }
      const tambahM = arg.match(/^(?:tambah|add)\s+(.+)$/i);
      if (tambahM) {
        const topics = this.opportunitiesHub.addRadarTopics(tambahM[1]);
        return `✅ *Minat Radar ditambahkan (total ${topics.length} topik):*\n${topics.map((t, i) => `${i + 1}. ${t}`).join('\n')}\n\nBot otomatis terus mencari & menambahkannya ke Google Sheet tiap 2 jam! Ketik \`/radar\` untuk langsung panen sekarang.`;
      }
      const topikM = arg.match(/^topik\s+(.+)$/i);
      if (topikM) {
        const topics = this.opportunitiesHub.setRadarTopics(topikM[1]);
        return `✅ *Topik Radar Peluang diperbarui (${topics.length} topik):*\n${topics.map((t, i) => `${i + 1}. ${t}`).join('\n')}\n\nBot otomatis terus mencari & menambahkannya ke Google Sheet tiap 2 jam! Ketik \`/radar\` untuk langsung panen sekarang.`;
      }
      const autoM = arg.match(/^auto(?:\s+(on|off|status|now))?$/i);
      if (autoM) {
        const sub = (autoM[1] || 'status').toLowerCase();
        if (sub === 'on') {
          this.opportunitiesHub.setAutoHarvestEnabled(true);
          return '✅ *Radar Auto-Harvest 24/7 AKTIF!* Bot terus mencari peluang tiap 2 jam dan langsung menambahkannya ke Google Sheet tanpa spam WA.';
        }
        if (sub === 'off') {
          this.opportunitiesHub.setAutoHarvestEnabled(false);
          return '⏸️ *Radar Auto-Harvest 24/7 dijeda.* Ketik `/radar auto on` untuk mengaktifkan kembali.';
        }
        const st = this.opportunitiesHub.getStatusSummary();
        return [
          '🤖 *STATUS RADAR AUTO-HARVEST 24/7*',
          `• Status         : ${st.autoHarvestEnabled ? '🟢 AKTIF (panen tiap 2 jam senyap ke Sheet)' : '⏸️ Nonaktif'}`,
          `• Jumlah Topik   : ${st.radarTopicsCount} topik`,
          `• Total di Sheet : ${st.opportunitiesCount} peluang`,
          `• Panen Terakhir : ${st.lastHarvestAt ? `${st.lastHarvestAt.replace('T', ' ').slice(0, 16)} (+${st.lastHarvestAdded} baru)` : 'Menunggu jadwal / ketik `/radar`'}`,
          st.masterSheetUrl ? `• 📊 Google Sheet: ${st.masterSheetUrl}` : '• 📊 Google Sheet: ketik `/radar` untuk mulai panen & bikin Sheet!'
        ].join('\n');
      }
      const rssM = arg.match(/^rss(?:\s+(.+))?$/i);
      if (rssM) {
        const rssArg = (rssM[1] || '').trim();
        if (!rssArg || /^list$/i.test(rssArg)) {
          const feeds = this.opportunitiesHub.listRssFeeds();
          if (feeds.length === 0) {
            return '📰 Belum ada sumber RSS portal resmi.\nTambah dengan: `/radar rss <url-rss> [nama]`';
          }
          return [
            `📰 *SUMBER RSS RADAR (${feeds.length})*`,
            '',
            ...feeds.map((f, i) => `${i + 1}. *${f.label}* (\`${f.id}\`) — ${f.url}`),
            '',
            'Hapus: `/radar rss hapus <nomor/ID>`'
          ].join('\n');
        }
        const delRss = rssArg.match(/^(?:hapus|del|rm)\s+(.+)$/i);
        if (delRss) {
          const removed = this.opportunitiesHub.removeRssFeed(delRss[1].trim());
          return removed ? `🗑️ Sumber RSS dihapus: *${removed.label}*` : '⚠️ Sumber RSS tidak ditemukan.';
        }
        const [feedUrl, ...labelParts] = rssArg.split(/\s+/);
        const added = this.opportunitiesHub.addRssFeed({ url: feedUrl, label: labelParts.join(' ') });
        return added.alreadyExists
          ? `📰 Feed RSS tersebut sudah terdaftar: *${added.feed.label}*.`
          : `✅ Sumber RSS ditambahkan: *${added.feed.label}* (\`${added.feed.id}\`).`;
      }
      const allCount = this.opportunitiesHub.getRadarTopics().length;
      const res = await this.opportunitiesHub.autoHarvestToSheet({
        searchFn: this.searchWebFn,
        googleHub: this.googleHub,
        brain: this.brain,
        browserCloud: this.browserCloud,
        topicsOverride: arg ? [arg] : null,
        maxTopicsPerRun: arg ? 1 : Math.min(25, Math.max(4, allCount)),
        includeInstagram: true
      });
      const lines = [
        '🚀 *RADAR PELUANG SELESAI & MASUK GOOGLE SHEET!*',
        `• Topik dipindai : ${res.scannedTopics.join(', ')}`,
        `• Temuan valid   : *+${res.addedCount} peluang* (wajib deadline ≥ hari ini)`,
        res.skippedExpiredCount ? `• Dibuang/lampau : ${res.skippedExpiredCount} kandidat lewat/tanpa tanggal` : '',
        res.prunedCount ? `• Dibersihkan    : ${res.prunedCount} baris lama dihapus dari Sheet` : '',
        `• Total di Sheet : *${res.totalCount} peluang aktif*`
      ].filter(Boolean);
      if (res.sheetUrl) {
        lines.push(`• 📊 Link Sheet  : ${res.sheetUrl}`);
      }
      if (res.addedSample?.length > 0) {
        lines.push('', '✨ *Contoh temuan terbaru:*');
        res.addedSample.forEach((it, i) => {
          lines.push(`${i + 1}. [${it.category.toUpperCase()}] *${it.title}*`);
        });
      }
      lines.push('', '🤖 _Auto-Harvest 24/7 aktif — bot terus mencari tiap 2 jam & otomatis mengisi Google Sheet tanpa spam WA!_');
      return lines.join('\n');
    }

    const oppMatch = trimmed.match(/^\/(?:peluang|lomba)(?:\s+(.+))?$/i);
    if (oppMatch) {
      if (!this.opportunitiesHub) return '⚠️ Modul Master Tracker Peluang tidak aktif.';
      const arg = (oppMatch[1] || '').trim();
      if (/^(?:sheet|sheets|sync|export)$/i.test(arg)) {
        const res = await this.opportunitiesHub.syncMasterSheet(this.googleHub);
        const tabInfo = res.sheetCount ? `\n• Jumlah tab tabel: *${res.sheetCount} tab* (1 Ringkasan + per topik)` : '';
        return `📊 *Master Tracker Peluang disinkronkan ke Google Sheet Multi-Tab!*\n• Jumlah peluang: *${res.count}*${tabInfo}\n• Link Sheet: ${res.url}`;
      }
      const statusM = arg.match(/^status\s+(\S+)\s+(.+)$/i);
      if (statusM) {
        const updated = this.opportunitiesHub.updateOpportunityStatus(statusM[1], statusM[2]);
        if (!updated) return '⚠️ Peluang tidak ditemukan.';
        return `✅ Status *${updated.title}* diubah menjadi *${updated.status}*.`;
      }
      const delOpp = arg.match(/^(?:hapus|del|rm)\s+(.+)$/i);
      if (delOpp) {
        const removed = this.opportunitiesHub.deleteOpportunity(delOpp[1].trim());
        return removed ? `🗑️ Peluang dihapus: *${removed.title}*` : '⚠️ Peluang tidak ditemukan.';
      }
      const list = this.opportunitiesHub.listOpportunities({ category: arg });
      if (list.length === 0) {
        return '🚀 *MASTER TRACKER PELUANG*\nBelum ada peluang tersimpan.\n\n• Kirim *screenshot poster IG* → balas `3` untuk ekstrak & simpan otomatis!\n• Atau cari peluang baru dengan `/radar`';
      }
      const lines = [`🚀 *MASTER TRACKER PELUANG (${list.length} aktif)*`, ''];
      list.forEach((o, i) => {
        const dl = o.deadline
          ? `${o.deadline}${o.daysLeft !== null ? ` _(H-${Math.max(0, o.daysLeft)})_` : ''}`
          : 'Tanpa deadline';
        lines.push(`${i + 1}. *[${o.category.toUpperCase()}] ${o.title}* (\`${o.id}\`)`);
        lines.push(`   📅 ${dl} · Status: *${o.status}*${o.fee ? ` · ${o.fee}` : ''}`);
        if (o.link) lines.push(`   🔗 ${o.link}`);
      });
      lines.push('', 'Ekspor ke Google Sheet: `/peluang sheet` · Ubah status: `/peluang status <no/ID> Sudah Daftar`');
      return lines.join('\n');
    }

    // Expiry Tracker: /expiry
    const expiryMatch = trimmed.match(/^\/expiry(?:\s+(.+))?$/i);
    if (expiryMatch) {
      if (!this.opportunitiesHub) return '⚠️ Modul Expiry Tracker tidak aktif.';
      const arg = (expiryMatch[1] || '').trim();
      if (!arg || /^list$/i.test(arg)) {
        const items = this.opportunitiesHub.listExpiries();
        if (items.length === 0) {
          return '⏳ *EXPIRY TRACKER*\nBelum ada item masa berlaku tercatat.\n\nTambah dengan:\n`/expiry tambah Spotify Premium | 2027-01-15 | langganan`\nAtau kirim VN: _"ingetin SIM C habis 20 Mei 2027"_';
        }
        const lines = [`⏳ *EXPIRY TRACKER (${items.length} item)*`, ''];
        items.forEach((it, i) => {
          const left = it.daysLeft < 0 ? '⚠️ LEWAT' : it.daysLeft === 0 ? '🚨 HARI INI' : `H-${it.daysLeft}`;
          lines.push(`${i + 1}. *[${it.category}] ${it.name}* (\`${it.id}\`)`);
          lines.push(`   📅 ${it.expiryDate} _(${left})_${it.notes ? ` · ${it.notes}` : ''}`);
        });
        lines.push('', 'Hapus: `/expiry hapus <nomor/ID>`');
        return lines.join('\n');
      }
      const addE = arg.match(/^(?:tambah|add)\s+(.+)$/i);
      if (addE) {
        const parts = addE[1].split('|').map((s) => s.trim());
        if (parts.length < 2) {
          return '⚠️ Format: `/expiry tambah <Nama> | <YYYY-MM-DD> | [Kategori] | [Catatan]`';
        }
        const item = this.opportunitiesHub.addExpiry({
          name: parts[0],
          expiryDate: parts[1],
          category: parts[2] || 'lainnya',
          notes: parts[3] || ''
        });
        return `✅ *Expiry Tracker dicatat!* (\`${item.id}\`)\n• Item    : *${item.name}* [${item.category}]\n• Tanggal : ${item.expiryDate}\n\nBot akan mengingatkan otomatis di H-7, H-3, H-1, & H-0!`;
      }
      const delE = arg.match(/^(?:hapus|del|rm)\s+(.+)$/i);
      if (delE) {
        const removed = this.opportunitiesHub.removeExpiry(delE[1].trim());
        return removed ? `🗑️ Item expiry dihapus: *${removed.name}*` : '⚠️ Item expiry tidak ditemukan.';
      }
      return '⚠️ Format `/expiry`: ketik `/expiry`, `/expiry tambah Nama | YYYY-MM-DD | kategori`, atau `/expiry hapus <ID>`.';
    }

    // ===================== TAHAP 5: CREATIVE STUDIO SLASH COMMANDS =====================

    // /pptx <topik> [| jumlah_slide] [| tema]
    const pptxMatch = trimmed.match(/^\/pptx(?:\s+(.+))?$/i);
    if (pptxMatch) {
      if (!this.creativeStudio) return '⚠️ Modul Creative Studio tidak aktif.';
      const rawArg = (pptxMatch[1] || '').trim();
      if (!rawArg) {
        return '📽️ *Generator PowerPoint (.pptx)*\nContoh:\n• `/pptx Pengenalan Machine Learning`\n• `/pptx Strategi Data Analytics | 8 | emerald`\nTema tersedia: `navy`, `emerald`, `purple`, `coral`.';
      }
      const parts = rawArg.split('|').map((s) => s.trim());
      const res = await this.creativeStudio.docs.generatePptxFromTopic({
        topic: parts[0],
        slideCount: parts[1] ? Number(parts[1]) : 6,
        theme: parts[2] || 'navy'
      });
      if (this.sendDocumentToChat) {
        await this.sendDocumentToChat(chatJid, {
          buffer: res.buffer,
          fileName: res.fileName,
          mimeType: res.mimeType,
          caption: `📽️ *Presentasi siap!* (${res.slideCount} slide) — *${parts[0]}*`
        });
        return `✅ File *${res.fileName}* (${res.slideCount} slide) sudah dikirim!`;
      }
      return `✅ Presentasi *${res.fileName}* (${res.slideCount} slide) berhasil dibuat.`;
    }

    // /docx <topik> [| tipe]
    const docxMatch = trimmed.match(/^\/docx(?:\s+(.+))?$/i);
    if (docxMatch) {
      if (!this.creativeStudio) return '⚠️ Modul Creative Studio tidak aktif.';
      const rawArg = (docxMatch[1] || '').trim();
      if (!rawArg) {
        return '📝 *Generator Dokumen Word (.docx)*\nContoh:\n• `/docx Laporan Praktikum Basis Data | laporan`\n• `/docx Proposal Lomba Data Science | proposal`';
      }
      const parts = rawArg.split('|').map((s) => s.trim());
      const res = await this.creativeStudio.docs.generateDocxFromTopic({
        topic: parts[0],
        docType: parts[1] || 'laporan'
      });
      if (this.sendDocumentToChat) {
        await this.sendDocumentToChat(chatJid, {
          buffer: res.buffer,
          fileName: res.fileName,
          mimeType: res.mimeType,
          caption: `📝 *Dokumen Word siap!* (${res.sectionCount} bagian) — *${parts[0]}*`
        });
        return `✅ File *${res.fileName}* (${res.sectionCount} bagian) sudah dikirim!`;
      }
      return `✅ Dokumen *${res.fileName}* (${res.sectionCount} bagian) berhasil dibuat.`;
    }

    // /desain <poster|carousel|square|thumbnail|story> <topik> [| jumlah_slide]
    const desainMatch = trimmed.match(/^\/desain(?:\s+(.+))?$/i);
    if (desainMatch) {
      if (!this.creativeStudio) return '⚠️ Modul Creative Studio tidak aktif.';
      const rawArg = (desainMatch[1] || '').trim();
      if (!rawArg) {
        return '🎨 *Desain Visual PNG Instan*\nContoh:\n• `/desain poster Bootcamp Data Science Gratis`\n• `/desain carousel 5 Skill Wajib Data Analyst | 4`\n• `/desain thumbnail Cara Jadi Data Scientist 2027`\n• `/desain story Open Recruitment Lab AI`';
      }
      const m = rawArg.match(/^(poster|carousel|square|thumbnail|story)\s+(.+)$/i);
      const format = m ? m[1].toLowerCase() : 'poster';
      const rest = m ? m[2] : rawArg;
      const parts = rest.split('|').map((s) => s.trim());
      const brandKit = this.creativeStudio.content.getBrandKit();
      const res = await this.creativeStudio.design.createVisualDesign({
        format,
        topic: parts[0],
        slideCount: parts[1] ? Number(parts[1]) : format === 'carousel' ? 3 : 1,
        brandKit
      });
      if (this.sendImageToChat) {
        for (const img of res.images) {
          await this.sendImageToChat(chatJid, {
            buffer: img.buffer,
            caption: `🎨 *${res.presetLabel}* (${img.slideIndex}/${res.images.length}) — ${img.headline}`
          });
        }
        return `✅ *${res.images.length} desain PNG (${res.presetLabel})* sudah dikirim ke chat ini!`;
      }
      return `✅ *${res.images.length} desain PNG (${res.presetLabel})* berhasil dibuat.`;
    }

    // /video promo <judul> | <poin1; poin2; poin3> [| horizontal]
    const videoMatch = trimmed.match(/^\/video(?:\s+(.+))?$/i);
    if (videoMatch) {
      if (!this.creativeStudio) return '⚠️ Modul Video Engine tidak aktif.';
      const rawArg = (videoMatch[1] || '').trim();
      const promoM = rawArg.match(/^promo\s+(.+)$/i);
      if (promoM) {
        const parts = promoM[1].split('|').map((s) => s.trim());
        const brandKit = this.creativeStudio.content.getBrandKit();
        const res = await this.creativeStudio.video.renderPromoMotionVideo({
          title: parts[0],
          points: parts[1] || '',
          orientation: /horiz|16:9|landscape/i.test(parts[2] || '') ? 'horizontal' : 'vertical',
          brandKit
        });
        if (this.sendVideoToChat) {
          await this.sendVideoToChat(chatJid, {
            buffer: res.buffer,
            fileName: res.fileName,
            caption: `🎬 *Video Promo MP4 siap!* (${res.durationSeconds} dtk) — *${parts[0]}*`
          });
          return `✅ Video promo *${res.fileName}* (${res.durationSeconds} detik) sudah dikirim!`;
        }
        return `✅ Video promo *${res.fileName}* (${res.durationSeconds} detik) berhasil dirender.`;
      }
      const ffmpegOk = await this.creativeStudio.video.isFfmpegAvailable();
      return [
        `🎬 *VIDEO ENGINE 24/7 (FFmpeg: ${ffmpegOk ? '🟢 Siap' : '🔴 Belum terpasang'})*`,
        '',
        '• *Olah Video dari HP:* kirim langsung file video ke chat ini → pilih:',
        '  `4` AI Auto-Subtitle (`.srt` + tempel di video)',
        '  `5` Ekstrak Audio MP3',
        '  `6` Kompres ringan 720p',
        '  `7` Handoff buka di CapCut iPhone',
        '• *Buat Video Promo Reels/TikTok:*',
        '  `/video promo Judul Promo | Poin 1; Poin 2; Poin 3`'
      ].join('\n');
    }

    // /konten <platform> <topik> atau /konten list
    const kontenMatch = trimmed.match(/^\/konten(?:\s+(.+))?$/i);
    if (kontenMatch) {
      if (!this.creativeStudio) return '⚠️ Modul Creative Studio tidak aktif.';
      const rawArg = (kontenMatch[1] || '').trim();
      if (!rawArg || /^list$/i.test(rawArg)) {
        const drafts = this.creativeStudio.content.listDrafts(8);
        if (drafts.length === 0) {
          return '✍️ *AI CREATIVE DIRECTOR*\nBelum ada draf tersimpan.\nContoh:\n• `/konten linkedin Pengalaman ikut hackathon AI`\n• `/konten tiktok 3 Tools wajib anak Data Science`\n• `/konten ig Cara belajar SQL dari nol`\n• `/konten blog Tutorial EDA Python`';
        }
        const lines = [`✍️ *DRAF KONTEN TERAKHIR (${drafts.length})*`, ''];
        drafts.forEach((d, i) => lines.push(`${i + 1}. *[${d.platform.toUpperCase()}] ${d.title}* (\`${d.id}\`) — ${(d.createdAt || '').slice(0, 10)}`));
        return lines.join('\n');
      }
      const m = rawArg.match(/^(linkedin|tiktok|reels|ig|instagram|blog|portofolio)\s+(.+)$/i);
      const platform = m ? m[1].toLowerCase() : 'linkedin';
      const topic = m ? m[2].trim() : rawArg;
      const draft = await this.creativeStudio.content.generateContentDraft({ platform, topic });
      return `✍️ *DRAF KONTEN ${draft.platform.toUpperCase()}* (\`${draft.id}\`)\n\n${draft.body}\n\n💡 _Siap lanjut di HP? Ketik \`/handoff capcut\` atau \`/handoff instagram\`._`;
    }

    // /brand atau /brand set Nama | @handle | Tagline | #0F172A | #2563EB
    const brandMatch = trimmed.match(/^\/brand(?:\s+(.+))?$/i);
    if (brandMatch) {
      if (!this.creativeStudio) return '⚠️ Modul Creative Studio tidak aktif.';
      const rawArg = (brandMatch[1] || '').trim();
      const setM = rawArg.match(/^set\s+(.+)$/i);
      const kit = setM
        ? (() => {
            const p = setM[1].split('|').map((s) => s.trim());
            return this.creativeStudio.content.updateBrandKit({
              name: p[0],
              handle: p[1],
              tagline: p[2],
              primaryColor: p[3],
              accentColor: p[4]
            });
          })()
        : this.creativeStudio.content.getBrandKit();
      return [
        setM ? '✅ *Brand Kit diperbarui!*' : '🎨 *PERSONAL BRAND KIT*',
        `• Nama Brand : *${kit.name}*`,
        `• Handle     : ${kit.handle}`,
        `• Tagline    : ${kit.tagline}`,
        `• Warna      : Primer \`${kit.primaryColor}\` · Aksen \`${kit.accentColor}\``,
        '',
        'Ubah dengan: `/brand set Nama | @handle | Tagline | #0F172A | #2563EB`'
      ].join('\n');
    }

    // /canva [query]
    const canvaMatch = trimmed.match(/^\/canva(?:\s+(.+))?$/i);
    if (canvaMatch) {
      if (!this.creativeStudio) return '⚠️ Modul Creative Studio tidak aktif.';
      const res = await this.creativeStudio.design.listCanvaDesigns((canvaMatch[1] || '').trim());
      if (!res.ok) return `🎨 ${res.error}`;
      if (res.items.length === 0) return '🎨 Tidak ada desain Canva yang ditemukan.';
      const lines = [`🎨 *DESAIN CANVA (${res.items.length})*`, ''];
      res.items.forEach((d, i) => {
        lines.push(`${i + 1}. *${d.title}* (\`${d.id}\`)`);
        if (d.editUrl) lines.push(`   🔗 ${d.editUrl}`);
      });
      return lines.join('\n');
    }

    // /figma <url> atau /figma export <url> [nodeId]
    const figmaMatch = trimmed.match(/^\/figma(?:\s+(.+))?$/i);
    if (figmaMatch) {
      if (!this.creativeStudio) return '⚠️ Modul Creative Studio tidak aktif.';
      const rawArg = (figmaMatch[1] || '').trim();
      if (!rawArg) {
        return '🎨 *Figma API*\n• Inspeksi file: `/figma <url-figma>`\n• Ekspor PNG node: `/figma export <url-figma> [nodeId]`';
      }
      const expM = rawArg.match(/^export\s+(\S+)(?:\s+(\S+))?$/i);
      if (expM) {
        const exported = await this.creativeStudio.design.exportFigmaNodePng(expM[1], expM[2] || '');
        if (this.sendImageToChat) {
          await this.sendImageToChat(chatJid, {
            buffer: exported.buffer,
            caption: `🎨 *Ekspor PNG Figma* (\`${exported.nodeId}\`)`
          });
          return `✅ Frame Figma (\`${exported.nodeId}\`) berhasil diekspor ke PNG!`;
        }
        return `✅ Frame Figma (\`${exported.nodeId}\`) siap (${exported.fileName}).`;
      }
      const info = await this.creativeStudio.design.inspectFigmaFile(rawArg);
      if (!info.ok) return `🎨 ${info.error}`;
      const lines = [`🎨 *FIGMA: ${info.name}* (\`${info.fileKey}\`)`, ''];
      info.pages.forEach((p, i) => {
        lines.push(`${i + 1}. *${p.name}* (${p.frames.length} frame)`);
        p.frames.slice(0, 5).forEach((f) => lines.push(`   • ${f.name} (\`${f.id}\`)`));
      });
      return lines.join('\n');
    }

    // /handoff <capcut|vn|inshot|alightmotion|instagram|tiktok> [caption]
    const handoffMatch = trimmed.match(/^\/handoff(?:\s+(\S+)(?:\s+([\s\S]+))?)?$/i);
    if (handoffMatch) {
      if (!this.creativeStudio) return '⚠️ Modul Creative Studio tidak aktif.';
      const app = (handoffMatch[1] || '').trim();
      if (!app) {
        return '📱 *Handoff iPhone (iOS 27 Bridge)*\nBuka aplikasi editing/medsos + bawa caption langsung ke HP:\n• `/handoff capcut Caption video saya...`\n• `/handoff vn` · `/handoff inshot` · `/handoff instagram` · `/handoff tiktok`';
      }
      const res = await this.creativeStudio.content.handoffToIphone({
        app,
        caption: (handoffMatch[2] || '').trim()
      });
      return this.formatIosEnqueueReply(`Handoff Creative → ${res.appName}`, res.queued);
    }

    // /publish <judul> | <isi markdown> (Level 2 Approval YA!)
    const pubMatch = trimmed.match(/^\/publish(?:\s+([\s\S]+))?$/i);
    if (pubMatch) {
      if (!this.creativeStudio) return '⚠️ Modul Creative Studio tidak aktif.';
      const rawArg = (pubMatch[1] || '').trim();
      if (!rawArg || !rawArg.includes('|')) {
        return '🚀 *Publikasi Blog/Portofolio GitHub (Level 2 — Wajib YA)*\nFormat: `/publish Judul Artikel | Isi artikel Markdown...`';
      }
      if (!this.creativeStudio.content.isGithubConfigured()) {
        return '⚠️ `GITHUB_TOKEN` & `GITHUB_BLOG_REPO` belum diset di Railway.';
      }
      const [title, ...rest] = rawArg.split('|');
      const markdownContent = rest.join('|').trim();
      return this.approvalGate.requestApproval({
        chatJid,
        module: 'creativeStudio',
        action: 'github_publish',
        preview: `Publikasi Artikel ke GitHub (${this.config.githubBlogRepo})\n• Judul: *${title.trim()}*\n• Cuplikan: _"${markdownContent.slice(0, 120)}..."_`,
        execute: async () => {
          const pub = await this.creativeStudio.content.publishMarkdownToGithub({
            title: title.trim(),
            markdownContent
          });
          return `✅ *Artikel dipublikasikan ke GitHub!*\n• Path : \`${pub.path}\`\n• Link : ${pub.htmlUrl}`;
        }
      });
    }

    // Web Search command: /cari <topik>
    const searchMatch = trimmed.match(/^\/cari\s+(.+)$/i);
    if (searchMatch) {
      if (!this.brain.isConfigured()) {
        return '⚠️ Fitur `/cari` butuh `GEMINI_API_KEY` di `.env`.';
      }
      const result = await this.brain.searchWeb(searchMatch[1].trim());
      return `🔎 *HASIL PENCARIAN WEB*\n\n${result}`;
    }

    // Second Brain commands: /ingatan, /memori, /hapus_ingatan
    const memMatch = trimmed.match(/^\/(?:ingatan|memori|notes)(?:\s+(.+))?$/i);
    if (memMatch) {
      const q = (memMatch[1] || '').trim();
      const list = q ? this.store.searchMemories(q, 10) : this.store.getAllMemories().slice(0, 10);
      return formatMemoriesList(list, q ? `🧠 *Pencarian Memori: "${q}"*` : undefined);
    }

    const delMemMatch = trimmed.match(/^\/hapus_ingatan\s+(.+)$/i);
    if (delMemMatch) {
      const removed = this.store.deleteMemory(delMemMatch[1].trim());
      if (!removed) return '⚠️ Catatan dengan nomor/ID tersebut tidak ditemukan.';
      return `🗑️ Catatan dihapus dari Second Brain:\n• [${removed.category}] ${removed.text}`;
    }

    // Anti-Phishing command: /ceklink <url/pesan>
    const linkMatch = trimmed.match(/^\/ceklink\s+(.+)$/is);
    if (linkMatch) {
      const target = linkMatch[1].trim();
      const analysis = analyzeLinkHeuristics(target);
      return formatLinkSafetyReport(analysis);
    }

    return null;
  }

  /**
   * Menangani jalur cepat Keuangan (0 token AI).
   */
  async handleFinanceFastPath(chatJid, text, activeMode) {
    const parsed = parseMessage(text, { financeMode: activeMode === 1 });
    if (parsed.kind === 'ignore') return null;

    if (parsed.kind === 'help') {
      return formatHelpReply();
    }

    if (parsed.kind === 'error') {
      return formatErrorReply(parsed.tipe, parsed.reason);
    }

    if (parsed.kind === 'summary') {
      const res = await this.sheets.getSummary();
      return formatSummaryReply(res.summary, res.recent);
    }

    if (parsed.kind === 'undo') {
      const res = await this.sheets.undoLast(parsed.count || 1);
      return formatUndoReply(res.deletedItems || res.deleted, res.summary);
    }

    if (parsed.kind === 'clear_all' || parsed.kind === 'clear_month') {
      const scope = parsed.kind === 'clear_all' ? 'all' : 'month';
      const label = scope === 'all' ? '*SEMUA transaksi*' : '*semua transaksi BULAN INI*';
      return this.approvalGate.requestApproval({
        chatJid,
        module: 'finance',
        action: `clear_${scope}`,
        preview: `Menghapus ${label} di Google Sheet Keuangan.`,
        execute: async () => {
          const res = scope === 'all' ? await this.sheets.clearAll() : await this.sheets.clearMonth();
          return formatClearReply(res);
        }
      });
    }

    if (parsed.kind === 'confirm_delete') {
      return '⚠️ Tidak ada permintaan hapus yang menunggu konfirmasi (atau sudah kedaluwarsa). Ketik `hapus bulan ini` atau `hapus semua` lagi ya bosku.';
    }

    if (parsed.kind === 'transactions') {
      const res = await this.sheets.addTransactions(parsed.items);
      let reply = formatRecordedReply(res.recorded, res.summary);
      const budgetAlert = this.watcher.evaluateBudgetGuard(res.summary);
      if (budgetAlert) {
        reply += `\n\n${budgetAlert}`;
      }
      return reply;
    }

    return null;
  }

  async deliverConvertedFile(chatJid, out) {
    // Simpan file hasil konversi ke cache terbaru agar perintah lanjutan seperti "masukkan gdrive" langsung mengunggah file hasil ini!
    if (out?.buffer) {
      this.rememberRecentMedia(chatJid, {
        buffer: out.buffer,
        fileName: out.fileName || 'hasil-konversi',
        mimeType: out.mimeType || 'application/octet-stream',
        kind: out.sendType === 'audio' ? 'audio' : (out.sendType === 'video' || out.sendType === 'video_with_srt' ? 'video' : 'document')
      });
    }
    if (out.sendType === 'video_with_srt') {
      if (out.buffer && this.sendVideoToChat) {
        await this.sendVideoToChat(chatJid, {
          buffer: out.buffer,
          fileName: out.fileName,
          caption: out.caption
        });
      }
      if (out.srtBuffer && this.sendDocumentToChat) {
        await this.sendDocumentToChat(chatJid, {
          buffer: out.srtBuffer,
          fileName: out.srtFileName,
          mimeType: 'application/x-subrip',
          caption: '📝 File subtitle `.srt`.'
        });
      }
      return;
    }
    if (out.sendType === 'audio' && this.sendAudioToChat) {
      await this.sendAudioToChat(chatJid, { buffer: out.buffer, mimeType: out.mimeType });
      return;
    }
    if (out.sendType === 'video' && this.sendVideoToChat) {
      await this.sendVideoToChat(chatJid, {
        buffer: out.buffer,
        fileName: out.fileName,
        caption: out.caption
      });
      return;
    }
    if (this.sendDocumentToChat) {
      await this.sendDocumentToChat(chatJid, {
        buffer: out.buffer,
        fileName: out.fileName,
        mimeType: out.mimeType,
        caption: out.caption
      });
    }
  }

  /**
   * Jalur cepat konversi file 1:1 (Word/PPT/Excel/Foto <-> PDF, Pisah PDF, Video -> MP3/Kompres)
   * dari lampiran langsung, file yang di-reply (quotedMessage), ATAU file terakhir yang dikirim di chat (cache 15 menit).
   * Aman untuk DM maupun Grup — 100% konversi mesin (LibreOffice/pdf-lib/FFmpeg) tanpa pernah ditulis ulang AI!
   */
  async tryHandleFileConversion({ chatJid, text, inspected, downloadMedia, downloadQuotedMedia }) {
    if (!this.creativeStudio?.converter || !text) return null;

    const hasDirectMedia = Boolean(inspected?.hasMedia);
    const hasQuotedMedia = Boolean(inspected?.quoted?.hasMedia);
    const recentMedia = !hasDirectMedia && !hasQuotedMedia ? this.getRecentMedia(chatJid) : null;
    if (!hasDirectMedia && !hasQuotedMedia && !recentMedia) return null;

    const targetMeta = hasDirectMedia
      ? { mediaKind: inspected.kind, fileName: inspected.fileName || '' }
      : hasQuotedMedia
        ? { mediaKind: inspected.quoted.media?.kind || '', fileName: inspected.quoted.media?.fileName || '' }
        : { mediaKind: recentMedia.kind || '', fileName: recentMedia.fileName || '' };

    const detected = detectConversionIntent(text, targetMeta);
    if (!detected) return null;

    let downloaded = null;
    try {
      if (hasDirectMedia) {
        downloaded = typeof downloadMedia === 'function' ? await downloadMedia() : null;
      } else if (hasQuotedMedia) {
        downloaded = typeof downloadQuotedMedia === 'function' ? await downloadQuotedMedia() : null;
      } else {
        downloaded = { ok: true, ...recentMedia, cleanup: () => {} };
      }

      if (!downloaded?.ok) {
        return `⚠️ ${downloaded?.reason || 'Gagal mengunduh file yang akan dikonversi.'}`;
      }

      if (hasDirectMedia || hasQuotedMedia) {
        this.rememberRecentMedia(chatJid, downloaded);
      }

      // Kirim notifikasi proses instan agar user langsung tahu bot sedang bekerja (terutama file >1 MB)
      if (this.sendTextToChat && ['to_pdf', 'to_docx', 'to_mp3', 'compress_video', 'video_subtitle'].includes(detected.intent)) {
        const sizeMb = (downloaded.buffer.length / (1024 * 1024)).toFixed(1);
        const labelMap = {
          to_pdf: 'PDF',
          to_docx: 'Word (.docx)',
          to_mp3: 'Audio MP3',
          compress_video: 'Video 720p',
          video_subtitle: 'Video Auto-Subtitle'
        };
        await this.sendTextToChat(
          chatJid,
          `⏳ Sedang mengonversi *${downloaded.fileName || 'file'}* (${sizeMb} MB) ke *${labelMap[detected.intent]}* secara 1:1 tanpa mengubah isi... mohon tunggu sebentar ya bosku!`
        ).catch(() => {});
      }

      const out = await this.creativeStudio.converter.convertByIntent({
        intent: detected.intent,
        pageSpec: detected.pageSpec || '',
        media: downloaded,
        videoEngine: this.creativeStudio.video
      });
      await this.deliverConvertedFile(chatJid, out);
      return out.caption ? { handled: true, sentFile: true, caption: out.caption } : { handled: true, sentFile: true };
    } catch (err) {
      return `⚠️ Gagal mengonversi file: ${err?.message || String(err)}`;
    } finally {
      downloaded?.cleanup?.();
    }
  }

  /**
   * Titik masuk utama untuk setiap pesan yang sudah lolos whitelist pengirim.
   */
  async route({ chatJid, inspected, downloadMedia, downloadQuotedMedia }) {
    // Catat chat pribadi utama untuk target Morning Briefing & Watcher
    if (chatJid && !chatJid.endsWith('@g.us')) {
      this.watcher.setPrimaryChat(chatJid);
    }

    const text = String(inspected.text || '').trim();
    const quotedText = this.menuManager.resolveQuotedText(chatJid, inspected.quoted);

    // 1. Cek Hard-Block Keamanan Level 3
    const blocked = this.approvalGate.checkHardBlock(text, chatJid);
    if (blocked) {
      return blocked.message;
    }

    // 2. Cek Konfirmasi Level 2 (YA / BATAL) yang sedang menunggu
    if (text && this.approvalGate.hasPending(chatJid)) {
      const confReply = await this.approvalGate.handleConfirmationReply(chatJid, text);
      if (confReply) return confReply;
    }

    // 3. Cek Drop-and-Tanya (user membalas pilihan untuk file yang baru saja di-drop tanpa teks)
    if (inspected.kind === 'text' && text) {
      const pendingDrop = this.menuManager.getPendingDrop(chatJid);
      if (pendingDrop) {
        const dropReply = await this.handlePendingDropReply(chatJid, text, pendingDrop);
        if (dropReply) return dropReply;
      }
    }

    // 4. Control Plane, Slash Commands, Makro, & Menu 0-8 (untuk pesan teks)
    if (inspected.kind === 'text' && text) {
      const ctrlReply = await this.handleControlAndMenu(chatJid, text);
      if (ctrlReply) return ctrlReply;
    }

    // 5. Auto-Import File Kontak (.vcf / Google Contacts .csv) & Drop-and-Tanya untuk media tanpa caption
    if (inspected.kind === 'document' && this.waComms) {
      const lowerFile = String(inspected.fileName || '').toLowerCase();
      const lowerMime = String(inspected.mimeType || '').toLowerCase();
      const isVcf = /\.(?:vcf|vcard)$/i.test(lowerFile) || lowerMime.includes('vcard');
      const isCsv = /\.csv$/i.test(lowerFile) || lowerMime === 'text/csv';

      if (isVcf || isCsv) {
        const downloaded = await downloadMedia();
        if (!downloaded.ok) {
          return `⚠️ ${downloaded.reason}`;
        }
        try {
          const fileText = downloaded.buffer.toString('utf8');
          if (isVcf) {
            const res = this.waComms.importVcardText(fileText, { source: 'vcf_upload' });
            if (res.importedCount > 0 || res.updatedCount > 0) {
              return [
                '✅ *SEMUA KONTAK BERHASIL DIIMPOR KE BUKU KONTAK BOT!*',
                `• Kontak baru    : *${res.importedCount}*`,
                `• Diperbarui     : ${res.updatedCount}`,
                `• Total tersimpan: *${res.totalContacts} kontak*`,
                res.sampleNames.length ? `• Contoh         : ${res.sampleNames.join(', ')}` : '',
                '',
                'Sekarang bosku cukup bilang _"kirim pesan ke <nama> ..."_ — langsung terkirim otomatis tanpa tanya `ya`!'
              ].filter(Boolean).join('\n');
            }
            return '⚠️ File `.vcf` diterima, tapi tidak ditemukan nomor telepon yang valid di dalamnya.';
          }

          // Untuk .csv: cek dulu apakah ini ekspor Google Contacts (punya kolom Phone + Name/First Name)
          const firstLine = fileText.replace(/^\uFEFF/, '').split(/\r?\n/)[0] || '';
          const looksLikeContactsCsv =
            /(?:phone\s*1\s*-\s*value|given name|first name)/i.test(firstLine) &&
            /(?:phone|nomor|whatsapp|mobile|telp)/i.test(firstLine);
          if (looksLikeContactsCsv) {
            const res = this.waComms.importContactsCsvText(fileText, { source: 'csv_upload' });
            if (res.importedCount > 0 || res.updatedCount > 0) {
              return [
                '✅ *KONTAK CSV BERHASIL DIIMPOR KE BUKU KONTAK BOT!*',
                `• Kontak baru    : *${res.importedCount}*`,
                `• Diperbarui     : ${res.updatedCount}`,
                `• Total tersimpan: *${res.totalContacts} kontak*`,
                res.sampleNames.length ? `• Contoh         : ${res.sampleNames.join(', ')}` : '',
                '',
                'Sekarang bosku cukup sebut nama kontaknya saja untuk langsung kirim pesan WA!'
              ].filter(Boolean).join('\n');
            }
          }

          // Jika CSV biasa (dataset/keuangan) dan tanpa caption -> lanjut ke Drop-and-Tanya normal
          if (!text) {
            return this.menuManager.stageDroppedMedia(chatJid, { media: downloaded, inspected });
          }
        } finally {
          if (isVcf) downloaded.cleanup?.();
        }
      }
    }

    if (['image', 'document', 'video'].includes(inspected.kind) && !text) {
      const downloaded = await downloadMedia();
      if (!downloaded.ok) {
        return `⚠️ ${downloaded.reason}`;
      }
      this.rememberRecentMedia(chatJid, downloaded);
      return this.menuManager.stageDroppedMedia(chatJid, { media: downloaded, inspected });
    }

    // 6. Lokasi dikirim tanpa teks -> simpan cepat atau tawarkan bantuan
    if (inspected.kind === 'location' && !text) {
      const loc = inspected.location;
      const locLabel = [loc.name, loc.address].filter(Boolean).join(' — ') || `${loc.latitude}, ${loc.longitude}`;
      const mapsUrl = `https://maps.google.com/?q=${loc.latitude},${loc.longitude}`;
      const saved = this.store.addMemory({
        text: `Lokasi disimpan: ${locLabel} (${mapsUrl})`,
        category: 'lokasi',
        tags: ['lokasi', 'maps'],
        sourceType: 'location'
      });
      return `📍 *Lokasi tersimpan ke Second Brain!*\n• ${locLabel}\n• ${mapsUrl}\n• ID: \`${saved.id}\``;
    }

    // 7. Kontak (vCard / Share Contact WA) -> OTOMATIS simpan semua ke Buku Kontak Bot!
    if (inspected.kind === 'contact') {
      if (this.waComms && Array.isArray(inspected.contacts) && inspected.contacts.length > 0) {
        const combinedVcards = inspected.contacts.map((c) => c.vcard || '').filter(Boolean).join('\n');
        const res = this.waComms.importVcardText(combinedVcards, { source: 'wa_card' });
        if (res.importedCount > 0 || res.updatedCount > 0) {
          return [
            `✅ *${res.importedCount + res.updatedCount} kontak otomatis tersimpan ke Buku Kontak Bot!*`,
            res.sampleNames.length ? `• Nama  : *${res.sampleNames.join(', ')}*` : '',
            `• Total : ${res.totalContacts} kontak tersimpan`,
            '',
            'Sekarang bosku bisa langsung suruh kirim pesan ke nama tersebut tanpa perlu kirim nomor lagi!'
          ].filter(Boolean).join('\n');
        }
      }
      const names = (inspected.contacts || []).map((c) => c.displayName).join(', ');
      return `👤 Kontak diterima (*${names}*), tapi tidak ada nomor WA yang terbaca di kartu kontak tersebut.`;
    }

    // 8. Jalur Cepat Keuangan (Fast-Path 0 Token AI) untuk pesan teks murni
    const activeMode = this.menuManager.getActiveMode(chatJid);
    if (inspected.kind === 'text' && text) {
      const financeReply = await this.handleFinanceFastPath(chatJid, text, activeMode);
      if (financeReply) return financeReply;

      // Auto Anti-Phishing cepat jika user hanya forward 1 link mencurigakan (atau minta cek link)
      if (/^https?:\/\/\S+$/i.test(text)) {
        const analysis = analyzeLinkHeuristics(text);
        if (analysis.riskScore >= 2) {
          return formatLinkSafetyReport(analysis);
        }
      }
    }

    // 8b. Jalur Cepat Konversi File 1:1 (langsung dari file lampiran, file yang di-reply, ATAU file terakhir di chat)
    if (text && (inspected.hasMedia || inspected.quoted?.hasMedia || this.getRecentMedia(chatJid))) {
      const convResult = await this.tryHandleFileConversion({
        chatJid,
        text,
        inspected,
        downloadMedia,
        downloadQuotedMedia
      });
      if (convResult) {
        return typeof convResult === 'string' ? convResult : null;
      }
    }

    // 8c. Jalur Cepat Upload ke Google Drive ("masukkan gdrive", "upload ke drive", "simpan ke gdrive")
    if (text && this.googleHub?.isConfigured?.()) {
      const uploadDriveMatch = text.match(/^(?:tolong\s+)?(?:masukk?an|masukin|upload|unggah|simpan|taruh|pindahkan|pindahin)\s+(?:file\s+(?:ini|tadi|itu)\s+)?(?:ke\s+)?(?:google\s*drive|g-?drive|drive)(?:\s+(?:di\s+)?folder\s+(.+))?$/i);
      if (uploadDriveMatch && (inspected.hasMedia || inspected.quoted?.hasMedia || this.getRecentMedia(chatJid))) {
        let targetMedia = null;
        let shouldCleanup = false;
        try {
          if (inspected.hasMedia) {
            const res = await downloadMedia();
            if (!res?.ok) return `⚠️ ${res?.reason || 'Gagal mengunduh file.'}`;
            targetMedia = res;
            shouldCleanup = true;
          } else if (inspected.quoted?.hasMedia && typeof downloadQuotedMedia === 'function') {
            const res = await downloadQuotedMedia();
            if (!res?.ok) return `⚠️ ${res?.reason || 'Gagal mengunduh file yang dibalas.'}`;
            targetMedia = res;
            shouldCleanup = true;
          } else {
            targetMedia = this.getRecentMedia(chatJid);
          }

          if (targetMedia?.buffer) {
            const folderName = (uploadDriveMatch[1] || '').trim();
            const upRes = await this.executeTool(
              chatJid,
              'drive_upload_file',
              folderName ? { folderName } : {},
              { sourceMedia: targetMedia, userText: text }
            );
            return upRes.directReply || (upRes.ok ? '✅ Berhasil diunggah ke Google Drive!' : `⚠️ ${upRes.error}`);
          }
        } finally {
          if (shouldCleanup) targetMedia?.cleanup?.();
        }
      }
    }

    // 9. Jalur Otak AI Gemini Multimodal (Chat Bebas, Voice Note, Media + Caption, Swipe-Reply)
    let downloadedMedia = null;
    try {
      if (inspected.hasMedia) {
        const res = await downloadMedia();
        if (!res.ok) {
          return `⚠️ ${res.reason}`;
        }
        downloadedMedia = res;
        this.rememberRecentMedia(chatJid, downloadedMedia);
      } else if (inspected.quoted?.hasMedia && typeof downloadQuotedMedia === 'function') {
        // Izinkan swipe-reply foto referensi untuk dipakai Style-Match Poster/PPT/Video/Word!
        const res = await downloadQuotedMedia();
        if (res?.ok) {
          downloadedMedia = res;
          this.rememberRecentMedia(chatJid, downloadedMedia);
        }
      }

      // Jika user mengirim foto dengan caption (mis. poster lomba/magang), pindai otomatis QR Code & Linktree di dalamnya!
      let finalPromptText = text;
      if (downloadedMedia?.kind === 'image' && downloadedMedia.buffer) {
        const qrHint = await this.buildPosterQrContext(downloadedMedia.buffer);
        if (qrHint) {
          finalPromptText = `${text}\n\n${qrHint}`.trim();
        }
      }

      return await this.brain.chat({
        chatJid,
        text: finalPromptText,
        media: downloadedMedia,
        quotedText,
        modeName: MENU_MODES[activeMode]?.name,
        location: inspected.location,
        contacts: inspected.contacts,
        executeTool: (name, args) => this.executeTool(chatJid, name, args, { referenceMedia: downloadedMedia, sourceMedia: downloadedMedia, userText: text })
      });
    } finally {
      downloadedMedia?.cleanup?.();
    }
  }

  /**
   * Handler khusus Mode Bot Grup Publik Aman saat bot di-tag (@mention) atau di-reply di grup.
   * Dibatasi ketat: TIDAK memiliki akses ke tool keuangan, Google Hub, iOS/Laptop, Second Brain, maupun WA Outbound!
   */
  async handleGroupMention({ groupJid, groupName = '', senderName = 'Anggota', inspected, downloadMedia, downloadQuotedMedia }) {
    if (!this.waComms?.isGroupAiEnabled?.(groupJid)) return null;
    if (!this.waComms.consumeGroupAiCooldown(groupJid, 3000)) return null;

    // Bersihkan token mention @628xxxx / @73534xxx dari teks pertanyaan
    const rawText = String(inspected?.text || '').trim();
    const cleanedText = rawText.replace(/@\d{6,20}\b/g, '').replace(/\s{2,}/g, ' ').trim();

    // Tetap jalankan filter Keamanan Level 3
    const blocked = this.approvalGate.checkHardBlock(cleanedText, groupJid);
    if (blocked) {
      return blocked.message;
    }

    // Cek jalur cepat Konversi File 1:1 Aman di Grup (lampiran, file di-reply, atau file terakhir di grup)
    if (cleanedText && (inspected?.hasMedia || inspected?.quoted?.hasMedia || this.getRecentMedia(groupJid))) {
      const convResult = await this.tryHandleFileConversion({
        chatJid: groupJid,
        text: cleanedText,
        inspected,
        downloadMedia,
        downloadQuotedMedia
      });
      if (convResult) {
        return typeof convResult === 'string' ? convResult : null;
      }
    }

    if (!cleanedText && !inspected?.hasMedia && !inspected?.quoted?.text && !inspected?.quoted?.hasMedia) {
      return 'Halo! Ada yang bisa saya bantu? Tag saya sambil tulis pertanyaannya ya 😊';
    }

    let downloadedMedia = null;
    try {
      if (inspected?.hasMedia && typeof downloadMedia === 'function') {
        const res = await downloadMedia();
        if (res?.ok) {
          downloadedMedia = res;
          this.rememberRecentMedia(groupJid, downloadedMedia);
        }
      } else if (inspected?.quoted?.hasMedia && typeof downloadQuotedMedia === 'function') {
        const res = await downloadQuotedMedia();
        if (res?.ok) {
          downloadedMedia = res;
          this.rememberRecentMedia(groupJid, downloadedMedia);
        }
      }

      return await this.brain.chatGroupPublic({
        groupJid,
        groupName,
        senderName,
        text: cleanedText,
        media: downloadedMedia,
        quotedText: inspected?.quoted?.text || '',
        executePublicTool: async (toolName, toolArgs) => {
          if (toolName === 'search_web') {
            const summary = await this.brain.searchWeb(toolArgs?.query || '');
            return { ok: true, summary };
          }
          if (toolName === 'check_link_safety') {
            return { ok: true, ...analyzeLinkHeuristics(toolArgs?.textOrUrl || '') };
          }
          if (toolName === 'file_convert') {
            if (!this.creativeStudio?.converter) return { ok: false, error: 'Modul Konverter File tidak aktif.' };
            const src = (downloadedMedia?.buffer ? downloadedMedia : null) || this.getRecentMedia(groupJid);
            if (!src?.buffer) return { ok: false, error: 'Tidak ada file yang ditemukan untuk dikonversi. Reply file aslinya sambil tag saya ya!' };
            const fmtMap = {
              pdf: src.kind === 'image' ? 'image_to_pdf' : 'to_pdf',
              docx: 'to_docx',
              split_pdf: 'split_pdf',
              mp3: 'to_mp3',
              compress_video: 'compress_video'
            };
            const intent = fmtMap[String(toolArgs?.targetFormat || '').toLowerCase()];
            if (!intent) return { ok: false, error: 'Format target tidak didukung.' };
            const out = await this.creativeStudio.converter.convertByIntent({
              intent,
              pageSpec: toolArgs?.pageSpec || '',
              media: src,
              videoEngine: this.creativeStudio.video
            });
            await this.deliverConvertedFile(groupJid, out);
            return { ok: true, fileName: out.fileName, directReply: `✅ Konversi 1:1 selesai tanpa mengubah isi! File *${out.fileName}* sudah dikirim ke grup.` };
          }
          if (toolName === 'docx_edit_image') {
            if (!this.creativeStudio?.docxEditor) return { ok: false, error: 'Modul Editor Gambar DOCX tidak aktif.' };
            const src = (downloadedMedia?.buffer ? downloadedMedia : null) || this.getRecentMedia(groupJid);
            if (!src?.buffer) return { ok: false, error: 'Belum ada file Word (.docx) yang ditemukan. Kirim atau swipe-reply file .docx aslinya sambil tag saya ya!' };
            const lowerName = String(src.fileName || '').toLowerCase();
            if (!lowerName.endsWith('.docx') && !String(src.mimeType || '').includes('wordprocessingml')) {
              return { ok: false, error: `File "${src.fileName}" bukan .docx. Kirim file Word (.docx) aslinya (atau reply file PDF sambil ketik "@bot jadikan word" dulu) baru kecilkan/geser TTD-nya ya!` };
            }
            const edited = this.creativeStudio.docxEditor.editDocxImage({
              buffer: src.buffer,
              fileName: src.fileName,
              targetQuery: toolArgs?.targetQuery || '',
              imageIndex: Number.isInteger(toolArgs?.imageIndex) ? toolArgs.imageIndex : null,
              scalePercent: toolArgs?.scalePercent ?? null,
              widthCm: toolArgs?.widthCm ?? null,
              heightCm: toolArgs?.heightCm ?? null,
              wrapMode: toolArgs?.wrapMode || 'behind',
              align: toolArgs?.align || '',
              offsetXCm: toolArgs?.offsetXCm ?? null,
              offsetYCm: toolArgs?.offsetYCm ?? null
            });
            this.rememberRecentMedia(groupJid, {
              buffer: edited.buffer,
              fileName: edited.fileName,
              mimeType: edited.mimeType,
              kind: 'document'
            });
            if (this.sendDocumentToChat) {
              await this.sendDocumentToChat(groupJid, {
                buffer: edited.buffer,
                fileName: edited.fileName,
                mimeType: edited.mimeType,
                caption: `✍️ *Gambar/TTD dirapikan!* (${edited.beforeSizeCm} → *${edited.afterSizeCm}*, mode *Behind Text*, isi surat 100% utuh)`
              });
            }
            if (toolArgs?.alsoConvertPdf && this.creativeStudio.converter) {
              const pdfOut = await this.creativeStudio.converter.officeToPdf({
                buffer: edited.buffer,
                fileName: edited.fileName
              });
              if (this.sendDocumentToChat) {
                await this.sendDocumentToChat(groupJid, {
                  buffer: pdfOut.buffer,
                  fileName: pdfOut.fileName,
                  mimeType: pdfOut.mimeType,
                  caption: `📄 *Versi PDF siap!* (\`${pdfOut.fileName}\` · ${pdfOut.sizeKb} KB)`
                });
              }
            }
            return {
              ok: true,
              fileName: edited.fileName,
              directReply: `✅ Gambar #${edited.editedImageIndex} di *${src.fileName}* sudah dikecilkan (${edited.beforeSizeCm} → *${edited.afterSizeCm}*) dan diubah ke *Behind Text* tanpa mengubah isi teks surat! Kalau perlu geser sedikit, reply file ini lalu tag saya mis. _"geser turun 0.5 cm"_.`
            };
          }
          // Creative Studio aman di grup (pakai tema editorial netral atau Style-Match dari foto referensi yang dikirim/di-reply!)
          const neutralBrandKit = {
            name: groupName || '',
            handle: '',
            tagline: ''
          };
          const groupRefMedia = downloadedMedia?.kind === 'image' ? downloadedMedia : null;
          if (toolName === 'creative_video_promo') {
            if (!this.creativeStudio?.video) return { ok: false, error: 'Video Engine tidak aktif.' };
            const res = await this.creativeStudio.video.renderPromoMotionVideo({
              title: toolArgs?.title || 'Video Motion',
              points: toolArgs?.points || '',
              orientation: toolArgs?.orientation === 'horizontal' ? 'horizontal' : 'vertical',
              brandKit: neutralBrandKit,
              stylePreset: toolArgs?.style || 'editorial_paper',
              referenceMedia: groupRefMedia
            });
            if (this.sendVideoToChat) {
              const styleTag = res.matchedFromReference ? ' · ✨ Style Match Referensi' : '';
              await this.sendVideoToChat(groupJid, {
                buffer: res.buffer,
                fileName: res.fileName,
                caption: `🎬 *Video Motion MP4 siap!* (${res.durationSeconds} dtk${styleTag}) — *${toolArgs?.title || 'Video'}*`
              });
            }
            return { ok: true, fileName: res.fileName, durationSeconds: res.durationSeconds, sentToGroup: true };
          }
          if (toolName === 'creative_design_visual') {
            if (!this.creativeStudio?.design) return { ok: false, error: 'Design Studio tidak aktif.' };
            const res = await this.creativeStudio.design.createVisualDesign({
              format: toolArgs?.format || 'poster',
              topic: toolArgs?.topic || 'Desain',
              slideCount: toolArgs?.slideCount || (toolArgs?.format === 'carousel' ? 3 : 1),
              brandKit: neutralBrandKit,
              stylePreset: toolArgs?.style || 'editorial_paper',
              referenceMedia: groupRefMedia
            });
            if (this.sendImageToChat) {
              const styleTag = res.matchedFromReference ? ' · ✨ Style Match Referensi' : '';
              for (const img of res.images) {
                await this.sendImageToChat(groupJid, {
                  buffer: img.buffer,
                  caption: `🎨 *${res.presetLabel}* (${img.slideIndex}/${res.images.length}${styleTag}) — ${img.headline}`
                });
              }
            }
            return { ok: true, format: res.format, count: res.images.length, sentToGroup: true };
          }
          if (toolName === 'creative_generate_pptx') {
            if (!this.creativeStudio?.docs) return { ok: false, error: 'Generator PPTX tidak aktif.' };
            const res = await this.creativeStudio.docs.generatePptxFromTopic({
              topic: toolArgs?.topic || 'Presentasi',
              slideCount: toolArgs?.slideCount || 6,
              theme: toolArgs?.style || toolArgs?.theme || 'editorial_paper',
              extraInstructions: toolArgs?.extraInstructions || '',
              referenceMedia: groupRefMedia
            });
            if (this.sendDocumentToChat) {
              const styleTag = res.matchedFromReference ? ' · ✨ Style Match Referensi' : '';
              await this.sendDocumentToChat(groupJid, {
                buffer: res.buffer,
                fileName: res.fileName,
                mimeType: res.mimeType,
                caption: `📽️ *Presentasi PowerPoint siap!* (${res.slideCount} slide${styleTag}) — *${toolArgs?.topic}*`
              });
            }
            return { ok: true, fileName: res.fileName, slideCount: res.slideCount, sentToGroup: true };
          }
          if (toolName === 'creative_generate_docx') {
            if (!this.creativeStudio?.docs) return { ok: false, error: 'Generator DOCX tidak aktif.' };
            const res = await this.creativeStudio.docs.generateDocxFromTopic({
              topic: toolArgs?.topic || 'Dokumen',
              docType: toolArgs?.docType || 'laporan',
              extraInstructions: toolArgs?.extraInstructions || '',
              stylePreset: toolArgs?.style || 'editorial_paper',
              referenceMedia: groupRefMedia
            });
            if (this.sendDocumentToChat) {
              const styleTag = res.matchedFromReference ? ' · ✨ Style Match Referensi' : '';
              await this.sendDocumentToChat(groupJid, {
                buffer: res.buffer,
                fileName: res.fileName,
                mimeType: res.mimeType,
                caption: `📝 *Dokumen Word siap!* (${res.sectionCount} bagian${styleTag}) — *${toolArgs?.topic}*`
              });
            }
            return { ok: true, fileName: res.fileName, sectionCount: res.sectionCount, sentToGroup: true };
          }
          return { ok: false, error: 'Akses ditolak di mode grup publik.' };
        }
      });
    } finally {
      downloadedMedia?.cleanup?.();
    }
  }
}
