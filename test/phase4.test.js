import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { LocalStore } from '../src/core/store.js';
import { ApprovalGate } from '../src/core/approvalGate.js';
import { MenuManager } from '../src/core/menuManager.js';
import { WatcherEngine } from '../src/core/watcherEngine.js';
import { SuperBotRouter } from '../src/core/router.js';
import {
  BrowserCloud,
  validatePublicUrl,
  stripHtmlToText,
  detectChallengeText
} from '../src/modules/browserAcademic/browserClient.js';
import {
  AcademicHub,
  parseIcsEvents,
  parseIcsDate
} from '../src/modules/browserAcademic/academicHub.js';
import {
  OpportunitiesHub,
  parseRssOrAtom,
  parseInfoLombaHtml,
  parseLinkedInGuestHtml,
  parseLokerWfhHtml,
  classifyToStructuredTopic,
  inferOpportunityScope,
  normalizeDateYmd,
  extractDeadlineFromText,
  extractOpportunityLinksFromHtml,
  extractFeeFromText,
  isLinkHubUrl,
  isOutdatedOpportunity,
  isJunkOrIrrelevantUrl
} from '../src/modules/opportunities/opportunitiesHub.js';
import { scanPosterQrCodes, classifyQrPayload } from '../src/modules/opportunities/qrPosterScanner.js';
import ExcelJS from 'exceljs';
import { LaptopBridge } from '../src/modules/laptopBridge/laptopBridge.js';
import { IosBridge } from '../src/modules/iosBridge/iosBridge.js';
import { freeWebSearch } from '../src/core/geminiBrain.js';

function makeTempStore() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wa-superbot-p4-'));
  return {
    dir,
    store: new LocalStore(dir),
    cleanup: () => fs.rmSync(dir, { recursive: true, force: true })
  };
}

test('BrowserCloud: anti-SSRF URL validation & HTML extraction + challenge detection', () => {
  assert.equal(validatePublicUrl('example.com/info'), 'https://example.com/info');
  assert.equal(validatePublicUrl('https://ilmu.kampus.ac.id/calendar'), 'https://ilmu.kampus.ac.id/calendar');

  assert.throws(() => validatePublicUrl('http://localhost:8080/health'), /lokal\/privat/i);
  assert.throws(() => validatePublicUrl('http://127.0.0.1/secret'), /lokal\/privat/i);
  assert.throws(() => validatePublicUrl('http://169.254.169.254/latest/meta-data'), /lokal\/privat/i);
  assert.throws(() => validatePublicUrl('http://192.168.1.1/admin'), /lokal\/privat/i);
  assert.throws(() => validatePublicUrl('file:///etc/passwd'), /Protokol/i);

  const extracted = stripHtmlToText('<html><head><title>Pengumuman Beasiswa</title><script>var x=1;</script></head><body><h1>Daftar Sekarang</h1><p>Batas akhir 30 Des.</p></body></html>');
  assert.equal(extracted.title, 'Pengumuman Beasiswa');
  assert.match(extracted.text, /Daftar Sekarang/);
  assert.doesNotMatch(extracted.text, /var x=1/);
  assert.equal(detectChallengeText(extracted.title, extracted.text), false);
  assert.equal(detectChallengeText('Just a moment...', 'Verify you are human cf-turnstile'), true);
});

test('BrowserCloud: Web Change Watcher detects content changes without false positives', async () => {
  const { store, cleanup } = makeTempStore();
  try {
    let pageHtml = '<html><head><title>Portal Kampus</title></head><body>Pengumuman versi 1</body></html>';
    const fakeFetch = async (url) => ({
      ok: true,
      status: 200,
      url,
      headers: { get: () => 'text/html; charset=utf-8' },
      text: async () => pageHtml
    });

    const browser = new BrowserCloud({ config: { timezone: 'Asia/Jakarta' }, store, fetchImpl: fakeFetch });
    const added = await browser.addWatch({ url: 'https://kampus.example.ac.id/news', label: 'Info Kampus' });
    assert.equal(added.alreadyExists, false);
    assert.equal(browser.listWatches().length, 1);

    // Belum ada perubahan -> hasil kosong
    const check1 = await browser.checkAllWatches();
    assert.equal(check1.length, 0);

    // Halaman berubah -> terdeteksi
    pageHtml = '<html><head><title>Portal Kampus</title></head><body>Pengumuman versi 2: Hasil Beasiswa Keluar!</body></html>';
    const check2 = await browser.checkAllWatches();
    assert.equal(check2.length, 1);
    assert.equal(check2[0].label, 'Info Kampus');
    assert.match(check2[0].snippet, /Hasil Beasiswa Keluar/);

    // Cek ulang tanpa perubahan baru -> tidak spam
    const check3 = await browser.checkAllWatches();
    assert.equal(check3.length, 0);

    const removed = browser.removeWatch(1);
    assert.equal(removed.label, 'Info Kampus');
    assert.equal(browser.listWatches().length, 0);
  } finally {
    cleanup();
  }
});

