/**
 * Modul Konverter File Universal (Aman untuk Chat Pribadi & Grup Publik):
 * - Word (.docx/.doc/.odt/.rtf) -> PDF (via LibreOffice headless)
 * - PowerPoint (.pptx/.ppt/.odp) -> PDF (via LibreOffice headless)
 * - Excel (.xlsx/.xls/.ods/.csv) -> PDF (via LibreOffice headless)
 * - PDF -> Word (.docx) (via LibreOffice headless writer_pdf_import)
 * - Foto / Gambar (JPG/PNG/WebP/BMP) -> PDF (murni JS via pdf-lib + Jimp)
 * - Pisah / Ambil Halaman PDF tertentu (murni JS via pdf-lib)
 *
 * Seluruh proses berjalan di folder temporary terisolasi (os.tmpdir) dan langsung dihapus setelah selesai.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { PDFDocument } from 'pdf-lib';
import { Jimp } from 'jimp';
import { extractPdfPages, inspectPdf } from '../googleHub/fileProcessor.js';

const execFileAsync = promisify(execFile);

const OFFICE_TO_PDF_EXTS = new Set([
  '.docx', '.doc', '.odt', '.rtf',
  '.pptx', '.ppt', '.odp',
  '.xlsx', '.xls', '.ods',
  '.txt', '.html', '.htm'
]);

function safeBaseName(fileName, fallback = 'dokumen') {
  const raw = path.basename(String(fileName || fallback));
  const ext = path.extname(raw);
  const stem = (ext ? raw.slice(0, -ext.length) : raw)
    .replace(/[^\w\s.-]/g, '')
    .replace(/\s+/g, '_')
    .slice(0, 60);
  return stem || fallback;
}

/**
 * Parse spesifikasi halaman seperti "1-3", "2,4,6", atau "1-2, 5" menjadi array nomor halaman 1-based unik.
 */
export function parsePageRanges(spec, maxPages = 500) {
  const raw = String(spec || '').trim();
  if (!raw) return [];
  const pages = new Set();
  for (const part of raw.split(/[,;\s]+/)) {
    if (!part) continue;
    const rangeM = part.match(/^(\d+)\s*-\s*(\d+)$/);
    if (rangeM) {
      let a = Number(rangeM[1]);
      let b = Number(rangeM[2]);
      if (a > b) [a, b] = [b, a];
      for (let p = Math.max(1, a); p <= Math.min(maxPages, b); p += 1) {
        pages.add(p);
      }
      continue;
    }
    if (/^\d+$/.test(part)) {
      const p = Number(part);
      if (p >= 1 && p <= maxPages) pages.add(p);
    }
  }
  return Array.from(pages).sort((x, y) => x - y);
}

/**
 * Deteksi cepat niat konversi file dari teks perintah user (Indonesia/Inggris).
 * Mengembalikan { intent, pageSpec } atau null jika bukan perintah konversi.
 */
