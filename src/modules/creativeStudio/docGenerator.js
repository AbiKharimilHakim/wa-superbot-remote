/**
 * Tahap 5 — Document, Presentation & Data Analytics Suite:
 * 1. Generator PowerPoint (.pptx) modern siap pakai (via `pptxgenjs`)
 * 2. Generator Dokumen Word (.docx) terstruktur (via `docx`)
 * 3. Analisis CSV / Excel (.csv, .xlsx) deterministik + Grafik PNG tajam (via `exceljs` + Chromium HTML/SVG render)
 */

import PptxGenJS from 'pptxgenjs';
import ExcelJS from 'exceljs';
import {
  Document,
  Packer,
  Paragraph,
  TextRun,
  HeadingLevel,
  AlignmentType,
  BorderStyle,
  Table,
  TableRow,
  TableCell,
  WidthType,
  ShadingType
} from 'docx';
import {
  ANTI_SLOP_COPY_RULES,
  extractStyleFromReference,
  resolveStyleSpec,
  stripHash
} from './styleEngine.js';

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function slugifyFileName(raw, fallback = 'dokumen') {
  const s = String(raw || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return s || fallback;
}

/**
 * Bangun file PowerPoint (.pptx) bergaya editorial/studio dengan layout bervariasi (Anti-AI-Slop).
 * Mendukung 5 variasi layout slide (bento_cards, two_column, big_stat, editorial_split, clean_list)
 * dan palet warna custom dari foto referensi!
 */
export async function buildPptxBuffer({
  title = 'Presentasi',
  subtitle = '',
  author = '',
  theme = 'editorial_paper',
  style = null,
  slides = []
} = {}) {
  const spec = resolveStyleSpec(style || theme || 'editorial_paper');
  const bg = stripHash(spec.bgColor, 'F7F4ED');
  const surface = stripHash(spec.surfaceColor, 'EFECE3');
  const card = stripHash(spec.cardColor, 'FFFFFF');
  const ink = stripHash(spec.textColor, '161614');
  const muted = stripHash(spec.mutedColor, '5C584F');
  const accent = stripHash(spec.accentColor, 'C2410C');
  const accentText = stripHash(spec.accentTextColor, 'FFFFFF');
  const border = stripHash(spec.borderColor, 'D6D1C4');
  const displayFont = spec.fontVibe === 'serif' ? 'Georgia' : 'Calibri';
  const bodyFont = 'Calibri';

  const pptx = new PptxGenJS();
  pptx.layout = 'LAYOUT_WIDE'; // 13.333 x 7.5 in (16:9)
  if (author) pptx.author = author;
  pptx.title = String(title).slice(0, 120);

  // Slide 1: Cover Editorial Bersih (bukan gradasi gelap murahan)
  const cover = pptx.addSlide();
  cover.background = { color: bg };
  cover.addShape(pptx.ShapeType.rect, { x: 0, y: 0, w: 0.28, h: 7.5, fill: { color: accent } });
  cover.addShape(pptx.ShapeType.rect, { x: 0.9, y: 1.35, w: 1.2, h: 0.08, fill: { color: accent } });
  cover.addText(String(title || 'Presentasi').slice(0, 120), {
    x: 0.9,
    y: 1.65,
    w: 11.4,
    h: 2.5,
    fontSize: 40,
    bold: true,
    color: ink,
    fontFace: displayFont,
    valign: 'top'
  });
  if (subtitle) {
    cover.addText(String(subtitle).slice(0, 190), {
      x: 0.9,
      y: 4.35,
      w: 10.2,
      h: 1.1,
      fontSize: 18,
      color: muted,
      fontFace: bodyFont
    });
  }
  cover.addShape(pptx.ShapeType.rect, { x: 0.9, y: 6.35, w: 11.5, h: 0.02, fill: { color: border } });
  cover.addText([author, new Date().toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' })].filter(Boolean).join('  ·  '), {
    x: 0.9,
    y: 6.55,
    w: 11.5,
    h: 0.4,
    fontSize: 12,
    color: muted,
    fontFace: bodyFont
  });

  // Slide Isi dengan variasi layout ritmis
  const safeSlides = Array.isArray(slides) && slides.length > 0
    ? slides
    : [{ heading: 'Ringkasan Utama', layout: 'bento_cards', bullets: ['Latar belakang topik', 'Analisis utama', 'Kesimpulan & langkah lanjut'] }];

  const layoutCycle = ['editorial_split', 'bento_cards', 'two_column', 'clean_list'];

  safeSlides.slice(0, 18).forEach((s, idx) => {
    const sl = pptx.addSlide();
    sl.background = { color: bg };

    const bullets = Array.isArray(s.bullets)
      ? s.bullets.map((b) => String(b || '').replace(/^[-•*]\s*/, '').trim()).filter(Boolean).slice(0, 6)
      : String(s.body || '').split('\n').map((b) => b.replace(/^[-•*]\s*/, '').trim()).filter(Boolean).slice(0, 6);

    const chosenLayout = s.statValue
      ? 'big_stat'
      : ['editorial_split', 'bento_cards', 'two_column', 'clean_list'].includes(s.layout)
        ? s.layout
        : layoutCycle[idx % layoutCycle.length];

    // Header minimalis: garis tipis + nomor slide aksen + judul tipografis bersih
    sl.addText(String(idx + 1).padStart(2, '0'), {
      x: 0.7,
      y: 0.45,
      w: 0.75,
      h: 0.55,
      fontSize: 16,
      bold: true,
      color: accent,
      fontFace: displayFont,
      valign: 'middle'
    });
    sl.addText(String(s.heading || `Bagian ${idx + 1}`).slice(0, 90), {
      x: 1.4,
      y: 0.4,
      w: 11.2,
      h: 0.65,
      fontSize: 26,
      bold: true,
      color: ink,
      fontFace: displayFont,
      valign: 'middle'
    });
    sl.addShape(pptx.ShapeType.rect, { x: 0.7, y: 1.18, w: 11.9, h: 0.02, fill: { color: border } });

    if (chosenLayout === 'big_stat' && s.statValue) {
      // Kiri: Angka/Highlight Besar, Kanan: Penjelasan poin
      sl.addShape(pptx.ShapeType.rect, { x: 0.7, y: 1.65, w: 4.4, h: 4.85, fill: { color: surface }, line: { color: border, width: 1 } });
      sl.addShape(pptx.ShapeType.rect, { x: 0.7, y: 1.65, w: 4.4, h: 0.1, fill: { color: accent } });
      sl.addText(String(s.statValue).slice(0, 22), {
        x: 1.0, y: 2.35, w: 3.8, h: 1.5, fontSize: 52, bold: true, color: accent, fontFace: displayFont, valign: 'middle'
      });
      sl.addText(String(s.statLabel || '').slice(0, 110), {
        x: 1.0, y: 4.0, w: 3.8, h: 1.8, fontSize: 16, color: ink, fontFace: bodyFont, valign: 'top'
      });
      const runs = bullets.map((b) => ({
        text: b,
        options: { bullet: { indent: 18 }, paraSpaceAfter: 14, fontSize: 17, color: ink, fontFace: bodyFont }
      }));
      if (runs.length > 0) {
        sl.addText(runs, { x: 5.5, y: 1.75, w: 7.1, h: 4.75, valign: 'top' });
      }
    } else if (chosenLayout === 'bento_cards' && bullets.length >= 2) {
      // Grid kartu bernomor (2x2 atau 3 kolom)
      const items = bullets.slice(0, 4);
      const cols = items.length === 3 ? 3 : 2;
      const rows = Math.ceil(items.length / cols);
      const gap = 0.3;
      const cardW = (11.9 - gap * (cols - 1)) / cols;
      const cardH = rows === 1 ? 4.4 : 2.28;
      items.forEach((b, bi) => {
        const col = bi % cols;
        const row = Math.floor(bi / cols);
        const cx = 0.7 + col * (cardW + gap);
        const cy = 1.65 + row * (cardH + gap);
        sl.addShape(pptx.ShapeType.rect, { x: cx, y: cy, w: cardW, h: cardH, fill: { color: card }, line: { color: border, width: 1 } });
        sl.addShape(pptx.ShapeType.rect, { x: cx, y: cy, w: 0.08, h: cardH, fill: { color: accent } });
        sl.addText(String(bi + 1).padStart(2, '0'), {
          x: cx + 0.25, y: cy + 0.2, w: 0.8, h: 0.4, fontSize: 14, bold: true, color: accent, fontFace: displayFont
        });
        sl.addText(b, {
          x: cx + 0.25, y: cy + 0.65, w: cardW - 0.5, h: cardH - 0.85, fontSize: items.length <= 3 ? 17 : 15, color: ink, fontFace: bodyFont, valign: 'top'
        });
      });
    } else if (chosenLayout === 'two_column' && bullets.length >= 2) {
      const mid = Math.ceil(bullets.length / 2);
      const left = bullets.slice(0, mid);
      const right = bullets.slice(mid);
      sl.addShape(pptx.ShapeType.rect, { x: 0.7, y: 1.65, w: 5.75, h: 4.85, fill: { color: surface }, line: { color: border, width: 1 } });
      sl.addShape(pptx.ShapeType.rect, { x: 6.85, y: 1.65, w: 5.75, h: 4.85, fill: { color: card }, line: { color: border, width: 1 } });
      sl.addText(
        left.map((b) => ({ text: b, options: { bullet: { indent: 16 }, paraSpaceAfter: 14, fontSize: 16, color: ink, fontFace: bodyFont } })),
        { x: 1.0, y: 1.95, w: 5.15, h: 4.3, valign: 'top' }
      );
      sl.addText(
        right.map((b) => ({ text: b, options: { bullet: { indent: 16 }, paraSpaceAfter: 14, fontSize: 16, color: ink, fontFace: bodyFont } })),
        { x: 7.15, y: 1.95, w: 5.15, h: 4.3, valign: 'top' }
      );
    } else if (chosenLayout === 'editorial_split' && bullets.length >= 1) {
      // Kiri: Poin utama/ringkasan penekanan, Kanan: daftar poin rapi ber-garis
      sl.addShape(pptx.ShapeType.rect, { x: 0.7, y: 1.65, w: 4.3, h: 4.85, fill: { color: accent } });
      sl.addText(String(s.lead || bullets[0]).slice(0, 180), {
        x: 1.05, y: 2.0, w: 3.6, h: 4.1, fontSize: 21, bold: true, color: accentText, fontFace: displayFont, valign: 'middle'
      });
      const rest = s.lead ? bullets : bullets.slice(1);
      const list = rest.length > 0 ? rest : bullets;
      const rowH = Math.min(1.15, 4.7 / Math.max(1, list.length));
      list.forEach((b, bi) => {
        const y = 1.7 + bi * rowH;
        sl.addText(String(bi + 1).padStart(2, '0'), {
          x: 5.4, y, w: 0.55, h: rowH - 0.1, fontSize: 14, bold: true, color: accent, fontFace: displayFont, valign: 'top'
        });
        sl.addText(b, {
          x: 6.0, y, w: 6.6, h: rowH - 0.1, fontSize: 16, color: ink, fontFace: bodyFont, valign: 'top'
        });
        if (bi < list.length - 1) {
          sl.addShape(pptx.ShapeType.rect, { x: 5.4, y: y + rowH - 0.12, w: 7.2, h: 0.015, fill: { color: border } });
        }
      });
    } else {
      // Clean editorial list dengan margin lega
      const runs = bullets.map((b) => ({
        text: b,
        options: { bullet: { indent: 20 }, paraSpaceAfter: 14, fontSize: bullets.length > 5 ? 16 : 18, color: ink, fontFace: bodyFont }
      }));
      if (runs.length > 0) {
        sl.addText(runs, { x: 0.9, y: 1.75, w: 11.5, h: 4.7, valign: 'top' });
      }
    }

    if (s.note) {
      sl.addNotes(String(s.note).slice(0, 1000));
    }

    // Footer tipis
    sl.addText(`${String(title).slice(0, 64)}`, {
      x: 0.7,
      y: 6.95,
      w: 9.0,
      h: 0.35,
      fontSize: 10,
      color: muted,
      fontFace: bodyFont
    });
    sl.addText(`${idx + 2} / ${safeSlides.length + 1}`, {
      x: 11.2,
      y: 6.95,
      w: 1.4,
      h: 0.35,
      fontSize: 10,
      color: muted,
      fontFace: bodyFont,
      align: 'right'
    });
  });

  const out = await pptx.write({ outputType: 'nodebuffer' });
  const fileName = `${slugifyFileName(title, 'presentasi')}.pptx`;
  return {
    buffer: Buffer.isBuffer(out) ? out : Buffer.from(out),
    fileName,
    slideCount: safeSlides.length + 1,
    styleUsed: spec.label,
    matchedFromReference: Boolean(spec.fromReference),
    mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation'
  };
}

/**
 * Bangun file Word (.docx) terstruktur rapi gaya editorial/akademik bersih (tanpa watermark bot).
 * Mendukung paragraf, bullet, kotak sorotan (callout), dan tabel terstruktur!
 */
export async function buildDocxBuffer({
  title = 'Dokumen',
  subtitle = '',
  style = null,
  sections = []
} = {}) {
  const spec = resolveStyleSpec(style || 'editorial_paper');
  const accentHex = stripHash(spec.accentColor, 'C2410C');
  const softHex = stripHash(spec.surfaceColor, 'F3F4F6');
  const inkHex = '171717';
  const mutedHex = '52525B';

  const children = [
    new Paragraph({
      children: [
        new TextRun({ text: String(title || 'Dokumen'), bold: true, size: 40, color: inkHex })
      ],
      spacing: { after: 100 }
    })
  ];

  if (subtitle) {
    children.push(
      new Paragraph({
        children: [
          new TextRun({ text: String(subtitle), italics: true, color: mutedHex, size: 22 })
        ],
        spacing: { after: 260 },
        border: {
          bottom: { color: accentHex, space: 8, style: BorderStyle.SINGLE, size: 12 }
        }
      })
    );
  }

  const safeSections = Array.isArray(sections) && sections.length > 0
    ? sections
    : [{ heading: '1. Pendahuluan', paragraphs: ['Ringkasan utama dokumen.'] }];

  for (const sec of safeSections.slice(0, 25)) {
    if (sec.heading) {
      children.push(
        new Paragraph({
          children: [new TextRun({ text: String(sec.heading), bold: true, size: 28, color: accentHex })],
          heading: HeadingLevel.HEADING_1,
          spacing: { before: 280, after: 120 }
        })
      );
    }
    for (const p of sec.paragraphs || []) {
      const txt = String(p || '').trim();
      if (!txt) continue;
      children.push(
        new Paragraph({
          children: [new TextRun({ text: txt, size: 22, color: inkHex })],
          spacing: { after: 130, line: 300 },
          alignment: AlignmentType.JUSTIFIED
        })
      );
    }
    if (sec.callout) {
      children.push(
        new Paragraph({
          children: [new TextRun({ text: String(sec.callout).trim(), italics: true, size: 22, color: inkHex })],
          spacing: { before: 100, after: 160 },
          indent: { left: 260, right: 200 },
          border: {
            left: { color: accentHex, space: 12, style: BorderStyle.SINGLE, size: 18 }
          },
          shading: { type: ShadingType.CLEAR, fill: softHex }
        })
      );
    }
    for (const b of sec.bullets || []) {
      const txt = String(b || '').replace(/^[-•*]\s*/, '').trim();
      if (!txt) continue;
      children.push(
        new Paragraph({
          children: [new TextRun({ text: txt, size: 22, color: inkHex })],
          bullet: { level: 0 },
          spacing: { after: 80, line: 280 }
        })
      );
    }
    if (sec.table && Array.isArray(sec.table.headers) && sec.table.headers.length > 0 && Array.isArray(sec.table.rows)) {
      const headerRow = new TableRow({
        children: sec.table.headers.map(
          (h) =>
            new TableCell({
              shading: { type: ShadingType.CLEAR, fill: softHex },
              children: [
                new Paragraph({
                  children: [new TextRun({ text: String(h || ''), bold: true, size: 20, color: inkHex })],
                  spacing: { before: 60, after: 60 }
                })
              ]
            })
        )
      });
      const dataRows = sec.table.rows.slice(0, 15).map(
        (row) =>
          new TableRow({
            children: sec.table.headers.map(
              (_, ci) =>
                new TableCell({
                  children: [
                    new Paragraph({
                      children: [new TextRun({ text: String((Array.isArray(row) ? row[ci] : '') ?? ''), size: 20, color: inkHex })],
                      spacing: { before: 50, after: 50 }
                    })
                  ]
                })
            )
          })
      );
      children.push(
        new Table({
          width: { size: 100, type: WidthType.PERCENTAGE },
          rows: [headerRow, ...dataRows]
        }),
        new Paragraph({ text: '', spacing: { after: 120 } })
      );
    }
  }

  const doc = new Document({
    title: String(title),
    sections: [{ properties: {}, children }]
  });

  const buffer = await Packer.toBuffer(doc);
  const fileName = `${slugifyFileName(title, 'dokumen')}.docx`;
  return {
    buffer: Buffer.from(buffer),
    fileName,
    sectionCount: safeSections.length,
    styleUsed: spec.label,
    matchedFromReference: Boolean(spec.fromReference),
    mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  };
}

/**
 * Parser CSV sederhana yang mendukung nilai bertanda kutip ("a, b").
 */
export function parseCsvText(csvText = '') {
  const clean = String(csvText || '').replace(/^\uFEFF/, '');
  const lines = clean.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length === 0) return { headers: [], rows: [] };

  // Deteksi delimiter otomatis (, atau ;)
  const firstLine = lines[0];
  const delim = (firstLine.match(/;/g) || []).length > (firstLine.match(/,/g) || []).length ? ';' : ',';

  const splitLine = (line) => {
    const cols = [];
    let cur = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        if (inQuotes && line[i + 1] === '"') {
          cur += '"';
          i++;
        } else {
          inQuotes = !inQuotes;
        }
      } else if (ch === delim && !inQuotes) {
        cols.push(cur.trim());
        cur = '';
      } else {
        cur += ch;
      }
    }
    cols.push(cur.trim());
    return cols;
  };

  const headers = splitLine(lines[0]).map((h, i) => h || `Kolom_${i + 1}`);
  const rows = [];
  for (let r = 1; r < Math.min(lines.length, 5001); r++) {
    const vals = splitLine(lines[r]);
    const obj = {};
    headers.forEach((h, i) => {
      obj[h] = vals[i] ?? '';
    });
    rows.push(obj);
  }
  return { headers, rows };
}