test('AcademicHub: parses Moodle iCal (.ics), syncs, alerts H-24h & H-3h with deduplication', async () => {
  const { store, cleanup } = makeTempStore();
  try {
    const now = new Date('2026-12-25T10:00:00Z');
    // Event 1: 2 jam lagi (H-3J), Event 2: 20 jam lagi (H-1H)
    const sampleIcs = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'BEGIN:VEVENT',
      'UID:ev-urgent@ilmu2',
      'SUMMARY:Kuis Algoritma Pertemuan 12',
      'DESCRIPTION:Kerjakan sebelum tutup\\nMateri: Graph',
      'CATEGORIES:IF301-Algoritma',
      'DTSTART:20261225T120000Z',
      'DTEND:20261225T120000Z',
      'END:VEVENT',
      'BEGIN:VEVENT',
      'UID:ev-tomorrow@ilmu2',
      'SUMMARY:Pengumpulan Laporan Praktikum',
      '  Basis Data',
      'CATEGORIES:IF302-Basdat',
      'DTSTART:20261226T060000Z',
      'END:VEVENT',
      'END:VCALENDAR'
    ].join('\r\n');

    const parsed = parseIcsEvents(sampleIcs);
    assert.equal(parsed.length, 2);
    assert.equal(parsed[1].summary, 'Pengumpulan Laporan Praktikum Basis Data');
    assert.ok(parseIcsDate('20261230'));

    const fakeFetch = async () => ({ ok: true, status: 200, text: async () => sampleIcs });
    const acad = new AcademicHub({ config: { timezone: 'Asia/Jakarta' }, store, fetchImpl: fakeFetch });
    acad.setPortalConfig({ icalUrl: 'https://ilmu2.example.ac.id/calendar/export.ics' });

    const synced = await acad.syncIcal();
    assert.equal(synced.totalEvents, 2);

    const alert1 = await acad.checkDeadlineAlerts(now);
    assert.ok(alert1);
    assert.match(alert1, /Kuis Algoritma/);
    assert.match(alert1, /< 3 JAM LAGI/);
    assert.match(alert1, /Pengumpulan Laporan Praktikum/);

    // Panggilan kedua pada waktu yang sama -> anti-duplikat (null)
    const alert2 = await acad.checkDeadlineAlerts(now);
    assert.equal(alert2, null);

    // Sync ke Google Calendar mock (anti-duplikat)
    const createdEvents = [];
    const mockGoogle = {
      isConfigured: () => true,
      createCalendarEvent: async (ev) => {
        createdEvents.push(ev);
        return { ok: true, id: `cal-${createdEvents.length}`, link: 'https://cal.example' };
      }
    };
    const calRes1 = await acad.syncToGoogleCalendar(mockGoogle, { days: 30, now });
    assert.equal(calRes1.syncedCount, 2);
    const calRes2 = await acad.syncToGoogleCalendar(mockGoogle, { days: 30, now });
    assert.equal(calRes2.syncedCount, 0);
  } finally {
    cleanup();
  }
});

test('OpportunitiesHub: RSS/Atom parsing, Master Tracker Sheet sync, Radar 3 paths & Expiry Tracker', async () => {
  const { store, cleanup } = makeTempStore();
  try {
    const rssXml = `<?xml version="1.0"?><rss><channel><item><title>Hackathon Nasional 2027</title><link>https://lomba.example/hack</link><description>Hadiah 50jt</description></item></channel></rss>`;
    const atomXml = `<feed><entry><title>Beasiswa Unggulan</title><link href="https://beasiswa.example/bu"/><summary>Full tuition</summary></entry></feed>`;
    assert.equal(parseRssOrAtom(rssXml)[0].title, 'Hackathon Nasional 2027');
    assert.equal(parseRssOrAtom(atomXml)[0].link, 'https://beasiswa.example/bu');
    assert.equal(normalizeDateYmd('31/12/2026'), '2026-12-31');

    const fakeFetch = async () => ({ ok: true, status: 200, text: async () => rssXml });
    const hub = new OpportunitiesHub({ config: { timezone: 'Asia/Jakarta' }, store, fetchImpl: fakeFetch });

    const ymdPlus = (days) => new Date(Date.now() + days * 86400_000).toISOString().slice(0, 10);
    const tomorrowYmd = ymdPlus(1);
    const plus3Ymd = ymdPlus(3);
    const todayYmd = ymdPlus(0);

    const opp = hub.addOpportunity({
      title: 'GEMASTIK AI Track',
      category: 'hackathon',
      organizer: 'Puspresnas',
      deadline: tomorrowYmd,
      fee: 'Gratis',
      link: 'https://gemastik.example',
      source: 'poster_ig'
    });
    assert.match(opp.id, /^OPP-/);

    const now = new Date(`${todayYmd}T10:00:00+07:00`);
    const oppAlert1 = hub.checkOpportunityDeadlineAlerts(now);
    assert.ok(oppAlert1);
    assert.match(oppAlert1, /H-1/);
    assert.equal(hub.checkOpportunityDeadlineAlerts(now), null);

    // Master Sheet CSV export
    let uploadedCsv = '';
    const mockGoogle = {
      isConfigured: () => true,
      uploadOrUpdateSpreadsheetCsv: async ({ csvText }) => {
        uploadedCsv = csvText;
        return { id: 'sheet-opp-1', name: 'Master Tracker', webViewLink: 'https://docs.google.com/spreadsheets/d/sheet-opp-1/edit' };
      }
    };
    const sheetRes = await hub.syncMasterSheet(mockGoogle);
    assert.equal(sheetRes.count, 1);
    assert.match(uploadedCsv, /GEMASTIK AI Track/);

    // Radar scan (Jalur 1 + Jalur 2 RSS)
    hub.addRssFeed({ url: 'https://lomba.example/rss.xml', label: 'Portal Lomba' });
    const mockBrain = {
      isConfigured: () => true,
      searchWeb: async (q) => `Hasil pencarian untuk: ${q.slice(0, 40)}`
    };
    const radarReply = await hub.scanRadar({ query: 'hackathon AI', brain: mockBrain });
    assert.match(radarReply, /RADAR PELUANG TERBARU/);
    assert.match(radarReply, /Hackathon Nasional 2027/);

    // Expiry Tracker alerts (H-7 / H-3 / H-1 / H-0)
    hub.addExpiry({ name: 'Spotify Premium', expiryDate: plus3Ymd, category: 'langganan' });
    const expAlert1 = hub.checkExpiryAlerts(now);
    assert.ok(expAlert1);
    assert.match(expAlert1, /Spotify Premium/);
    assert.match(expAlert1, /H-3/);
    assert.equal(hub.checkExpiryAlerts(now), null);
  } finally {
    cleanup();
  }
});

