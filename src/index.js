import 'dotenv/config';
import fs from 'node:fs';
import http from 'node:http';
import makeWASocket, {
  Browsers,
  DisconnectReason,
  fetchLatestBaileysVersion,
  useMultiFileAuthState
} from '@whiskeysockets/baileys';
import pino from 'pino';
import qrcode from 'qrcode-terminal';

import { loadConfig, normalizeJid, extractPhoneNumber } from './core/config.js';
import { LocalStore } from './core/store.js';
import { ApprovalGate } from './core/approvalGate.js';
import { inspectIncomingMessage, downloadMediaSafely, downloadQuotedMediaSafely } from './core/mediaIntake.js';
import { MenuManager } from './core/menuManager.js';
import { GeminiBrain, freeWebSearch } from './core/geminiBrain.js';
import { WatcherEngine } from './core/watcherEngine.js';
import { SuperBotRouter } from './core/router.js';
import { SheetsClient } from './modules/finance/sheetsClient.js';
import { GoogleHub } from './modules/googleHub/googleHub.js';
import { IosBridge } from './modules/iosBridge/iosBridge.js';
import { LaptopBridge } from './modules/laptopBridge/laptopBridge.js';
import { WaComms, isExclusiveBotMentionOrReply } from './modules/waComms/waComms.js';
import { BrowserCloud } from './modules/browserAcademic/browserClient.js';
import { AcademicHub } from './modules/browserAcademic/academicHub.js';
import { OpportunitiesHub } from './modules/opportunities/opportunitiesHub.js';
import { CreativeStudio } from './modules/creativeStudio/creativeStudio.js';
import { saveQrPng } from './qrImage.js';

const config = loadConfig(process.env);
const store = new LocalStore(config.dataDir);
const sheets = new SheetsClient({
  url: config.appsScriptUrl,
  token: config.appsScriptToken
});
const googleHub = new GoogleHub(config);
const brain = new GeminiBrain({
  apiKey: config.geminiApiKey,
  model: config.geminiModel,
  audioModel: config.geminiAudioModel,
  fallbackModel: config.geminiFallbackModel
});
const approvalGate = new ApprovalGate(store, { ttlMs: 60_000 });
const menuManager = new MenuManager();
const browserCloud = new BrowserCloud({ config, store });
const academicHub = new AcademicHub({ config, store });
const opportunitiesHub = new OpportunitiesHub({ config, store });

let waConnectionState = 'starting';
let activeSock = null;

// Cache nama grup agar tidak sering memanggil groupMetadata
const groupNameCache = new Map();

// Menyimpan ID pesan yang dikirim bot agar tidak memicu loop saat chat ke diri sendiri
const sentMessageIds = new Set();

function rememberSentId(id) {
  if (!id) return;
  sentMessageIds.add(id);
  if (sentMessageIds.size > 500) {
    const first = sentMessageIds.values().next().value;
    sentMessageIds.delete(first);
  }
}

function sanitizeWhatsAppLinks(rawText) {
  // WhatsApp tidak merender markdown [Label](https://...) -> ubah otomatis jadi teks + URL mentah yang bisa diklik
  return String(rawText || '').replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, (_m, label, url) => {
    const cleanLabel = String(label || '').trim();
    if (!cleanLabel || cleanLabel === url) return url;
    return `${cleanLabel}: ${url}`;
  });
}

async function sendTextMessage(sock, remoteJid, text, quotedMsg) {
  if (!sock || !remoteJid || !text) return null;
  const cleanText = sanitizeWhatsAppLinks(text);
  const sent = await sock.sendMessage(
    remoteJid,
    { text: cleanText },
    quotedMsg ? { quoted: quotedMsg } : undefined
  );
  const sentId = sent?.key?.id;
  rememberSentId(sentId);
  menuManager.rememberMessage(remoteJid, sentId, cleanText);
  return sent;
}

async function sendDocumentMessage(sock, remoteJid, { buffer, fileName, mimeType, caption = '' }) {
  if (!sock || !remoteJid || !buffer) return null;
  const sent = await sock.sendMessage(remoteJid, {
    document: buffer,
    fileName: fileName || 'file',
    mimetype: mimeType || 'application/octet-stream',
    ...(caption ? { caption } : {})
  });
  rememberSentId(sent?.key?.id);
  return sent;
}