/**
 * Parse file CSV atau XLSX dari Buffer lalu hitung statistik deskriptif deterministik
 * + pilih data terbaik untuk grafik otomatis!
 */
export async function analyzeTabularBuffer(buffer, fileName = 'data.csv') {
  const lower = String(fileName || '').toLowerCase();
  let headers = [];
  let rows = [];
  let sheetName = 'Sheet1';

  if (lower.endsWith('.xlsx') || lower.endsWith('.xls')) {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buffer);
    const ws = wb.worksheets[0];
    if (!ws) throw new Error('File Excel tidak memiliki worksheet.');
    sheetName = ws.name || 'Sheet1';
    const rawRows = [];
    ws.eachRow((row) => {
      const vals = row.values.slice(1).map((v) => {
        if (v === null || v === undefined) return '';
        if (typeof v === 'object' && v.text) return String(v.text);
        if (typeof v === 'object' && v.result !== undefined) return v.result;
        return v;
      });
      if (vals.some((v) => String(v).trim() !== '')) rawRows.push(vals);
    });
    if (rawRows.length > 0) {
      headers = rawRows[0].map((h, i) => String(h || '').trim() || `Kolom_${i + 1}`);
      for (let r = 1; r < Math.min(rawRows.length, 5001); r++) {
        const obj = {};
        headers.forEach((h, i) => {
          obj[h] = rawRows[r][i] ?? '';
        });
        rows.push(obj);
      }
    }
  } else {
    const parsed = parseCsvText(buffer.toString('utf8'));
    headers = parsed.headers;
    rows = parsed.rows;
  }

  if (headers.length === 0 || rows.length === 0) {
    throw new Error('Data kosong atau format kolom tidak terbaca.');
  }

  const toNum = (v) => {
    if (typeof v === 'number' && Number.isFinite(v)) return v;
    const s = String(v ?? '').trim().replace(/^rp\.?\s*/i, '').replace(/%/g, '');
    if (!s) return NaN;
    // Tangani angka ribuan Indonesia "1.500.000" atau koma desimal
    const normalized = /^\d{1,3}(?:\.\d{3})+$/.test(s) ? s.replace(/\./g, '') : s.replace(/,/g, '');
    const n = Number(normalized);
    return Number.isFinite(n) ? n : NaN;
  };

  const columnStats = headers.map((h) => {
    const vals = rows.map((r) => r[h]);
    const nonEmpty = vals.filter((v) => String(v ?? '').trim() !== '');
    const missing = rows.length - nonEmpty.length;
    const nums = nonEmpty.map(toNum).filter((n) => !Number.isNaN(n));
    const isNumeric = nonEmpty.length > 0 && nums.length / nonEmpty.length >= 0.7;

    if (isNumeric) {
      const sum = nums.reduce((a, b) => a + b, 0);
      const min = Math.min(...nums);
      const max = Math.max(...nums);
      const mean = sum / nums.length;
      return { name: h, type: 'numeric', count: nums.length, missing, sum, min, max, mean };
    }

    const freq = new Map();
    for (const v of nonEmpty) {
      const key = String(v).trim().slice(0, 40);
      freq.set(key, (freq.get(key) || 0) + 1);
    }
    const topCategories = [...freq.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 8)
      .map(([label, count]) => ({ label, count }));
    return { name: h, type: 'categorical', count: nonEmpty.length, unique: freq.size, missing, topCategories };
  });

  // Pilih data grafik terbaik otomatis: (1) Kategori + Numerik (agregasi SUM), atau (2) Distribusi Kategori Teratas
  const catCol = columnStats.find((c) => c.type === 'categorical' && c.unique >= 2 && c.unique <= 30) ||
    columnStats.find((c) => c.type === 'categorical');
  const numCol = columnStats.find((c) => c.type === 'numeric' && !/^(?:no|id|index|nomor)$/i.test(c.name)) ||
    columnStats.find((c) => c.type === 'numeric');

  let chartSpec = null;
  if (catCol && numCol) {
    const agg = new Map();
    for (const r of rows) {
      const k = String(r[catCol.name] ?? 'Lainnya').trim().slice(0, 28) || 'Lainnya';
      const n = toNum(r[numCol.name]);
      if (!Number.isNaN(n)) {
        agg.set(k, (agg.get(k) || 0) + n);
      }
    }
    const series = [...agg.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 10)
      .map(([label, value]) => ({ label, value: Math.round(value * 100) / 100 }));
    if (series.length > 0) {
      chartSpec = {
        title: `Total ${numCol.name} per ${catCol.name}`,
        subtitle: `Sumber: ${fileName} (${rows.length} baris · Top ${series.length})`,
        xLabel: catCol.name,
        yLabel: numCol.name,
        series
      };
    }
  } else if (catCol && catCol.topCategories?.length > 0) {
    chartSpec = {
      title: `Distribusi ${catCol.name}`,
      subtitle: `Sumber: ${fileName} (${rows.length} baris)`,
      xLabel: catCol.name,
      yLabel: 'Jumlah',
      series: catCol.topCategories.map((t) => ({ label: t.label, value: t.count }))
    };
  } else if (numCol) {
    const series = rows.slice(0, 10).map((r, i) => ({
      label: `Baris ${i + 1}`,
      value: toNum(r[numCol.name]) || 0
    }));
    chartSpec = {
      title: `Nilai ${numCol.name} (10 Baris Pertama)`,
      subtitle: `Sumber: ${fileName}`,
      xLabel: 'Baris',
      yLabel: numCol.name,
      series
    };
  }

  return {
    fileName,
    sheetName,
    rowCount: rows.length,
    columnCount: headers.length,
    headers,
    columnStats,
    chartSpec,
    sampleRows: rows.slice(0, 5)
  };
}

