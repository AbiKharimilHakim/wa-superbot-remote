/**
 * Laptop Bridge (Remote Control Windows Laptop dari WhatsApp saat laptop menyala):
 * - Antrean perintah aman berbasis whitelist (TIDAK ada eksekusi shell bebas!)
 * - Endpoint HTTP terproteksi token:
 *     GET  /api/laptop/pending  -> laptop agent polling (sekaligus update heartbeat online/offline)
 *     POST /api/laptop/report   -> laptop agent kirim hasil / status baterai & RAM ke WA
 * - TTL antrean 5 menit agar perintah lama saat laptop mati tidak tiba-tiba muncul keesokan harinya.
 */

import crypto from 'node:crypto';
import path from 'node:path';

export const ALLOWED_LAPTOP_ACTIONS = new Set([
  'open_url',
  'search_web',
  'play_youtube',
  'play_spotify',
  'media_control',
  'browser_control',
  'close_tab',
  'open_app',
  'get_status',
  'lock_screen'
]);

export const ALLOWED_LAPTOP_APPS = new Set([
  'chrome',
  'edge',
  'spotify',
  'vscode',
  'notepad',
  'calculator',
  'explorer',
  'whatsapp',
  'word',
  'excel',
  'powerpoint'
]);

/**
 * Resolve query lagu/video menjadi URL watch?v=... langsung di server Railway
 * agar Chrome laptop langsung auto-play video teratas.
 */
export async function resolveYouTubeWatchUrl(query, fetchImpl = fetch) {
  const clean = String(query || '').trim();
  const fallback = `https://www.youtube.com/results?search_query=${encodeURIComponent(clean)}`;
  if (!clean) return fallback;
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    const res = await fetchImpl(fallback, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        'Accept-Language': 'id-ID,id;q=0.9,en;q=0.8'
      },
      signal: controller.signal
    }).finally(() => clearTimeout(timer));
    if (res.ok) {
      const html = await res.text();
      const m = html.match(/"videoId":"([a-zA-Z0-9_-]{11})"/);
      if (m) {
        return `https://www.youtube.com/watch?v=${m[1]}`;
      }
    }
  } catch {
    // Fallback ke halaman pencarian
  }
  return fallback;
}

/**
 * Cari URL open.spotify.com/track/<id> di server Railway agar Spotify langsung buka halaman lagunya.
 */
export async function resolveSpotifyTrackUrl(query, fetchImpl = fetch) {
  const clean = String(query || '').trim();
  if (!clean) return '';
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    const ddgUrl = `https://html.duckduckgo.com/html/?q=${encodeURIComponent(`site:open.spotify.com/track ${clean}`)}`;
    const res = await fetchImpl(ddgUrl, {
      headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' },
      signal: controller.signal
    }).finally(() => clearTimeout(timer));
    if (res.ok) {
      const html = await res.text();
      const m = html.match(/open\.spotify\.com(?:%2F|\/)track(?:%2F|\/)([a-zA-Z0-9]{22})/i);
      if (m) {
        return `https://open.spotify.com/track/${m[1]}`;
      }
    }
  } catch {
    // Fallback ke pencarian Spotify
  }
  return '';
}

function timingSafeMatch(a, b) {
  const bufA = Buffer.from(String(a || ''), 'utf8');
  const bufB = Buffer.from(String(b || ''), 'utf8');
  if (bufA.length === 0 || bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function readJsonBody(req, maxBytes = 512 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new Error('Body terlalu besar.'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        resolve({ message: raw });
      }
    });
    req.on('error', reject);
  });
}

export class LaptopBridge {
  constructor({ config, store, onReportToWa, commandTtlMs = 5 * 60_000, onlineWindowMs = 20_000 }) {
    this.config = config || {};
    this.store = store;
    this.onReportToWa = onReportToWa || null;
    this.commandTtlMs = commandTtlMs;
    this.onlineWindowMs = onlineWindowMs;
    this.queueFile = path.join(store.dataDir, 'laptop-queue.json');
    this.lastHeartbeatAt = 0;
    this.agentMeta = { hostname: '', platform: '' };
  }

  getToken() {
    return (this.config.laptopBridgeToken || this.config.iosBridgeToken || '').trim();
  }

  isConfigured() {
    return Boolean(this.getToken());
  }

  isOnline(now = Date.now()) {
    return this.lastHeartbeatAt > 0 && now - this.lastHeartbeatAt <= this.onlineWindowMs;
  }

  readQueue() {
    const data = this.store.readJson(this.queueFile, { pending: [], history: [] });
    return {
      pending: Array.isArray(data.pending) ? data.pending : [],
      history: Array.isArray(data.history) ? data.history : []
    };
  }

  writeQueue(data) {
    if (data.history.length > 50) data.history.length = 50;
    this.store.writeJson(this.queueFile, data);
  }

  pruneExpired(pending, now = Date.now()) {
    return pending.filter((c) => !c.expiresAt || now <= c.expiresAt);
  }