test('SuperBotRouter & Morning Briefing: Phase 4 slash commands end-to-end', async () => {
  const { store, cleanup } = makeTempStore();
  try {
    const config = {
      timezone: 'Asia/Jakarta',
      quietHoursStart: 23,
      quietHoursEnd: 6,
      morningBriefingHour: 7,
      morningBriefingEnabled: true,
      monthlyBudgetLimit: 0,
      maxMediaMb: 25
    };
    const fakeFetch = async (url) => ({
      ok: true,
      status: 200,
      url,
      headers: { get: () => 'text/html' },
      text: async () => '<html><head><title>Web Test</title></head><body>Isi halaman test panjang sekali untuk pengujian browser cloud.</body></html>'
    });

    const browserCloud = new BrowserCloud({ config, store, fetchImpl: fakeFetch });
    const academicHub = new AcademicHub({ config, store, fetchImpl: fakeFetch });
    const opportunitiesHub = new OpportunitiesHub({ config, store, fetchImpl: fakeFetch });
    const googleHub = {
      isConfigured: () => true,
      listCalendarEvents: async () => [],
      listInbox: async () => [],
      uploadOrUpdateSpreadsheetCsv: async () => ({
        id: 'sheet-123',
        webViewLink: 'https://docs.google.com/spreadsheets/d/sheet-123/edit'
      })
    };
    const sheets = { isConfigured: () => false };
    const brain = {
      isConfigured: () => true,
      model: 'gemini-3.5-flash-lite',
      audioModel: 'gemini-3.5-flash-lite',
      searchWeb: async () => '• Lomba AI Nasional (Deadline 10 Jan)',
      chat: async ({ text }) => `AI_OK:${text.slice(0, 30)}`
    };
    const watcher = new WatcherEngine({
      config,
      store,
      sheets,
      googleHub,
      academicHub,
      opportunitiesHub,
      browserCloud,
      sendToPrimary: async () => {}
    });
    const router = new SuperBotRouter({
      config,
      store,
      sheets,
      brain,
      approvalGate: new ApprovalGate(store),
      menuManager: new MenuManager(),
      watcher,
      googleHub,
      browserCloud,
      academicHub,
      opportunitiesHub,
      searchWebFn: async (q) => [
        {
          title: `Lomba AI Nasional (${q.slice(0, 20)})`,
          link: `https://lomba.example/${encodeURIComponent(q.slice(0, 12))}`,
          snippet: 'Gratis mahasiswa — batas akhir pendaftaran 20 Maret 2027',
          engine: 'bing'
        }
      ],
      getConnectionState: () => 'connected'
    });

    const send = (text) =>
      router.route({
        chatJid: '6281200000001@s.whatsapp.net',
        inspected: { kind: 'text', text, hasMedia: false, quoted: null },
        downloadMedia: async () => ({ ok: false })
      });

    assert.match(await send('/status'), /FASE [45]/);
    assert.match(await send('/ilmu2'), /STATUS AKADEMIK/);

    // Tambah tugas besok & cek daftar + Morning Briefing
    const tomorrow = new Date(Date.now() + 24 * 3_600_000).toISOString().slice(0, 10);
    assert.match(await send(`/tugas tambah Makalah NLP | ${tomorrow} 23:59 | NLP`), /Tugas kuliah dicatat/);
    assert.match(await send('/tugas'), /Makalah NLP/);

    assert.match(await send(`/expiry tambah Domain Pribadi | ${tomorrow} | domain`), /Expiry Tracker dicatat/);
    assert.match(await send('/expiry'), /Domain Pribadi/);

    assert.match(await send('/pantau https://kampus.example.ac.id Info Kampus'), /Web Change Watcher aktif/);
    assert.match(await send('/pantau'), /Info Kampus/);

    assert.match(await send('/radar hackathon'), /RADAR PELUANG SELESAI/);
    assert.match(await send('/peluang sheet'), /docs\.google\.com\/spreadsheets/);

    const briefing = await watcher.buildMorningBriefing();
    assert.match(briefing, /Makalah NLP/);
    assert.match(briefing, /Domain Pribadi/);

    assert.match(await send('/tugas selesai 1'), /ditandai selesai/);
  } finally {
    cleanup();
  }
});

test('LaptopBridge & /hp remote commands: token auth, heartbeat online, whitelist, & /laptop /hp routing', async () => {
  const { store, cleanup } = makeTempStore();
  try {
    const config = {
      timezone: 'Asia/Jakarta',
      quietHoursStart: 23,
      quietHoursEnd: 6,
      morningBriefingHour: 7,
      morningBriefingEnabled: false,
      monthlyBudgetLimit: 0,
      maxMediaMb: 25,
      iosBridgeToken: 'secret-token-123',
      laptopBridgeToken: 'secret-token-123'
    };

    const reports = [];
    const laptopBridge = new LaptopBridge({
      config,
      store,
      onReportToWa: async (txt) => reports.push(txt)
    });
    const iosBridge = new IosBridge({ config, store });

    assert.equal(laptopBridge.isOnline(), false);
    assert.throws(() => laptopBridge.enqueueCommand({ action: 'rm_rf', params: {} }), /tidak diizinkan/i);
    assert.throws(() => laptopBridge.enqueueCommand({ action: 'open_app', params: { app: 'powershell' } }), /daftar aman/i);

    const queued = laptopBridge.enqueueCommand({
      action: 'play_spotify',
      params: { query: 'Indahnya Dirimu', preferWeb: false }
    });
    assert.equal(queued.ok, true);
    assert.equal(queued.online, false);

    // Simulasi polling dari Laptop Agent via HTTP handler
    const reqPending = {
      method: 'GET',
      url: '/api/laptop/pending',
      headers: { 'x-laptop-token': 'secret-token-123', 'x-laptop-host': 'LENOVO-TEST' }
    };
    let statusCode = 0;
    let bodyStr = '';
    const resPending = {
      writeHead: (code) => { statusCode = code; },
      end: (s) => { bodyStr = s; }
    };
    const handled = await laptopBridge.handleHttpRequest(reqPending, resPending);
    assert.equal(handled, true);
    assert.equal(statusCode, 200);
    const parsed = JSON.parse(bodyStr);
    assert.equal(parsed.hasCommand, true);
    assert.equal(parsed.action, 'play_spotify');
    assert.equal(laptopBridge.isOnline(), true);

    // Router test untuk /laptop & /hp
    const router = new SuperBotRouter({
      config,
      store,
      sheets: { isConfigured: () => false },
      brain: { isConfigured: () => false },
      approvalGate: new ApprovalGate(store),
      menuManager: new MenuManager(),
      watcher: new WatcherEngine({ config, store, sheets: { isConfigured: () => false } }),
      iosBridge,
      laptopBridge,
      getConnectionState: () => 'connected'
    });

    const send = (text) =>
      router.route({
        chatJid: '6281200000001@s.whatsapp.net',
        inspected: { kind: 'text', text, hasMedia: false, quoted: null },
        downloadMedia: async () => ({ ok: false })
      });

    assert.match(await send('/laptop'), /Online \(LENOVO-TEST\)/);
    assert.match(await send('/laptop spotify Indahnya Dirimu'), /Online/);
    assert.match(await send('/laptop yt Indahnya Dirimu'), /Putar YouTube Laptop/);
    assert.match(await send('/hp spotify Indahnya Dirimu'), /Buka Spotify iPhone/);
    const iosCmd = iosBridge.popPendingCommand();
    assert.equal(iosCmd.action, 'open_url');
    assert.match(iosCmd.url, /^spotify:search:Indahnya/);
  } finally {
    cleanup();
  }
});