async function sendImageMessage(sock, remoteJid, { buffer, caption = '' }) {
  if (!sock || !remoteJid || !buffer) return null;
  const sent = await sock.sendMessage(remoteJid, {
    image: buffer,
    ...(caption ? { caption } : {})
  });
  rememberSentId(sent?.key?.id);
  return sent;
}

async function sendVideoMessage(sock, remoteJid, { buffer, caption = '', fileName = 'video.mp4' }) {
  if (!sock || !remoteJid || !buffer) return null;
  const sent = await sock.sendMessage(remoteJid, {
    video: buffer,
    mimetype: 'video/mp4',
    fileName,
    ...(caption ? { caption } : {})
  });
  rememberSentId(sent?.key?.id);
  return sent;
}

async function sendAudioMessage(sock, remoteJid, { buffer, mimeType = 'audio/mpeg' }) {
  if (!sock || !remoteJid || !buffer) return null;
  const sent = await sock.sendMessage(remoteJid, {
    audio: buffer,
    mimetype: mimeType,
    ptt: false
  });
  rememberSentId(sent?.key?.id);
  return sent;
}

async function verifyWhatsAppPhone(sock, rawPhone) {
  const num = String(rawPhone || '').replace(/\D/g, '');
  if (!sock || !num) return { checked: false };
  const results = (await sock.onWhatsApp(num)) || [];
  const info = results[0];
  if (!info?.exists) {
    return { checked: true, exists: false, phone: num };
  }
  return {
    checked: true,
    exists: true,
    phone: num,
    jid: info.jid ? normalizeJid(info.jid) : `${num}@s.whatsapp.net`,
    lid: info.lid ? normalizeJid(info.lid) : ''
  };
}

async function sendOutboundVerified(sock, targetJid, sendFn) {
  const normTarget = normalizeJid(targetJid);
  if (!normTarget) throw new Error('Tujuan WhatsApp tidak valid.');

  if (normTarget.endsWith('@s.whatsapp.net')) {
    const phone = normTarget.split('@')[0];
    let waInfo = null;
    try {
      waInfo = await verifyWhatsAppPhone(sock, phone);
    } catch (err) {
      console.warn(`[WA:OUTBOUND] onWhatsApp gagal untuk ${phone}:`, err?.message || err);
    }

    if (waInfo?.checked && !waInfo.exists) {
      throw new Error(`Nomor ${phone} tidak terdaftar di WhatsApp. Cek ulang angkanya ya bosku!`);
    }

    const primaryJid = waInfo?.jid || normTarget;
    try {
      return await sendFn(primaryJid);
    } catch (err) {
      const msg = String(err?.message || '');
      const statusCode = err?.output?.statusCode;
      const isBadReq = /bad-request/i.test(msg) || statusCode === 400;
      if (isBadReq && waInfo?.lid) {
        console.warn(`[WA:OUTBOUND] Fallback dari PN (${primaryJid}) ke LID (${waInfo.lid}) karena bad-request`);
        return await sendFn(waInfo.lid);
      }
      console.error(`[WA:OUTBOUND] Gagal kirim ke ${primaryJid}: ${msg} (status=${statusCode ?? '-'})`);
      throw err;
    }
  }

  try {
    return await sendFn(normTarget);
  } catch (err) {
    const statusCode = err?.output?.statusCode;
    console.error(`[WA:OUTBOUND] Gagal kirim ke ${normTarget}: ${err?.message || err} (status=${statusCode ?? '-'})`);
    throw err;
  }
}

