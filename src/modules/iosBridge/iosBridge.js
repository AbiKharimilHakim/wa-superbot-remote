/**
 * iOS 27 Zero-Tap Bridge:
 * - Antrean perintah aman untuk iPhone (set_alarm, set_timer, set_focus, find_phone, get_status, add_reminder, add_note, save_media)
 * - Endpoint HTTP terproteksi token (/api/ios/pending, /api/ios/report, /api/ios/webhook)
 * - Pemicu Push otomatis via Gmail -> @icloud.com (Apple Mail Push -> Shortcuts Run Immediately) + opsional Pushover Critical Alert
 */

import crypto from 'node:crypto';
import path from 'node:path';

function timingSafeMatch(a, b) {
  const bufA = Buffer.from(String(a || ''), 'utf8');
  const bufB = Buffer.from(String(b || ''), 'utf8');
  if (bufA.length === 0 || bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function readJsonBody(req, maxBytes = 1024 * 1024) {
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
        resolve({ text: raw });
      }
    });
    req.on('error', reject);
  });
}

export class IosBridge {
  constructor({ config, store, sendTriggerEmail, onReportToWa, onWebhookCommand }) {
    this.config = config;
    this.store = store;
    this.sendTriggerEmail = sendTriggerEmail || null;
    this.onReportToWa = onReportToWa || null;
    this.onWebhookCommand = onWebhookCommand || null;
    this.queueFile = path.join(store.dataDir, 'ios-queue.json');
  }

  isConfigured() {
    return Boolean(this.config.iosBridgeToken);
  }