/**
 * Bangun HTML SVG Grafik Batang Horizontal modern (1200x720) untuk dirender ke PNG oleh Chromium.
 */
export function buildChartHtml(chartSpec) {
  const title = escapeHtml(chartSpec?.title || 'Grafik Analisis Data');
  const subtitle = escapeHtml(chartSpec?.subtitle || 'Super-Bot WA Data Studio');
  const series = Array.isArray(chartSpec?.series) ? chartSpec.series.slice(0, 10) : [];
  const maxVal = Math.max(1, ...series.map((s) => Math.abs(Number(s.value) || 0)));

  const palette = ['#2563EB', '#0EA5E9', '#10B981', '#8B5CF6', '#F59E0B', '#EC4899', '#14B8A6', '#6366F1', '#EF4444', '#64748B'];
  const barsHtml = series
    .map((item, idx) => {
      const val = Number(item.value) || 0;
      const pct = Math.max(2, Math.round((Math.abs(val) / maxVal) * 100));
      const color = palette[idx % palette.length];
      const formattedVal = new Intl.NumberFormat('id-ID', { maximumFractionDigits: 2 }).format(val);
      return `
        <div class="bar-row">
          <div class="bar-label">${escapeHtml(item.label)}</div>
          <div class="bar-track">
            <div class="bar-fill" style="width:${pct}%;background:${color};"></div>
          </div>
          <div class="bar-value">${formattedVal}</div>
        </div>
      `;
    })
    .join('\n');

  return `<!doctype html>
<html lang="id">
<head>
<meta charset="utf-8" />
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; font-family: 'Segoe UI', 'DejaVu Sans', Arial, sans-serif; }
  body { width: 1200px; height: 720px; background: linear-gradient(135deg, #0F172A 0%, #1E293B 100%); display: flex; align-items: center; justify-content: center; padding: 36px; }
  .card { width: 100%; height: 100%; background: #FFFFFF; border-radius: 24px; padding: 36px 44px; display: flex; flex-direction: column; box-shadow: 0 24px 60px rgba(0,0,0,0.35); }
  .header { border-bottom: 2px solid #E2E8F0; padding-bottom: 18px; margin-bottom: 24px; display: flex; justify-content: space-between; align-items: flex-end; }
  .title { font-size: 30px; font-weight: 800; color: #0F172A; }
  .subtitle { font-size: 15px; color: #64748B; margin-top: 6px; }
  .badge { background: #EFF6FF; color: #1D4ED8; font-size: 13px; font-weight: 700; padding: 8px 14px; border-radius: 999px; }
  .chart { flex: 1; display: flex; flex-direction: column; justify-content: space-around; gap: 10px; }
  .bar-row { display: grid; grid-template-columns: 240px 1fr 140px; align-items: center; gap: 16px; }
  .bar-label { font-size: 16px; font-weight: 600; color: #1E293B; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; text-align: right; }
  .bar-track { height: 32px; background: #F1F5F9; border-radius: 10px; overflow: hidden; }
  .bar-fill { height: 100%; border-radius: 10px; }
  .bar-value { font-size: 16px; font-weight: 700; color: #0F172A; }
  .footer { margin-top: 16px; font-size: 12px; color: #94A3B8; display: flex; justify-content: space-between; }
</style>
</head>
<body>
  <div class="card">
    <div class="header">
      <div>
        <div class="title">${title}</div>
        <div class="subtitle">${subtitle}</div>
      </div>
      <div class="badge">SuperBot Data Studio</div>
    </div>
    <div class="chart">${barsHtml}</div>
    <div class="footer">
      <span>Sumbu: ${escapeHtml(chartSpec?.xLabel || '-')} vs ${escapeHtml(chartSpec?.yLabel || '-')}</span>
      <span>Dihasilkan otomatis oleh Super-Bot WA 24/7</span>
    </div>
  </div>
</body>
</html>`;
}

