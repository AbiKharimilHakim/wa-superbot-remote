/**
 * Akademik Hub (Ilmu 2 / Moodle iCal Feed + SIAKAD Portal + Tugas Manual + Pengingat Deadline 24/7):
 * - Jalur utama tanpa password: iCal (.ics) Export Calendar URL dari Ilmu 2 (Moodle)
 * - Simpan URL portal Ilmu 2 & SIAKAD untuk cek/screenshot cepat via Browser Cloud
 * - Catat tugas & jadwal manual sebagai pelengkap
 * - Pengingat otomatis H-24 jam & H-3 jam (anti-duplikat) + sinkron opsional ke Google Calendar
 */

import path from 'node:path';
import { validatePublicUrl } from './browserClient.js';

function unescapeIcsText(raw) {
  return String(raw || '')
    .replace(/\\n/gi, '\n')
    .replace(/\\,/g, ',')
    .replace(/\\;/g, ';')
    .replace(/\\\\/g, '\\')
    .replace(/<[^>]+>/g, ' ')
    .replace(/[ \t]+/g, ' ')
    .trim();
}

/**
 * Parse tanggal iCal (RFC 5545):
 * - 20261228T165900Z (UTC)
 * - 20261228T235900 (lokal, asumsi +07:00 default WIB)
 * - 20261228 (all-day -> 23:59:00 +07:00)
 */
export function parseIcsDate(rawValue, tzOffset = '+07:00') {
  const val = String(rawValue || '').trim();
  if (!val) return null;

  const utcMatch = val.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/);
  if (utcMatch) {
    const [, y, mo, d, h, mi, s] = utcMatch;
    const dt = new Date(`${y}-${mo}-${d}T${h}:${mi}:${s}Z`);
    return Number.isNaN(dt.getTime()) ? null : dt.toISOString();
  }

  const localMatch = val.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})$/);
  if (localMatch) {
    const [, y, mo, d, h, mi, s] = localMatch;
    const dt = new Date(`${y}-${mo}-${d}T${h}:${mi}:${s}${tzOffset}`);
    return Number.isNaN(dt.getTime()) ? null : dt.toISOString();
  }

  const dateOnlyMatch = val.match(/^(\d{4})(\d{2})(\d{2})$/);
  if (dateOnlyMatch) {
    const [, y, mo, d] = dateOnlyMatch;
    const dt = new Date(`${y}-${mo}-${d}T23:59:00${tzOffset}`);
    return Number.isNaN(dt.getTime()) ? null : dt.toISOString();
  }

  const fallback = new Date(val);
  return Number.isNaN(fallback.getTime()) ? null : fallback.toISOString();
}

/**
 * Parser ringan RFC 5545 untuk Moodle / Ilmu 2 iCalendar (.ics).
 */
export function parseIcsEvents(icsText) {
  const unfolded = String(icsText || '').replace(/\r\n/g, '\n').replace(/\n[ \t]/g, '');
  const lines = unfolded.split('\n');
  const events = [];
  let current = null;

  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed === 'BEGIN:VEVENT') {
      current = {};
      continue;
    }
    if (trimmed === 'END:VEVENT') {
      if (current && current.summary && (current.dueIso || current.startIso)) {
        events.push({
          uid: current.uid || `ics-${events.length}-${Date.now()}`,
          summary: current.summary,
          description: current.description || '',
          course: current.categories || '',
          location: current.location || '',
          startIso: current.startIso || current.dueIso,
          endIso: current.endIso || current.startIso || current.dueIso,
          dueIso: current.endIso || current.startIso
        });
      }
      current = null;
      continue;
    }
    if (!current) continue;

    const colonIdx = line.indexOf(':');
    if (colonIdx === -1) continue;
    const rawKey = line.slice(0, colonIdx).toUpperCase();
    const keyName = rawKey.split(';')[0];
    const value = line.slice(colonIdx + 1).trim();

    if (keyName === 'UID') current.uid = value;
    else if (keyName === 'SUMMARY') current.summary = unescapeIcsText(value);
    else if (keyName === 'DESCRIPTION') current.description = unescapeIcsText(value).slice(0, 600);
    else if (keyName === 'CATEGORIES') current.categories = unescapeIcsText(value);
    else if (keyName === 'LOCATION') current.location = unescapeIcsText(value);
    else if (keyName === 'DTSTART') current.startIso = parseIcsDate(value);
    else if (keyName === 'DTEND') current.endIso = parseIcsDate(value);
  }

  return events;
}

