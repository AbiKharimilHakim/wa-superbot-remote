import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import AdmZip from 'adm-zip';

import { LocalStore } from '../src/core/store.js';
import { ApprovalGate } from '../src/core/approvalGate.js';
import { MenuManager } from '../src/core/menuManager.js';
import { WatcherEngine } from '../src/core/watcherEngine.js';
import { SuperBotRouter } from '../src/core/router.js';
import { IosBridge } from '../src/modules/iosBridge/iosBridge.js';
import {
  buildPptxBuffer,
  buildDocxBuffer,
  parseCsvText,
  analyzeTabularBuffer,
  buildChartHtml
} from '../src/modules/creativeStudio/docGenerator.js';
import {
  parseFigmaUrl,
  buildVisualDesignHtml
} from '../src/modules/creativeStudio/designStudio.js';
import {
  normalizeTimestamp,
  sanitizeSrtContent
} from '../src/modules/creativeStudio/videoEngine.js';
import { CreativeStudio, FileConverter } from '../src/modules/creativeStudio/creativeStudio.js';
import { detectConversionIntent, parsePageRanges } from '../src/modules/creativeStudio/fileConverter.js';
import { PDFDocument } from 'pdf-lib';
import { inspectPdf } from '../src/modules/googleHub/fileProcessor.js';
import { WaComms } from '../src/modules/waComms/waComms.js';

function makeTempStore() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wa-superbot-p5-'));
  return {
    dir,
    store: new LocalStore(dir),
    cleanup: () => fs.rmSync(dir, { recursive: true, force: true })
  };
}

test('Phase 5 DocGenerator: builds valid PPTX & DOCX zip archives and analyzes CSV + Chart HTML', async () => {
  // 1. PPTX valid (ZIP containing ppt/slides/slide1.xml)
  const pptx = await buildPptxBuffer({
    title: 'Analisis Data Penjualan 2027',
    subtitle: 'Presentasi Data Science',
    theme: 'emerald',
    slides: [
      { heading: 'Ringkasan Eksekutif', bullets: ['Pertumbuhan 35%', 'Retensi naik'] },
      { heading: 'Rekomendasi', bullets: ['Fokus segmen mahasiswa', 'Otomasi dashboard'] }
    ]
  });
  assert.equal(pptx.slideCount, 3);
  assert.match(pptx.fileName, /\.pptx$/);
  const pptZip = new AdmZip(pptx.buffer);
  const pptNames = pptZip.getEntries().map((e) => e.entryName);
  assert.ok(pptNames.some((n) => n.includes('ppt/slides/slide1.xml')));
  assert.ok(pptNames.some((n) => n.includes('ppt/slides/slide3.xml')));

  // 2. DOCX valid (ZIP containing word/document.xml)
  const docx = await buildDocxBuffer({
    title: 'Laporan Praktikum Basis Data',
    subtitle: 'UPN Veteran Jawa Timur',
    sections: [
      { heading: '1. Pendahuluan', paragraphs: ['SQL digunakan untuk query relasional.'], bullets: ['SELECT', 'JOIN'] }
    ]
  });
  assert.equal(docx.sectionCount, 1);
  assert.match(docx.fileName, /\.docx$/);
  const docZip = new AdmZip(docx.buffer);
  assert.ok(docZip.getEntries().some((e) => e.entryName === 'word/document.xml'));

  // 3. CSV parsing, statistical aggregation, & Chart HTML builder
  const csv = [
    'Kategori,Penjualan,Kota',
    'Kopi,150000,Surabaya',
    'Teh,80000,Surabaya',
    'Kopi,200000,Malang',
    'Matcha,120000,Jakarta'
  ].join('\n');
  const parsed = parseCsvText(csv);
  assert.equal(parsed.rows.length, 4);

  const analysis = await analyzeTabularBuffer(Buffer.from(csv, 'utf8'), 'penjualan.csv');
  assert.equal(analysis.rowCount, 4);
  assert.equal(analysis.columnCount, 3);
  const salesStat = analysis.columnStats.find((c) => c.name === 'Penjualan');
  assert.equal(salesStat.type, 'numeric');
  assert.equal(salesStat.sum, 550000);
  assert.equal(salesStat.max, 200000);
  assert.ok(analysis.chartSpec);
  assert.equal(analysis.chartSpec.series[0].label, 'Kopi');
  assert.equal(analysis.chartSpec.series[0].value, 350000);

  const html = buildChartHtml(analysis.chartSpec);
  assert.match(html, /Total Penjualan per Kategori/);
  assert.match(html, /350\.000/);
});

