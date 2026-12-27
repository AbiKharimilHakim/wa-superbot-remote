/**
 * Google Ecosystem Hub (Single OAuth2 Client):
 * - Gmail (Inbox Zero: list, search, attachments, draft, send, archive promos)
 * - Google Drive (search, download/export, upload, create folder)
 * - Google Calendar (list upcoming events, create event)
 * - Google Docs (create document, read document)
 */

import { Readable } from 'node:stream';
import { google } from 'googleapis';

export const GOOGLE_SCOPES = [
  'https://www.googleapis.com/auth/gmail.modify',
  'https://www.googleapis.com/auth/gmail.send',
  'https://www.googleapis.com/auth/drive',
  'https://www.googleapis.com/auth/calendar',
  'https://www.googleapis.com/auth/documents',
  'https://www.googleapis.com/auth/contacts.readonly'
];

function encodeBase64Url(str) {
  return Buffer.from(str, 'utf8')
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

function buildMimeMessage({ to, subject, body }) {
  const encodedSubject = `=?UTF-8?B?${Buffer.from(String(subject || ''), 'utf8').toString('base64')}?=`;
  const headers = [
    `To: ${to}`,
    `Subject: ${encodedSubject}`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset="UTF-8"',
    'Content-Transfer-Encoding: 8bit',
    '',
    String(body || '')
  ];
  return encodeBase64Url(headers.join('\r\n'));
}

function getHeader(headers = [], name) {
  const target = name.toLowerCase();
  const found = headers.find((h) => String(h.name || '').toLowerCase() === target);
  return found?.value || '';
}

function collectAttachmentsMeta(part, out = []) {
  if (!part) return out;
  if (part.filename && part.body?.attachmentId) {
    out.push({
      filename: part.filename,
      mimeType: part.mimeType || 'application/octet-stream',
      size: Number(part.body.size || 0),
      attachmentId: part.body.attachmentId
    });
  }
  for (const child of part.parts || []) {
    collectAttachmentsMeta(child, out);
  }
  return out;
}

export function extractDocId(idOrUrl) {
  const raw = String(idOrUrl || '').trim();
  const m = raw.match(/\/d\/([a-zA-Z0-9_-]+)/);
  return m ? m[1] : raw;
}

export class GoogleHub {
  constructor(config) {
    this.config = config;
    this.auth = null;
    if (this.isConfigured()) {
      this.auth = new google.auth.OAuth2(
        config.googleClientId,
        config.googleClientSecret
      );
      this.auth.setCredentials({ refresh_token: config.googleRefreshToken });
    }
  }

  isConfigured() {
    return Boolean(
      this.config.googleClientId &&
      this.config.googleClientSecret &&
      this.config.googleRefreshToken
    );
  }

  requireAuth() {
    if (!this.auth) {
      throw new Error(
        'Google Ecosystem (Gmail/Drive/Docs/Calendar) belum dihubungkan. Jalankan `npm run setup:google` sekali untuk mengisi GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, dan GOOGLE_REFRESH_TOKEN.'
      );
    }
    return this.auth;
  }

  // ===================== GMAIL =====================

  async listInbox({ maxResults = 10, query = 'in:inbox' } = {}) {
    const auth = this.requireAuth();
    const gmail = google.gmail({ version: 'v1', auth });
    const listRes = await gmail.users.messages.list({
      userId: 'me',
      q: query,
      maxResults: Math.max(1, Math.min(20, Number(maxResults) || 10))
    });

    const ids = listRes.data.messages || [];
    const results = [];
    for (const { id } of ids) {
      const detail = await gmail.users.messages.get({
        userId: 'me',
        id,
        format: 'metadata',
        metadataHeaders: ['From', 'Subject', 'Date']
      });
      const labels = detail.data.labelIds || [];
      const headers = detail.data.payload?.headers || [];
      const attachments = collectAttachmentsMeta(detail.data.payload);
      results.push({
        id,
        threadId: detail.data.threadId,
        from: getHeader(headers, 'From'),
        subject: getHeader(headers, 'Subject') || '(Tanpa Subjek)',
        date: getHeader(headers, 'Date'),
        snippet: detail.data.snippet || '',
        unread: labels.includes('UNREAD'),
        isPromo: labels.includes('CATEGORY_PROMOTIONS') || labels.includes('CATEGORY_SOCIAL'),
        attachments
      });
    }
    return results;
  }

  async getMessageAttachments(messageId, maxBytes = 25 * 1024 * 1024) {
    const auth = this.requireAuth();
    const gmail = google.gmail({ version: 'v1', auth });
    const detail = await gmail.users.messages.get({ userId: 'me', id: messageId, format: 'full' });
    const metas = collectAttachmentsMeta(detail.data.payload);
    const downloaded = [];

    for (const meta of metas) {
      if (meta.size > maxBytes) continue;
      const att = await gmail.users.messages.attachments.get({
        userId: 'me',
        messageId,
        id: meta.attachmentId
      });
      const b64 = String(att.data.data || '').replace(/-/g, '+').replace(/_/g, '/');
      const buffer = Buffer.from(b64, 'base64');
      downloaded.push({
        filename: meta.filename,
        mimeType: meta.mimeType,
        size: buffer.length,
        buffer
      });
    }
    return downloaded;
  }

  async createDraft({ to, subject, body, threadId }) {
    const auth = this.requireAuth();
    const gmail = google.gmail({ version: 'v1', auth });
    const raw = buildMimeMessage({ to, subject, body });
    const res = await gmail.users.drafts.create({
      userId: 'me',
      requestBody: {
        message: { raw, ...(threadId ? { threadId } : {}) }
      }
    });
    return { ok: true, draftId: res.data.id, to, subject };
  }

  async sendEmail({ to, subject, body, threadId }) {
    const auth = this.requireAuth();
    const gmail = google.gmail({ version: 'v1', auth });
    const raw = buildMimeMessage({ to, subject, body });
    const res = await gmail.users.messages.send({
      userId: 'me',
      requestBody: { raw, ...(threadId ? { threadId } : {}) }
    });
    return { ok: true, messageId: res.data.id, to, subject };
  }

  async archivePromotions(maxResults = 30) {
    const auth = this.requireAuth();
    const gmail = google.gmail({ version: 'v1', auth });
    const listRes = await gmail.users.messages.list({
      userId: 'me',
      q: 'in:inbox category:promotions',
      maxResults: Math.max(1, Math.min(100, Number(maxResults) || 30))
    });
    const ids = (listRes.data.messages || []).map((m) => m.id).filter(Boolean);
    if (ids.length === 0) {
      return { ok: true, archivedCount: 0 };
    }
    await gmail.users.messages.batchModify({
      userId: 'me',
      requestBody: { ids, removeLabelIds: ['INBOX'] }
    });
    return { ok: true, archivedCount: ids.length };
  }

  // ===================== GOOGLE DRIVE =====================

  async searchDriveFiles({ query = '', maxResults = 10 } = {}) {
    const auth = this.requireAuth();
    const drive = google.drive({ version: 'v3', auth });
    const cleanQ = String(query || '').replace(/'/g, "\\'").trim();
    const qParts = ['trashed = false'];
    if (cleanQ) {
      qParts.push(`(name contains '${cleanQ}' or fullText contains '${cleanQ}')`);
    }
    const res = await drive.files.list({
      q: qParts.join(' and '),
      pageSize: Math.max(1, Math.min(20, Number(maxResults) || 10)),
      orderBy: 'modifiedTime desc',
      fields: 'files(id, name, mimeType, size, modifiedTime, webViewLink)'
    });
    return res.data.files || [];
  }

  async downloadDriveFile(fileId, maxBytes = 25 * 1024 * 1024) {
    const auth = this.requireAuth();
    const drive = google.drive({ version: 'v3', auth });
    const metaRes = await drive.files.get({
      fileId,
      fields: 'id, name, mimeType, size, webViewLink'
    });
    const meta = metaRes.data;
    if (meta.size && Number(meta.size) > maxBytes) {
      throw new Error(`Ukuran file Drive terlalu besar (${(Number(meta.size) / (1024 * 1024)).toFixed(1)} MB).`);
    }

    let response;
    let outName = meta.name || 'file';
    let outMime = meta.mimeType || 'application/octet-stream';

    // Ekspor otomatis Google Docs/Sheets/Slides ke PDF/XLSX
    if (outMime === 'application/vnd.google-apps.document') {
      outMime = 'application/pdf';
      if (!outName.toLowerCase().endsWith('.pdf')) outName += '.pdf';
      response = await drive.files.export({ fileId, mimeType: outMime }, { responseType: 'arraybuffer' });
    } else if (outMime === 'application/vnd.google-apps.spreadsheet') {
      outMime = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
      if (!outName.toLowerCase().endsWith('.xlsx')) outName += '.xlsx';
      response = await drive.files.export({ fileId, mimeType: outMime }, { responseType: 'arraybuffer' });
    } else if (outMime === 'application/vnd.google-apps.presentation') {
      outMime = 'application/pdf';
      if (!outName.toLowerCase().endsWith('.pdf')) outName += '.pdf';
      response = await drive.files.export({ fileId, mimeType: outMime }, { responseType: 'arraybuffer' });
    } else {
      response = await drive.files.get({ fileId, alt: 'media' }, { responseType: 'arraybuffer' });
    }

    const buffer = Buffer.from(response.data);
    return {
      id: meta.id,
      name: outName,
      mimeType: outMime,
      size: buffer.length,
      webViewLink: meta.webViewLink,
      buffer
    };
  }

  async uploadDriveFile({ buffer, fileName, mimeType = 'application/octet-stream', folderId }) {
    const auth = this.requireAuth();
    const drive = google.drive({ version: 'v3', auth });
    const parent = folderId || this.config.googleDriveRootFolderId || undefined;
    const res = await drive.files.create({
      requestBody: {
        name: fileName,
        ...(parent ? { parents: [parent] } : {})
      },
      media: {
        mimeType,
        body: Readable.from(buffer)
      },
      fields: 'id, name, webViewLink, size'
    });
    return res.data;
  }

  async createDriveFolder({ name, parentId }) {
    const auth = this.requireAuth();
    const drive = google.drive({ version: 'v3', auth });
    const parent = parentId || this.config.googleDriveRootFolderId || undefined;
    const res = await drive.files.create({
      requestBody: {
        name,
        mimeType: 'application/vnd.google-apps.folder',
        ...(parent ? { parents: [parent] } : {})
      },
      fields: 'id, name, webViewLink'
    });
    return res.data;
  }

  /**
   * Buat atau perbarui Google Spreadsheet dari konten CSV (menggunakan scope Drive yang sudah ada).
   */
  async uploadOrUpdateSpreadsheetCsv({ fileId, name, csvText, folderId }) {
    const auth = this.requireAuth();
    const drive = google.drive({ version: 'v3', auth });
    const buffer = Buffer.from(String(csvText || ''), 'utf8');

    if (fileId) {
      try {
        const updated = await drive.files.update({
          fileId,
          media: {
            mimeType: 'text/csv',
            body: Readable.from(buffer)
          },
          fields: 'id, name, webViewLink'
        });
        return updated.data;
      } catch {
        // Jika file lama terhapus di Drive, buat ulang di bawah
      }
    }

    const parent = folderId || this.config.googleDriveRootFolderId || undefined;
    const created = await drive.files.create({
      requestBody: {
        name: name || 'Master Tracker Super-Bot',
        mimeType: 'application/vnd.google-apps.spreadsheet',
        ...(parent ? { parents: [parent] } : {})
      },
      media: {
        mimeType: 'text/csv',
        body: Readable.from(buffer)
      },
      fields: 'id, name, webViewLink'
    });
    return created.data;
  }

  /**
   * Buat atau perbarui Google Spreadsheet MULTI-TAB dari buffer .xlsx (menggunakan scope Drive yang sudah ada).
   * Google Drive otomatis mengonversi seluruh tab, header warna, lebar kolom, dan hyperlink menjadi Google Sheets asli!
   */
  async uploadOrUpdateSpreadsheetXlsx({ fileId, name, xlsxBuffer, folderId }) {
    const auth = this.requireAuth();
    const drive = google.drive({ version: 'v3', auth });
    const xlsxMime = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

    if (fileId) {
      try {
        const updated = await drive.files.update({
          fileId,
          media: {
            mimeType: xlsxMime,
            body: Readable.from(xlsxBuffer)
          },
          fields: 'id, name, webViewLink'
        });
        return updated.data;
      } catch {
        // Jika file lama terhapus atau tidak bisa ditimpa, buat ulang di bawah
      }
    }

    const parent = folderId || this.config.googleDriveRootFolderId || undefined;
    const created = await drive.files.create({
      requestBody: {
        name: name || 'Master Tracker Peluang, Lomba & Beasiswa — SuperBot',
        mimeType: 'application/vnd.google-apps.spreadsheet',
        ...(parent ? { parents: [parent] } : {})
      },
      media: {
        mimeType: xlsxMime,
        body: Readable.from(xlsxBuffer)
      },
      fields: 'id, name, webViewLink'
    });
    return created.data;
  }

  // ===================== GOOGLE CALENDAR =====================

  async listCalendarEvents({ days = 7, maxResults = 12 } = {}) {
    const auth = this.requireAuth();
    const calendar = google.calendar({ version: 'v3', auth });
    const now = new Date();
    const end = new Date(now.getTime() + Math.max(1, Math.min(60, Number(days) || 7)) * 86_400_000);
    const res = await calendar.events.list({
      calendarId: 'primary',
      timeMin: now.toISOString(),
      timeMax: end.toISOString(),
      singleEvents: true,
      orderBy: 'startTime',
      maxResults: Math.max(1, Math.min(30, Number(maxResults) || 12))
    });
    return (res.data.items || []).map((ev) => ({
      id: ev.id,
      summary: ev.summary || '(Tanpa Judul)',
      start: ev.start?.dateTime || ev.start?.date || '',
      end: ev.end?.dateTime || ev.end?.date || '',
      location: ev.location || '',
      link: ev.htmlLink || ''
    }));
  }

  async createCalendarEvent({ summary, startIso, endIso, description = '', location = '' }) {
    const auth = this.requireAuth();
    const calendar = google.calendar({ version: 'v3', auth });
    const tz = this.config.timezone || 'Asia/Jakarta';
    const startDate = new Date(startIso);
    if (Number.isNaN(startDate.getTime())) {
      throw new Error(`Format waktu mulai tidak valid: ${startIso}`);
    }
    const endDate = endIso ? new Date(endIso) : new Date(startDate.getTime() + 60 * 60_000);
    const res = await calendar.events.insert({
      calendarId: 'primary',
      requestBody: {
        summary,
        description,
        location,
        start: { dateTime: startDate.toISOString(), timeZone: tz },
        end: { dateTime: endDate.toISOString(), timeZone: tz }
      }
    });
    return {
      ok: true,
      id: res.data.id,
      summary: res.data.summary,
      start: res.data.start?.dateTime,
      link: res.data.htmlLink
    };
  }

  // ===================== GOOGLE DOCS =====================

  async createDocument({ title, content = '' }) {
    const auth = this.requireAuth();
    const docs = google.docs({ version: 'v1', auth });
    const created = await docs.documents.create({
      requestBody: { title: title || 'Catatan Super-Bot' }
    });
    const documentId = created.data.documentId;
    if (content) {
      await docs.documents.batchUpdate({
        documentId,
        requestBody: {
          requests: [{ insertText: { location: { index: 1 }, text: String(content) } }]
        }
      });
    }
    return {
      ok: true,
      documentId,
      title: created.data.title,
      url: `https://docs.google.com/document/d/${documentId}/edit`
    };
  }

  async readDocument(documentIdOrUrl) {
    const auth = this.requireAuth();
    const docs = google.docs({ version: 'v1', auth });
    const documentId = extractDocId(documentIdOrUrl);
    const res = await docs.documents.get({ documentId });
    const chunks = [];
    for (const el of res.data.body?.content || []) {
      for (const pe of el.paragraph?.elements || []) {
        if (pe.textRun?.content) chunks.push(pe.textRun.content);
      }
    }
    return {
      documentId,
      title: res.data.title || '',
      text: chunks.join('').trim()
    };
  }

  // ===================== GOOGLE CONTACTS (PEOPLE API) =====================

  async listGoogleContacts(maxResults = 1500) {
    const auth = this.requireAuth();
    const people = google.people({ version: 'v1', auth });
    const entries = [];
    let pageToken = undefined;

    do {
      const res = await people.people.connections.list({
        resourceName: 'people/me',
        personFields: 'names,nicknames,phoneNumbers',
        pageSize: Math.min(1000, Math.max(50, maxResults - entries.length)),
        ...(pageToken ? { pageToken } : {})
      });
      for (const person of res.data.connections || []) {
        const displayName = person.names?.[0]?.displayName || '';
        if (!displayName) continue;
        const aliases = (person.nicknames || []).map((n) => n.value).filter(Boolean);
        for (const p of person.phoneNumbers || []) {
          const phone = p.canonicalForm || p.value || '';
          if (!phone) continue;
          entries.push({ name: displayName, phone, aliases });
        }
      }
      pageToken = res.data.nextPageToken;
    } while (pageToken && entries.length < maxResults);

    return entries;
  }
}