  enqueueCommand({ action, params = {}, chatJid = '' }) {
    if (!ALLOWED_LAPTOP_ACTIONS.has(action)) {
      throw new Error(`Aksi laptop "${action}" tidak diizinkan.`);
    }
    if (action === 'open_app') {
      const app = String(params.app || '').toLowerCase().trim();
      if (!ALLOWED_LAPTOP_APPS.has(app)) {
        throw new Error(`Aplikasi "${app}" tidak ada di daftar aman. Pilih: ${[...ALLOWED_LAPTOP_APPS].join(', ')}`);
      }
      params = { ...params, app };
    }

    const now = Date.now();
    const id = `LAP-${now.toString(36).toUpperCase()}`;
    const command = {
      id,
      action,
      params,
      createdAt: new Date(now).toISOString(),
      expiresAt: now + this.commandTtlMs
    };

    const q = this.readQueue();
    q.pending = this.pruneExpired(q.pending, now);
    q.pending.push(command);
    if (q.pending.length > 20) q.pending = q.pending.slice(-20);
    this.writeQueue(q);

    this.store.appendAuditLog({
      level: 'LEVEL_1',
      module: 'laptopBridge',
      action: `enqueue:${action}`,
      status: this.isOnline(now) ? 'queued_online' : 'queued_offline',
      chatJid,
      detail: JSON.stringify(params).slice(0, 180)
    });

    return {
      ok: true,
      online: this.isOnline(now),
      command
    };
  }

  popPendingCommand(now = Date.now()) {
    const q = this.readQueue();
    const valid = this.pruneExpired(q.pending, now);
    if (valid.length === 0) {
      if (valid.length !== q.pending.length) {
        q.pending = [];
        this.writeQueue(q);
      }
      return null;
    }
    const command = valid.shift();
    command.dispatchedAt = new Date(now).toISOString();
    q.pending = valid;
    q.history.unshift(command);
    this.writeQueue(q);
    return command;
  }

  getStatusSummary() {
    const q = this.readQueue();
    const now = Date.now();
    const pendingCount = this.pruneExpired(q.pending, now).length;
    return {
      configured: this.isConfigured(),
      online: this.isOnline(now),
      hostname: this.agentMeta.hostname || null,
      lastHeartbeatAt: this.lastHeartbeatAt ? new Date(this.lastHeartbeatAt).toISOString() : null,
      pendingCount,
      lastCommand: q.history[0] || null
    };
  }

  verifyAuth(req, urlObj) {
    const expected = this.getToken();
    if (!expected) {
      return { ok: false, status: 503, error: 'LAPTOP_BRIDGE_TOKEN / IOS_BRIDGE_TOKEN belum dikonfigurasi.' };
    }
    const queryToken = urlObj.searchParams.get('token') || '';
    const headerToken = req.headers['x-laptop-token'] || '';
    const authHeader = String(req.headers.authorization || '');
    const bearerToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';

    const candidate = queryToken || headerToken || bearerToken;
    if (!timingSafeMatch(candidate, expected)) {
      return { ok: false, status: 401, error: 'Token Laptop Bridge tidak valid.' };
    }
    return { ok: true };
  }

  async handleHttpRequest(req, res) {
    const urlObj = new URL(req.url || '/', 'http://localhost');
    if (!urlObj.pathname.startsWith('/api/laptop/')) {
      return false;
    }

    const sendJson = (status, obj) => {
      res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(obj));
    };

    const auth = this.verifyAuth(req, urlObj);
    if (!auth.ok) {
      sendJson(auth.status, { ok: false, error: auth.error });
      return true;
    }

    try {
      if (req.method === 'GET' && urlObj.pathname === '/api/laptop/pending') {
        this.lastHeartbeatAt = Date.now();
        const host = String(req.headers['x-laptop-host'] || urlObj.searchParams.get('host') || '').trim();
        const plat = String(req.headers['x-laptop-platform'] || '').trim();
        if (host) this.agentMeta.hostname = host.slice(0, 64);
        if (plat) this.agentMeta.platform = plat.slice(0, 32);

        const cmd = this.popPendingCommand();
        if (!cmd) {
          sendJson(200, { ok: true, hasCommand: false, action: 'none' });
          return true;
        }
        sendJson(200, { ok: true, hasCommand: true, ...cmd });
        return true;
      }

      if (req.method === 'POST' && urlObj.pathname === '/api/laptop/report') {
        this.lastHeartbeatAt = Date.now();
        const body = await readJsonBody(req);
        const lines = ['💻 *LAPORAN DARI LAPTOP WINDOWS*'];
        if (body.hostname) lines.push(`• Device  : ${body.hostname}`);
        if (body.action) lines.push(`• Aksi    : ${body.action} (${body.status || 'selesai'})`);
        if (body.message) lines.push(`• Info    : ${body.message}`);
        if (body.battery !== undefined && body.battery !== null && body.battery !== '') {
          const chg = body.charging ? ' ⚡ (Sedang dicas)' : '';
          lines.push(`• Baterai : ${body.battery}%${chg}`);
        }
        if (body.ramUsedGb && body.ramTotalGb) {
          lines.push(`• RAM     : ${body.ramUsedGb} / ${body.ramTotalGb} GB`);
        }
        if (body.uptimeHours !== undefined) {
          lines.push(`• Nyala   : ${body.uptimeHours} jam`);
        }

        const reportText = lines.join('\n');
        this.store.appendAuditLog({
          level: 'LEVEL_1',
          module: 'laptopBridge',
          action: 'report_received',
          status: 'ok',
          detail: reportText.slice(0, 200)
        });

        if (this.onReportToWa && body.silent !== true) {
          await this.onReportToWa(reportText);
        }
        sendJson(200, { ok: true, delivered: Boolean(this.onReportToWa && body.silent !== true) });
        return true;
      }

      sendJson(404, { ok: false, error: 'Endpoint Laptop Bridge tidak ditemukan.' });
      return true;
    } catch (err) {
      sendJson(500, { ok: false, error: err?.message || String(err) });
      return true;
    }
  }
}
