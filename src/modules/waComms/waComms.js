/**
 * Modul WhatsApp Outbound Comms & Ringkas Grup:
 * - Ring-buffer 100 pesan terakhir per grup (untuk fitur Ringkas Grup WA)
 * - Rate-limit anti-banned (min delay 5s, maks 20 pesan/jam, hanya 1 tujuan per perintah)
 * - Pesan terjadwal (disimpan di DATA_DIR/scheduled-wa.json)
 * - Auto-Reply terkendali untuk chat pribadi non-whitelist (maks 1x per 3 jam per pengirim)
 */

import path from 'node:path';
import { normalizeJid, extractPhoneNumber } from '../../core/config.js';

const GROUP_TAG_ALL_RE = /(?:^|\s)@(?:all|everyone|semua|here|channel|group|grup)\b/i;

/**
 * Cek apakah sebuah pesan di grup benar-benar men-tag bot SECARA EKSKLUSIF (hanya bot sendiri)
 * atau me-reply pesan bot — dan BUKAN bagian dari tag-all (`@all`, `@everyone`, atau men-tag anggota lain bersamaan).
 */
export function isExclusiveBotMentionOrReply({
  fromMe = false,
  inspected = {},
  botPhoneJid = '',
  botLidJid = '',
  sentMessageIds = null
} = {}) {
  if (fromMe) return false;

  const normPhone = normalizeJid(botPhoneJid);
  const normLid = normalizeJid(botLidJid);
  const myIds = new Set(
    [
      normPhone,
      normLid,
      extractPhoneNumber(normPhone),
      extractPhoneNumber(normLid)
    ].filter(Boolean)
  );
  if (myIds.size === 0) return false;

  const matchesMe = (jid) => {
    if (!jid) return false;
    const norm = normalizeJid(jid);
    const num = extractPhoneNumber(norm);
    return myIds.has(norm) || (num && myIds.has(num));
  };

  // Tolak tag-all bawaan WhatsApp (@everyone / groupMentions) atau teks @all / @semua
  if (inspected.hasGroupBroadcastMention) return false;
  if (GROUP_TAG_ALL_RE.test(String(inspected.text || ''))) return false;

  const mentioned = Array.isArray(inspected.mentionedJids) ? inspected.mentionedJids.filter(Boolean) : [];
  if (mentioned.length > 0) {
    // Jika ada orang lain yang ikut di-tag bersamaan (mis. tag-all manual "@Zena @Naila @SUPERBOT"), JANGAN balas!
    const allMentionsAreBot = mentioned.every((mJid) => matchesMe(mJid));
    if (!allMentionsAreBot) return false;
    return true;
  }

  // Tidak ada mention lain -> cek apakah pesan me-reply (swipe-reply) pesan milik bot
  if (inspected.quoted) {
    if (inspected.quoted.stanzaId && sentMessageIds?.has?.(inspected.quoted.stanzaId)) {
      return true;
    }
    if (matchesMe(inspected.quoted.participant)) {
      return true;
    }
  }

  return false;
}

export function formatIndonesianPhoneToJid(raw) {
  const digits = String(raw || '').replace(/\D/g, '');
  if (!digits || digits.length < 9) return '';
  if (digits.startsWith('0')) return `62${digits.slice(1)}@s.whatsapp.net`;
  if (digits.startsWith('62')) return `${digits}@s.whatsapp.net`;
  return `${digits}@s.whatsapp.net`;
}

function decodeQuotedPrintable(input) {
  const raw = String(input || '').replace(/=\r?\n/g, '');
  const bytes = [];
  for (let i = 0; i < raw.length; i += 1) {
    if (raw[i] === '=' && /^[0-9a-fA-F]{2}$/.test(raw.slice(i + 1, i + 3))) {
      bytes.push(parseInt(raw.slice(i + 1, i + 3), 16));
      i += 2;
    } else {
      bytes.push(raw.charCodeAt(i));
    }
  }
  return Buffer.from(bytes).toString('utf8').trim();
}

/**
 * Parse satu atau banyak kontak dari teks vCard (.vcf / WhatsApp Contact Card).
 */
