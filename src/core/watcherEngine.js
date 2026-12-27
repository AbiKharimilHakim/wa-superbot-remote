/**
 * Unified Watcher Engine 24/7:
 * - Menjalankan Morning Briefing harian sesuai zona waktu lokal (Asia/Jakarta)
 * - Menghormati Quiet Hours (jam tidur — alert non-darurat ditahan)
 * - Budget Guard (peringatan otomatis saat pengeluaran bulanan >= 80% / 100%)
 * - Plugin registry siap menerima watcher Tahap 2-4 (LMS Ilmu 2, Gmail VIP, Radar Peluang, Web Tracker)
 * - Mendukung /pause, /resume, dan tombol darurat /stop
 */

import { formatRupiah } from '../modules/finance/formatter.js';
import { sweepTempDir } from './mediaIntake.js';

export function getLocalTimeParts(date = new Date(), timeZone = 'Asia/Jakarta') {
  const formatter = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false
  });
  const parts = Object.fromEntries(formatter.formatToParts(date).map((p) => [p.type, p.value]));
  return {
    dateKey: `${parts.year}-${parts.month}-${parts.day}`,
    ymKey: `${parts.year}-${parts.month}`,
    hour: Number(parts.hour),
    minute: Number(parts.minute)
  };
}

export class WatcherEngine {
  constructor({
    config,
    store,
    sheets,
    googleHub,
    waComms,
    academicHub = null,
    opportunitiesHub = null,
    browserCloud = null,
    sendToPrimary
  }) {
    this.config = config;
    this.store = store;
    this.sheets = sheets;
    this.googleHub = googleHub || null;
    this.waComms = waComms || null;
    this.academicHub = academicHub || null;
    this.opportunitiesHub = opportunitiesHub || null;
    this.browserCloud = browserCloud || null;
    this.sendToPrimary = sendToPrimary;
    this.watchers = new Map();
    this.timer = null;
    this.startedAt = Date.now();
  }

  isQuietHours(date = new Date()) {
    const { hour } = getLocalTimeParts(date, this.config.timezone);
    const start = this.config.quietHoursStart;
    const end = this.config.quietHoursEnd;
    if (start === end) return false;
    if (start > end) {
      // Mis. 23 -> 06 melewati tengah malam
      return hour >= start || hour < end;
    }
    return hour >= start && hour < end;
  }

  getMonthlyBudgetLimit() {
    const state = this.store.getWatcherState();
    if (typeof state.monthlyBudgetLimit === 'number') {
      return state.monthlyBudgetLimit;
    }
    return this.config.monthlyBudgetLimit || 0;
  }

  setMonthlyBudgetLimit(amount) {
    const clean = Math.max(0, Math.round(Number(amount) || 0));
    this.store.updateWatcherState({ monthlyBudgetLimit: clean });
    return clean;
  }

  setPrimaryChat(chatJid) {
    if (!chatJid) return;
    const state = this.store.getWatcherState();
    if (state.primaryChatJid !== chatJid) {
      this.store.updateWatcherState({ primaryChatJid: chatJid });
    }
  }

  registerWatcher(name, { intervalMinutes = 60, urgent = false, run }) {
    this.watchers.set(name, {
      name,
      intervalMinutes,
      urgent,
      run,
      lastRunAt: 0
    });
  }

  pause(chatJid = '') {
    this.store.updateWatcherState({ paused: true });
    this.store.appendAuditLog({
      level: 'LEVEL_1',
      module: 'watcher',
      action: 'pause',
      status: 'ok',
      chatJid
    });
  }

  resume(chatJid = '') {
    this.store.updateWatcherState({ paused: false, emergencyStopped: false });
    this.store.appendAuditLog({
      level: 'LEVEL_1',
      module: 'watcher',
      action: 'resume',
      status: 'ok',
      chatJid
    });
  }

  emergencyStop(chatJid = '') {
    this.store.updateWatcherState({ paused: true, emergencyStopped: true });
    this.store.appendAuditLog({
      level: 'LEVEL_1',
      module: 'watcher',
      action: 'emergency_stop',
      status: 'stopped',
      chatJid
    });
  }