test('freeWebSearch: parses Bing RSS, Google News RSS, & DuckDuckGo HTML without Gemini grounding 429', async () => {
  const fakeFetch = async (url) => {
    if (url.includes('bing.com')) {
      return {
        ok: true,
        text: async () => '<rss><channel><item><title>Hackathon AI Mahasiswa</title><link>https://lomba.example/ai</link><description>Daftar gratis</description></item></channel></rss>'
      };
    }
    if (url.includes('news.google.com')) {
      return {
        ok: true,
        text: async () => '<rss><channel><item><title>Beasiswa S1 Kemdikbud</title><link>https://beasiswa.example/s1</link><description>Buka bulan ini</description></item></channel></rss>'
      };
    }
    return {
      ok: true,
      text: async () => '<a class="result__a" href="https://duckduckgo.com/l/?uddg=https%3A%2F%2Finstagram.com%2Fp%2FABC123">Info Lomba IG</a>'
    };
  };

  const results = await freeWebSearch('hackathon mahasiswa', { fetchImpl: fakeFetch });
  assert.equal(results.length, 3);
  assert.equal(results[0].title, 'Hackathon AI Mahasiswa');
  assert.equal(results[1].title, 'Beasiswa S1 Kemdikbud');
  assert.equal(results[2].link, 'https://instagram.com/p/ABC123');
});

test('OpportunitiesHub.autoHarvestToSheet: rotates 10+ topics, deduplicates, & auto-syncs Google Sheet', async () => {
  const { store, cleanup } = makeTempStore();
  try {
    const hub = new OpportunitiesHub({ config: { timezone: 'Asia/Jakarta' }, store });
    const topics = hub.setRadarTopics(
      'lomba data scientist, dashboard, data analyst, machine learning, magang data analyst, ai engineer, data engineer, prompt engineer, database, project management, remote job, pelatihan gratis'
    );
    assert.equal(topics.length, 12);

    let sheetCalls = 0;
    const mockGoogle = {
      isConfigured: () => true,
      uploadOrUpdateSpreadsheetCsv: async () => {
        sheetCalls++;
        return { id: 'sheet-auto-1', webViewLink: 'https://docs.google.com/spreadsheets/d/sheet-auto-1/edit' };
      }
    };

    const mockSearch = async (q) => [
      {
        title: `Info ${q}`,
        link: `https://peluang.example/${encodeURIComponent(q)}`,
        snippet: 'Gratis — batas akhir pendaftaran 25 Maret 2027',
        engine: 'bing'
      }
    ];

    const run1 = await hub.autoHarvestToSheet({ searchFn: mockSearch, googleHub: mockGoogle, maxTopicsPerRun: 4, includeInstagram: false, includePortals: false, enrichPages: false });
    assert.equal(run1.scannedTopics.length, 4);
    assert.equal(run1.addedCount, 4);
    assert.equal(sheetCalls, 1);
    assert.match(run1.sheetUrl, /sheet-auto-1/);

    // Putaran kedua -> otomatis lanjut ke 4 topik berikutnya (round-robin!)
    const run2 = await hub.autoHarvestToSheet({ searchFn: mockSearch, googleHub: mockGoogle, maxTopicsPerRun: 4, includeInstagram: false, includePortals: false, enrichPages: false });
    assert.equal(run2.scannedTopics[0], 'magang data analyst');
    assert.equal(run2.addedCount, 4);
    assert.equal(run2.totalCount, 8);
    assert.equal(sheetCalls, 2);

    // Putaran dengan topik duplikat -> tidak nambah duplikat & tidak re-upload percuma
    const runDup = await hub.autoHarvestToSheet({
      searchFn: mockSearch,
      googleHub: mockGoogle,
      topicsOverride: ['lomba data scientist'],
      includeInstagram: false,
      includePortals: false,
      enrichPages: false
    });
    assert.equal(runDup.addedCount, 0);
    assert.equal(runDup.totalCount, 8);
    assert.equal(sheetCalls, 2);
  } finally {
    cleanup();
  }
});