test('Phase 5 DesignStudio & VideoEngine helpers: Figma URL parser, Visual HTML, Timestamps, & SRT validator', () => {
  const fig = parseFigmaUrl('https://www.figma.com/design/AbCdEf123456/Landing-Page?node-id=12-345');
  assert.equal(fig.fileKey, 'AbCdEf123456');
  assert.equal(fig.nodeId, '12:345');

  const posterHtml = buildVisualDesignHtml({
    format: 'poster',
    headline: 'Bootcamp Data Science',
    bullets: ['SQL & Python', 'Dashboard Power BI'],
    cta: 'Daftar Gratis'
  });
  assert.match(posterHtml, /width: 1080px/);
  assert.match(posterHtml, /Bootcamp Data Science/);

  assert.equal(normalizeTimestamp('15'), '00:00:15');
  assert.equal(normalizeTimestamp('01:25'), '00:01:25');
  assert.throws(() => normalizeTimestamp('invalid'), /tidak valid/i);

  const validSrt = sanitizeSrtContent('```srt\n1\n00:00:00,000 --> 00:00:02,500\nHalo bosku!\n```');
  assert.match(validSrt, /00:00:00,000 --> 00:00:02,500/);
  assert.equal(sanitizeSrtContent('bukan subtitle'), '');
});

test('Phase 5 CreativeStudio end-to-end: /pptx, /docx, /desain, /konten, /brand, /figma, /handoff, & /publish YA Gate', async () => {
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
      iosBridgeToken: 'tok-p5',
      figmaAccessToken: 'fig-tok-123',
      githubToken: 'ghp-tok-123',
      githubBlogRepo: 'user/portfolio-blog'
    };

    const fakeFetch = async (url, opts) => {
      if (url.includes('api.figma.com/v1/files/')) {
        return {
          ok: true,
          json: async () => ({
            name: 'Portfolio UI',
            document: { children: [{ id: '0:1', name: 'Hero', children: [{ id: '1:2', name: 'Banner', type: 'FRAME' }] }] }
          })
        };
      }
      if (url.includes('api.github.com/repos/user/portfolio-blog/contents/')) {
        if (opts?.method === 'PUT') {
          return {
            ok: true,
            json: async () => ({ content: { html_url: 'https://github.com/user/portfolio-blog/blob/main/posts/test.md' } })
          };
        }
        return { ok: false, status: 404 };
      }
      return { ok: false, status: 404 };
    };

    const mockBrowserCloud = {
      isChromiumAvailable: () => true,
      getStatusSummary: () => ({ chromiumAvailable: true, watchCount: 0 }),
      renderHtmlToPng: async () => Buffer.from('FAKE_PNG_DATA')
    };
    const iosBridge = new IosBridge({ config, store });
    const creativeStudio = new CreativeStudio({
      config,
      store,
      browserCloud: mockBrowserCloud,
      brain: { isConfigured: () => false },
      iosBridge,
      fetchImpl: fakeFetch,
      execFileImpl: async () => ({ stdout: 'ffmpeg version 6.1', stderr: '' })
    });
    await creativeStudio.init();

    const sentDocs = [];
    const sentImgs = [];
    const router = new SuperBotRouter({
      config,
      store,
      sheets: { isConfigured: () => false },
      brain: { isConfigured: () => false },
      approvalGate: new ApprovalGate(store),
      menuManager: new MenuManager(),
      watcher: new WatcherEngine({ config, store, sheets: { isConfigured: () => false } }),
      iosBridge,
      browserCloud: mockBrowserCloud,
      creativeStudio,
      sendDocumentToChat: async (_jid, doc) => sentDocs.push(doc),
      sendImageToChat: async (_jid, img) => sentImgs.push(img),
      getConnectionState: () => 'connected'
    });

    const send = (text) =>
      router.route({
        chatJid: '6281200000001@s.whatsapp.net',
        inspected: { kind: 'text', text, hasMedia: false, quoted: null },
        downloadMedia: async () => ({ ok: false })
      });

    assert.match(await send('/status'), /FASE 5/);
    assert.match(await send('/status'), /CreativeStudio: 🟢/);

    assert.match(await send('/pptx Pengenalan AI | 5 | purple'), /\.pptx/);
    assert.equal(sentDocs.length, 1);
    assert.match(sentDocs[0].fileName, /\.pptx$/);

    assert.match(await send('/docx Proposal Lomba Data | proposal'), /\.docx/);
    assert.equal(sentDocs.length, 2);
    assert.match(sentDocs[1].fileName, /\.docx$/);

    assert.match(await send('/desain poster Bootcamp AI Gratis'), /desain PNG/);
    assert.equal(sentImgs.length, 1);

    assert.match(await send('/brand set DataWithMe | @datawithme | Learn AI | #0F172A | #10B981'), /Brand Kit diperbarui/);
    assert.match(await send('/konten linkedin Tips SQL untuk Pemula'), /DRAF KONTEN LINKEDIN/);
    assert.match(await send('/figma https://www.figma.com/design/AbCdEf123456/Portfolio'), /Portfolio UI/);
    assert.match(await send('/handoff capcut Caption Reels baru'), /CapCut/);

    // /publish wajib melewati Level 2 Approval YA!
    const askApproval = await send('/publish Artikel Data Science | # Halo Dunia');
    assert.match(askApproval, /KONFIRMASI/i);
    const confirmed = await send('YA');
    assert.match(confirmed, /github\.com\/user\/portfolio-blog/);
  } finally {
    cleanup();
  }
});