export function parseVcardText(vcardText) {
  const text = String(vcardText || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  if (!text.trim()) return [];

  // Unfold baris lanjutan sesuai RFC 6350 (baris diawali spasi atau tab)
  const unfolded = text.replace(/\n[ \t]/g, '');
  const blocks = unfolded.split(/BEGIN:VCARD/i).slice(1);
  const results = [];

  for (const rawBlock of blocks) {
    const block = rawBlock.split(/END:VCARD/i)[0] || '';
    const lines = block.split('\n').map((l) => l.trim()).filter(Boolean);

    let fullName = '';
    let structuredName = '';
    const aliases = [];
    const phones = [];

    for (const line of lines) {
      const colonIdx = line.indexOf(':');
      if (colonIdx === -1) continue;
      const left = line.slice(0, colonIdx);
      const rawVal = line.slice(colonIdx + 1).trim();
      const leftUpper = left.toUpperCase();
      // Hilangkan prefix "item1." khas Apple/iOS vCard
      const propParts = leftUpper.replace(/^ITEM\d+\./, '').split(';');
      const propName = propParts[0];
      const isQP = leftUpper.includes('QUOTED-PRINTABLE');
      const val = isQP ? decodeQuotedPrintable(rawVal) : rawVal;

      if (propName === 'FN' && val) {
        fullName = val.replace(/\\,/g, ',').replace(/\\;/g, ';').trim();
      } else if (propName === 'N' && val) {
        const parts = val.split(';').map((s) => s.trim()).filter(Boolean);
        // Format N: Last;First;Middle;Prefix;Suffix
        if (parts.length >= 2) {
          structuredName = [parts[1], parts[2], parts[0]].filter(Boolean).join(' ').trim();
        } else if (parts[0]) {
          structuredName = parts[0];
        }
      } else if (propName === 'NICKNAME' && val) {
        val.split(',').map((s) => s.trim()).filter(Boolean).forEach((a) => aliases.push(a));
      } else if (propName === 'TEL') {
        const waidMatch = left.match(/waid=(\d{9,16})/i);
        if (waidMatch) phones.push(waidMatch[1]);
        if (val) phones.push(val);
      }
    }

    const name = fullName || structuredName;
    if (!name || phones.length === 0) continue;

    // Ambil nomor unik pertama yang valid
    const seenPhones = new Set();
    for (const rawPhone of phones) {
      const jid = formatIndonesianPhoneToJid(rawPhone);
      if (!jid || seenPhones.has(jid)) continue;
      seenPhones.add(jid);
      results.push({
        name,
        phone: jid.split('@')[0],
        aliases
      });
    }
  }

  return results;
}

function parseCsvLine(line) {
  const out = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      out.push(cur);
      cur = '';
    } else {
      cur += ch;
    }
  }
  out.push(cur);
  return out.map((s) => s.trim());
}

/**
 * Parse file CSV ekspor Google Contacts (atau CSV sederhana kolom Nama, Nomor).
 */
export function parseContactsCsvText(csvText) {
  const raw = String(csvText || '').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const lines = raw.split('\n').filter((l) => l.trim());
  if (lines.length < 2) return [];

  const headers = parseCsvLine(lines[0]).map((h) => h.toLowerCase());
  const idx = (patterns) => headers.findIndex((h) => patterns.some((p) => p.test(h)));

  const nameIdx = idx([/^name$/, /^nama/, /^display name$/, /^full name$/]);
  const firstIdx = idx([/^first name$/, /^given name$/]);
  const middleIdx = idx([/^middle name$/, /^additional name$/]);
  const lastIdx = idx([/^last name$/, /^family name$/]);
  const nickIdx = idx([/^nickname$/, /^alias/]);
  const phoneIndices = headers
    .map((h, i) => (/phone.*value|^phone|^nomor|^no\.?\s*(?:hp|wa|telp)|^whatsapp|^mobile|^telp/i.test(h) ? i : -1))
    .filter((i) => i >= 0);

  if (phoneIndices.length === 0) return [];
  if (nameIdx === -1 && firstIdx === -1) return [];

  const results = [];
  for (let r = 1; r < lines.length; r += 1) {
    const cols = parseCsvLine(lines[r]);
    const name =
      (nameIdx >= 0 ? cols[nameIdx] : '') ||
      [
        firstIdx >= 0 ? cols[firstIdx] : '',
        middleIdx >= 0 ? cols[middleIdx] : '',
        lastIdx >= 0 ? cols[lastIdx] : ''
      ]
        .filter(Boolean)
        .join(' ')
        .trim();
    if (!name) continue;

    const aliases = nickIdx >= 0 && cols[nickIdx] ? [cols[nickIdx]] : [];
    for (const pIdx of phoneIndices) {
      const cell = cols[pIdx] || '';
      if (!cell) continue;
      for (const piece of cell.split(':::')) {
        const jid = formatIndonesianPhoneToJid(piece.trim());
        if (!jid) continue;
        results.push({ name, phone: jid.split('@')[0], aliases });
      }
    }
  }
  return results;
}

