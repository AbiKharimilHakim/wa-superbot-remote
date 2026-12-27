/**
 * Utilitas olah file lokal di server (100% Node.js, tanpa aplikasi desktop):
 * - Inspeksi, gabung, & pisah halaman PDF (pdf-lib)
 * - Baca daftar isi & buat arsip ZIP (adm-zip)
 */

import { PDFDocument } from 'pdf-lib';
import AdmZip from 'adm-zip';

export async function inspectPdf(buffer) {
  const pdf = await PDFDocument.load(buffer, { ignoreEncryption: true });
  return {
    pageCount: pdf.getPageCount(),
    sizeKb: Number((buffer.length / 1024).toFixed(1)),
    title: pdf.getTitle() || '',
    author: pdf.getAuthor() || ''
  };
}

export async function mergePdfBuffers(buffers) {
  const merged = await PDFDocument.create();
  for (const buf of buffers) {
    const src = await PDFDocument.load(buf, { ignoreEncryption: true });
    const pages = await merged.copyPages(src, src.getPageIndices());
    for (const p of pages) merged.addPage(p);
  }
  return Buffer.from(await merged.save({ useObjectStreams: true }));
}

export async function extractPdfPages(buffer, oneBasedPages) {
  const src = await PDFDocument.load(buffer, { ignoreEncryption: true });
  const total = src.getPageCount();
  const validIndices = [...new Set(oneBasedPages)]
    .map((n) => Number(n) - 1)
    .filter((i) => Number.isInteger(i) && i >= 0 && i < total);

  if (validIndices.length === 0) {
    throw new Error(`Nomor halaman tidak valid (dokumen memiliki ${total} halaman).`);
  }

  const out = await PDFDocument.create();
  const copied = await out.copyPages(src, validIndices);
  for (const p of copied) out.addPage(p);
  return Buffer.from(await out.save({ useObjectStreams: true }));
}

export function inspectZipBuffer(buffer) {
  const zip = new AdmZip(buffer);
  return zip.getEntries().map((e) => ({
    name: e.entryName,
    isDirectory: e.isDirectory,
    sizeKb: Number((e.header.size / 1024).toFixed(1))
  }));
}

export function createZipBuffer(files = []) {
  const zip = new AdmZip();
  for (const f of files) {
    zip.addFile(f.name, Buffer.isBuffer(f.buffer) ? f.buffer : Buffer.from(String(f.buffer || ''), 'utf8'));
  }
  return zip.toBuffer();
}