export function detectConversionIntent(rawText, { mediaKind = '', fileName = '' } = {}) {
  const text = String(rawText || '').replace(/@\d{6,20}\b/g, ' ').replace(/\s+/g, ' ').trim();
  if (!text) return null;

  const lower = text.toLowerCase();
  const ext = path.extname(String(fileName || '')).toLowerCase();

  // 1. Pisah / ambil halaman PDF
  const splitM = lower.match(/(?:pisah(?:kan)?|ambil|potong|ekstrak|split)\s+(?:pdf\s+)?(?:halaman|hal\.?|page|pages?)\s*([\d,\s-]+)/i)
    || lower.match(/(?:halaman|hal\.?)\s*([\d]+(?:\s*-\s*\d+)?(?:\s*,\s*\d+(?:\s*-\s*\d+)?)*)\s*(?:saja|aja|pdf)?$/i);
  if (splitM && (ext === '.pdf' || mediaKind === 'document')) {
    const pageSpec = splitM[1].trim();
    if (parsePageRanges(pageSpec).length > 0) {
      return { intent: 'split_pdf', pageSpec };
    }
  }

  // 2. PDF -> Word (.docx)
  if (
    /(?:ubah|rubah|ganti|jadi(?:in|kan)?|convert|konversi|export|ekspor|simpan|save|trans)\b.{0,45}\b(?:word|docx|\.docx)\b/i.test(lower) ||
    /\b(?:ke|jadi|to|->|→)\s*(?:word|docx|\.docx)\b/i.test(lower) ||
    (mediaKind === 'document' && /^(?:word|docx)(?:\s+(?:aja|saja|dong|ya))?$/i.test(lower))
  ) {
    return { intent: 'to_docx' };
  }

  // 3. Office / Gambar -> PDF
  if (
    /(?:ubah|rubah|ganti|jadi(?:in|kan)?|convert|konversi|export|ekspor|cetak|simpan|save)\b.{0,45}\bpdf\b/i.test(lower) ||
    /\b(?:ke|jadi|to|->|→)\s*pdf\b/i.test(lower) ||
    (mediaKind && /^pdf(?:\s+(?:aja|saja|dong|ya))?$/i.test(lower))
  ) {
    if (mediaKind === 'image') return { intent: 'image_to_pdf' };
    return { intent: 'to_pdf' };
  }

  // 4. Video -> Subtitle / MP3 / Kompres Video
  if (mediaKind === 'video') {
    if (/(?:kasih|tambah(?:kan)?|buat(?:kan)?|bikin(?:in)?|generate|auto)?\s*(?:sub(?:title|titles)?|teks\s+video|caption\s+video|srt)\b/i.test(lower)) {
      return { intent: 'video_subtitle' };
    }
    if (/(?:ubah|rubah|jadi(?:in|kan)?|convert|ekstrak|ambil)\s*(?:video\s*)?(?:ke|jadi|to)?\s*(?:mp3|audio|suara)\b/i.test(lower)) {
      return { intent: 'to_mp3' };
    }
    if (/(?:kompres|compress|kecil(?:in|kan)|perkecil)\s*(?:video|ukuran)?\b/i.test(lower)) {
      return { intent: 'compress_video' };
    }
  }

  return null;
}

export class FileConverter {
  constructor({ config = {}, execFileImpl = null } = {}) {
    this.config = config;
    this.execFile = execFileImpl || execFileAsync;
    this.hasCustomExec = typeof execFileImpl === 'function';
    this.libreOfficePath = process.env.LIBREOFFICE_PATH || '';
    this._checked = false;
    this._available = false;
  }

  /**
   * Jalankan proses LibreOffice dengan process-group isolation (detached) agar saat timeout
   * seluruh proses turunan (soffice + oosplash + soffice.bin) benar-benar mati bersih tanpa pernah hang!
   */
  runProcessWithHardTimeout(bin, args, { timeoutMs = 120_000, env = process.env } = {}) {
    if (this.hasCustomExec) {
      return this.execFile(bin, args, { timeout: timeoutMs, env });
    }
    return new Promise((resolve, reject) => {
      const isWin = process.platform === 'win32';
      const child = spawn(bin, args, {
        env,
        detached: !isWin,
        stdio: ['ignore', 'pipe', 'pipe']
      });
      let stdout = '';
      let stderr = '';
      let settled = false;

      child.stdout?.on('data', (d) => {
        if (stdout.length < 16_000) stdout += d.toString();
      });
      child.stderr?.on('data', (d) => {
        if (stderr.length < 16_000) stderr += d.toString();
      });

      const killTree = () => {
        try {
          if (!isWin && child.pid) {
            process.kill(-child.pid, 'SIGKILL');
          } else {
            child.kill('SIGKILL');
          }
        } catch {
          try { child.kill('SIGKILL'); } catch { /* ignore */ }
        }
      };

      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        killTree();
        const err = new Error(`Konversi melebihi batas waktu (${Math.round(timeoutMs / 1000)} detik).`);
        err.code = 'ETIMEDOUT';
        reject(err);
      }, timeoutMs);
      if (typeof timer.unref === 'function') timer.unref();

      child.on('error', (err) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(err);
      });