test('Multi-tab XLSX Master Tracker: separate tabs per topic + Link Pendaftar, Link Guidebook & Deadline extractor', async () => {
  assert.equal(extractDeadlineFromText('Batas akhir pendaftaran: 28 Februari 2027 pukul 23.59 WIB'), '2027-02-28');
  assert.equal(extractDeadlineFromText('Registration deadline: January 15, 2027'), '2027-01-15');
  assert.equal(extractDeadlineFromText('Pendaftaran ditutup s.d. 31/12/2026'), '2026-12-31');

  const html = `
    <html><body>
      <h1>SATRIA DATA 2027</h1>
      <p>Batas akhir pendaftaran 20 Maret 2027.</p>
      <a href="https://forms.gle/daftarSatriaData">Daftar Sekarang</a>
      <a href="https://drive.google.com/file/d/abc123/view">Download Guidebook Resmi</a>
    </body></html>
  `;
  const extracted = extractOpportunityLinksFromHtml(html, 'https://satriadata.example.id');
  assert.equal(extracted.registrationLink, 'https://forms.gle/daftarSatriaData');
  assert.equal(extracted.guidebookLink, 'https://drive.google.com/file/d/abc123/view');
  assert.equal(extracted.deadline, '2027-03-20');

  const { store, cleanup } = makeTempStore();
  try {
    const hub = new OpportunitiesHub({ config: { timezone: 'Asia/Jakarta' }, store });
    hub.setRadarTopics('lomba data scientist, magang data analyst, pelatihan gratis');
    hub.addOpportunity({
      title: 'SATRIA DATA 2027',
      category: 'lomba',
      topic: 'lomba data scientist',
      deadline: '2027-03-20',
      link: 'https://satriadata.example.id',
      registrationLink: 'https://forms.gle/daftarSatriaData',
      guidebookLink: 'https://drive.google.com/file/d/abc123/view'
    });
    hub.addOpportunity({
      title: 'Magang Data Analyst Tokopedia',
      category: 'magang',
      topic: 'magang data analyst',
      deadline: '2027-02-10',
      link: 'https://careers.example/da'
    });

    const { buffer, sheetCount, sheetNames } = await hub.buildMasterWorkbookBuffer();
    assert.equal(sheetCount, 6); // Ringkasan Semua + All Lomba + All Magang + 3 topik
    assert.equal(sheetNames[0], 'Ringkasan Semua');
    assert.equal(sheetNames[1], 'All Lomba');
    assert.equal(sheetNames[2], 'All Magang');
    assert.ok(sheetNames.includes('Lomba Data Scientist'));
    assert.ok(sheetNames.includes('Magang Data Analyst'));
    assert.ok(sheetNames.includes('Pelatihan Gratis'));

    // Baca ulang buffer XLSX untuk memastikan header, hyperlink, & All Magang valid
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buffer);
    const allMagangSheet = wb.getWorksheet('All Magang');
    assert.equal(allMagangSheet.rowCount, 2); // 1 header + 1 magang
    const dsSheet = wb.getWorksheet('Lomba Data Scientist');
    const headers = dsSheet.getRow(1).values.slice(1);
    assert.ok(headers.includes('Wilayah'));
    assert.ok(headers.includes('Deadline Terakhir Pendaftaran'));
    assert.ok(headers.includes('Link Pendaftar'));
    assert.ok(headers.includes('Link Guidebook'));
    assert.equal(dsSheet.rowCount, 2); // 1 header + 1 data

    // Uji klasifikasi Wilayah: Dalam Negeri vs Luar Negeri
    assert.equal(inferOpportunityScope({ title: 'Magang Data Analyst BCA Digital', source: 'portal_dealls' }), 'Dalam Negeri');
    assert.equal(inferOpportunityScope({ title: 'Business Intelligence Intern — Tiket.com', source: 'portal_linkedin', link: 'https://id.linkedin.com/jobs/view/123' }), 'Dalam Negeri');
    assert.equal(inferOpportunityScope({ title: 'Pelatihan AI Camp Gratis by DBS Foundation Indonesia', source: 'portal_indbeasiswa', link: 'https://www.dicoding.com/aicamp' }), 'Dalam Negeri');
    assert.equal(inferOpportunityScope({ title: 'Beasiswa Japanese Studies MEXT 2027 di Jepang', category: 'beasiswa', source: 'portal_indbeasiswa' }), 'Luar Negeri');
    assert.equal(inferOpportunityScope({ title: 'GenHacks', source: 'portal_devpost' }), 'Luar Negeri');
    assert.equal(inferOpportunityScope({ title: 'Staff Data Scientist — Paddle', source: 'portal_jobicy' }), 'Luar Negeri');
  } finally {
    cleanup();
  }
});

test('Anti-Expired Filter: rejects past deadlines, old years (2023-2025), & old articles (>90d)', async () => {
  const now = new Date('2026-12-26T06:00:00+07:00');
  assert.equal(isOutdatedOpportunity({ title: 'Lomba Data Science 2024', link: 'https://a.id' }, now).outdated, true);
  assert.equal(isOutdatedOpportunity({ title: 'Magang AI 2025', link: 'https://b.id' }, now).outdated, true);
  assert.equal(isOutdatedOpportunity({ title: 'Lomba AI', deadline: '2026-12-20' }, now).outdated, true);
  assert.equal(isOutdatedOpportunity({ title: 'Berita Lama', publishedAt: '2026-06-01T00:00:00Z' }, now).outdated, true);

  // Yang masih aktif / akan datang harus LOLOS!
  assert.equal(isOutdatedOpportunity({ title: 'SATRIA DATA 2027', deadline: '2027-02-15' }, now).outdated, false);
  assert.equal(isOutdatedOpportunity({ title: 'Bootcamp Gratis Data Analyst', publishedAt: '2026-12-20T00:00:00Z' }, now).outdated, false);

  // Junk blocker: tolak Kaskus, Digital Spy, ChatGPT, DeepAI, & judul non-peluang
  assert.equal(isJunkOrIrrelevantUrl('https://www.kaskus.co.id/thread/123', 'Thread Kaskus', ''), true);
  assert.equal(isJunkOrIrrelevantUrl('https://chatgpt.com/', 'ChatGPT', ''), true);
  assert.equal(isJunkOrIrrelevantUrl('https://deepai.org/', 'DeepAI', ''), true);
  assert.equal(isJunkOrIrrelevantUrl('https://infolomba.id/ds-2027', 'Lomba Data Science Nasional 2027', 'Pendaftaran dibuka'), false);
  assert.equal(extractDeadlineFromText('Pendaftaran gelombang 1: 10 - 25 Januari 2027'), '2027-01-25');

  const { store, cleanup } = makeTempStore();
  try {
    const hub = new OpportunitiesHub({ config: { timezone: 'Asia/Jakarta' }, store });
    hub.setRadarTopics('lomba data scientist');
    const mockSearch = async () => [
      { title: 'Lomba Data Science 2024 Tutup', link: 'https://old.example/2024', snippet: 'Deadline 10 November 2024' },
      { title: 'Smart Data Analytics Competition 2026', link: 'https://instagram.com/p/Dd_eknMk2EC/', snippet: 'Pendaftaran 6 Sep - 15 Okt 2026' },
      { title: 'Lomba Tanpa Tanggal Jelas 2026', link: 'https://nodate.example/x', snippet: 'Pendaftaran segera dibuka' },
      { title: 'Hackathon AI Terbaru 2027', link: 'https://fresh.example/2027', snippet: 'Batas akhir pendaftaran 20 Maret 2027' }
    ];
    const res = await hub.autoHarvestToSheet({
      searchFn: mockSearch,
      maxTopicsPerRun: 1,
      includeInstagram: false,
      includePortals: false,
      enrichPages: false
    });
    assert.equal(res.addedCount, 1);
    assert.ok(res.skippedExpiredCount >= 3);
    assert.equal(res.addedSample[0].title, 'Hackathon AI Terbaru 2027');
    assert.equal(res.addedSample[0].deadline, '2027-03-20');
  } finally {
    cleanup();
  }
});