const waComms = new WaComms({
  config,
  store,
  fetchGroupsFn: async () => {
    if (!activeSock || waConnectionState !== 'connected') return null;
    const participating = await activeSock.groupFetchAllParticipating();
    for (const [jid, meta] of Object.entries(participating || {})) {
      if (meta?.subject) {
        groupNameCache.set(normalizeJid(jid), meta.subject);
      }
    }
    return participating;
  },
  verifyPhoneFn: async (phone) => {
    if (!activeSock || waConnectionState !== 'connected') return { checked: false };
    return await verifyWhatsAppPhone(activeSock, phone);
  },
  sendRawMessage: async (targetJid, text) => {
    if (!activeSock || waConnectionState !== 'connected') {
      throw new Error('WhatsApp sedang tidak terhubung.');
    }
    await sendOutboundVerified(activeSock, targetJid, (jid) => sendTextMessage(activeSock, jid, text));
  },
  sendRawDocument: async (targetJid, doc) => {
    if (!activeSock || waConnectionState !== 'connected') {
      throw new Error('WhatsApp sedang tidak terhubung.');
    }
    await sendOutboundVerified(activeSock, targetJid, (jid) => sendDocumentMessage(activeSock, jid, doc));
  }
});

const watcher = new WatcherEngine({
  config,
  store,
  sheets,
  googleHub,
  waComms,
  academicHub,
  opportunitiesHub,
  browserCloud,
  sendToPrimary: async (chatJid, text) => {
    if (activeSock && waConnectionState === 'connected') {
      await sendTextMessage(activeSock, chatJid, text);
    }
  }
});

// Daftarkan Watcher 24/7 Tahap 4 (Ilmu 2 Deadline, Radar Auto-Harvest Senyap ke Sheet, Expiry Tracker, Web Change Watcher)
// Catatan: Pengingat deadline lomba/beasiswa/magang/pelatihan di chat WA DINONAKTIFKAN sesuai permintaan bosku agar chat tidak penuh;
// sistem tetap memanen peluang 24/7 secara senyap langsung ke Google Sheet!
watcher.registerWatcher('academic_deadlines', {
  intervalMinutes: 60,
  urgent: false,
  run: async ({ now }) => await academicHub.checkDeadlineAlerts(now)
});

// Radar Auto-Harvest 24/7: terus mencari bergilir tiap 2 jam & langsung update Google Sheet secara senyap (tanpa spam WA)
watcher.registerWatcher('opportunities_auto_harvest', {
  intervalMinutes: 120,
  urgent: false,
  run: async () => {
    if (!opportunitiesHub.isAutoHarvestEnabled()) return null;
    try {
      const res = await opportunitiesHub.autoHarvestToSheet({
        searchFn: (q) => freeWebSearch(q, { maxItems: 6 }),
        googleHub,
        brain,
        browserCloud,
        maxTopicsPerRun: 4,
        includeInstagram: true
      });
      console.log(
        `[RADAR-AUTO] Dipindai: ${res.scannedTopics.join(', ')} | +${res.addedCount} baru | Total Sheet: ${res.totalCount}`
      );
    } catch (err) {
      console.warn('[RADAR-AUTO] Error:', err.message);
    }
    return null; // Senyap: cukup update Google Sheet tanpa spam WA
  }
});

watcher.registerWatcher('expiry_tracker', {
  intervalMinutes: 240,
  urgent: false,
  run: async ({ now }) => opportunitiesHub.checkExpiryAlerts(now)
});

watcher.registerWatcher('web_change_watcher', {
  intervalMinutes: 60,
  urgent: false,
  run: async () => {
    const changes = await browserCloud.checkAllWatches();
    if (changes.length === 0) return null;
    const lines = ['👁️ *WEB CHANGE WATCHER — ADA PERUBAHAN BARU!*', ''];
    changes.forEach((c, i) => {
      lines.push(`${i + 1}. *${c.label}* (\`${c.id}\`)`);
      lines.push(`   🔗 ${c.url}`);
      if (c.snippet) lines.push(`   _${c.snippet.slice(0, 140)}..._`);
    });
    lines.push('', 'Ketik `/buka <url>` untuk merangkum perubahan atau `/ss <url>` untuk screenshot.');
    return lines.join('\n');
  }
});

let router;