  async buildMorningBriefing() {
    const now = new Date();
    const { dateKey } = getLocalTimeParts(now, this.config.timezone);
    const lines = [
      `🌅 *MORNING BRIEFING — ${dateKey}*`,
      'Selamat pagi bosku! Ini ringkasan cepat hari ini:'
    ];

    if (this.sheets?.isConfigured?.()) {
      try {
        const res = await this.sheets.getSummary();
        const s = res.summary;
        lines.push(
          '',
          '💰 *Keuangan*',
          `• Saldo sekarang : *${formatRupiah(s.saldo)}*`,
          `• Bulan ini      : +${formatRupiah(s.masukBulanIni)} | -${formatRupiah(s.keluarBulanIni)}`
        );
        const limit = this.getMonthlyBudgetLimit();
        if (limit > 0) {
          const pct = Math.round((s.keluarBulanIni / limit) * 100);
          lines.push(`• Budget bulanan : ${pct}% dari ${formatRupiah(limit)}`);
        }
      } catch (err) {
        lines.push('', `💰 *Keuangan:* gagal memuat (${err.message})`);
      }
    }

    if (this.googleHub?.isConfigured?.()) {
      try {
        const events = await this.googleHub.listCalendarEvents({ days: 2, maxResults: 5 });
        if (events.length > 0) {
          lines.push('', '📅 *Jadwal Terdekat (Google Calendar)*');
          events.forEach((ev, i) => {
            const start = String(ev.start || '').replace('T', ' ').slice(0, 16);
            lines.push(`${i + 1}. ${start} — *${ev.summary}*${ev.location ? ` (${ev.location})` : ''}`);
          });
        }
      } catch {
        // Lewati jika calendar error sementara
      }
      try {
        const emails = await this.googleHub.listInbox({ maxResults: 5, query: 'in:inbox is:unread -category:promotions' });
        if (emails.length > 0) {
          lines.push('', `📧 *${emails.length} Email Penting Belum Dibaca*`);
          emails.slice(0, 3).forEach((em, i) => {
            lines.push(`${i + 1}. *${em.subject}* — _${em.from.split('<')[0].trim()}_`);
          });
        }
      } catch {
        // Lewati jika gmail error sementara
      }
    }

    if (this.academicHub) {
      try {
        const deadlines = this.academicHub.listUpcomingDeadlines({ days: 3, now }).slice(0, 4);
        if (deadlines.length > 0) {
          lines.push('', '🎓 *Deadline Kuliah (≤ 3 Hari)*');
          deadlines.forEach((d, i) => {
            const c = d.course ? `[${d.course}] ` : '';
            lines.push(`${i + 1}. ${c}*${d.title}* — _${d.remaining}_`);
          });
        }
      } catch {
        // Lewati
      }
    }

    if (this.opportunitiesHub) {
      try {
        // Pengingat daftar lomba/beasiswa/magang/pelatihan di chat WA ditiadakan agar chat tetap bersih;
        // cukup tampilkan 1 baris link Google Sheet Master Tracker + Expiry Tracker pribadi.
        const oppStat = this.opportunitiesHub.getStatusSummary();
        if (oppStat.masterSheetUrl) {
          lines.push('', `📊 *Master Tracker Peluang (Auto-Update 24/7):* ${oppStat.opportunitiesCount} peluang aktif\n${oppStat.masterSheetUrl}`);
        }

        const expiring = this.opportunitiesHub.listExpiries({ withinDays: 7, now }).filter((e) => e.daysLeft >= 0).slice(0, 3);
        if (expiring.length > 0) {
          lines.push('', '⏳ *Expiry Tracker (≤ 7 Hari)*');
          expiring.forEach((e, i) => {
            lines.push(`${i + 1}. [${e.category}] *${e.name}* — ${e.expiryDate} _(H-${e.daysLeft})_`);
          });
        }
      } catch {
        // Lewati
      }
    }

    const memories = this.store.getAllMemories().slice(0, 3);
    if (memories.length > 0) {
      lines.push('', '🧠 *Catatan Terbaru (Second Brain)*');
      memories.forEach((m, i) => {
        lines.push(`${i + 1}. [${m.category}] ${m.text.slice(0, 90)}`);
      });
    }

    lines.push(
      '',
      'Ketik `menu` untuk melihat semua fitur, atau langsung kirim perintah teks / Voice Note!'
    );

    return lines.join('\n');
  }