  hasAutoPush() {
    return Boolean(this.config.iosIcloudEmail && this.sendTriggerEmail);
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

  /**
   * Masukkan perintah baru ke antrean iPhone + kirim pemicu Push jika terkonfigurasi.
   */
  async enqueueCommand({ action, params = {}, chatJid = '' }) {
    const id = `IOS-${Date.now().toString(36).toUpperCase()}`;
    const command = {
      id,
      action,
      params,
      // Flat top-level fields agar Apple Shortcuts mudah baca langsung via "Get Dictionary Value"
      time: params.time || '',
      label: params.label || params.title || '',
      minutes: Number(params.minutes || 0),
      mode: params.mode || '',
      enabled: params.enabled !== undefined ? Boolean(params.enabled) : true,
      message: params.message || params.body || '',
      url: params.url || '',
      caption: params.caption || '',
      openApp: params.openApp || '',
      mediaAction: params.mediaAction || '',
      createdAt: new Date().toISOString()
    };

    const q = this.readQueue();
    q.pending.push(command);
    if (q.pending.length > 30) {
      q.pending = q.pending.slice(-30);
    }
    this.writeQueue(q);

    this.store.appendAuditLog({
      level: 'LEVEL_1',
      module: 'iosBridge',
      action: `enqueue:${action}`,
      status: 'queued',
      chatJid,
      detail: JSON.stringify(params).slice(0, 180)
    });

    const delivery = { emailPush: false, pushover: false, notes: [] };

    // 1. Kirim email pemicu ke @icloud.com (memicu Apple Mail Push -> Shortcuts Run Immediately)
    if (this.config.iosIcloudEmail && this.sendTriggerEmail) {
      try {
        await this.sendTriggerEmail({
          to: this.config.iosIcloudEmail,
          subject: `[IOS-CMD] ${action} ${id}`,
          body: `Perintah otomatis Super-Bot untuk iPhone iOS 27.\nID: ${id}\nAction: ${action}\nParams: ${JSON.stringify(params)}`
        });
        delivery.emailPush = true;
      } catch (err) {
        delivery.notes.push(`Email push gagal: ${err.message}`);
      }
    } else {
      delivery.notes.push(
        'Email push `@icloud.com` belum aktif (perlu isi `IOS_ICLOUD_EMAIL` + login Google OAuth sekali).'
      );
    }

    // 2. Jika find_phone & Pushover aktif -> kirim Critical Alert tembus Silent/DND
    if (action === 'find_phone' && this.config.pushoverAppToken && this.config.pushoverUserKey) {
      try {
        const resp = await fetch('https://api.pushover.net/1/messages.json', {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({
            token: this.config.pushoverAppToken,
            user: this.config.pushoverUserKey,
            title: '📱 SUPER-BOT PING iPHONE',
            message: params.message || 'Bangun / Cari iPhone sekarang!',
            priority: '2',
            retry: '30',
            expire: '180',
            sound: 'siren'
          })
        });
        if (resp.ok) delivery.pushover = true;
      } catch (err) {
        delivery.notes.push(`Pushover gagal: ${err.message}`);
      }
    }

    return { ok: true, command, delivery };
  }

  /**
   * Ambil 1 perintah tertua dari antrean untuk dieksekusi iPhone Shortcut.
   */
  popPendingCommand() {
    const q = this.readQueue();
    if (q.pending.length === 0) {
      return null;
    }
    const command = q.pending.shift();
    command.dispatchedAt = new Date().toISOString();
    q.history.unshift(command);
    this.writeQueue(q);
    return command;
  }

  getStatusSummary() {
    const q = this.readQueue();
    return {
      configured: this.isConfigured(),
      icloudEmail: this.config.iosIcloudEmail || null,
      publicBaseUrl: this.config.publicBaseUrl || null,
      autoPushReady: this.hasAutoPush(),
      pushoverReady: Boolean(this.config.pushoverAppToken && this.config.pushoverUserKey),
      pendingCount: q.pending.length,
      lastCommand: q.history[0] || null
    };
  }

  verifyAuth(req, urlObj) {
    if (!this.config.iosBridgeToken) {
      return { ok: false, status: 503, error: 'IOS_BRIDGE_TOKEN belum dikonfigurasi di server.' };
    }
    const queryToken = urlObj.searchParams.get('token') || '';
    const headerToken = req.headers['x-ios-token'] || '';
    const authHeader = String(req.headers.authorization || '');
    const bearerToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';

    const candidate = queryToken || headerToken || bearerToken;
    if (!timingSafeMatch(candidate, this.config.iosBridgeToken)) {
      return { ok: false, status: 401, error: 'Token iOS Bridge tidak valid.' };
    }
    return { ok: true };
  }

  /**
   * Handler HTTP untuk route /api/ios/*
   * Mengembalikan true jika URL ditangani, false jika bukan route /api/ios/*.
   */
  async handleHttpRequest(req, res) {
    const urlObj = new URL(req.url || '/', 'http://localhost');
    if (!urlObj.pathname.startsWith('/api/ios/')) {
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
      // 1. iPhone Shortcut mengambil perintah berikutnya
      if (req.method === 'GET' && urlObj.pathname === '/api/ios/pending') {
        const cmd = this.popPendingCommand();
        if (!cmd) {
          sendJson(200, { ok: true, hasCommand: false, action: 'none' });
          return true;
        }
        sendJson(200, { ok: true, hasCommand: true, ...cmd, command: cmd });
        return true;
      }

      // 2. iPhone Shortcut melaporkan hasil eksekusi / status baterai, Wi-Fi, lokasi
      if (req.method === 'POST' && urlObj.pathname === '/api/ios/report') {
        const body = await readJsonBody(req);
        const lines = ['📱 *LAPORAN DARI iPHONE (iOS 27)*'];
        if (body.action) lines.push(`• Aksi   : ${body.action} (${body.status || 'selesai'})`);
        if (body.message) lines.push(`• Info   : ${body.message}`);
        if (body.battery !== undefined && body.battery !== '') {
          const chg = body.charging ? ' ⚡ (Sedang dicas)' : '';
          lines.push(`• Baterai: ${body.battery}%${chg}`);
        }
        if (body.wifi) lines.push(`• Wi-Fi  : ${body.wifi}`);
        if (body.location) lines.push(`• Lokasi : ${body.location}`);

        const reportText = lines.join('\n');
        this.store.appendAuditLog({
          level: 'LEVEL_1',
          module: 'iosBridge',
          action: 'report_received',
          status: 'ok',
          detail: reportText.slice(0, 200)
        });

        if (this.onReportToWa) {
          await this.onReportToWa(reportText);
        }
        sendJson(200, { ok: true, delivered: Boolean(this.onReportToWa) });
        return true;
      }

      // 3. iPhone -> Super-Bot (Siri, Back Tap, Share Sheet, Geofence Automation)
      if (req.method === 'POST' && urlObj.pathname === '/api/ios/webhook') {
        const body = await readJsonBody(req);
        const text = String(body.text || body.command || body.event || '').trim();
        if (!text) {
          sendJson(400, { ok: false, error: 'Field "text" atau "command" wajib diisi.' });
          return true;
        }

        const reply = this.onWebhookCommand
          ? await this.onWebhookCommand({
              text,
              source: body.source || 'ios_shortcut',
              meta: body
            })
          : '✅ Webhook diterima oleh Super-Bot.';

        sendJson(200, { ok: true, reply });
        return true;
      }

      sendJson(404, { ok: false, error: 'Endpoint iOS Bridge tidak ditemukan.' });
      return true;
    } catch (err) {
      sendJson(500, { ok: false, error: err?.message || String(err) });
      return true;
    }
  }
}