export function formatRemainingTime(dueIso, now = new Date()) {
  const dueMs = new Date(dueIso).getTime();
  if (Number.isNaN(dueMs)) return 'waktu tidak valid';
  const diffMs = dueMs - now.getTime();
  if (diffMs < 0) return '⚠️ TERLEWAT';
  const mins = Math.floor(diffMs / 60_000);
  if (mins < 60) return `${Math.max(1, mins)} menit lagi`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours} jam lagi`;
  const days = Math.floor(hours / 24);
  const remHours = hours % 24;
  return remHours > 0 ? `${days} hari ${remHours} jam lagi` : `${days} hari lagi`;
}

export function formatLocalDateTime(iso, timeZone = 'Asia/Jakarta') {
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return String(iso || '-');
  return new Intl.DateTimeFormat('id-ID', {
    timeZone,
    weekday: 'short',
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false
  }).format(dt);
}

export class AcademicHub {
  constructor({ config, store, fetchImpl = fetch }) {
    this.config = config || {};
    this.store = store;
    this.fetchImpl = fetchImpl;
    this.dataFile = path.join(store.dataDir, 'academic.json');
  }

  readState() {
    const defaults = {
      ilmu2Url: '',
      siakadUrl: '',
      icalUrl: '',
      lastIcalSyncAt: null,
      cachedIcalEvents: [],
      manualTasks: [],
      remindedKeys: {},
      syncedCalendarUids: {}
    };
    const saved = this.store.readJson(this.dataFile, defaults);
    return { ...defaults, ...saved };
  }

  saveState(state) {
    this.store.writeJson(this.dataFile, state);
  }

  getPortalConfig() {
    const st = this.readState();
    return {
      ilmu2Url: st.ilmu2Url || this.config.ilmu2Url || '',
      siakadUrl: st.siakadUrl || this.config.siakadUrl || '',
      icalUrl: st.icalUrl || this.config.ilmu2IcalUrl || '',
      lastIcalSyncAt: st.lastIcalSyncAt,
      cachedIcalCount: st.cachedIcalEvents.length,
      activeManualTasks: st.manualTasks.filter((t) => !t.done).length
    };
  }

  setPortalConfig({ ilmu2Url, siakadUrl, icalUrl }) {
    const st = this.readState();
    if (ilmu2Url !== undefined) {
      st.ilmu2Url = ilmu2Url ? validatePublicUrl(ilmu2Url) : '';
    }
    if (siakadUrl !== undefined) {
      st.siakadUrl = siakadUrl ? validatePublicUrl(siakadUrl) : '';
    }
    if (icalUrl !== undefined) {
      st.icalUrl = icalUrl ? validatePublicUrl(icalUrl) : '';
    }
    this.saveState(st);
    return this.getPortalConfig();
  }

  async syncIcal() {
    const cfg = this.getPortalConfig();
    if (!cfg.icalUrl) {
      throw new Error(
        'Link iCal Ilmu 2 (`.ics`) belum diset. Ambil dari Ilmu 2 → Calendar → Export Calendar → Get Calendar URL, lalu kirim: `/ilmu2 setical <link>`'
      );
    }

    const safeUrl = validatePublicUrl(cfg.icalUrl);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15_000);
    let text;
    try {
      const res = await this.fetchImpl(safeUrl, {
        headers: { 'User-Agent': 'SuperBot-WA/4.0 (Academic iCal Sync)' },
        signal: controller.signal
      });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status} saat mengambil feed iCal Ilmu 2.`);
      }
      text = await res.text();
    } finally {
      clearTimeout(timer);
    }

    const events = parseIcsEvents(text);
    const st = this.readState();
    st.cachedIcalEvents = events;
    st.lastIcalSyncAt = new Date().toISOString();
    this.saveState(st);

    const upcoming = this.listUpcomingDeadlines({ days: 30 });
    return {
      ok: true,
      totalEvents: events.length,
      upcomingCount: upcoming.length,
      upcoming
    };
  }

  addManualTask({ title, course = '', dueIso, notes = '' }) {
    const cleanTitle = String(title || '').trim();
    if (!cleanTitle) throw new Error('Judul tugas tidak boleh kosong.');
    const dt = new Date(dueIso);
    if (Number.isNaN(dt.getTime())) {
      throw new Error(`Format tanggal deadline tidak valid: "${dueIso}". Gunakan mis. 2026-12-30T23:59:00+07:00 atau YYYY-MM-DD.`);
    }

    const st = this.readState();
    const task = {
      id: `TGS-${Date.now().toString(36).toUpperCase()}`,
      title: cleanTitle,
      course: String(course || '').trim(),
      dueIso: dt.toISOString(),
      notes: String(notes || '').trim(),
      done: false,
      createdAt: new Date().toISOString()
    };
    st.manualTasks.unshift(task);
    if (st.manualTasks.length > 200) st.manualTasks.length = 200;
    this.saveState(st);
    return task;
  }

  completeTask(idOrIndex) {
    const st = this.readState();
    const active = st.manualTasks.filter((t) => !t.done);
    let target = null;

    if (typeof idOrIndex === 'number' || /^\d+$/.test(String(idOrIndex))) {
      const n = Number(idOrIndex);
      if (n >= 1 && n <= active.length) target = active[n - 1];
    } else {
      const q = String(idOrIndex || '').trim().toUpperCase();
      target = st.manualTasks.find((t) => t.id.toUpperCase() === q || t.title.toUpperCase().includes(q));
    }

    if (!target) return null;
    target.done = true;
    target.completedAt = new Date().toISOString();
    this.saveState(st);
    return target;
  }

  listUpcomingDeadlines({ days = 14, now = new Date() } = {}) {
    const st = this.readState();
    const nowMs = now.getTime();
    const horizonMs = nowMs + Math.max(1, Number(days) || 14) * 86_400_000;
    const gracePastMs = nowMs - 2 * 3_600_000;

    const combined = [];

    for (const ev of st.cachedIcalEvents) {
      const dueMs = new Date(ev.dueIso).getTime();
      if (Number.isNaN(dueMs)) continue;
      if (dueMs >= gracePastMs && dueMs <= horizonMs) {
        combined.push({
          id: ev.uid,
          source: 'ilmu2',
          title: ev.summary,
          course: ev.course || '',
          dueIso: ev.dueIso,
          description: ev.description || '',
          remaining: formatRemainingTime(ev.dueIso, now),
          formattedDue: formatLocalDateTime(ev.dueIso, this.config.timezone)
        });
      }
    }

    for (const t of st.manualTasks) {
      if (t.done) continue;
      const dueMs = new Date(t.dueIso).getTime();
      if (Number.isNaN(dueMs)) continue;
      if (dueMs <= horizonMs) {
        combined.push({
          id: t.id,
          source: 'manual',
          title: t.title,
          course: t.course || '',
          dueIso: t.dueIso,
          description: t.notes || '',
          remaining: formatRemainingTime(t.dueIso, now),
          formattedDue: formatLocalDateTime(t.dueIso, this.config.timezone)
        });
      }
    }

    combined.sort((a, b) => new Date(a.dueIso).getTime() - new Date(b.dueIso).getTime());
    return combined;
  }

  /**
   * Sinkronkan deadline Ilmu 2 terdekat ke Google Calendar (anti-duplikat).
   */
  async syncToGoogleCalendar(googleHub, { days = 14, now = new Date() } = {}) {
    if (!googleHub?.isConfigured?.()) {
      throw new Error('Google Calendar belum terhubung.');
    }
    const st = this.readState();
    const upcoming = this.listUpcomingDeadlines({ days, now });
    const synced = [];

    for (const item of upcoming) {
      const syncKey = `${item.source}:${item.id}`;
      if (st.syncedCalendarUids[syncKey]) continue;

      const dueDate = new Date(item.dueIso);
      const startDate = new Date(dueDate.getTime() - 60 * 60_000);
      const created = await googleHub.createCalendarEvent({
        summary: `[Deadline${item.course ? ` ${item.course}` : ''}] ${item.title}`,
        startIso: startDate.toISOString(),
        endIso: dueDate.toISOString(),
        description: item.description || `Sumber: ${item.source === 'ilmu2' ? 'Ilmu 2 (iCal)' : 'Tugas Manual Super-Bot'}`
      });
      st.syncedCalendarUids[syncKey] = created.id || new Date().toISOString();
      synced.push({ title: item.title, dueIso: item.dueIso, link: created.link });
    }

    if (synced.length > 0) {
      this.saveState(st);
    }
    return { ok: true, syncedCount: synced.length, synced };
  }

  /**
   * Dipanggil oleh WatcherEngine setiap 60 menit:
   * - Sync iCal otomatis bila URL diset
   * - Kirim pengingat H-24 jam & H-3 jam (anti-duplikat)
   */
  async checkDeadlineAlerts(now = new Date()) {
    const cfg = this.getPortalConfig();
    if (cfg.icalUrl) {
      try {
        await this.syncIcal();
      } catch {
        // Tetap cek cache & tugas manual walau server LMS sedang sibuk
      }
    }

    const st = this.readState();
    const upcoming = this.listUpcomingDeadlines({ days: 2, now });
    const alerts = [];
    const nowMs = now.getTime();

    for (const item of upcoming) {
      const diffHours = (new Date(item.dueIso).getTime() - nowMs) / 3_600_000;
      if (diffHours <= 0) continue;

      let tier = null;
      if (diffHours <= 3) tier = 'H-3J';
      else if (diffHours <= 24) tier = 'H-1H';

      if (!tier) continue;
      const key = `${item.source}:${item.id}:${tier}`;
      if (st.remindedKeys[key]) continue;

      st.remindedKeys[key] = now.toISOString();
      alerts.push({ ...item, tier });
    }

    if (alerts.length === 0) return null;

    // Bersihkan kunci reminder lama agar JSON tetap ringan
    const keys = Object.keys(st.remindedKeys);
    if (keys.length > 300) {
      for (const oldKey of keys.slice(0, keys.length - 300)) {
        delete st.remindedKeys[oldKey];
      }
    }
    this.saveState(st);

    const lines = ['🎓 *PENGINGAT DEADLINE KULIAH (ILMU 2 / TUGAS)*', ''];
    alerts.forEach((a, i) => {
      const badge = a.tier === 'H-3J' ? '🚨 *< 3 JAM LAGI!*' : '⏰ *H-1 (Besok)*';
      const courseTag = a.course ? `[${a.course}] ` : '';
      lines.push(`${i + 1}. ${badge} ${courseTag}*${a.title}*`);
      lines.push(`   📅 ${a.formattedDue} _(${a.remaining})_`);
    });
    lines.push('', 'Ketik `/tugas` untuk melihat seluruh daftar deadline.');
    return lines.join('\n');
  }
}