const iosBridge = new IosBridge({
  config,
  store,
  sendTriggerEmail: googleHub.isConfigured()
    ? (mail) => googleHub.sendEmail(mail)
    : null,
  onReportToWa: async (text) => {
    const primary = store.getWatcherState().primaryChatJid;
    if (primary && activeSock && waConnectionState === 'connected') {
      await sendTextMessage(activeSock, primary, text);
    }
  },
  onWebhookCommand: async ({ text, source }) => {
    const primary = store.getWatcherState().primaryChatJid || [...config.allowedChats][0] || 'ios-webhook';
    const reply = await router.route({
      chatJid: primary,
      inspected: { kind: 'text', text, hasMedia: false, quoted: null },
      downloadMedia: async () => ({ ok: false, reason: 'Webhook iOS tidak membawa media WA.' })
    });
    if (reply && primary !== 'ios-webhook' && activeSock && waConnectionState === 'connected') {
      await sendTextMessage(activeSock, primary, `📱 _[Dari iPhone: ${source}]_\n${reply}`);
    }
    return reply || '✅ Perintah iPhone diproses.';
  }
});

const laptopBridge = new LaptopBridge({
  config,
  store,
  onReportToWa: async (text) => {
    const primary = store.getWatcherState().primaryChatJid;
    if (primary && activeSock && waConnectionState === 'connected') {
      await sendTextMessage(activeSock, primary, text);
    }
  }
});

const creativeStudio = new CreativeStudio({
  config,
  store,
  browserCloud,
  brain,
  iosBridge
});

router = new SuperBotRouter({
  config,
  store,
  sheets,
  brain,
  approvalGate,
  menuManager,
  watcher,
  iosBridge,
  laptopBridge,
  googleHub,
  waComms,
  browserCloud,
  academicHub,
  opportunitiesHub,
  creativeStudio,
  sendTextToChat: async (chatJid, text) => {
    if (activeSock && waConnectionState === 'connected') {
      await sendTextMessage(activeSock, chatJid, text);
    }
  },
  sendDocumentToChat: async (chatJid, doc) => {
    if (activeSock && waConnectionState === 'connected') {
      await sendDocumentMessage(activeSock, chatJid, doc);
    }
  },
  sendImageToChat: async (chatJid, img) => {
    if (activeSock && waConnectionState === 'connected') {
      await sendImageMessage(activeSock, chatJid, img);
    }
  },
  sendVideoToChat: async (chatJid, vid) => {
    if (activeSock && waConnectionState === 'connected') {
      await sendVideoMessage(activeSock, chatJid, vid);
    }
  },
  sendAudioToChat: async (chatJid, aud) => {
    if (activeSock && waConnectionState === 'connected') {
      await sendAudioMessage(activeSock, chatJid, aud);
    }
  },
  getConnectionState: () => waConnectionState
});

function isAllowedMessage(msg, sock) {
  const remoteJid = normalizeJid(msg.key?.remoteJid);
  if (!remoteJid || remoteJid === 'status@broadcast') {
    return false;
  }

  const fromMe = Boolean(msg.key?.fromMe);
  const myPhoneJid = normalizeJid(sock.user?.id || sock.authState?.creds?.me?.id);
  const myLidJid = normalizeJid(sock.user?.lid || sock.authState?.creds?.me?.lid);

  if (config.allowedChats.has(remoteJid)) {
    return true;
  }

  if (remoteJid.endsWith('@g.us')) {
    if (config.allowedGroups.has(remoteJid)) {
      return true;
    }
    return fromMe && config.allowFromMeAnywhere;
  }

  const isSelfChat =
    remoteJid === myPhoneJid ||
    (myLidJid && remoteJid === myLidJid);
  if (config.allowSelfChat && fromMe && isSelfChat) {
    return true;
  }

  if (config.allowFromMeAnywhere && fromMe) {
    return true;
  }

  const candidateJids = [
    msg.key?.remoteJid,
    msg.key?.remoteJidAlt,
    msg.key?.senderPn,
    msg.key?.participant,
    msg.key?.participantAlt
  ].filter(Boolean);

  for (const jid of candidateJids) {
    const norm = normalizeJid(jid);
    if (config.allowedChats.has(norm)) {
      return true;
    }
    const num = extractPhoneNumber(norm);
    if (num && config.allowedNumbers.has(num)) {
      return true;
    }
  }

  return false;
}