export class DocGenerator {
  constructor({ browserCloud = null, brain = null } = {}) {
    this.browserCloud = browserCloud;
    this.brain = brain;
  }

  async generatePptxFromTopic({ topic, slideCount = 6, theme = 'editorial_paper', extraInstructions = '', referenceMedia = null }) {
    const cleanTopic = String(topic || '').trim();
    if (!cleanTopic) throw new Error('Topik presentasi tidak boleh kosong.');
    const count = Math.min(14, Math.max(3, Number(slideCount) || 6));

    const styleSpec = referenceMedia?.base64
      ? await extractStyleFromReference({ brain: this.brain, referenceMedia, fallbackPreset: theme })
      : resolveStyleSpec(theme || 'editorial_paper');

    let deck = {
      title: cleanTopic,
      subtitle: 'Ringkasan Materi Terstruktur',
      slides: [
        { heading: 'Konteks & Masalah', layout: 'editorial_split', bullets: [`Fokus utama: ${cleanTopic}`, 'Tantangan nyata yang dihadapi', 'Tujuan yang ingin dicapai'] },
        { heading: 'Kerangka & Analisis', layout: 'bento_cards', bullets: ['Konsep inti pertama', 'Konsep inti kedua', 'Contoh penerapan nyata', 'Dampak terukur'] },
        { heading: 'Kesimpulan & Langkah Lanjut', layout: 'two_column', bullets: ['Temuan kunci', 'Rekomendasi implementasi', 'Prioritas jangka pendek', 'Metrik keberhasilan'] }
      ]
    };

    if (this.brain?.isConfigured?.() && typeof this.brain.createWithFallback === 'function') {
      const prompt = [
        `Kamu adalah Presentation Designer & Konsultan senior. Buatkan deck PowerPoint bahasa Indonesia yang tajam, variatif, dan tidak klise tentang: "${cleanTopic}".`,
        extraInstructions ? `Instruksi tambahan: ${extraInstructions}` : '',
        `Arah visual: ${styleSpec.moodDescription}`,
        `Jumlah slide isi (di luar cover): ${count - 1} slide.`,
        ANTI_SLOP_COPY_RULES,
        'Variasikan "layout" antar slide menggunakan salah satu: "editorial_split", "bento_cards", "two_column", "big_stat" (isi statValue & statLabel bila ada angka/metrik kuat), atau "clean_list".',
        'Tiap bullet WAJIB ringkas (<= 14 kata), padat isi, tanpa pengulangan.',
        'Balas HANYA JSON valid tanpa markdown fence:',
        '{"title":"Judul Tajam","subtitle":"Subjudul 1 kalimat padat","slides":[{"heading":"Judul Slide","layout":"bento_cards","lead":"","statValue":"","statLabel":"","bullets":["Poin 1","Poin 2","Poin 3"],"note":"Catatan pembicara"}]}'
      ].filter(Boolean).join('\n');

      try {
        const { response } = await this.brain.createWithFallback({
          chatJid: '__creative_pptx__',
          preferredModel: this.brain.model,
          input: prompt,
          useHistory: false
        });
        const text = typeof response?.output_text === 'string'
          ? response.output_text
          : (response?.steps || [])
              .flatMap((s) => (s.type === 'model_output' ? s.content || [] : []))
              .map((p) => p.text || '')
              .join('\n');
        const m = text.match(/\{[\s\S]*\}/);
        if (m) {
          const parsed = JSON.parse(m[0]);
          if (parsed.title && Array.isArray(parsed.slides) && parsed.slides.length > 0) {
            deck = parsed;
          }
        }
      } catch {
        // Fallback ke deck default yang tetap valid
      }
    }

    return await buildPptxBuffer({
      title: deck.title || cleanTopic,
      subtitle: deck.subtitle || '',
      style: styleSpec,
      slides: deck.slides
    });
  }