test('fetchCuratedOpenPortals: pulls multi-source portals (Devpost, Unstop, IndBeasiswa, Himalayas, Jobicy, RemoteOK, InfoLomba)', async () => {
  const { store, cleanup } = makeTempStore();
  try {
    const now = new Date('2026-12-26T06:00:00+07:00');
    const fakeFetch = async (url) => {
      if (url.includes('devpost.com') && url.includes('Machine')) {
        return {
          ok: true,
          json: async () => ({
            hackathons: [
              {
                title: 'Global AI Agents Hackathon',
                open_state: 'open',
                organization_name: 'Google Dev',
                url: 'https://ai-agents.devpost.com/',
                submission_period_dates: 'Dec 10, 2026 - Jan 31, 2027',
                themes: [{ name: 'Machine Learning/AI' }],
                prize_amount: '$50,000'
              },
              {
                title: 'Music Art Jam Non-Data',
                open_state: 'open',
                organization_name: 'ArtJam',
                url: 'https://artjam.devpost.com/',
                submission_period_dates: 'Dec 10, 2026 - Jan 25, 2027',
                themes: [{ name: 'Design' }, { name: 'Music/Art' }],
                prize_amount: '$50'
              },
              {
                title: 'Old Closed Hackathon',
                open_state: 'open',
                url: 'https://old.devpost.com/',
                submission_period_dates: 'Oct 1 - Oct 15, 2026',
                themes: [{ name: 'Machine Learning/AI' }]
              }
            ]
          })
        };
      }
      if (url.includes('unstop.com') && url.includes('opportunity=internships') && url.includes('searchTerm=data')) {
        return {
          ok: true,
          json: async () => ({
            data: {
              data: [
                {
                  title: 'Data Analyst Internship',
                  organisation: { name: 'Vortizo AI' },
                  region: 'online',
                  seo_url: 'https://unstop.com/internships/data-analyst-vortizo-1',
                  regnRequirements: { end_regn_dt: '2027-01-15T23:59:00+05:30' },
                  jobDetail: { type: 'wfh', min_salary: 25000 }
                },
                {
                  title: 'In-Office India Only Data Intern',
                  organisation: { name: 'LocalIndia' },
                  region: 'offline',
                  seo_url: 'https://unstop.com/internships/local-india-2',
                  regnRequirements: { end_regn_dt: '2027-01-15T23:59:00+05:30' },
                  jobDetail: { type: 'in_office' }
                }
              ]
            }
          })
        };
      }
      if (url.includes('unstop.com') && url.includes('opportunity=workshops')) {
        return {
          ok: true,
          json: async () => ({
            data: {
              data: [
                {
                  title: 'Data Analytics with AI Bootcamp',
                  organisation: { name: 'Gradient Learnings' },
                  region: 'online',
                  isPaid: true,
                  seo_url: 'https://unstop.com/workshops/data-ai-bootcamp-1',
                  regnRequirements: { end_regn_dt: '2027-01-20T12:00:00+05:30' }
                }
              ]
            }
          })
        };
      }
      if (url.includes('indbeasiswa.com/feed')) {
        return {
          ok: true,
          text: async () => `
            <rss><channel>
              <item>
                <title>Pelatihan AI Camp Gratis by DBS Foundation</title>
                <link>https://indbeasiswa.com/pelatihan-ai-camp/</link>
                <pubDate>Wed, 16 Dec 2026 13:49:21 +0000</pubDate>
              </item>
            </channel></rss>
          `
        };
      }
      if (url.includes('indbeasiswa.com/pelatihan-ai-camp')) {
        return {
          ok: true,
          url,
          headers: { get: () => 'text/html' },
          text: async () => `
            <html><body>
              <nav><a href="https://indbeasiswa.com/daftar-beasiswa-s1/">Daftar Beasiswa S1</a></nav>
              <p>Deadline: 31/01/2027. Penyelenggara DBS Foundation dan Dicoding. Pelatihan AI gratis.</p>
              <a href="https://www.dicoding.com/aicamp/registration">Daftar Sekarang</a>
            </body></html>
          `
        };
      }
      if (url.includes('jobicy.com')) {
        return {
          ok: true,
          json: async () => ({
            jobs: [
              {
                jobTitle: 'Junior Data Analyst',
                companyName: 'DataCorp',
                url: 'https://jobicy.com/jobs/1',
                pubDate: '2026-12-20T10:00:00+00:00',
                jobType: ['Full-Time'],
                jobGeo: 'Worldwide'
              },
              {
                jobTitle: 'Old Job 3 Months Ago',
                companyName: 'OldCorp',
                url: 'https://jobicy.com/jobs/2',
                pubDate: '2026-09-01T10:00:00+00:00'
              }
            ]
          })
        };
      }
      if (url.includes('himalayas.app') && url.includes('q=data')) {
        return {
          ok: true,
          json: async () => ({
            jobs: [
              {
                title: 'Data Governance Analyst',
                companyName: 'Data Ideology',
                pubDate: Math.floor(new Date('2026-12-21T00:00:00Z').getTime() / 1000),
                expiryDate: Math.floor(new Date('2027-01-19T00:00:00Z').getTime() / 1000),
                categories: ['Data-Analyst'],
                applicationLink: 'https://himalayas.app/jobs/data-gov-1',
                guid: 'https://himalayas.app/jobs/data-gov-1'
              }
            ]
          })
        };
      }
      if (url.includes('remoteok.com')) {
        return {
          ok: true,
          json: async () => ([
            { legal: 'notice' },
            {
              position: 'AI/ML Engineer',
              company: 'Solvative',
              date: '2026-12-24T08:00:00+00:00',
              tags: ['ai', 'machine learning'],
              apply_url: 'https://remoteok.com/apply/123',
              url: 'https://remoteok.com/jobs/123'
            }
          ])
        };
      }
      if (url.includes('api.zindi.africa')) {
        return {
          ok: true,
          json: async () => ({
            data: [
              {
                id: 'ai-safety-challenge',
                title: 'Global Physical AI Safety Challenge',
                kind: 'competition',
                end_time: '2027-02-14T23:59:00Z',
                reward: '$10,000 USD',
                secret_code_required: false
              }
            ]
          })
        };
      }
      if (url.includes('api.sejutacita.id') && url.includes('search=data')) {
        return {
          ok: true,
          json: async () => ({
            data: {
              docs: [
                {
                  role: 'Performance & Data Management (Internship)',
                  slug: 'performance-data-management-intern',
                  company: { name: 'BCA Digital', slug: 'bca-digital' },
                  city: { name: 'Jakarta Pusat' },
                  workplaceType: 'hybrid',
                  updatedAt: '2026-12-25T22:00:00Z'
                }
              ]
            }
          })
        };
      }
      if (url.includes('kalibrr.com') && url.includes('magang+data')) {
        return {
          ok: true,
          json: async () => ({
            jobs: [
              {
                id: 276579,
                name: 'Data Visualization Intern',
                slug: 'data-visualization-intern',
                company_name: 'PT Bumi Amartha Teknologi',
                company: { code: 'bumi-amartha' },
                application_end_date: '2027-02-04T17:00:00+00:00',
                tenure: 'Internship',
                is_work_from_home: true,
                google_location: { address_components: { city: 'Jakarta Selatan' } }
              }
            ]
          })
        };
      }
      if (url.includes('news.google.com') && url.includes('internshiptime')) {
        return {
          ok: true,
          text: async () => `
            <rss><channel>
              <item>
                <title>Bank Indonesia membuka Program Magang Triwulan I Tahun 2027 bagi mahasiswa D4/S1</title>
                <link>https://news.google.com/rss/articles/ig-bi-magang-2027</link>
                <pubDate>Wed, 23 Dec 2026 02:15:25 GMT</pubDate>
              </item>
              <item>
                <title>Selamat kepada pemenang Juara 1 Lomba Lama</title>
                <link>https://news.google.com/rss/articles/ig-noise-winner</link>
                <pubDate>Wed, 23 Dec 2026 02:15:25 GMT</pubDate>
              </item>
            </channel></rss>
          `
        };
      }
      if (url.includes('infolomba.id') && !url.includes('search?q=')) {
        return {
          ok: true,
          text: async () => `
            <div class="card">
              <h4><a href="info-data-science-cup-2027-99">Data Science Cup Nasional 2027</a></h4>
              <span>Rp 50.000 · Online · 10 Jan - 25 Feb 2027 · Diselenggarakan oleh Himastat UI</span>
            </div>
          `
        };
      }
      return { ok: true, json: async () => ({ hackathons: [], jobs: [], data: { data: [] } }), text: async () => '' };
    };

    // Uji langsung parser InfoLomba.id, LinkedIn Guest, & LokerWFH.id
    const idCards = parseInfoLombaHtml(
      `<a href="info-ds-2027-1">Lomba Data Analyst 2027</a><span>Gratis · 5 Jan - 18 Feb 2027 · Diselenggarakan oleh BEM Fasilkom</span>`,
      now
    );
    assert.equal(idCards.length, 1);
    assert.equal(idCards[0].deadline, '2027-02-18');
    assert.equal(idCards[0].fee, 'Gratis');

    const liCards = parseLinkedInGuestHtml(
      `<ul><li><div class="base-card"><a class="base-card__full-link" href="https://id.linkedin.com/jobs/view/bi-intern-123?ref=abc"></a><h3 class="base-search-card__title">Business Intelligence Intern</h3><h4 class="base-search-card__subtitle">Tiket.com</h4><span class="job-search-card__location">Jakarta</span><time datetime="2026-12-23"></time></div></li></ul>`,
      now
    );
    assert.equal(liCards.length, 1);
    assert.equal(liCards[0].title, 'Business Intelligence Intern');
    assert.equal(liCards[0].company, 'Tiket.com');
    assert.equal(liCards[0].link, 'https://id.linkedin.com/jobs/view/bi-intern-123');

    const lwCards = parseLokerWfhHtml(`<a href="https://lokerwfh.id/loker/1188/">Remote Data Analyst WFH</a>`);
    assert.equal(lwCards.length, 1);
    assert.equal(lwCards[0].link, 'https://lokerwfh.id/loker/1188/');

    const hub = new OpportunitiesHub({ config: { timezone: 'Asia/Jakarta' }, store, fetchImpl: fakeFetch });
    const items = await hub.fetchCuratedOpenPortals({
      topics: ['Lomba Machine Learning', 'Lomba Data Scientist', 'Magang Data Analyst', 'Remote Job Data & AI', 'Pelatihan Gratis Data & AI', 'Info Beasiswa'],
      now
    });

    const sources = new Set(items.map((i) => i.source));
    assert.ok(sources.has('portal_devpost'));
    assert.ok(sources.has('portal_zindi'));
    assert.ok(sources.has('portal_unstop'));
    assert.ok(sources.has('portal_dealls'));
    assert.ok(sources.has('portal_kalibrr'));
    assert.ok(sources.has('portal_indbeasiswa'));
    assert.ok(sources.has('portal_himalayas'));
    assert.ok(sources.has('portal_jobicy'));
    assert.ok(sources.has('portal_remoteok'));
    assert.ok(sources.has('portal_infolomba'));
    assert.ok(sources.has('portal_ig_gnews'));
    assert.equal(items.length, 12);

    // Pastikan Radar IG Publik (@internshiptime) masuk dengan prefix [IG] & menolak post pengumuman juara
    const igItem = items.find((i) => i.source === 'portal_ig_gnews');
    assert.match(igItem.title, /^\[IG\] Bank Indonesia/);
    assert.equal(igItem.category, 'magang');
    assert.match(igItem.deadline, /^Aktif \(Post IG 2026-12-23\)$/);

    // Verifikasi pemetaan ke-14 tab topik terstruktur (tidak ada bug trailing \b!)
    assert.equal(classifyToStructuredTopic('Data Science Competition 2027', 'lomba'), 'Lomba Data Scientist');
    assert.equal(classifyToStructuredTopic('DATA STORM - Dashboard Analytics', 'lomba'), 'Lomba Dashboard');
    assert.equal(classifyToStructuredTopic('Data Analytics Hackathon', 'hackathon'), 'Lomba Data Analyst');
    assert.equal(classifyToStructuredTopic('Deep Learning & AI Agents Challenge', 'hackathon'), 'Lomba Machine Learning');
    assert.equal(classifyToStructuredTopic('Data Analyst Internship', 'magang'), 'Magang Data Analyst');
    assert.equal(classifyToStructuredTopic('Data Science Internship', 'magang'), 'Magang Data Scientist');
    assert.equal(classifyToStructuredTopic('AI Engineer Intern', 'magang'), 'Magang AI Engineer');
    assert.equal(classifyToStructuredTopic('Data Engineer Intern (ETL Spark)', 'magang'), 'Magang Data Engineer');
    assert.equal(classifyToStructuredTopic('Prompt Engineering & LLM Intern', 'magang'), 'Magang Prompt Engineer');
    assert.equal(classifyToStructuredTopic('Data Migration & SQL Database Intern', 'magang'), 'Magang Database');
    assert.equal(classifyToStructuredTopic('Project Management Officer Intern', 'magang'), 'Magang Project Management');
    assert.equal(classifyToStructuredTopic('Staff Data Scientist Remote', 'remote_job'), 'Remote Job Data & AI');
    assert.equal(classifyToStructuredTopic('Beasiswa S1 MEXT 2027', 'beasiswa'), 'Info Beasiswa');
    assert.equal(classifyToStructuredTopic('Pelatihan AI Camp Gratis', 'pelatihan'), 'Pelatihan Gratis Data & AI');

    // Pastikan Zindi, Dealls Indonesia, & Kalibrr Indonesia membentuk URL asli dengan benar
    const zindi = items.find((i) => i.source === 'portal_zindi');
    assert.equal(zindi.link, 'https://zindi.africa/competitions/ai-safety-challenge');
    const dealls = items.find((i) => i.source === 'portal_dealls');
    assert.equal(dealls.category, 'magang');
    assert.equal(dealls.link, 'https://dealls.com/loker/performance-data-management-intern~bca-digital');
    const kalibrr = items.find((i) => i.source === 'portal_kalibrr');
    assert.equal(kalibrr.category, 'magang');
    assert.equal(kalibrr.deadline, '2027-02-04');
    assert.equal(kalibrr.link, 'https://www.kalibrr.com/c/bumi-amartha/jobs/276579/data-visualization-intern');

    // Pastikan link pendaftar IndBeasiswa langsung mengarah ke eksternal (Dicoding), BUKAN navbar blog!
    const aiCamp = items.find((i) => i.source === 'portal_indbeasiswa');
    assert.equal(aiCamp.deadline, '2027-01-31');
    assert.equal(aiCamp.registrationLink, 'https://www.dicoding.com/aicamp/registration');

    // Pastikan Unstop hanya meloloskan WFH internship & menampilkan biaya Berbayar untuk workshop berbayar
    const unstopIntern = items.find((i) => i.source === 'portal_unstop' && i.category === 'magang');
    assert.equal(unstopIntern.title, 'Data Analyst Internship — Vortizo AI');
    assert.equal(unstopIntern.topic, 'Magang Data Analyst');
    const unstopPaid = items.find((i) => i.source === 'portal_unstop' && i.category === 'pelatihan');
    assert.equal(unstopPaid.fee, 'Berbayar (cek link)');

    // Pastikan InfoLomba.id mengambil biaya Rp 50.000 & deadline valid
    const idLomba = items.find((i) => i.source === 'portal_infolomba');
    assert.equal(idLomba.deadline, '2027-02-25');
    assert.equal(idLomba.fee, 'Rp 50.000');
  } finally {
    cleanup();
  }
});