async function resolveGroupName(sock, groupJid) {
  const norm = normalizeJid(groupJid);
  if (groupNameCache.has(norm)) return groupNameCache.get(norm);
  try {
    const meta = await sock.groupMetadata(groupJid);
    const subject = meta?.subject || norm;
    groupNameCache.set(norm, subject);
    return subject;
  } catch {
    return norm;
  }
}

function isBotMentionedOrReplied(msg, inspected, sock) {
  if (!sock) return false;
  return isExclusiveBotMentionOrReply({
    fromMe: Boolean(msg?.key?.fromMe),
    inspected,
    botPhoneJid: sock.user?.id || sock.authState?.creds?.me?.id || '',
    botLidJid: sock.user?.lid || sock.authState?.creds?.me?.lid || '',
    sentMessageIds
  });
}

async function handleIncomingMessage(msg, sock) {
  if (!msg.message) return;

  const msgId = msg.key?.id;
  if (msgId && sentMessageIds.has(msgId)) {
    return;
  }

  const remoteJid = msg.key?.remoteJid;
  if (!remoteJid || remoteJid === 'status@broadcast') return;

  const inspected = inspectIncomingMessage(msg);

  // Rekam pesan grup ke ring-buffer (untuk fitur /ringkasgrup) tanpa membalas sembarangan
  let resolvedGroupName = '';
  if (remoteJid.endsWith('@g.us') && inspected.text) {
    resolvedGroupName = await resolveGroupName(sock, remoteJid);
    const senderName = msg.pushName || extractPhoneNumber(msg.key?.participant || '') || 'Anggota';
    waComms.recordGroupMessage({
      groupJid: remoteJid,
      groupName: resolvedGroupName,
      senderName,
      text: inspected.text
    });
  }

  const allowed = isAllowedMessage(msg, sock);
  if (!allowed) {
    // Mode Bot Grup Publik Aman: balas di grup HANYA jika di-tag (@mention) atau pesan bot di-reply
    if (remoteJid.endsWith('@g.us') && isBotMentionedOrReplied(msg, inspected, sock)) {
      if (inspected.kind !== 'empty' && inspected.kind !== 'unknown') {
        const groupName = resolvedGroupName || (await resolveGroupName(sock, remoteJid));
        const senderName = msg.pushName || extractPhoneNumber(msg.key?.participant || '') || 'Anggota';
        console.log(`[WA:GROUP:@tag] dari ${senderName} di "${groupName}": ${(inspected.text || inspected.kind).slice(0, 100)}`);
        try {
          sock.sendPresenceUpdate('composing', remoteJid).catch(() => {});
          const reply = await router.handleGroupMention({
            groupJid: remoteJid,
            groupName,
            senderName,
            inspected,
            downloadMedia: () =>
              downloadMediaSafely(msg, inspected, sock, {
                maxMediaMb: config.maxMediaMb,
                tmpDir: store.tmpDir
              }),
            downloadQuotedMedia: () =>
              downloadQuotedMediaSafely(msg, inspected, sock, {
                maxMediaMb: config.maxMediaMb,
                tmpDir: store.tmpDir
              })
          });
          if (reply) {
            await sendTextMessage(sock, remoteJid, reply, msg);
            console.log(`[WA:GROUP:reply] terkirim (${reply.length} karakter) ke "${groupName}"`);
          }
        } catch (err) {
          console.error('[ERROR:GROUP]', err?.message || err);
        } finally {
          sock.sendPresenceUpdate('paused', remoteJid).catch(() => {});
        }
      }
      return;
    }

    // Jika bukan whitelist dan berupa DM masuk (bukan fromMe), cek Auto-Reply terkendali
    if (!msg.key?.fromMe && !remoteJid.endsWith('@g.us')) {
      const autoReply = waComms.getAutoReplyForSender(remoteJid);
      if (autoReply) {
        await sendTextMessage(sock, remoteJid, autoReply, msg).catch(() => {});
      }
    }
    return;
  }

  if (inspected.kind === 'empty' || inspected.kind === 'unknown') {
    return;
  }

  if (inspected.text) {
    menuManager.rememberMessage(remoteJid, msgId, inspected.text);
  }

  console.log(
    `[WA:${inspected.kind}] dari ${remoteJid}: ${(inspected.text || inspected.fileName || inspected.kind).replace(/\n/g, ' | ').slice(0, 120)}`
  );

  try {
    if (inspected.hasMedia) {
      sock.sendPresenceUpdate('composing', remoteJid).catch(() => {});
    }

    const reply = await router.route({
      chatJid: remoteJid,
      inspected,
      downloadMedia: () =>
        downloadMediaSafely(msg, inspected, sock, {
          maxMediaMb: config.maxMediaMb,
          tmpDir: store.tmpDir
        }),
      downloadQuotedMedia: () =>
        downloadQuotedMediaSafely(msg, inspected, sock, {
          maxMediaMb: config.maxMediaMb,
          tmpDir: store.tmpDir
        })
    });

    if (reply) {
      await sendTextMessage(sock, remoteJid, reply, msg);
      console.log(`[WA:reply] terkirim (${reply.length} karakter) ke ${remoteJid}`);
    }
  } catch (err) {
    console.error('[ERROR]', err?.message || err);
    await sendTextMessage(
      sock,
      remoteJid,
      `⚠️ Gagal memproses permintaan:\n${err?.message || String(err)}`,
      msg
    );
  } finally {
    if (inspected.hasMedia) {
      sock.sendPresenceUpdate('paused', remoteJid).catch(() => {});
    }
  }
}