  /**
   * Cek Budget Guard setelah transaksi baru dicatat.
   * Mengembalikan pesan peringatan (string) jika menyentuh ambang 80% atau 100%, atau null.
   */
  evaluateBudgetGuard(summary, now = new Date()) {
    const limit = this.getMonthlyBudgetLimit();
    if (!limit || !summary) return null;

    const spent = Number(summary.keluarBulanIni) || 0;
    const pct = (spent / limit) * 100;
    if (pct < 80) return null;

    const { ymKey } = getLocalTimeParts(now, this.config.timezone);
    const threshold = pct >= 100 ? '100' : '80';
    const alertKey = `${ymKey}:${threshold}`;
    const state = this.store.getWatcherState();

    if (state.budgetAlertsSent?.[alertKey]) {
      return null;
    }

    const nextSent = { ...(state.budgetAlertsSent || {}), [alertKey]: new Date().toISOString() };
    this.store.updateWatcherState({ budgetAlertsSent: nextSent });

    if (threshold === '100') {
      return `🚨 *BUDGET GUARD (100%+)*\nPengeluaran bulan ini (*${formatRupiah(spent)}*) sudah melewati batas budget *${formatRupiah(limit)}* (${Math.round(pct)}%)!`;
    }
    return `⚠️ *BUDGET GUARD (${Math.round(pct)}%)*\nPengeluaran bulan ini sudah mencapai *${formatRupiah(spent)}* dari batas *${formatRupiah(limit)}*. Yuk agak direm dulu bosku!`;
  }

  async tick(now = new Date()) {
    // Selalu sapu file temp tua (> 30 menit)
    sweepTempDir(this.store.tmpDir, 30 * 60_000);

    const state = this.store.getWatcherState();
    if (state.paused || state.emergencyStopped) return;

    const primaryChat = state.primaryChatJid;
    const quiet = this.isQuietHours(now);

    // 0. Kirim pesan WA terjadwal yang sudah jatuh tempo
    if (this.waComms) {
      try {
        const sentList = await this.waComms.processDueScheduled(now);
        if (sentList.length > 0 && primaryChat) {
          const summary = sentList.map((s) => `• ke *${s.targetLabel}*: "${s.text.slice(0, 60)}"`).join('\n');
          await this.sendToPrimary?.(primaryChat, `📤 *Pesan Terjadwal Terkirim:*\n${summary}`);
        }
      } catch (err) {
        console.warn('[WATCHER] Error pesan terjadwal:', err.message);
      }
    }

    // 1. Morning Briefing otomatis
    if (this.config.morningBriefingEnabled && primaryChat && !quiet) {
      const { dateKey, hour } = getLocalTimeParts(now, this.config.timezone);
      if (hour === this.config.morningBriefingHour && state.lastMorningBriefingDate !== dateKey) {
        this.store.updateWatcherState({ lastMorningBriefingDate: dateKey });
        try {
          const text = await this.buildMorningBriefing();
          await this.sendToPrimary?.(primaryChat, text);
          this.store.appendAuditLog({
            level: 'LEVEL_1',
            module: 'watcher',
            action: 'morning_briefing',
            status: 'sent',
            chatJid: primaryChat
          });
        } catch (err) {
          console.warn('[WATCHER] Gagal mengirim Morning Briefing:', err.message);
        }
      }
    }

    // 2. Custom registered watchers (untuk Tahap 2-4)
    for (const w of this.watchers.values()) {
      if (quiet && !w.urgent) continue;
      if (Date.now() - w.lastRunAt < w.intervalMinutes * 60_000) continue;
      w.lastRunAt = Date.now();
      try {
        const alertMsg = await w.run({ now, state });
        if (alertMsg && primaryChat) {
          await this.sendToPrimary?.(primaryChat, alertMsg);
        }
      } catch (err) {
        console.warn(`[WATCHER:${w.name}] Error:`, err.message);
      }
    }
  }

  start() {
    if (this.timer) return;
    this.timer = setInterval(() => {
      this.tick().catch((err) => console.warn('[WATCHER] Tick error:', err.message));
    }, 60_000);
    if (typeof this.timer.unref === 'function') {
      this.timer.unref();
    }
  }

  stop() {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  getStatusSummary() {
    const state = this.store.getWatcherState();
    return {
      paused: Boolean(state.paused),
      emergencyStopped: Boolean(state.emergencyStopped),
      quietNow: this.isQuietHours(),
      quietWindow: `${String(this.config.quietHoursStart).padStart(2, '0')}:00–${String(this.config.quietHoursEnd).padStart(2, '0')}:00 ${this.config.timezone}`,
      morningBriefing: this.config.morningBriefingEnabled
        ? `${String(this.config.morningBriefingHour).padStart(2, '0')}:00 ${this.config.timezone}`
        : 'nonaktif',
      monthlyBudgetLimit: this.getMonthlyBudgetLimit(),
      registeredCount: this.watchers.size,
      primaryChatSet: Boolean(state.primaryChatJid)
    };
  }
}