test('Linktree auto-expand, priority Fee extractor, & QR payload classifier', async () => {
  // Fee extractor memprioritaskan nominal berbayar di atas kata "sertifikat gratis"
  assert.equal(extractFeeFromText('Biaya pendaftaran: Rp 100.000/tim. Semua peserta mendapat e-sertifikat gratis!'), 'Rp 100.000');
  assert.equal(extractFeeFromText('HTM Rp 50.000 untuk mahasiswa'), 'Rp 50.000');
  assert.equal(extractFeeFromText('Pendaftaran Gratis untuk seluruh mahasiswa Indonesia'), 'Gratis');

  assert.equal(isLinkHubUrl('https://linktr.ee/lomba_ai_2027'), true);
  assert.equal(isLinkHubUrl('https://forms.gle/abc123'), false);

  assert.equal(classifyQrPayload('https://forms.gle/DaftarLomba'), 'registration');
  assert.equal(classifyQrPayload('https://drive.google.com/file/d/guide123/view'), 'guidebook');
  assert.equal(classifyQrPayload('https://linktr.ee/satriadata'), 'link_hub');

  // Auto-expand Linktree (1 hop) untuk mengambil forms.gle & Guidebook asli!
  const { store, cleanup } = makeTempStore();
  try {
    const fakeFetch = async (url) => {
      if (url.includes('event-kampus.example')) {
        return {
          ok: true,
          url,
          headers: { get: () => 'text/html' },
          text: async () => `
            <html><body>
              <h1>Data Science Cup 2027</h1>
              <p>Biaya pendaftaran: Rp 75.000. Batas akhir pendaftaran 25 Februari 2027.</p>
              <a href="https://linktr.ee/dscup2027">Info & Pendaftaran</a>
            </body></html>
          `
        };
      }
      if (url.includes('linktr.ee/dscup2027')) {
        return {
          ok: true,
          url,
          headers: { get: () => 'text/html' },
          text: async () => `
            <html><body>
              <a href="https://forms.gle/FormDaftarDSC2027">Formulir Pendaftaran</a>
              <a href="https://drive.google.com/file/d/GuidebookDSC2027/view">Guidebook Resmi PDF</a>
            </body></html>
          `
        };
      }
      return { ok: false };
    };

    const hub = new OpportunitiesHub({ config: { timezone: 'Asia/Jakarta' }, store, fetchImpl: fakeFetch });
    const meta = await hub.enrichOpportunityFromPage('https://event-kampus.example/dsc-2027');
    assert.equal(meta.registrationLink, 'https://forms.gle/FormDaftarDSC2027');
    assert.equal(meta.guidebookLink, 'https://drive.google.com/file/d/GuidebookDSC2027/view');
    assert.equal(meta.deadline, '2027-02-25');
    assert.equal(meta.fee, 'Rp 75.000');

    // Empty/invalid buffer aman mengembalikan array kosong tanpa crash
    assert.deepEqual(await scanPosterQrCodes(Buffer.from('not-an-image')), []);
  } finally {
    cleanup();
  }
});