async function startBot() {
  console.log('=======================================================');
  console.log('  SUPER-BOT WHATSAPP MULTITASKING 24/7 (FASE 4 AKTIF)  ');
  console.log('=======================================================');

  try {
    sheets.validateConfig();
  } catch (err) {
    console.warn(`⚠️  Peringatan Google Sheets: ${err.message}`);
  }

  console.log(`🧠 Otak AI Gemini : ${brain.isConfigured() ? `${brain.model} (audio: ${brain.audioModel})` : 'nonaktif'}`);
  console.log(`📁 Google Hub     : ${googleHub.isConfigured() ? 'AKTIF (Gmail/Drive/Docs/Calendar)' : 'belum setup OAuth'}`);
  console.log(`📱 iOS 27 Bridge  : ${iosBridge.isConfigured() ? `AKTIF (auto-push: ${iosBridge.hasAutoPush() ? 'ON' : 'menunggu iCloud+Gmail'})` : 'belum isi IOS_BRIDGE_TOKEN'}`);
  console.log(`🌐 Browser Cloud  : ${browserCloud.isChromiumAvailable() ? `Chromium (${browserCloud.chromiumPath})` : 'Mode HTTP ringan'}`);
  console.log(`🎓 Akademik LMS   : ${academicHub.getPortalConfig().icalUrl ? 'Ilmu 2 iCal AKTIF' : 'Menunggu /ilmu2 setical'}`);
  await creativeStudio.init().catch(() => {});
  const cs = creativeStudio.getStatusSummary();
  console.log(`🎨 Creative Studio: PPTX/DOCX/CSV · Desain PNG=${cs.design.builtInRenderer ? 'ON' : 'OFF'} · FFmpeg=${cs.video.ffmpegAvailable ? 'ON' : 'OFF'} · LibreOffice=${cs.converter?.libreOfficeAvailable ? 'ON' : 'OFF'}`);
  if (academicHub.getPortalConfig().icalUrl) {
    academicHub.syncIcal()
      .then((s) => console.log(`[AKADEMIK] Auto-sync Ilmu 2 saat startup OK (${s.totalEvents} event, ${s.upcomingCount} terdekat)`))
      .catch((err) => console.warn('[AKADEMIK] Auto-sync Ilmu 2 startup gagal:', err.message));
  }

  fs.mkdirSync(config.authDir, { recursive: true });
  const { state, saveCreds } = await useMultiFileAuthState(config.authDir);
  const { version } = await fetchLatestBaileysVersion();

  const sock = makeWASocket({
    version,
    auth: state,
    logger: pino({ level: 'silent' }),
    printQRInTerminal: false,
    browser: Browsers.ubuntu('Chrome'),
    syncFullHistory: false
  });
  activeSock = sock;

  sock.ev.on('creds.update', saveCreds);

  const pairingPhone = config.pairingPhoneNumber;
  let pairingCodeRequested = false;

  sock.ev.on('connection.update', async (update) => {
    const { connection, lastDisconnect, qr } = update;

    if (qr && pairingPhone && !state.creds.registered && !pairingCodeRequested) {
      pairingCodeRequested = true;
      try {
        const rawCode = await sock.requestPairingCode(pairingPhone);
        const formatted = rawCode?.match(/.{1,4}/g)?.join('-') || rawCode;
        console.log('\n====================================================');
        console.log(`🔑 PAIRING CODE WHATSAPP (${pairingPhone}): ${formatted}`);
        console.log('====================================================');
      } catch (err) {
        console.error('⚠️ Gagal meminta Pairing Code:', err.message);
        pairingCodeRequested = false;
      }
    } else if (qr && !pairingPhone) {
      const qrOutputs = ['./whatsapp-qr.png'];
      if (config.qrPngExtraPath) {
        qrOutputs.push(config.qrPngExtraPath);
      }
      try {
        saveQrPng(qr, qrOutputs);
        console.log(`\n🖼️  QR Code juga disimpan ke gambar: ${qrOutputs.join(', ')}`);
      } catch (e) {
        console.warn('⚠️ Gagal menyimpan gambar QR:', e.message);
      }
      console.log('\n📱 Scan QR Code ini dari WhatsApp HP Anda:\n');
      qrcode.generate(qr, { small: true });
    }

    if (connection === 'open') {
      waConnectionState = 'connected';
      for (const num of config.allowedNumbers) {
        try {
          const pnJid = `${num}@s.whatsapp.net`;
          const lid = await sock.signalRepository?.lidMapping?.getLIDForPN?.(pnJid);
          if (lid) {
            config.allowedChats.add(normalizeJid(lid));
            console.log(`🔗 Terdeteksi LID untuk ${num}: ${normalizeJid(lid)}`);
          }
          const [waInfo] = (await sock.onWhatsApp(num)) || [];
          if (waInfo?.lid) {
            config.allowedChats.add(normalizeJid(waInfo.lid));
            console.log(`🔗 Terdeteksi LID (onWhatsApp) untuk ${num}: ${normalizeJid(waInfo.lid)}`);
          }
        } catch {
          // Abaikan jika mapping LID belum tersedia
        }
      }

      // Sinkronkan seluruh grup WhatsApp yang diikuti akun agar langsung dikenali oleh bot
      waComms.refreshParticipatingGroups({ force: true })
        .then((res) => console.log(`👥 Tersinkron ${res.syncedCount} grup WhatsApp aktif (total memori: ${res.totalGroups} grup).`))
        .catch((err) => console.warn('⚠️ Gagal sinkron daftar grup WhatsApp saat startup:', err?.message || err));

      watcher.start();

      console.log('\n✅ WhatsApp terhubung! Super-Bot Fase 4 siap 24/7.');
      console.log('   • Menu Utama    : menu | /status | /ios');
      console.log('   • Browser Cloud : /buka <url> | /ss <url> | /pdfweb <url> | /pantau');
      console.log('   • Akademik LMS  : /ilmu2 | /siakad | /tugas | /kuis <topik>');
      console.log('   • Peluang/Expiry: /radar | /peluang | /peluang sheet | /expiry');
      console.log('   • iOS & Google  : /alarm | /email | /drive | /jadwal | /ringkasgrup\n');
    }

    if (connection === 'close') {
      waConnectionState = 'disconnected';
      const statusCode = lastDisconnect?.error?.output?.statusCode;
      const shouldReconnect = statusCode !== DisconnectReason.loggedOut;

      if (shouldReconnect) {
        console.log(`🔄 Koneksi terputus (kode ${statusCode ?? 'unknown'}). Menyambung ulang dalam 3 detik...`);
        setTimeout(() => startBot(), 3000);
      } else {
        console.log('❌ Sesi WhatsApp keluar (logged out). Hapus folder "auth_info" lalu jalankan ulang npm start.');
      }
    }
  });

  sock.ev.on('messaging-history.set', ({ contacts }) => {
    try {
      if (Array.isArray(contacts) && contacts.length > 0) {
        const added = waComms.syncWhatsAppContacts(contacts);
        if (added > 0) {
          console.log(`📒 Tersinkron ${added} kontak dari riwayat WhatsApp.`);
        }
      }
    } catch {
      // Abaikan error non-kritis
    }
  });

  sock.ev.on('contacts.upsert', (contacts) => {
    try {
      waComms.syncWhatsAppContacts(contacts);
    } catch {
      // Abaikan error non-kritis
    }
  });

  sock.ev.on('contacts.update', (updates) => {
    try {
      waComms.syncWhatsAppContacts(updates);
    } catch {
      // Abaikan error non-kritis
    }
  });

  sock.ev.on('groups.upsert', (groups) => {
    try {
      for (const g of groups || []) {
        if (g?.id && g?.subject) groupNameCache.set(normalizeJid(g.id), g.subject);
      }
      waComms.syncParticipatingGroups(groups);
    } catch {
      // Abaikan error non-kritis
    }
  });

  sock.ev.on('groups.update', (updates) => {
    try {
      for (const g of updates || []) {
        if (g?.id && g?.subject) groupNameCache.set(normalizeJid(g.id), g.subject);
      }
      waComms.syncParticipatingGroups(updates);
    } catch {
      // Abaikan error non-kritis
    }
  });

  sock.ev.on('messages.upsert', async ({ messages, type }) => {
    if (type !== 'notify') return;

    for (const msg of messages) {
      await handleIncomingMessage(msg, sock);
    }
  });
}