  async generateDocxFromTopic({ topic, docType = 'laporan', extraInstructions = '', stylePreset = 'editorial_paper', referenceMedia = null }) {
    const cleanTopic = String(topic || '').trim();
    if (!cleanTopic) throw new Error('Topik dokumen Word tidak boleh kosong.');

    const styleSpec = referenceMedia?.base64
      ? await extractStyleFromReference({ brain: this.brain, referenceMedia, fallbackPreset: stylePreset })
      : resolveStyleSpec(stylePreset || 'editorial_paper');

    let docData = {
      title: cleanTopic,
      subtitle: `${docType.charAt(0).toUpperCase() + docType.slice(1)} · ${new Date().toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' })}`,
      sections: [
        { heading: '1. Pendahuluan', paragraphs: [`Dokumen ini membahas mengenai ${cleanTopic}.`] },
        { heading: '2. Pembahasan Utama', bullets: ['Konteks dan tujuan utama', 'Langkah implementasi dan evaluasi'] },
        { heading: '3. Penutup', paragraphs: ['Ringkasan dan rekomendasi tindak lanjut.'] }
      ]
    };

    if (this.brain?.isConfigured?.() && typeof this.brain.createWithFallback === 'function') {
      const prompt = [
        `Kamu adalah Editor & Penulis profesional berbahasa Indonesia. Buatkan dokumen Word (.docx) bertipe "${docType}" yang rapi, substantif, dan mengalir alami tentang: "${cleanTopic}".`,
        extraInstructions ? `Instruksi tambahan: ${extraInstructions}` : '',
        ANTI_SLOP_COPY_RULES,
        'Boleh menyertakan "callout" (kotak kutipan/ringkasan kunci) atau "table" ({"headers":["..."],"rows":[["..."]]}) pada bagian yang cocok agar dokumen tidak monoton teks polos.',
        'Balas HANYA JSON valid tanpa markdown fence:',
        '{"title":"Judul Dokumen","subtitle":"Keterangan singkat / tipe dokumen","sections":[{"heading":"1. Judul Bagian","paragraphs":["Paragraf padat..."],"callout":"","bullets":["Poin 1"],"table":null}]}'
      ].filter(Boolean).join('\n');

      try {
        const { response } = await this.brain.createWithFallback({
          chatJid: '__creative_docx__',
          preferredModel: this.brain.model,
          input: prompt,
          useHistory: false
        });
        const text = typeof response?.output_text === 'string'
          ? response.output_text
          : (response?.steps || [])
              .flatMap((s) => (s.type === 'model_output' ? s.content || [] : []))
              .map((p) => p.text || '')
              .join('\n');
        const m = text.match(/\{[\s\S]*\}/);
        if (m) {
          const parsed = JSON.parse(m[0]);
          if (parsed.title && Array.isArray(parsed.sections) && parsed.sections.length > 0) {
            docData = parsed;
          }
        }
      } catch {
        // Fallback ke struktur standar
      }
    }

    return await buildDocxBuffer({ ...docData, style: styleSpec });
  }

