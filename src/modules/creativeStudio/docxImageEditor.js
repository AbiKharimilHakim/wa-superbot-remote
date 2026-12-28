/**
 * Editor Gambar / Tanda Tangan di dalam file Microsoft Word (.docx) secara 1:1 (tanpa mengubah isi teks surat!):
 * - Membaca & memodifikasi langsung blok XML `<w:drawing>` di dalam `word/document.xml`
 * - Mengubah ukuran gambar (persen, lebar cm, atau tinggi cm — menjaga rasio asli)
 * - Mengubah mode wrap ke Behind Text (`behind`) atau In Front of Text (`in_front`) agar tidak mendorong teks di sekitarnya
 * - Mengatur perataan horizontal (left/center/right) & pergeseran posisi (offsetXCm / offsetYCm)
 * - Mendukung pemilihan gambar spesifik berdasarkan teks sekitar (mis. "Naila", "Pemohon", "TTD") atau nomor urut gambar
 */

import path from 'node:path';
import AdmZip from 'adm-zip';

export const EMU_PER_CM = 360_000;

function stripXmlTags(xml) {
  return String(xml || '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function getAttr(tag, attrName) {
  const m = String(tag || '').match(new RegExp(`\\b${attrName}="([^"]*)"`));
  return m ? m[1] : '';
}

function setOrAddAttr(openTag, attrName, value) {
  const re = new RegExp(`(\\b${attrName}=")([^"]*)(")`);
  if (re.test(openTag)) {
    return openTag.replace(re, `$1${value}$3`);
  }
  return openTag.replace(/(\s*\/?>)$/, ` ${attrName}="${value}"$1`);
}

function findDrawings(xml) {
  const drawings = [];
  const re = /<w:drawing\b[^>]*>[\s\S]*?<\/w:drawing>/g;
  let m;
  let idx = 0;
  while ((m = re.exec(xml)) !== null) {
    idx += 1;
    const block = m[0];
    const start = m.index;
    const end = start + block.length;

    const extM = block.match(/<wp:extent\b[^>]*\/?>/) || block.match(/<a:ext\b[^>]*\/?>/);
    const cx = Number(getAttr(extM?.[0], 'cx')) || 0;
    const cy = Number(getAttr(extM?.[0], 'cy')) || 0;
    const isAnchor = /<wp:anchor\b/.test(block);
    const anchorTag = block.match(/<wp:anchor\b[^>]*>/)?.[0] || '';
    const behindDoc = isAnchor && getAttr(anchorTag, 'behindDoc') === '1';

    const docPrTag = block.match(/<wp:docPr\b[^>]*\/?>/)?.[0] || '';
    const docPrName = getAttr(docPrTag, 'name');
    const docPrDescr = getAttr(docPrTag, 'descr');

    // Ambil teks konteks sebelum & sesudah gambar (±1200 karakter XML) agar bisa mencocokkan "Naila", "Pemohon", dll.
    const ctxBefore = stripXmlTags(xml.slice(Math.max(0, start - 1200), start));
    const ctxAfter = stripXmlTags(xml.slice(end, Math.min(xml.length, end + 1200)));
    const nearbyText = `${ctxBefore} ${ctxAfter}`.trim();

    drawings.push({
      index: idx,
      start,
      end,
      block,
      cx,
      cy,
      widthCm: Number((cx / EMU_PER_CM).toFixed(2)),
      heightCm: Number((cy / EMU_PER_CM).toFixed(2)),
      mode: isAnchor ? (behindDoc ? 'behind' : 'in_front') : 'inline',
      behindDoc,
      docPrName,
      docPrDescr,
      nearbyText
    });
  }
  return drawings;
}

/**
 * Inspeksi semua gambar/TTD di dalam file .docx.
 */
export function inspectDocxImages(docxBuffer) {
  const zip = new AdmZip(docxBuffer);
  const entry = zip.getEntry('word/document.xml');
  if (!entry) {
    throw new Error('File .docx tidak valid (word/document.xml tidak ditemukan).');
  }
  const xml = entry.getData().toString('utf8');
  return findDrawings(xml).map((d) => ({
    index: d.index,
    widthCm: d.widthCm,
    heightCm: d.heightCm,
    mode: d.mode,
    name: d.docPrName,
    nearbyText: d.nearbyText.slice(0, 180)
  }));
}

function selectTargetDrawing(drawings, { imageIndex = null, targetQuery = '' } = {}) {
  if (drawings.length === 0) return null;

  if (Number.isInteger(imageIndex) && imageIndex !== 0) {
    if (imageIndex < 0) {
      const idx = drawings.length + imageIndex;
      return drawings[idx] || drawings[drawings.length - 1];
    }
    return drawings[imageIndex - 1] || drawings[drawings.length - 1];
  }

  const q = String(targetQuery || '').trim().toLowerCase();
  if (q) {
    const tokens = q
      .replace(/[^\p{L}\p{N}\s]/gu, ' ')
      .split(/\s+/)
      .filter((t) => t.length >= 2 && !['ttd', 'tanda', 'tangan', 'gambar', 'foto', 'image', 'punya', 'milik'].includes(t));

    if (tokens.length > 0) {
      let best = null;
      let bestScore = 0;
      for (const d of drawings) {
        const hay = `${d.nearbyText} ${d.docPrName} ${d.docPrDescr}`.toLowerCase();
        let score = 0;
        for (const t of tokens) {
          if (hay.includes(t)) score += 1;
        }
        if (score > bestScore) {
          bestScore = score;
          best = d;
        }
      }
      if (best) return best;
    }

    // Jika user menyebut "ttd" / "tanda tangan" tanpa nama spesifik, prioritaskan gambar di bagian bawah/area tanda tangan
    if (/(?:ttd|tanda\s*tangan|paraf|signature|pemohon)/i.test(q)) {
      const sigMatch = [...drawings]
        .reverse()
        .find((d) => /(?:pemohon|hormat|mengetahui|ketua|ttd|npm|nim|nip)/i.test(d.nearbyText));
      if (sigMatch) return sigMatch;
      return drawings[drawings.length - 1];
    }
  }

  return drawings[drawings.length - 1];
}

function updateDrawingDimensions(block, newCx, newCy) {
  let updated = block.replace(/<wp:extent\b[^>]*\/?>/g, (tag) => {
    let t = setOrAddAttr(tag, 'cx', String(newCx));
    t = setOrAddAttr(t, 'cy', String(newCy));
    return t;
  });
  updated = updated.replace(/<a:ext\b[^>]*\/?>/g, (tag) => {
    let t = setOrAddAttr(tag, 'cx', String(newCx));
    t = setOrAddAttr(t, 'cy', String(newCy));
    return t;
  });
  return updated;
}

function buildPositionHXml({ align = '', offsetXCm = null } = {}) {
  const cleanAlign = String(align || '').toLowerCase();
  if (['left', 'center', 'right'].includes(cleanAlign) && (offsetXCm === null || offsetXCm === undefined || offsetXCm === 0)) {
    return `<wp:positionH relativeFrom="column"><wp:align>${cleanAlign}</wp:align></wp:positionH>`;
  }
  const offsetEmu = Math.round((Number(offsetXCm) || 0) * EMU_PER_CM);
  return `<wp:positionH relativeFrom="column"><wp:posOffset>${offsetEmu}</wp:posOffset></wp:positionH>`;
}

function buildPositionVXml({ offsetYCm = 0 } = {}) {
  const offsetEmu = Math.round((Number(offsetYCm) || 0) * EMU_PER_CM);
  return `<wp:positionV relativeFrom="paragraph"><wp:posOffset>${offsetEmu}</wp:posOffset></wp:positionV>`;
}

function transformDrawingBlock(drawing, {
  newCx,
  newCy,
  wrapMode = '',
  align = '',
  offsetXCm = null,
  offsetYCm = null
}) {
  let block = updateDrawingDimensions(drawing.block, newCx, newCy);
  const normWrap = String(wrapMode || '').toLowerCase();
  const wantsFloating = normWrap === 'behind' || normWrap === 'in_front' || align || offsetXCm !== null || offsetYCm !== null;

  // Kasus 1: Saat ini <wp:inline> dan user ingin pindah ke floating (Behind Text / In Front of Text / geser posisi)
  if (/<wp:inline\b/.test(block) && wantsFloating && normWrap !== 'inline') {
    const behindDoc = normWrap === 'in_front' ? '0' : '1';
    const docPr = block.match(/<wp:docPr\b[^>]*?(?:\/>|>[\s\S]*?<\/wp:docPr>)/)?.[0]
      || `<wp:docPr id="${100 + drawing.index}" name="Picture ${drawing.index}"/>`;
    const cNvPr = block.match(/<wp:cNvGraphicFramePr\b[^>]*?(?:\/>|>[\s\S]*?<\/wp:cNvGraphicFramePr>)/)?.[0]
      || '<wp:cNvGraphicFramePr><a:graphicFrameLocks xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" noChangeAspect="1"/></wp:cNvGraphicFramePr>';
    const graphic = block.match(/<a:graphic\b[\s\S]*?<\/a:graphic>/)?.[0];

    if (graphic) {
      const posH = buildPositionHXml({ align: align || 'left', offsetXCm });
      const posV = buildPositionVXml({ offsetYCm: offsetYCm !== null && offsetYCm !== undefined ? offsetYCm : 0.4 });
      const anchorInner = [
        '<wp:simplePos x="0" y="0"/>',
        posH,
        posV,
        `<wp:extent cx="${newCx}" cy="${newCy}"/>`,
        '<wp:effectExtent l="0" t="0" r="0" b="0"/>',
        '<wp:wrapNone/>',
        docPr,
        cNvPr,
        graphic
      ].join('');
      const anchor = `<wp:anchor distT="0" distB="0" distL="114300" distR="114300" simplePos="0" relativeHeight="251658240" behindDoc="${behindDoc}" locked="0" layoutInCell="1" allowOverlap="1">${anchorInner}</wp:anchor>`;
      return `<w:drawing>${anchor}</w:drawing>`;
    }
  }

  // Kasus 2: Saat ini sudah <wp:anchor> -> perbarui behindDoc, wrapNone, dan posisi jika diminta
  if (/<wp:anchor\b/.test(block)) {
    if (normWrap === 'behind' || normWrap === 'in_front') {
      const behindDoc = normWrap === 'in_front' ? '0' : '1';
      block = block.replace(/<wp:anchor\b[^>]*>/, (tag) => setOrAddAttr(tag, 'behindDoc', behindDoc));
      // Pastikan wrap mode jadi wrapNone agar tidak mendorong teks
      if (/<wp:wrap(?:Square|Tight|Through|TopAndBottom)\b[^>]*?(?:\/>|>[\s\S]*?<\/wp:wrap(?:Square|Tight|Through|TopAndBottom)>)/.test(block)) {
        block = block.replace(
          /<wp:wrap(?:Square|Tight|Through|TopAndBottom)\b[^>]*?(?:\/>|>[\s\S]*?<\/wp:wrap(?:Square|Tight|Through|TopAndBottom)>)/,
          '<wp:wrapNone/>'
        );
      }
    }
    if (align || (offsetXCm !== null && offsetXCm !== undefined)) {
      const posH = buildPositionHXml({ align, offsetXCm });
      if (/<wp:positionH\b[\s\S]*?<\/wp:positionH>/.test(block)) {
        block = block.replace(/<wp:positionH\b[\s\S]*?<\/wp:positionH>/, posH);
      }
    }
    if (offsetYCm !== null && offsetYCm !== undefined) {
      const posV = buildPositionVXml({ offsetYCm });
      if (/<wp:positionV\b[\s\S]*?<\/wp:positionV>/.test(block)) {
        block = block.replace(/<wp:positionV\b[\s\S]*?<\/wp:positionV>/, posV);
      }
    }
  }

  return block;
}

/**
 * Edit ukuran & posisi 1 gambar/tanda tangan di dalam file `.docx` tanpa mengubah isi teks surat sedikit pun.
 */
export function editDocxImage({
  buffer,
  fileName = 'dokumen.docx',
  targetQuery = '',
  imageIndex = null,
  scalePercent = null,
  widthCm = null,
  heightCm = null,
  wrapMode = 'behind',
  align = '',
  offsetXCm = null,
  offsetYCm = null
}) {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    throw new Error('Buffer file .docx kosong atau tidak valid.');
  }

  const zip = new AdmZip(buffer);
  const entry = zip.getEntry('word/document.xml');
  if (!entry) {
    throw new Error('File bukan dokumen Word (.docx) yang valid.');
  }

  const xml = entry.getData().toString('utf8');
  const drawings = findDrawings(xml);
  if (drawings.length === 0) {
    throw new Error('Tidak ditemukan gambar atau tanda tangan di dalam isi dokumen Word ini.');
  }

  const target = selectTargetDrawing(drawings, { imageIndex, targetQuery });
  if (!target || target.cx <= 0 || target.cy <= 0) {
    throw new Error('Gambar target tidak ditemukan atau ukuran aslinya tidak terbaca.');
  }

  const ratio = target.cy / target.cx;
  let newCx = target.cx;
  let newCy = target.cy;

  if (widthCm && Number(widthCm) > 0) {
    const clampedW = Math.min(18, Math.max(0.5, Number(widthCm)));
    newCx = Math.round(clampedW * EMU_PER_CM);
    newCy = heightCm && Number(heightCm) > 0
      ? Math.round(Math.min(24, Math.max(0.5, Number(heightCm))) * EMU_PER_CM)
      : Math.round(newCx * ratio);
  } else if (heightCm && Number(heightCm) > 0) {
    const clampedH = Math.min(24, Math.max(0.5, Number(heightCm)));
    newCy = Math.round(clampedH * EMU_PER_CM);
    newCx = Math.round(newCy / ratio);
  } else if (scalePercent && Number(scalePercent) > 0) {
    const pct = Math.min(300, Math.max(15, Number(scalePercent)));
    newCx = Math.round((target.cx * pct) / 100);
    newCy = Math.round((target.cy * pct) / 100);
  } else {
    // Default pintar jika user cuma bilang "kecilkan / rapikan tanda tangan": perkecil ke lebar rapi ~3.2 cm (atau 65% jika sudah kecil)
    if (target.widthCm > 3.6) {
      newCx = Math.round(3.2 * EMU_PER_CM);
      newCy = Math.round(newCx * ratio);
    } else {
      newCx = Math.round(target.cx * 0.7);
      newCy = Math.round(target.cy * 0.7);
    }
  }

  const replacedBlock = transformDrawingBlock(target, {
    newCx,
    newCy,
    wrapMode,
    align,
    offsetXCm,
    offsetYCm
  });

  const updatedXml = xml.slice(0, target.start) + replacedBlock + xml.slice(target.end);
  zip.updateFile('word/document.xml', Buffer.from(updatedXml, 'utf8'));

  const outBuffer = zip.toBuffer();
  const base = path.basename(String(fileName || 'dokumen.docx'), path.extname(String(fileName || 'dokumen.docx')))
    .replace(/-rapi$/i, '');
  const outFileName = `${base}-rapi.docx`;

  return {
    ok: true,
    buffer: outBuffer,
    fileName: outFileName,
    mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    sizeKb: Math.max(1, Math.round(outBuffer.length / 1024)),
    editedImageIndex: target.index,
    totalImages: drawings.length,
    beforeSizeCm: `${target.widthCm} × ${target.heightCm} cm`,
    afterSizeCm: `${(newCx / EMU_PER_CM).toFixed(2)} × ${(newCy / EMU_PER_CM).toFixed(2)} cm`,
    wrapMode: wrapMode || target.mode
  };
}