// HTTP Server: Healthcheck (/health) + iOS 27 Zero-Tap Bridge (/api/ios/*)
function startHttpServer() {
  if (!config.port) return;
  const server = http.createServer(async (req, res) => {
    try {
      const handledByIos = await iosBridge.handleHttpRequest(req, res);
      if (handledByIos) return;

      const handledByLaptop = await laptopBridge.handleHttpRequest(req, res);
      if (handledByLaptop) return;

      if (req.url === '/' || req.url === '/health') {
        const acadCfg = academicHub.getPortalConfig();
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            ok: true,
            service: 'wa-superbot',
            phase: 5,
            whatsapp: waConnectionState,
            gemini: brain.isConfigured() ? brain.model : 'disabled',
            googleHub: googleHub.isConfigured(),
            iosBridge: iosBridge.getStatusSummary(),
            laptopBridge: laptopBridge.getStatusSummary(),
            browserCloud: browserCloud.getStatusSummary(),
            academic: {
              ilmu2Url: acadCfg.ilmu2Url,
              siakadUrl: acadCfg.siakadUrl,
              icalConfigured: Boolean(acadCfg.icalUrl),
              lastIcalSyncAt: acadCfg.lastIcalSyncAt,
              cachedIcalCount: acadCfg.cachedIcalCount,
              activeManualTasks: acadCfg.activeManualTasks
            },
            opportunities: opportunitiesHub.getStatusSummary(),
            creativeStudio: creativeStudio.getStatusSummary(),
            waComms: waComms.getStatusSummary(),
            watcher: watcher.getStatusSummary(),
            uptimeSeconds: Math.round(process.uptime())
          })
        );
        return;
      }

      res.writeHead(404);
      res.end('Not Found');
    } catch (err) {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: err?.message || 'Internal error' }));
    }
  });
  server.listen(config.port, '0.0.0.0', () => {
    console.log(`🌐 HTTP server aktif di port ${config.port} (/health & /api/ios/*)`);
  });
}

process.on('unhandledRejection', (reason) => {
  const msg = reason instanceof Error ? reason.message : String(reason);
  console.warn(`[WARN] Unhandled rejection ditangani: ${msg}`);
});

process.on('uncaughtException', (err) => {
  console.warn(`[WARN] Uncaught exception ditangani: ${err?.message || err}`);
});

startHttpServer();
startBot().catch((err) => {
  console.error('Fatal error saat menjalankan bot:', err);
  process.exit(1);
});