  async analyzeDataAndRenderChart({ buffer, fileName = 'data.csv', question = '' }) {
    const analysis = await analyzeTabularBuffer(buffer, fileName);
    let chartPng = null;
    if (analysis.chartSpec && this.browserCloud?.isChromiumAvailable?.()) {
      try {
        const html = buildChartHtml(analysis.chartSpec);
        chartPng = await this.browserCloud.renderHtmlToPng(html, { width: 1200, height: 720 });
      } catch {
        chartPng = null;
      }
    }

    const statSummaryLines = analysis.columnStats.slice(0, 8).map((c) => {
      if (c.type === 'numeric') {
        const fmt = (n) => new Intl.NumberFormat('id-ID', { maximumFractionDigits: 2 }).format(n);
        return `• *${c.name}* (Angka): total ${fmt(c.sum)} · rata-rata ${fmt(c.mean)} · min ${fmt(c.min)} · maks ${fmt(c.max)}${c.missing ? ` · kosong ${c.missing}` : ''}`;
      }
      const top = (c.topCategories || []).slice(0, 3).map((t) => `${t.label} (${t.count})`).join(', ');
      return `• *${c.name}* (Kategori, ${c.unique} unik): teratas ${top || '-'}${c.missing ? ` · kosong ${c.missing}` : ''}`;
    });

    let aiInsight = '';
    if (this.brain?.isConfigured?.() && typeof this.brain.createWithFallback === 'function') {
      try {
        const prompt = [
          `Berikan 3-4 poin insight bisnis/analisis data yang singkat & tajam dalam bahasa Indonesia dari ringkasan dataset "${fileName}" (${analysis.rowCount} baris, ${analysis.columnCount} kolom).`,
          question ? `Pertanyaan khusus bosku: ${question}` : '',
          'Statistik terhitung (JANGAN mengarang angka di luar data ini):',
          statSummaryLines.join('\n')
        ].filter(Boolean).join('\n');
        const { response } = await this.brain.createWithFallback({
          chatJid: '__creative_data__',
          preferredModel: this.brain.model,
          input: prompt,
          useHistory: false
        });
        aiInsight = typeof response?.output_text === 'string'
          ? response.output_text.trim()
          : (response?.steps || [])
              .flatMap((s) => (s.type === 'model_output' ? s.content || [] : []))
              .map((p) => p.text || '')
              .join('\n')
              .trim();
      } catch {
        // Lewati jika AI sedang sibuk
      }
    }

    const reportText = [
      `📊 *ANALISIS DATA: ${analysis.fileName}*`,
      `• Ukuran data : *${analysis.rowCount} baris × ${analysis.columnCount} kolom*`,
      '',
      '📈 *Ringkasan Statistik Kolom:*',
      ...statSummaryLines,
      ...(aiInsight ? ['', '💡 *Insight Utama:*', aiInsight] : [])
    ].join('\n');

    return {
      ok: true,
      analysis,
      chartPng,
      reportText
    };
  }
}