export class WaComms {
  constructor({ config, store, sendRawMessage, sendRawDocument, fetchGroupsFn = null, verifyPhoneFn = null }) {
    this.config = config;
    this.store = store;
    this.sendRawMessage = sendRawMessage;
    this.sendRawDocument = sendRawDocument;
    this.fetchGroupsFn = fetchGroupsFn;
    this.verifyPhoneFn = verifyPhoneFn;

    this.groupBufferFile = path.join(store.dataDir, 'group-buffer.json');
    this.contactsFile = path.join(store.dataDir, 'contacts.json');
    this.scheduledFile = path.join(store.dataDir, 'scheduled-wa.json');
    this.autoReplyFile = path.join(store.dataDir, 'auto-reply.json');
    this.groupAiFile = path.join(store.dataDir, 'group-ai.json');

    this.outboundTimestamps = []; // anti-ban sliding window (1 jam)
    this.lastOutboundAt = 0;
    this.lastGroupSyncAt = 0;
    this.autoReplyCooldownByJid = new Map();
    this.groupAiCooldownByJid = new Map();
  }

  // ===================== CONTACT BOOK (BUKU KONTAK BOT) =====================

  readContacts() {
    return this.store.readJson(this.contactsFile, {});
  }

  listContacts() {
    const all = this.readContacts();
    return Object.values(all)
      .map((c) => ({
        name: c.name,
        phone: c.phone,
        jid: c.jid,
        aliases: Array.isArray(c.aliases) ? c.aliases : [],
        notes: c.notes || '',
        source: c.source || 'manual'
      }))
      .sort((a, b) => String(a.name || '').localeCompare(String(b.name || '')));
  }

  saveContact({ name, phone, aliases = [], notes = '', source = 'manual' }) {
    const cleanName = String(name || '').trim();
    if (!cleanName) throw new Error('Nama kontak tidak boleh kosong.');
    const jid = formatIndonesianPhoneToJid(phone);
    if (!jid) throw new Error(`Nomor telepon "${phone}" tidak valid. Gunakan format 08xx atau 628xx.`);
    const cleanPhone = jid.split('@')[0];

    const all = this.readContacts();
    const existing = all[cleanPhone];
    const mergedAliases = Array.from(
      new Set([
        ...(Array.isArray(existing?.aliases) ? existing.aliases : []),
        ...(Array.isArray(aliases) ? aliases : String(aliases || '').split(','))
          .map((a) => String(a || '').trim())
          .filter(Boolean)
      ])
    ).filter((a) => a.toLowerCase() !== cleanName.toLowerCase());

    const nowIso = new Date().toISOString();
    const entry = {
      name: cleanName,
      phone: cleanPhone,
      jid,
      aliases: mergedAliases,
      notes: String(notes || existing?.notes || '').trim(),
      source: existing?.source === 'manual' && source !== 'manual' ? 'manual' : source,
      savedAt: existing?.savedAt || nowIso,
      updatedAt: nowIso
    };
    all[cleanPhone] = entry;
    this.store.writeJson(this.contactsFile, all);
    return entry;
  }

  deleteContact(nameOrPhone) {
    const raw = String(nameOrPhone || '').trim();
    if (!raw) return null;
    const all = this.readContacts();

    const phoneJid = formatIndonesianPhoneToJid(raw);
    if (phoneJid) {
      const key = phoneJid.split('@')[0];
      if (all[key]) {
        const removed = all[key];
        delete all[key];
        this.store.writeJson(this.contactsFile, all);
        return removed;
      }
    }

    const match = this.findContact(raw);
    if (match && all[match.phone]) {
      const removed = all[match.phone];
      delete all[match.phone];
      this.store.writeJson(this.contactsFile, all);
      return removed;
    }
    return null;
  }

