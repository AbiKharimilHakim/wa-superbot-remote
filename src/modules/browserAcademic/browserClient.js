/**
 * Browser Cloud (Mode 1 — Headless Chromium / Playwright di Server) + Web Change Watcher 24/7:
 * - Buka & ringkas halaman web (HTTP cepat + fallback Headless Chromium untuk halaman JS/SPA)
 * - Ambil Screenshot PNG halaman web & kirim langsung ke WhatsApp
 * - Cetak halaman web menjadi PDF (A4) & kirim ke WhatsApp
 * - Web Change Watcher: pantau perubahan teks di halaman pengumuman/kampus/beasiswa 24/7
 *
 * Keamanan:
 * - Anti-SSRF: blokir localhost, file://, dan IP privat (10.x, 127.x, 169.254.x, 192.168.x, 172.16-31.x, ::1)
 * - Anti-Bypass: jika situs memasang CAPTCHA/anti-bot, laporkan jujur tanpa mencoba melewati
 * - Hemat RAM: browser Chromium selalu dibuka on-demand lalu langsung ditutup di blok finally
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const USER_AGENT =
  'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const CHROMIUM_CANDIDATES = [
  process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
  process.env.CHROME_PATH,
  '/usr/bin/chromium-browser',
  '/usr/bin/chromium',
  '/usr/bin/google-chrome',
  '/usr/bin/google-chrome-stable',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'
].filter(Boolean);

const CHALLENGE_RE =
  /(?:verify\s+you\s+are\s+human|just\s+a\s+moment|cf-turnstile|g-recaptcha|h-captcha|attention\s+required!\s*\|\s*cloudflare|enable\s+javascript\s+and\s+cookies\s+to\s+continue)/i;

function isPrivateOrLocalHost(hostname) {
  const h = String(hostname || '').toLowerCase().replace(/^\[|\]$/g, '');
  if (!h) return true;
  if (h === 'localhost' || h === '::1' || h === '0.0.0.0' || h.endsWith('.localhost') || h.endsWith('.local')) {
    return true;
  }
  if (/^127\./.test(h) || /^10\./.test(h) || /^169\.254\./.test(h) || /^192\.168\./.test(h)) {
    return true;
  }
  const m172 = h.match(/^172\.(\d{1,3})\./);
  if (m172 && Number(m172[1]) >= 16 && Number(m172[1]) <= 31) {
    return true;
  }
  if (/^(?:fe80|fc|fd)/i.test(h)) {
    return true;
  }
  return false;
}

export function validatePublicUrl(rawUrl) {
  const trimmed = String(rawUrl || '').trim().replace(/^[<("']+|[>)"'.,;]+$/g, '');
  if (!trimmed) {
    throw new Error('URL tidak boleh kosong.');
  }
  const hasScheme = /^[a-z][a-z0-9+.-]*:/i.test(trimmed);
  const withProto = hasScheme ? trimmed : `https://${trimmed}`;
  let parsed;
  try {
    parsed = new URL(withProto);
  } catch {
    throw new Error(`Format URL tidak valid: ${rawUrl}`);
  }
  if (!['http:', 'https:'].includes(parsed.protocol)) {
    throw new Error(`Protokol ${parsed.protocol} tidak diizinkan. Hanya http/https.`);
  }
  if (isPrivateOrLocalHost(parsed.hostname)) {
    throw new Error(`Akses ke alamat lokal/privat (${parsed.hostname}) diblokir demi keamanan server.`);
  }
  return parsed.toString();
}

export function stripHtmlToText(html) {
  const raw = String(html || '');
  const titleMatch = raw.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleMatch ? decodeHtmlEntities(titleMatch[1]).replace(/\s+/g, ' ').trim() : '';

  const cleaned = raw
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<svg[\s\S]*?<\/svg>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(?:br|\/p|\/div|\/li|\/h[1-6]|\/tr)[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, ' ');

  const text = decodeHtmlEntities(cleaned)
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  return { title, text };
}

function decodeHtmlEntities(str) {
  return String(str || '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_, num) => String.fromCharCode(Number(num)))
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
}

export function detectChallengeText(title = '', text = '') {
  return CHALLENGE_RE.test(`${title}\n${text.slice(0, 2000)}`);
}

export function detectChromiumExecutable(explicitPath = '') {
  const list = explicitPath ? [explicitPath, ...CHROMIUM_CANDIDATES] : CHROMIUM_CANDIDATES;
  for (const candidate of list) {
    if (candidate && fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return null;
}

function sanitizeFileSlug(urlStr) {
  try {
    const u = new URL(urlStr);
    return `${u.hostname}${u.pathname}`
      .replace(/[^a-zA-Z0-9_-]+/g, '-')
      .replace(/-+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 48) || 'halaman';
  } catch {
    return 'halaman';
  }
}

export class BrowserCloud {
  constructor({ config, store, fetchImpl = fetch }) {
    this.config = config || {};
    this.store = store;
    this.fetchImpl = fetchImpl;
    this.watchesFile = path.join(store.dataDir, 'web-watches.json');
    this.timeoutMs = Math.max(8000, Number(config?.browserTimeoutMs) || 25_000);
    this.chromiumPath = detectChromiumExecutable(config?.chromiumExecutablePath || '');
  }

  isChromiumAvailable() {
    if (!this.chromiumPath) {
      this.chromiumPath = detectChromiumExecutable(this.config?.chromiumExecutablePath || '');
    }
    return Boolean(this.chromiumPath);
  }

  getStatusSummary() {
    const watches = this.listWatches();
    return {
      chromiumAvailable: this.isChromiumAvailable(),
      chromiumPath: this.chromiumPath || null,
      watchCount: watches.length
    };
  }

  async withPage(url, fn) {
    const safeUrl = validatePublicUrl(url);
    const executablePath = this.chromiumPath || detectChromiumExecutable(this.config?.chromiumExecutablePath || '');
    if (!executablePath) {
      throw new Error(
        'Chromium headless tidak ditemukan di server. Pastikan Chromium terinstal (atau set PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH).'
      );
    }

    let playwright;
    try {
      playwright = await import('playwright-core');
    } catch {
      throw new Error('Paket `playwright-core` belum terinstal di server.');
    }

    const browser = await playwright.chromium.launch({
      executablePath,
      headless: true,
      args: [
        '--no-sandbox',
        '--disable-setuid-sandbox',
        '--disable-dev-shm-usage',
        '--disable-gpu',
        '--disable-extensions',
        '--no-first-run',
        '--no-zygote'
      ]
    });

    try {
      const context = await browser.newContext({
        viewport: { width: 1280, height: 800 },
        userAgent: USER_AGENT,
        locale: 'id-ID',
        timezoneId: this.config?.timezone || 'Asia/Jakarta'
      });
      const page = await context.newPage();
      page.setDefaultTimeout(this.timeoutMs);
      await page.goto(safeUrl, { waitUntil: 'domcontentloaded', timeout: this.timeoutMs });
      // Tunggu sebentar agar konten JS/SPA selesai merender
      await page.waitForTimeout(1500);
      return await fn(page, safeUrl);
    } finally {
      await browser.close().catch(() => {});
    }
  }

  /**
   * Render dokumen HTML lokal (grafik data, poster, carousel, slide video) menjadi PNG tajam via Headless Chromium.
   * Tidak melakukan request jaringan luar (offline/aman) agar super cepat & anti-SSRF.
   */
  async renderHtmlToPng(html, { width = 1080, height = 1080, deviceScaleFactor = 1 } = {}) {
    const executablePath = this.chromiumPath || detectChromiumExecutable(this.config?.chromiumExecutablePath || '');
    if (!executablePath) {
      throw new Error('Chromium headless tidak tersedia untuk merender gambar PNG.');
    }

    let playwright;
    try {
      playwright = await import('playwright-core');
    } catch {
      throw new Error('Paket `playwright-core` belum terinstal di server.');
    }

    const browser = await playwright.chromium.launch({
      executablePath,
      headless: true,
      args: [
        '--no-sandbox',
        '--disable-setuid-sandbox',
        '--disable-dev-shm-usage',
        '--disable-gpu',
        '--disable-extensions',
        '--no-first-run',
        '--no-zygote'
      ]
    });

    try {
      const context = await browser.newContext({
        viewport: { width: Math.max(320, Number(width) || 1080), height: Math.max(320, Number(height) || 1080) },
        deviceScaleFactor: Math.min(2, Math.max(1, Number(deviceScaleFactor) || 1))
      });
      const page = await context.newPage();
      await page.setContent(String(html || ''), { waitUntil: 'load', timeout: 15_000 });
      await page.waitForTimeout(200);
      const buffer = await page.screenshot({ type: 'png', fullPage: false });
      return Buffer.from(buffer);
    } finally {
      await browser.close().catch(() => {});
    }
  }

  async fetchStaticPage(rawUrl, { maxChars = 10_000 } = {}) {
    const safeUrl = validatePublicUrl(rawUrl);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), Math.min(this.timeoutMs, 15_000));
    try {
      const res = await this.fetchImpl(safeUrl, {
        headers: {
          'User-Agent': USER_AGENT,
          Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,text/plain;q=0.8,*/*;q=0.5',
          'Accept-Language': 'id-ID,id;q=0.9,en;q=0.8'
        },
        redirect: 'follow',
        signal: controller.signal
      });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status} saat membuka ${safeUrl}`);
      }
      const contentType = String(res.headers.get('content-type') || '');
      const body = await res.text();
      const finalUrl = res.url || safeUrl;
      if (contentType.includes('html') || /<html|<body|<title/i.test(body.slice(0, 500))) {
        const { title, text } = stripHtmlToText(body);
        const challengeDetected = detectChallengeText(title, text);
        return {
          url: safeUrl,
          finalUrl,
          title: title || finalUrl,
          text: text.slice(0, maxChars),
          renderedWith: 'http',
          challengeDetected
        };
      }
      return {
        url: safeUrl,
        finalUrl,
        title: finalUrl,
        text: body.slice(0, maxChars).trim(),
        renderedWith: 'http',
        challengeDetected: false
      };
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * Buka halaman web dan ambil teks bersihnya.
   * Pakai HTTP fetch cepat dulu; jika terlalu pendek (halaman SPA/JS) dan Chromium siap, pakai Headless Chromium.
   */
  async openPage(rawUrl, { maxChars = 9000, forceBrowser = false } = {}) {
    const safeUrl = validatePublicUrl(rawUrl);
    let staticResult = null;
    if (!forceBrowser) {
      try {
        staticResult = await this.fetchStaticPage(safeUrl, { maxChars });
        if (staticResult.text.length >= 250 && !staticResult.challengeDetected) {
          return staticResult;
        }
      } catch (err) {
        if (!this.isChromiumAvailable()) {
          throw err;
        }
      }
    }

    if (this.isChromiumAvailable()) {
      try {
        return await this.withPage(safeUrl, async (page) => {
          const title = (await page.title().catch(() => '')) || safeUrl;
          const bodyText = await page.evaluate(() => document.body?.innerText || '').catch(() => '');
          const clean = String(bodyText || '').replace(/\n{3,}/g, '\n\n').trim();
          const challengeDetected = detectChallengeText(title, clean);
          return {
            url: safeUrl,
            finalUrl: page.url() || safeUrl,
            title,
            text: clean.slice(0, maxChars),
            renderedWith: 'chromium',
            challengeDetected
          };
        });
      } catch (err) {
        if (staticResult) return staticResult;
        throw err;
      }
    }

    if (staticResult) return staticResult;
    throw new Error(`Gagal membuka halaman ${safeUrl}.`);
  }

  /**
   * Ambil screenshot PNG halaman web via Headless Chromium.
   */
  async takeScreenshot(rawUrl, { fullPage = false } = {}) {
    return await this.withPage(rawUrl, async (page, safeUrl) => {
      const title = (await page.title().catch(() => '')) || safeUrl;
      const bodyText = await page.evaluate(() => document.body?.innerText?.slice(0, 1200) || '').catch(() => '');
      const challengeDetected = detectChallengeText(title, bodyText);
      const buffer = await page.screenshot({
        type: 'png',
        fullPage: Boolean(fullPage)
      });
      return {
        url: safeUrl,
        finalUrl: page.url() || safeUrl,
        title,
        buffer: Buffer.from(buffer),
        mimeType: 'image/png',
        fileName: `ss-${sanitizeFileSlug(safeUrl)}.png`,
        challengeDetected
      };
    });
  }

  /**
   * Cetak halaman web menjadi PDF (A4) via Headless Chromium.
   */
  async exportPdf(rawUrl) {
    return await this.withPage(rawUrl, async (page, safeUrl) => {
      const title = (await page.title().catch(() => '')) || safeUrl;
      const bodyText = await page.evaluate(() => document.body?.innerText?.slice(0, 1200) || '').catch(() => '');
      const challengeDetected = detectChallengeText(title, bodyText);
      const buffer = await page.pdf({
        format: 'A4',
        printBackground: true,
        margin: { top: '12mm', right: '10mm', bottom: '12mm', left: '10mm' }
      });
      return {
        url: safeUrl,
        finalUrl: page.url() || safeUrl,
        title,
        buffer: Buffer.from(buffer),
        mimeType: 'application/pdf',
        fileName: `web-${sanitizeFileSlug(safeUrl)}.pdf`,
        challengeDetected
      };
    });
  }

  // ===================== WEB CHANGE WATCHER =====================

  listWatches() {
    const list = this.store.readJson(this.watchesFile, []);
    return Array.isArray(list) ? list : [];
  }

  saveWatches(list) {
    this.store.writeJson(this.watchesFile, list);
  }

  async addWatch({ url, label = '' }) {
    const safeUrl = validatePublicUrl(url);
    const list = this.listWatches();
    const existing = list.find((w) => w.url === safeUrl);
    if (existing) {
      return { alreadyExists: true, watch: existing };
    }

    let initialHash = '';
    let initialSnippet = '';
    let detectedTitle = label;
    try {
      const page = await this.fetchStaticPage(safeUrl, { maxChars: 12_000 });
      const normalized = page.text.replace(/\s+/g, ' ').trim();
      initialHash = crypto.createHash('sha256').update(normalized).digest('hex');
      initialSnippet = normalized.slice(0, 220);
      if (!detectedTitle) detectedTitle = page.title || safeUrl;
    } catch {
      if (!detectedTitle) detectedTitle = safeUrl;
    }

    const watch = {
      id: `WEB-${Date.now().toString(36).toUpperCase()}`,
      url: safeUrl,
      label: String(detectedTitle || safeUrl).slice(0, 100),
      lastHash: initialHash,
      lastSnippet: initialSnippet,
      lastCheckedAt: initialHash ? new Date().toISOString() : null,
      createdAt: new Date().toISOString()
    };

    list.unshift(watch);
    if (list.length > 30) list.length = 30;
    this.saveWatches(list);
    return { alreadyExists: false, watch };
  }

  removeWatch(idOrIndex) {
    const list = this.listWatches();
    let idx = -1;
    if (typeof idOrIndex === 'number' || /^\d+$/.test(String(idOrIndex))) {
      const n = Number(idOrIndex);
      if (n >= 1 && n <= list.length) idx = n - 1;
    } else {
      const target = String(idOrIndex || '').trim().toUpperCase();
      idx = list.findIndex((w) => w.id.toUpperCase() === target || w.url.toUpperCase().includes(target));
    }
    if (idx === -1) return null;
    const [removed] = list.splice(idx, 1);
    this.saveWatches(list);
    return removed;
  }

  /**
   * Periksa semua halaman web yang dipantau. Mengembalikan daftar yang berubah.
   */
  async checkAllWatches() {
    const list = this.listWatches();
    if (list.length === 0) return [];

    const changed = [];
    let mutated = false;

    for (const w of list) {
      try {
        const page = await this.fetchStaticPage(w.url, { maxChars: 12_000 });
        if (page.challengeDetected) continue;
        const normalized = page.text.replace(/\s+/g, ' ').trim();
        if (!normalized) continue;
        const nextHash = crypto.createHash('sha256').update(normalized).digest('hex');
        const prevHash = w.lastHash;

        w.lastCheckedAt = new Date().toISOString();
        w.lastHash = nextHash;
        w.lastSnippet = normalized.slice(0, 240);
        mutated = true;

        if (prevHash && prevHash !== nextHash) {
          changed.push({
            id: w.id,
            label: w.label,
            url: w.url,
            snippet: w.lastSnippet
          });
        }
      } catch {
        // Lewati jika situs sedang lambat/down sementara
      }
    }

    if (mutated) {
      this.saveWatches(list);
    }
    return changed;
  }
}
