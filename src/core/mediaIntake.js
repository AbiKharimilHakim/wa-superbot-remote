/**
 * Universal Media Intake untuk WhatsApp (Baileys):
 * - Membaca semua tipe pesan: Teks, Voice Note/Audio, Foto/Gambar, Dokumen, Video, Lokasi, Kontak
 * - Mengekstrak konteks Quoted/Reply (untuk fitur Swipe-Reply)
 * - Mengunduh media dengan batas ukuran (MAX_MEDIA_MB) + Auto-Cleanup otomatis
 */

import fs from 'node:fs';
import path from 'node:path';
import { downloadMediaMessage } from '@whiskeysockets/baileys';
import pino from 'pino';

const silentLogger = pino({ level: 'silent' });

export function unwrapMessageContent(message) {
  if (!message) return null;
  if (message.ephemeralMessage?.message) {
    return unwrapMessageContent(message.ephemeralMessage.message);
  }
  if (message.viewOnceMessage?.message) {
    return unwrapMessageContent(message.viewOnceMessage.message);
  }
  if (message.viewOnceMessageV2?.message) {
    return unwrapMessageContent(message.viewOnceMessageV2.message);
  }
  if (message.viewOnceMessageV2Extension?.message) {
    return unwrapMessageContent(message.viewOnceMessageV2Extension.message);
  }
  if (message.documentWithCaptionMessage?.message) {
    return unwrapMessageContent(message.documentWithCaptionMessage.message);
  }
  return message;
}

export function normalizeMimeType(mimeType, fallbackType = 'application/octet-stream') {
  if (!mimeType) return fallbackType;
  // WhatsApp voice note sering mengirim "audio/ogg; codecs=opus" -> bersihkan parameter
  return String(mimeType).split(';')[0].trim().toLowerCase() || fallbackType;
}

function extractContextInfo(content) {
  if (!content) return null;
  return (
    content.extendedTextMessage?.contextInfo ||
    content.imageMessage?.contextInfo ||
    content.videoMessage?.contextInfo ||
    content.audioMessage?.contextInfo ||
    content.documentMessage?.contextInfo ||
    null
  );
}

function extractQuotedMediaMeta(q) {
  if (!q) return null;
  if (q.documentMessage) {
    return {
      kind: 'document',
      fileName: q.documentMessage.fileName || 'dokumen',
      mimeType: normalizeMimeType(q.documentMessage.mimetype, 'application/octet-stream'),
      fileSizeBytes: Number(q.documentMessage.fileLength || 0)
    };
  }
  if (q.imageMessage) {
    return {
      kind: 'image',
      fileName: 'image.jpg',
      mimeType: normalizeMimeType(q.imageMessage.mimetype, 'image/jpeg'),
      fileSizeBytes: Number(q.imageMessage.fileLength || 0)
    };
  }
  if (q.videoMessage) {
    return {
      kind: 'video',
      fileName: 'video.mp4',
      mimeType: normalizeMimeType(q.videoMessage.mimetype, 'video/mp4'),
      fileSizeBytes: Number(q.videoMessage.fileLength || 0),
      seconds: Number(q.videoMessage.seconds || 0)
    };
  }
  if (q.audioMessage) {
    return {
      kind: 'audio',
      fileName: q.audioMessage.ptt ? 'voice-note.ogg' : 'audio.mp3',
      mimeType: normalizeMimeType(q.audioMessage.mimetype, 'audio/ogg'),
      fileSizeBytes: Number(q.audioMessage.fileLength || 0)
    };
  }
  return null;
}

function extractQuotedSummary(contextInfo) {
  if (!contextInfo?.quotedMessage) return null;
  const q = unwrapMessageContent(contextInfo.quotedMessage);
  if (!q) return null;

  const text =
    q.conversation ||
    q.extendedTextMessage?.text ||
    q.imageMessage?.caption ||
    q.videoMessage?.caption ||
    q.documentMessage?.caption ||
    (q.documentMessage?.fileName ? `[Dokumen: ${q.documentMessage.fileName}]` : '') ||
    (q.imageMessage ? '[Foto]' : '') ||
    (q.videoMessage ? '[Video]' : '') ||
    (q.audioMessage ? '[Voice Note / Audio]' : '');

  const media = extractQuotedMediaMeta(q);

  return {
    stanzaId: contextInfo.stanzaId || '',
    participant: contextInfo.participant || '',
    text: String(text || '').trim(),
    hasMedia: Boolean(media),
    media,
    rawMessage: contextInfo.quotedMessage
  };
}