  findContact(query) {
    const raw = String(query || '').trim().toLowerCase();
    if (!raw) return null;
    const contacts = Object.values(this.readContacts());
    if (contacts.length === 0) return null;

    // Cek kecocokan nomor langsung
    const phoneJid = formatIndonesianPhoneToJid(raw);
    if (phoneJid) {
      const num = phoneJid.split('@')[0];
      const byPhone = contacts.find((c) => c.phone === num || c.jid === phoneJid);
      if (byPhone) return byPhone;
    }

    const cleaned = raw
      .replace(/^(?:ke\s+)?(?:kontak|contact|nomor|no|chat|si|kak|bang|mas|mbak|bu|pak)\s+/i, '')
      .replace(/["'`]/g, '')
      .trim() || raw;

    const getNames = (c) => [c.name, ...(Array.isArray(c.aliases) ? c.aliases : [])]
      .map((s) => String(s || '').trim().toLowerCase())
      .filter(Boolean);

    const exact = contacts.find((c) => getNames(c).some((n) => n === cleaned));
    if (exact) return exact;

    const sub = contacts.find((c) => getNames(c).some((n) => n.includes(cleaned) || cleaned.includes(n)));
    if (sub) return sub;

    const tokens = cleaned.split(/\s+/).filter((t) => t.length >= 2);
    if (tokens.length > 0) {
      const byTokens = contacts.find((c) =>
        getNames(c).some((n) => tokens.every((t) => n.includes(t)))
      );
      if (byTokens) return byTokens;
    }

    return null;
  }

  findContactByJid(jid) {
    const norm = normalizeJid(jid);
    if (!norm) return null;
    const num = norm.split('@')[0];
    return Object.values(this.readContacts()).find((c) => c.jid === norm || c.phone === num) || null;
  }

  syncWhatsAppContacts(contactsInput) {
    if (!Array.isArray(contactsInput) || contactsInput.length === 0) return 0;
    const all = this.readContacts();
    let added = 0;
    const nowIso = new Date().toISOString();

    for (const item of contactsInput) {
      const rawId = String(item?.id || '');
      if (!rawId.endsWith('@s.whatsapp.net')) continue;
      const displayName = String(item?.name || item?.verifiedName || '').trim();
      if (!displayName) continue;
      const phone = rawId.split('@')[0].replace(/\D/g, '');
      if (!phone || phone.length < 9) continue;
      // Jangan timpa kontak yang sudah disimpan manual oleh user
      if (all[phone]?.source === 'manual') continue;

      all[phone] = {
        name: displayName,
        phone,
        jid: `${phone}@s.whatsapp.net`,
        aliases: all[phone]?.aliases || [],
        notes: all[phone]?.notes || '',
        source: 'wa_sync',
        savedAt: all[phone]?.savedAt || nowIso,
        updatedAt: nowIso
      };
      added += 1;
    }

    if (added > 0) {
      this.store.writeJson(this.contactsFile, all);
    }
    return added;
  }

  importBulkContacts(entries = [], { source = 'import' } = {}) {
    const all = this.readContacts();
    const nowIso = new Date().toISOString();
    let importedCount = 0;
    let updatedCount = 0;
    let skippedCount = 0;
    const sampleNames = [];

    for (const raw of entries || []) {
      const cleanName = String(raw?.name || '').trim();
      const jid = formatIndonesianPhoneToJid(raw?.phone || '');
      if (!cleanName || !jid) {
        skippedCount += 1;
        continue;
      }
      const cleanPhone = jid.split('@')[0];
      const existing = all[cleanPhone];
      const mergedAliases = Array.from(
        new Set([
          ...(Array.isArray(existing?.aliases) ? existing.aliases : []),
          ...(Array.isArray(raw?.aliases) ? raw.aliases : []).map((a) => String(a || '').trim()).filter(Boolean)
        ])
      ).filter((a) => a.toLowerCase() !== cleanName.toLowerCase());

      if (existing) {
        updatedCount += 1;
      } else {
        importedCount += 1;
      }
      all[cleanPhone] = {
        name: existing?.source === 'manual' && source !== 'manual' ? existing.name : cleanName,
        phone: cleanPhone,
        jid,
        aliases: mergedAliases,
        notes: String(raw?.notes || existing?.notes || '').trim(),
        source: existing?.source === 'manual' ? 'manual' : source,
        savedAt: existing?.savedAt || nowIso,
        updatedAt: nowIso
      };
      if (sampleNames.length < 8 && !sampleNames.includes(cleanName)) {
        sampleNames.push(cleanName);
      }
    }

    if (importedCount > 0 || updatedCount > 0) {
      this.store.writeJson(this.contactsFile, all);
    }

    return {
      importedCount,
      updatedCount,
      skippedCount,
      totalContacts: Object.keys(all).length,
      sampleNames
    };
  }

  importVcardText(vcardText, { source = 'vcard' } = {}) {
    const parsed = parseVcardText(vcardText);
    return this.importBulkContacts(parsed, { source });
  }

  importContactsCsvText(csvText, { source = 'csv' } = {}) {
    const parsed = parseContactsCsvText(csvText);
    return this.importBulkContacts(parsed, { source });
  }

  getStatusSummary() {
    return {
      knownGroups: Object.keys(this.readGroupBuffer()).length,
      savedContacts: Object.keys(this.readContacts()).length,
      groupAiEnabled: this.getGroupAiState().enabled
    };
  }

  // ===================== SAFE GROUP @MENTION AI TOGGLE =====================

  getGroupAiState() {
    const raw = this.store.readJson(this.groupAiFile, { enabled: true, disabledGroups: [] });
    return {
      enabled: raw?.enabled !== false,
      disabledGroups: Array.isArray(raw?.disabledGroups) ? raw.disabledGroups : []
    };
  }

  setGroupAi({ enabled, groupJid = null }) {
    const state = this.getGroupAiState();
    if (groupJid) {
      const norm = normalizeJid(groupJid);
      const set = new Set(state.disabledGroups);
      if (enabled) {
        set.delete(norm);
      } else {
        set.add(norm);
      }
      state.disabledGroups = Array.from(set);
    } else {
      state.enabled = Boolean(enabled);
    }
    this.store.writeJson(this.groupAiFile, state);
    return state;
  }

  isGroupAiEnabled(groupJid) {
    const state = this.getGroupAiState();
    if (!state.enabled) return false;
    if (!groupJid) return true;
    const norm = normalizeJid(groupJid);
    return !state.disabledGroups.includes(norm);
  }

  consumeGroupAiCooldown(groupJid, cooldownMs = 3000) {
    const norm = normalizeJid(groupJid);
    if (!norm) return true;
    const now = Date.now();
    const last = this.groupAiCooldownByJid.get(norm) || 0;
    if (now - last < cooldownMs) return false;
    this.groupAiCooldownByJid.set(norm, now);
    return true;
  }

  // ===================== GROUP MESSAGE BUFFER & SYNC =====================

  readGroupBuffer() {
    return this.store.readJson(this.groupBufferFile, {});
  }

  /**
   * Sinkronkan daftar seluruh grup WhatsApp yang diikuti akun dari Baileys
   * (`sock.groupFetchAllParticipating()` atau event `groups.upsert` / `groups.update`)
   * tanpa menghapus riwayat pesan yang sudah tersimpan di ring-buffer.
   */
  syncParticipatingGroups(groupsInput) {
    if (!groupsInput) return { syncedCount: 0, totalGroups: Object.keys(this.readGroupBuffer()).length };
    const entries = Array.isArray(groupsInput)
      ? groupsInput
      : Object.values(groupsInput);
    if (entries.length === 0) {
      return { syncedCount: 0, totalGroups: Object.keys(this.readGroupBuffer()).length };
    }

    const all = this.readGroupBuffer();
    const nowIso = new Date().toISOString();
    let syncedCount = 0;

    for (const meta of entries) {
      const rawJid = meta?.id || meta?.jid;
      if (!rawJid || !String(rawJid).endsWith('@g.us')) continue;
      const jid = normalizeJid(rawJid);
      const subject = String(meta?.subject || meta?.name || '').trim();
      const participantsCount = Array.isArray(meta?.participants)
        ? meta.participants.length
        : (Number(meta?.size) || all[jid]?.participantsCount || 0);

      if (!all[jid]) {
        all[jid] = {
          jid,
          name: subject || jid,
          participantsCount,
          syncedAt: nowIso,
          messages: []
        };
      } else {
        if (subject) all[jid].name = subject;
        if (participantsCount > 0) all[jid].participantsCount = participantsCount;
        all[jid].syncedAt = nowIso;
        if (!Array.isArray(all[jid].messages)) all[jid].messages = [];
      }
      syncedCount += 1;
    }

    if (syncedCount > 0) {
      this.store.writeJson(this.groupBufferFile, all);
      this.lastGroupSyncAt = Date.now();
    }
    return { syncedCount, totalGroups: Object.keys(all).length };
  }

  async refreshParticipatingGroups({ force = false } = {}) {
    if (typeof this.fetchGroupsFn !== 'function') {
      return { syncedCount: 0, totalGroups: Object.keys(this.readGroupBuffer()).length, skipped: true };
    }
    const existingCount = Object.keys(this.readGroupBuffer()).length;
    if (!force && existingCount > 0 && Date.now() - this.lastGroupSyncAt < 30_000) {
      return { syncedCount: 0, totalGroups: existingCount, cached: true };
    }
    const fetched = await this.fetchGroupsFn();
    return this.syncParticipatingGroups(fetched);
  }

  recordGroupMessage({ groupJid, groupName, senderName, text }) {
    const cleanText = String(text || '').trim();
    if (!groupJid || !groupJid.endsWith('@g.us') || !cleanText) return;

    const jid = normalizeJid(groupJid);
    const all = this.readGroupBuffer();
    if (!all[jid]) {
      all[jid] = { jid, name: groupName || jid, messages: [] };
    }
    if (groupName) all[jid].name = groupName;

    all[jid].messages.push({
      sender: senderName || 'Anggota',
      text: cleanText.slice(0, 400),
      at: new Date().toISOString()
    });
    if (all[jid].messages.length > 100) {
      all[jid].messages = all[jid].messages.slice(-100);
    }
    this.store.writeJson(this.groupBufferFile, all);
  }

  listKnownGroups() {
    const all = this.readGroupBuffer();
    return Object.values(all)
      .map((g) => ({
        jid: g.jid,
        name: g.name,
        participantsCount: g.participantsCount || 0,
        messageCount: (g.messages || []).length,
        lastMessageAt: g.messages?.[g.messages.length - 1]?.at || null
      }))
      .sort((a, b) => (b.messageCount - a.messageCount) || String(a.name || '').localeCompare(String(b.name || '')));
  }

  findGroup(query) {
    const raw = String(query || '').trim().toLowerCase();
    const groups = Object.values(this.readGroupBuffer());
    if (!raw) return groups[0] || null;

    // Bersihkan awalan umum seperti "grup ", "group ", "grup wa "
    const cleaned = raw
      .replace(/^(?:di\s+)?(?:grup|group|gc)\s+(?:wa|whatsapp)?\s*/i, '')
      .replace(/\s+(?:di\s+)?(?:wa|whatsapp)$/i, '')
      .replace(/["'`]/g, '')
      .trim() || raw;

    const byJid = groups.find((g) => g.jid.toLowerCase() === raw || g.jid.toLowerCase() === cleaned);
    if (byJid) return byJid;

    const exactName = groups.find((g) => String(g.name || '').trim().toLowerCase() === cleaned);
    if (exactName) return exactName;

    const subMatch = groups.find((g) => String(g.name || '').toLowerCase().includes(cleaned));
    if (subMatch) return subMatch;

    const tokens = cleaned.split(/\s+/).filter((t) => t.length >= 2);
    if (tokens.length > 0) {
      const tokenMatch = groups.find((g) => {
        const nameLower = String(g.name || '').toLowerCase();
        return tokens.every((t) => nameLower.includes(t));
      });
      if (tokenMatch) return tokenMatch;
    }

    return null;
  }

  getGroupMessages(query, { limit = 50, hours = 24 } = {}) {
    const group = this.findGroup(query);
    if (!group) return null;
    const cutoff = Date.now() - Math.max(1, Number(hours) || 24) * 3600_000;
    const msgs = (group.messages || []).filter((m) => new Date(m.at).getTime() >= cutoff);
    return {
      jid: group.jid,
      name: group.name,
      messages: msgs.slice(-Math.max(1, Math.min(100, Number(limit) || 50)))
    };
  }

  // ===================== TARGET RESOLUTION & RATE LIMIT =====================

  resolveTarget(target) {
    const raw = String(target || '').trim();
    if (!raw) return null;

    if (raw.includes('@s.whatsapp.net') || raw.includes('@g.us') || raw.includes('@lid')) {
      const norm = normalizeJid(raw);
      const isGroup = norm.endsWith('@g.us');
      const contact = !isGroup ? this.findContactByJid(norm) : null;
      return {
        jid: norm,
        label: contact ? `${contact.name} (${contact.phone})` : norm,
        isGroup,
        isContact: Boolean(contact),
        trusted: isGroup || Boolean(contact)
      };
    }

    const contactMatch = this.findContact(raw);
    if (contactMatch) {
      return {
        jid: contactMatch.jid,
        label: `${contactMatch.name} (${contactMatch.phone})`,
        isContact: true,
        trusted: true,
        contact: contactMatch
      };
    }

    const groupMatch = this.findGroup(raw);
    if (groupMatch) {
      return { jid: groupMatch.jid, label: `Grup "${groupMatch.name}"`, isGroup: true, trusted: true };
    }

    const phoneJid = formatIndonesianPhoneToJid(raw);
    if (phoneJid) {
      const knownByPhone = this.findContactByJid(phoneJid);
      if (knownByPhone) {
        return {
          jid: knownByPhone.jid,
          label: `${knownByPhone.name} (${knownByPhone.phone})`,
          isContact: true,
          trusted: true,
          contact: knownByPhone
        };
      }
      return { jid: phoneJid, label: phoneJid.split('@')[0], isPhone: true, trusted: false };
    }

    return null;
  }

  /**
   * Versi async dari resolveTarget:
   * - Cek Buku Kontak tersimpan dulu, lalu grup WA (auto-sync jika belum di cache), lalu nomor WA mentah.
   * - `trusted = true` untuk kontak tersimpan di Buku Kontak atau grup WA aktif (langsung kirim tanpa tanya YA).
   * - `trusted = false` untuk nomor baru/asing (wajib konfirmasi Level 2 YA agar tetap aman).
   * - Jika target nomor telepon & `verifyPhoneFn` tersedia, cek apakah nomor benar-benar terdaftar di WhatsApp.
   */
  async resolveTargetAsync(target) {
    const raw = String(target || '').trim();
    if (!raw) return null;

    let resolved = this.resolveTarget(raw);

    // Jika belum cocok dan bukan nomor telepon murni, coba refresh daftar grup WA terlebih dahulu
    const looksLikePhone = /^\+?[\d\s\-()]{9,}$/.test(raw);
    if ((!resolved || (!resolved.isGroup && !resolved.isContact && !looksLikePhone)) && typeof this.fetchGroupsFn === 'function') {
      try {
        await this.refreshParticipatingGroups();
        const groupAfterSync = this.findGroup(raw);
        if (groupAfterSync) {
          resolved = { jid: groupAfterSync.jid, label: `Grup "${groupAfterSync.name}"`, isGroup: true, trusted: true };
        }
      } catch (err) {
        console.warn('[WA:GROUPS] Gagal sinkron daftar grup:', err?.message || err);
      }
    }

    if (!resolved) return null;

    if (resolved.jid.endsWith('@s.whatsapp.net') && typeof this.verifyPhoneFn === 'function') {
      const phone = resolved.jid.split('@')[0];
      try {
        const check = await this.verifyPhoneFn(phone);
        if (check && check.checked && !check.exists) {
          return {
            notRegistered: true,
            phone,
            error: `Nomor *${phone}* tidak terdaftar di WhatsApp. Coba cek ulang angkanya (terutama jika dibaca dari screenshot) ya bosku!`
          };
        }
        if (check?.jid) {
          resolved.jid = normalizeJid(check.jid);
        }
        if (check?.lid) {
          resolved.lid = normalizeJid(check.lid);
        }
      } catch (err) {
        console.warn('[WA:VERIFY] Lewati verifikasi awal nomor:', err?.message || err);
      }
    }

    return resolved;
  }

  checkRateLimit() {
    const now = Date.now();
    const minDelay = this.config.waOutboundMinDelayMs || 5000;
    const maxPerHour = this.config.waOutboundMaxPerHour || 20;

    if (now - this.lastOutboundAt < minDelay) {
      const waitMs = minDelay - (now - this.lastOutboundAt);
      const waitSec = Math.ceil(waitMs / 1000);
      return {
        ok: false,
        waitMs,
        reason: `Rate-limit anti-banned aktif. Tunggu ${waitSec} detik sebelum kirim pesan keluar lagi.`
      };
    }

    this.outboundTimestamps = this.outboundTimestamps.filter((ts) => now - ts < 3600_000);
    if (this.outboundTimestamps.length >= maxPerHour) {
      return { ok: false, reason: `Batas aman pengiriman keluar (${maxPerHour} pesan/jam) tercapai agar akun WA tetap aman.` };
    }

    return { ok: true };
  }

  markOutboundSent() {
    const now = Date.now();
    this.lastOutboundAt = now;
    this.outboundTimestamps.push(now);
  }

  async sendOutboundText({ targetJid, text, waitForDelay = false }) {
    let guard = this.checkRateLimit();
    if (!guard.ok && waitForDelay && guard.waitMs > 0 && guard.waitMs <= 10_000) {
      await new Promise((r) => setTimeout(r, guard.waitMs + 100));
      guard = this.checkRateLimit();
    }
    if (!guard.ok) throw new Error(guard.reason);
    await this.sendRawMessage(targetJid, text);
    this.markOutboundSent();
    return { ok: true, targetJid };
  }

  async sendOutboundDocument({ targetJid, buffer, fileName, mimeType, caption = '', waitForDelay = false }) {
    let guard = this.checkRateLimit();
    if (!guard.ok && waitForDelay && guard.waitMs > 0 && guard.waitMs <= 10_000) {
      await new Promise((r) => setTimeout(r, guard.waitMs + 100));
      guard = this.checkRateLimit();
    }
    if (!guard.ok) throw new Error(guard.reason);
    await this.sendRawDocument(targetJid, { buffer, fileName, mimeType, caption });
    this.markOutboundSent();
    return { ok: true, targetJid, fileName };
  }

  // ===================== SCHEDULED MESSAGES =====================

  listScheduled() {
    const list = this.store.readJson(this.scheduledFile, []);
    return Array.isArray(list) ? list : [];
  }

  scheduleMessage({ targetJid, targetLabel, text, sendAtIso }) {
    const sendAtMs = new Date(sendAtIso).getTime();
    if (Number.isNaN(sendAtMs)) {
      throw new Error(`Format waktu kirim tidak valid: ${sendAtIso}`);
    }
    const list = this.listScheduled();
    const item = {
      id: `SCH-${Date.now().toString(36).toUpperCase()}`,
      targetJid,
      targetLabel: targetLabel || targetJid,
      text,
      sendAt: new Date(sendAtMs).toISOString(),
      createdAt: new Date().toISOString()
    };
    list.push(item);
    this.store.writeJson(this.scheduledFile, list);
    return item;
  }

  async processDueScheduled(now = new Date()) {
    const list = this.listScheduled();
    if (list.length === 0) return [];

    const nowMs = now.getTime();
    const remaining = [];
    const sentItems = [];

    for (const item of list) {
      if (new Date(item.sendAt).getTime() <= nowMs) {
        try {
          await this.sendOutboundText({ targetJid: item.targetJid, text: item.text });
          sentItems.push(item);
        } catch (err) {
          console.warn(`[WA:SCHEDULE] Gagal kirim ${item.id}:`, err.message);
          remaining.push(item);
        }
      } else {
        remaining.push(item);
      }
    }

    if (sentItems.length > 0) {
      this.store.writeJson(this.scheduledFile, remaining);
    }
    return sentItems;
  }

  // ===================== CONTROLLED AUTO-REPLY =====================

  getAutoReplyState() {
    return this.store.readJson(this.autoReplyFile, {
      enabled: false,
      message: 'Halo, saya sedang kuliah/sibuk sebentar. Nanti saya balas ya!'
    });
  }

  setAutoReply({ enabled, message }) {
    const prev = this.getAutoReplyState();
    const next = {
      enabled: Boolean(enabled),
      message: message ? String(message).trim() : prev.message
    };
    this.store.writeJson(this.autoReplyFile, next);
    return next;
  }

  /**
   * Jika auto-reply aktif & pengirim DM non-whitelist belum dibalas dalam 3 jam terakhir,
   * kembalikan teks balasan sopan. Selain itu kembalikan null.
   */
  getAutoReplyForSender(remoteJid) {
    if (!remoteJid || remoteJid.endsWith('@g.us') || remoteJid === 'status@broadcast') return null;
    const state = this.getAutoReplyState();
    if (!state.enabled) return null;

    const norm = normalizeJid(remoteJid);
    const last = this.autoReplyCooldownByJid.get(norm) || 0;
    const THREE_HOURS = 3 * 3600_000;
    if (Date.now() - last < THREE_HOURS) return null;

    this.autoReplyCooldownByJid.set(norm, Date.now());
    return `🤖 _[Auto-Reply]_\n${state.message}`;
  }
}