      child.on('close', (code, signal) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (code === 0) {
          resolve({ stdout, stderr });
        } else {
          const err = new Error(
            signal === 'SIGKILL' || code === 137
              ? 'Memori server (RAM) tidak cukup untuk mengonversi file sebesar ini sekaligus.'
              : `LibreOffice gagal (kode ${code ?? signal})${stderr ? `: ${stderr.trim().slice(0, 200)}` : ''}`
          );
          err.exitCode = code;
          err.signal = signal;
          reject(err);
        }
      });
    });
  }

  async isLibreOfficeAvailable() {
    if (this._checked) return this._available;
    this._checked = true;

    const candidates = [
      this.libreOfficePath,
      '/usr/bin/soffice',
      '/usr/bin/libreoffice',
      'soffice',
      'libreoffice',
      'C:\\Program Files\\LibreOffice\\program\\soffice.exe',
      'C:\\Program Files (x86)\\LibreOffice\\program\\soffice.exe'
    ].filter(Boolean);

    for (const bin of candidates) {
      try {
        await this.execFile(bin, ['--version'], { timeout: 6000 });
        this.libreOfficePath = bin;
        this._available = true;
        return true;
      } catch {
        // Coba kandidat berikutnya
      }
    }

    this._available = false;
    return false;
  }

  getStatusSummary() {
    return {
      libreOfficeAvailable: this._available,
      libreOfficePath: this.libreOfficePath || null,
      imageToPdfReady: true,
      splitPdfReady: true
    };
  }

  async runLibreOfficeConvert({ buffer, fileName, targetExt, inFilter = '' }) {
    const ok = await this.isLibreOfficeAvailable();
    if (!ok) {
      throw new Error('LibreOffice belum terpasang di server ini untuk konversi dokumen Office.');
    }

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wa-conv-'));
    const profileDir = path.join(tmpDir, 'lo-profile');
    const outDir = path.join(tmpDir, 'out');
    fs.mkdirSync(profileDir, { recursive: true });
    fs.mkdirSync(outDir, { recursive: true });

    try {
      const origExt = path.extname(String(fileName || '')) || '.docx';
      const base = safeBaseName(fileName, 'dokumen');
      const inputPath = path.join(tmpDir, `${base}${origExt}`);
      fs.writeFileSync(inputPath, buffer);

      const profileUri = `file://${profileDir.replace(/\\/g, '/')}`;
      const args = [
        '--headless',
        '--nologo',
        '--nodefault',
        '--nofirststartwizard',
        `-env:UserInstallation=${profileUri}`
      ];
      if (inFilter) {
        args.push(`--infilter=${inFilter}`);
      }
      args.push('--convert-to', targetExt, '--outdir', outDir, inputPath);

      console.log(`[CONVERTER] Menjalankan LibreOffice (${origExt} -> .${targetExt}, ${Math.round(buffer.length / 1024)} KB)...`);
      try {
        await this.runProcessWithHardTimeout(this.libreOfficePath, args, {
          timeoutMs: 120_000,
          env: { ...process.env, HOME: tmpDir }
        });
      } catch (err) {
        const sizeMb = (buffer.length / (1024 * 1024)).toFixed(1);
        console.error(`[CONVERTER] Gagal (${origExt} -> .${targetExt}, ${sizeMb} MB):`, err?.message || err);
        if (targetExt === 'docx' && buffer.length > 5 * 1024 * 1024) {
          throw new Error(
            `${err?.message || 'Konversi gagal.'} File PDF ini cukup besar (${sizeMb} MB). Coba pisah dulu per bagian (mis. reply file lalu ketik *"ambil halaman 1-30"*) lalu ubah ke Word agar tidak kehabisan RAM server!`
          );
        }
        throw err;
      }

      const outFiles = fs.readdirSync(outDir).filter((f) => f.toLowerCase().endsWith(`.${targetExt.toLowerCase()}`));
      if (outFiles.length === 0) {
        throw new Error(`LibreOffice selesai tanpa menghasilkan file .${targetExt}. Pastikan file sumber tidak rusak atau terkunci password.`);
      }

      const outBuffer = fs.readFileSync(path.join(outDir, outFiles[0]));
      console.log(`[CONVERTER] Berhasil: ${base}.${targetExt} (${Math.max(1, Math.round(outBuffer.length / 1024))} KB)`);
      return {
        buffer: outBuffer,
        fileName: `${base}.${targetExt}`,
        sizeKb: Math.max(1, Math.round(outBuffer.length / 1024))
      };
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  }

  /**
   * Konversi Word (.docx/.doc), PowerPoint (.pptx/.ppt), Excel (.xlsx/.xls), TXT/HTML -> PDF.
   */
  async officeToPdf({ buffer, fileName }) {
    const ext = path.extname(String(fileName || '')).toLowerCase();
    if (ext === '.pdf') {
      throw new Error('File ini sudah berformat PDF! Kalau mau ubah ke Word, bilang *"ubah ke word"*.');
    }
    if (ext && !OFFICE_TO_PDF_EXTS.has(ext) && ext !== '.csv') {
      throw new Error(`Format \`${ext}\` belum didukung untuk konversi ke PDF. Format didukung: Word (.docx/.doc), PPT (.pptx/.ppt), Excel (.xlsx/.xls), Gambar (JPG/PNG).`);
    }

    const res = await this.runLibreOfficeConvert({
      buffer,
      fileName: fileName || 'dokumen.docx',
      targetExt: 'pdf'
    });
    return {
      ...res,
      mimeType: 'application/pdf'
    };
  }

  /**
   * Konversi PDF -> Word (.docx).
   */
  async pdfToDocx({ buffer, fileName }) {
    const ext = path.extname(String(fileName || '')).toLowerCase();
    if (ext && ext !== '.pdf') {
      throw new Error(`File sumber harus berformat PDF (diterima: \`${fileName}\`).`);
    }

    const res = await this.runLibreOfficeConvert({
      buffer,
      fileName: fileName || 'dokumen.pdf',
      targetExt: 'docx',
      inFilter: 'writer_pdf_import'
    });
    return {
      ...res,
      mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
    };
  }

  /**
   * Konversi Foto / Gambar (JPG, PNG, WebP, BMP) -> PDF A4/proporsional tajam.
   */
  async imageToPdf({ buffer, fileName = 'gambar.jpg', mimeType = '' }) {
    const pdfDoc = await PDFDocument.create();
    const lowerMime = String(mimeType || '').toLowerCase();
    const lowerName = String(fileName || '').toLowerCase();

    let embedded;
    if (lowerMime.includes('png') || lowerName.endsWith('.png')) {
      embedded = await pdfDoc.embedPng(buffer);
    } else if (lowerMime.includes('jpeg') || lowerMime.includes('jpg') || /\.(?:jpe?g)$/i.test(lowerName)) {
      embedded = await pdfDoc.embedJpg(buffer);
    } else {
      // Konversi WebP/BMP/format lain ke PNG dulu via Jimp
      const img = await Jimp.read(buffer);
      const pngBuf = await img.getBuffer('image/png');
      embedded = await pdfDoc.embedPng(pngBuf);
    }

    // Skala pas ke halaman A4 (595 x 842 pt) dengan orientasi otomatis portrait/landscape
    const isLandscape = embedded.width > embedded.height;
    const pageW = isLandscape ? 842 : 595;
    const pageH = isLandscape ? 595 : 842;
    const margin = 24;
    const scale = Math.min((pageW - margin * 2) / embedded.width, (pageH - margin * 2) / embedded.height);
    const drawW = embedded.width * scale;
    const drawH = embedded.height * scale;

    const page = pdfDoc.addPage([pageW, pageH]);
    page.drawImage(embedded, {
      x: (pageW - drawW) / 2,
      y: (pageH - drawH) / 2,
      width: drawW,
      height: drawH
    });

    const outBuffer = Buffer.from(await pdfDoc.save());
    const base = safeBaseName(fileName, 'gambar');
    return {
      buffer: outBuffer,
      fileName: `${base}.pdf`,
      mimeType: 'application/pdf',
      sizeKb: Math.max(1, Math.round(outBuffer.length / 1024))
    };
  }

  /**
   * Ambil/pisah halaman tertentu dari PDF (mis. "1-3" atau "2,4,6").
   */
  async splitPdf({ buffer, fileName = 'dokumen.pdf', pageSpec }) {
    const info = await inspectPdf(buffer);
    const pages = parsePageRanges(pageSpec, info.pageCount);
    if (pages.length === 0) {
      throw new Error(`Nomor halaman "${pageSpec}" tidak valid (PDF ini memiliki ${info.pageCount} halaman).`);
    }
    const outBuffer = await extractPdfPages(buffer, pages);
    const base = safeBaseName(fileName, 'dokumen');
    const label = String(pageSpec).replace(/\s+/g, '').replace(/[^0-9,-]/g, '').slice(0, 20) || 'pisah';
    return {
      buffer: outBuffer,
      fileName: `${base}-hal-${label}.pdf`,
      mimeType: 'application/pdf',
      pageCount: pages.length,
      totalOriginalPages: info.pageCount,
      sizeKb: Math.max(1, Math.round(outBuffer.length / 1024))
    };
  }

  /**
   * Eksekusi konversi terpadu berdasarkan intent terdeteksi.
   */
  async convertByIntent({ intent, pageSpec = '', media, videoEngine = null }) {
    if (!media?.buffer) {
      throw new Error('Tidak ada file/media yang ditemukan untuk dikonversi.');
    }

    if (intent === 'image_to_pdf' || (intent === 'to_pdf' && media.kind === 'image')) {
      const res = await this.imageToPdf({
        buffer: media.buffer,
        fileName: media.fileName || 'foto.jpg',
        mimeType: media.mimeType
      });
      return {
        sendType: 'document',
        ...res,
        caption: `📄 *Gambar → PDF selesai!* (\`${res.fileName}\` · ${res.sizeKb} KB)`
      };
    }

    if (intent === 'to_pdf') {
      const res = await this.officeToPdf({
        buffer: media.buffer,
        fileName: media.fileName || 'dokumen.docx'
      });
      return {
        sendType: 'document',
        ...res,
        caption: `📄 *Konversi ke PDF selesai!* (\`${res.fileName}\` · ${res.sizeKb} KB)`
      };
    }

    if (intent === 'to_docx') {
      const res = await this.pdfToDocx({
        buffer: media.buffer,
        fileName: media.fileName || 'dokumen.pdf'
      });
      return {
        sendType: 'document',
        ...res,
        caption: `📝 *Konversi PDF → Word selesai!* (\`${res.fileName}\` · ${res.sizeKb} KB)`
      };
    }

    if (intent === 'split_pdf') {
      const res = await this.splitPdf({
        buffer: media.buffer,
        fileName: media.fileName || 'dokumen.pdf',
        pageSpec
      });
      return {
        sendType: 'document',
        ...res,
        caption: `✂️ *Pisah PDF selesai!* (${res.pageCount} dari ${res.totalOriginalPages} halaman · ${res.sizeKb} KB)`
      };
    }

    if (intent === 'video_subtitle') {
      if (!videoEngine) throw new Error('Modul Video Engine tidak aktif.');
      const res = await videoEngine.addAiSubtitles(media.buffer, {
        burnIn: true,
        baseName: media.fileName || 'video'
      });
      return {
        sendType: 'video_with_srt',
        buffer: res.videoBuffer,
        fileName: res.videoFileName,
        mimeType: 'video/mp4',
        srtBuffer: res.srtBuffer,
        srtFileName: res.srtFileName,
        caption: `🎬 *AI Auto-Subtitle selesai!* (\`${res.videoFileName}\`)`
      };
    }

    if (intent === 'to_mp3') {
      if (!videoEngine) throw new Error('Modul Video Engine tidak aktif.');
      const res = await videoEngine.extractMp3(media.buffer, media.fileName || 'audio');
      return {
        sendType: 'audio',
        buffer: res.buffer,
        fileName: res.fileName,
        mimeType: res.mimeType,
        sizeKb: Math.max(1, Math.round(res.buffer.length / 1024)),
        caption: `🎵 *Ekstrak Audio MP3 selesai!* (\`${res.fileName}\`)`
      };
    }

    if (intent === 'compress_video') {
      if (!videoEngine) throw new Error('Modul Video Engine tidak aktif.');
      const res = await videoEngine.compressVideo(media.buffer, media.fileName || 'video');
      return {
        sendType: 'video',
        buffer: res.buffer,
        fileName: res.fileName,
        mimeType: 'video/mp4',
        sizeKb: res.compressedKb,
        caption: `🗜️ *Video dikompres:* ${res.originalKb} KB → *${res.compressedKb} KB* (720p)`
      };
    }

    throw new Error(`Jenis konversi "${intent}" belum dikenali.`);
  }
}