/**
 * Menganalisis metadata pesan Baileys tanpa mengunduh file besar dulu.
 */
export function inspectIncomingMessage(msg) {
  const content = unwrapMessageContent(msg?.message);
  if (!content) {
    return { kind: 'empty', text: '', hasMedia: false, quoted: null };
  }

  const contextInfo = extractContextInfo(content);
  const quoted = extractQuotedSummary(contextInfo);
  const mentionedJids = Array.isArray(contextInfo?.mentionedJid)
    ? contextInfo.mentionedJid.filter(Boolean)
    : [];
  const hasGroupBroadcastMention = Boolean(
    (Array.isArray(contextInfo?.groupMentions) && contextInfo.groupMentions.length > 0) ||
    contextInfo?.nonJidMentions
  );

  if (content.audioMessage) {
    return {
      kind: 'audio',
      text: '',
      hasMedia: true,
      isPtt: Boolean(content.audioMessage.ptt),
      seconds: Number(content.audioMessage.seconds || 0),
      mimeType: normalizeMimeType(content.audioMessage.mimetype, 'audio/ogg'),
      fileName: content.audioMessage.ptt ? 'voice-note.ogg' : 'audio.mp3',
      fileSizeBytes: Number(content.audioMessage.fileLength || 0),
      mentionedJids,
      hasGroupBroadcastMention,
      quoted
    };
  }

  if (content.imageMessage) {
    return {
      kind: 'image',
      text: String(content.imageMessage.caption || '').trim(),
      hasMedia: true,
      mimeType: normalizeMimeType(content.imageMessage.mimetype, 'image/jpeg'),
      fileName: 'image.jpg',
      fileSizeBytes: Number(content.imageMessage.fileLength || 0),
      mentionedJids,
      hasGroupBroadcastMention,
      quoted
    };
  }

  if (content.documentMessage) {
    const fileName = content.documentMessage.fileName || 'dokumen';
    return {
      kind: 'document',
      text: String(content.documentMessage.caption || '').trim(),
      hasMedia: true,
      mimeType: normalizeMimeType(content.documentMessage.mimetype, 'application/pdf'),
      fileName,
      fileSizeBytes: Number(content.documentMessage.fileLength || 0),
      mentionedJids,
      hasGroupBroadcastMention,
      quoted
    };
  }

  if (content.videoMessage) {
    return {
      kind: 'video',
      text: String(content.videoMessage.caption || '').trim(),
      hasMedia: true,
      seconds: Number(content.videoMessage.seconds || 0),
      mimeType: normalizeMimeType(content.videoMessage.mimetype, 'video/mp4'),
      fileName: 'video.mp4',
      fileSizeBytes: Number(content.videoMessage.fileLength || 0),
      mentionedJids,
      hasGroupBroadcastMention,
      quoted
    };
  }

  if (content.locationMessage || content.liveLocationMessage) {
    const loc = content.locationMessage || content.liveLocationMessage;
    return {
      kind: 'location',
      text: String(loc.comment || loc.caption || '').trim(),
      hasMedia: false,
      location: {
        latitude: loc.degreesLatitude,
        longitude: loc.degreesLongitude,
        name: loc.name || '',
        address: loc.address || ''
      },
      quoted
    };
  }

  if (content.contactMessage || content.contactsArrayMessage) {
    const single = content.contactMessage;
    const contacts = single
      ? [{ displayName: single.displayName || 'Kontak', vcard: single.vcard || '' }]
      : (content.contactsArrayMessage.contacts || []).map((c) => ({
          displayName: c.displayName || 'Kontak',
          vcard: c.vcard || ''
        }));
    return {
      kind: 'contact',
      text: '',
      hasMedia: false,
      contacts,
      quoted
    };
  }

  const text = String(content.conversation || content.extendedTextMessage?.text || '').trim();
  return {
    kind: text ? 'text' : 'unknown',
    text,
    hasMedia: false,
    mentionedJids,
    hasGroupBroadcastMention,
    quoted
  };
}

/**
 * Mengunduh media dari Baileys dengan pengecekan ukuran maksimal & auto-cleanup helper.
 */