test('FileConverter: intent detector, imageToPdf, splitPdf, LibreOffice officeToPdf/pdfToDocx, & grup @tag convert', async () => {
  const { store, cleanup } = makeTempStore();
  try {
    // 1. Intent detector & page range parser
    assert.deepEqual(parsePageRanges('1-2, 4, 2', 10), [1, 2, 4]);
    assert.equal(detectConversionIntent('@628111 ubah ke pdf', { mediaKind: 'document', fileName: 'Makalah.docx' })?.intent, 'to_pdf');
    assert.equal(detectConversionIntent('tolong jadikan pdf jangan ubah isinya', { mediaKind: 'document', fileName: 'Makalah.docx' })?.intent, 'to_pdf');
    assert.equal(detectConversionIntent('rubah jadi word dong', { mediaKind: 'document', fileName: 'Laporan.pdf' })?.intent, 'to_docx');
    assert.equal(detectConversionIntent('jadikan word aja tapi jangan ubah apapun', { mediaKind: 'document', fileName: 'Laporan.pdf' })?.intent, 'to_docx');
    assert.equal(detectConversionIntent('jadiin pdf', { mediaKind: 'image', fileName: 'foto.jpg' })?.intent, 'image_to_pdf');
    assert.deepEqual(
      detectConversionIntent('ambil halaman 1-3', { mediaKind: 'document', fileName: 'Buku.pdf' }),
      { intent: 'split_pdf', pageSpec: '1-3' }
    );
    assert.equal(detectConversionIntent('ekstrak jadi mp3', { mediaKind: 'video', fileName: 'klip.mp4' })?.intent, 'to_mp3');

    // 2. Mock LibreOffice execFileImpl yang menulis file hasil konversi ke --outdir
    const mockExecFile = async (_bin, args) => {
      if (args.includes('--version')) return { stdout: 'LibreOffice 24.8', stderr: '' };
      const outIdx = args.indexOf('--outdir');
      const convIdx = args.indexOf('--convert-to');
      if (outIdx >= 0 && convIdx >= 0) {
        const outDir = args[outIdx + 1];
        const ext = args[convIdx + 1];
        const srcFile = args[args.length - 1];
        const stem = path.basename(srcFile, path.extname(srcFile));
        fs.writeFileSync(path.join(outDir, `${stem}.${ext}`), Buffer.from(`MOCK_${ext.toUpperCase()}_CONTENT`));
      }
      return { stdout: '', stderr: '' };
    };

    const converter = new FileConverter({ execFileImpl: mockExecFile });
    assert.equal(await converter.isLibreOfficeAvailable(), true);

    const pdfFromWord = await converter.officeToPdf({
      buffer: Buffer.from('FAKE_DOCX'),
      fileName: 'Laporan Akhir.docx'
    });
    assert.equal(pdfFromWord.fileName, 'Laporan_Akhir.pdf');
    assert.equal(pdfFromWord.mimeType, 'application/pdf');

    const wordFromPdf = await converter.pdfToDocx({
      buffer: Buffer.from('%PDF-1.4'),
      fileName: 'Tugas.pdf'
    });
    assert.equal(wordFromPdf.fileName, 'Tugas.docx');

    // 3. Real imageToPdf (1x1 PNG -> PDF valid 1 halaman)
    const tinyPng = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
      'base64'
    );
    const imgPdf = await converter.imageToPdf({ buffer: tinyPng, fileName: 'catatan.png', mimeType: 'image/png' });
    assert.equal(imgPdf.fileName, 'catatan.pdf');
    assert.equal((await inspectPdf(imgPdf.buffer)).pageCount, 1);

    // 4. Real splitPdf (3 halaman -> ambil halaman 1,3 -> 2 halaman)
    const threePageDoc = await PDFDocument.create();
    threePageDoc.addPage([300, 400]);
    threePageDoc.addPage([300, 400]);
    threePageDoc.addPage([300, 400]);
    const threePageBuf = Buffer.from(await threePageDoc.save());
    const splitRes = await converter.splitPdf({ buffer: threePageBuf, fileName: 'Modul.pdf', pageSpec: '1,3' });
    assert.equal(splitRes.pageCount, 2);
    assert.equal((await inspectPdf(splitRes.buffer)).pageCount, 2);

    // 5. End-to-end di Grup @tag: swipe-reply file Word -> "@bot ubah ke pdf" -> langsung kirim PDF ke grup
    const config = { timezone: 'Asia/Jakarta', maxMediaMb: 25 };
    const waComms = new WaComms({ config, store, sendRawMessage: async () => {}, sendRawDocument: async () => {} });
    const creativeStudio = new CreativeStudio({ config, store, execFileImpl: mockExecFile });
    await creativeStudio.init();

    const groupSentDocs = [];
    const router = new SuperBotRouter({
      config,
      store,
      sheets: { isConfigured: () => false },
      brain: { isConfigured: () => false },
      approvalGate: new ApprovalGate(store),
      menuManager: new MenuManager(),
      watcher: new WatcherEngine({ config, store, sheets: { isConfigured: () => false } }),
      waComms,
      creativeStudio,
      sendDocumentToChat: async (jid, doc) => groupSentDocs.push({ jid, doc }),
      getConnectionState: () => 'connected'
    });

    const grpReply = await router.handleGroupMention({
      groupJid: '120363999@g.us',
      groupName: 'pohon biji satu',
      senderName: 'Naila',
      inspected: {
        kind: 'text',
        text: '@62899112233 ubah ke pdf dong',
        hasMedia: false,
        quoted: {
          hasMedia: true,
          media: { kind: 'document', fileName: 'Makalah Kelompok.docx', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' }
        }
      },
      downloadQuotedMedia: async () => ({
        ok: true,
        kind: 'document',
        fileName: 'Makalah Kelompok.docx',
        mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        buffer: Buffer.from('FAKE_DOCX'),
        cleanup: () => {}
      })
    });
    assert.equal(grpReply, null);
    assert.equal(groupSentDocs.length, 1);
    assert.equal(groupSentDocs[0].jid, '120363999@g.us');
    assert.equal(groupSentDocs[0].doc.fileName, 'Makalah_Kelompok.pdf');
    assert.equal(groupSentDocs[0].doc.mimeType, 'application/pdf');

    // 6. Anti-Slop & Reference Style-Match: ekstrak palet hex dari foto referensi + tidak ada watermark SuperBot!
    const { extractStyleFromReference, STYLE_PRESETS } = await import('../src/modules/creativeStudio/styleEngine.js');
    assert.ok(STYLE_PRESETS.editorial_paper && STYLE_PRESETS.swiss_bold && STYLE_PRESETS.studio_mono);

    const mockVisionBrain = {
      isConfigured: () => true,
      model: 'gemini-3.5-flash-lite',
      createWithFallback: async () => ({
        response: {
          output_text: JSON.stringify({
            mode: 'light',
            layout: 'swiss_grid',
            fontVibe: 'sans',
            bgColor: '#FAF7F2',
            surfaceColor: '#EFEAE1',
            cardColor: '#FFFFFF',
            textColor: '#141414',
            mutedColor: '#555555',
            accentColor: '#E11D48',
            accentSoft: '#FFE4E6',
            accentTextColor: '#FFFFFF',
            borderColor: '#141414',
            moodDescription: 'Swiss minimal cerah aksen merah muda tegas',
            copyTone: 'lugas'
          })
        }
      })
    };
    const extracted = await extractStyleFromReference({
      brain: mockVisionBrain,
      referenceMedia: { base64: tinyPng.toString('base64'), mimeType: 'image/png' }
    });
    assert.equal(extracted.fromReference, true);
    assert.equal(extracted.accentColor, '#E11D48');
    assert.equal(extracted.layout, 'swiss_grid');

    const { buildVisualDesignHtml } = await import('../src/modules/creativeStudio/designStudio.js');
    const html = buildVisualDesignHtml({
      format: 'poster',
      headline: 'Normalisasi Basis Data 3NF',
      bullets: ['Hilangkan redundansi kolom', 'Pisahkan ketergantungan transitif'],
      style: extracted
    });
    assert.ok(html.includes('#E11D48'));
    assert.ok(!html.includes('SuperBot Creative Studio'));

    // 7. Editor Gambar/TTD di dalam .docx (tanpa mengubah 1 huruf pun isi surat!)
    const { editDocxImage, inspectDocxImages } = await import('../src/modules/creativeStudio/docxImageEditor.js');
    const AdmZip = (await import('adm-zip')).default;
    const mockZip = new AdmZip();
    const mockDocXml = [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">',
      '<w:body>',
      '<w:p><w:r><w:t>Pemohon, Data</w:t></w:r></w:p>',
      '<w:p><w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="2160000" cy="1440000"/><wp:docPr id="1" name="TTD Pemohon"/><wp:cNvGraphicFramePr/><a:graphic><a:graphicData><a:xfrm><a:ext cx="2160000" cy="1440000"/></a:xfrm></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>',
      '<w:p><w:r><w:t>Siti Rahma</w:t></w:r></w:p>',
      '</w:body></w:document>'
    ].join('');
    mockZip.addFile('word/document.xml', Buffer.from(mockDocXml, 'utf8'));
    const mockDocxBuf = mockZip.toBuffer();

    const imgsBefore = inspectDocxImages(mockDocxBuf);
    assert.equal(imgsBefore.length, 1);
    assert.equal(imgsBefore[0].widthCm, 6);
    assert.equal(imgsBefore[0].mode, 'inline');

    const edited = editDocxImage({
      buffer: mockDocxBuf,
      fileName: 'Surat Rekomendasi.docx',
      targetQuery: 'Siti',
      widthCm: 3,
      wrapMode: 'behind',
      offsetYCm: 0.5
    });
    assert.equal(edited.ok, true);
    assert.equal(edited.fileName, 'Surat Rekomendasi-rapi.docx');
    assert.equal(edited.afterSizeCm, '3.00 × 2.00 cm');

    const imgsAfter = inspectDocxImages(edited.buffer);
    assert.equal(imgsAfter[0].widthCm, 3);
    assert.equal(imgsAfter[0].mode, 'behind');
    const outXml = new AdmZip(edited.buffer).getEntry('word/document.xml').getData().toString('utf8');
    assert.ok(outXml.includes('Pemohon, Data'));
    assert.ok(outXml.includes('Siti Rahma'));
    assert.ok(outXml.includes('<wp:wrapNone/>'));
    assert.ok(outXml.includes('behindDoc="1"'));
  } finally {
    cleanup();
  }
});