export async function downloadMediaSafely(msg, inspected, sock, { maxMediaMb = 25, tmpDir = './data/tmp' } = {}) {
  const maxBytes = maxMediaMb * 1024 * 1024;
  if (inspected.fileSizeBytes && inspected.fileSizeBytes > maxBytes) {
    const sizeMb = (inspected.fileSizeBytes / (1024 * 1024)).toFixed(1);
    return {
      ok: false,
      reason: `Ukuran file (${sizeMb} MB) melebihi batas proses langsung (${maxMediaMb} MB). Untuk file besar, simpan di Google Drive lalu sebutkan nama filenya ya bosku!`
    };
  }

  const downloadPromise = downloadMediaMessage(
    msg,
    'buffer',
    { options: { timeout: 20_000 } },
    {
      logger: silentLogger,
      reuploadRequest: sock?.updateMediaMessage
    }
  );

  let timer;
  const timeoutPromise = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error('Waktu unduh media dari WhatsApp habis (timeout 25 detik).')), 25_000);
    if (typeof timer.unref === 'function') timer.unref();
  });

  let buffer;
  try {
    buffer = await Promise.race([downloadPromise, timeoutPromise]);
  } finally {
    clearTimeout(timer);
  }

  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    return { ok: false, reason: 'Gagal mengunduh media dari WhatsApp.' };
  }
  console.log(`[MEDIA] Unduh berhasil: ${(buffer.length / 1024).toFixed(1)} KB (${inspected.mimeType})`);

  if (buffer.length > maxBytes) {
    const sizeMb = (buffer.length / (1024 * 1024)).toFixed(1);
    return {
      ok: false,
      reason: `Ukuran file (${sizeMb} MB) melebihi batas proses langsung (${maxMediaMb} MB).`
    };
  }

  fs.mkdirSync(tmpDir, { recursive: true });
  const safeName = String(inspected.fileName || 'media.bin').replace(/[^a-zA-Z0-9._-]/g, '_');
  const tempPath = path.join(tmpDir, `${Date.now()}-${Math.random().toString(36).slice(2, 8)}-${safeName}`);
  fs.writeFileSync(tempPath, buffer);

  let cleaned = false;
  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    try {
      if (fs.existsSync(tempPath)) fs.unlinkSync(tempPath);
    } catch {
      // Abaikan error cleanup
    }
  };

  return {
    ok: true,
    buffer,
    base64: buffer.toString('base64'),
    sizeBytes: buffer.length,
    mimeType: inspected.mimeType,
    fileName: inspected.fileName,
    kind: inspected.kind,
    tempPath,
    cleanup
  };
}

/**
 * Mengunduh media dari pesan yang di-reply (quotedMessage), mis. saat user me-reply file Word/PDF/Foto
 * lalu mengetik "@SUPERBOTTTTTT ubah ke pdf".
 */
export async function downloadQuotedMediaSafely(msg, inspected, sock, opts = {}) {
  const quoted = inspected?.quoted;
  if (!quoted?.hasMedia || !quoted?.rawMessage || !quoted?.media) {
    return { ok: false, reason: 'Pesan yang dibalas tidak berisi media/file.' };
  }
  const syntheticMsg = {
    key: {
      remoteJid: msg?.key?.remoteJid,
      id: quoted.stanzaId || msg?.key?.id,
      participant: quoted.participant
    },
    message: quoted.rawMessage
  };
  return await downloadMediaSafely(syntheticMsg, quoted.media, sock, opts);
}

/**
 * Menyapu file sementara yang sudah kedaluwarsa (> maxAgeMs) agar disk server 24/7 tidak pernah penuh.
 */
export function sweepTempDir(tmpDir, maxAgeMs = 30 * 60_000) {
  try {
    if (!fs.existsSync(tmpDir)) return 0;
    const now = Date.now();
    let removed = 0;
    for (const name of fs.readdirSync(tmpDir)) {
      const fullPath = path.join(tmpDir, name);
      try {
        const stat = fs.statSync(fullPath);
        if (stat.isFile() && now - stat.mtimeMs > maxAgeMs) {
          fs.unlinkSync(fullPath);
          removed++;
        }
      } catch {
        // Lewati
      }
    }
    return removed;
  } catch {
    return 0;
  }
}
