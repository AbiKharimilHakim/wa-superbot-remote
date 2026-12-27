/**
 * Tahap 5 — Design Studio (Anti-Slop Editorial & Reference Style-Match):
 * 1. Built-in Visual Designer via Chromium HTML/CSS -> PNG resolusi tinggi:
 *    - 4 tata letak studio nyata (editorial, swiss_grid, clean_minimal, bold_poster)
 *    - 5 preset warna kurasi + ekstraksi otomatis Style DNA dari foto/screenshot referensi user
 *    - Tanpa gradasi neon generik & tanpa watermark bot
 * 2. Canva Connect API Client (opsional via CANVA_ACCESS_TOKEN)
 * 3. Figma REST API Client (opsional via FIGMA_ACCESS_TOKEN)
 */

import {
  ANTI_SLOP_COPY_RULES,
  extractStyleFromReference,
  resolveStyleSpec
} from './styleEngine.js';

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export const DESIGN_PRESETS = {
  poster: { width: 1080, height: 1350, label: 'Poster Portrait (1080×1350)' },
  carousel: { width: 1080, height: 1350, label: 'IG Carousel (1080×1350)' },
  square: { width: 1080, height: 1080, label: 'IG Square (1080×1080)' },
  thumbnail: { width: 1280, height: 720, label: 'YouTube Thumbnail (1280×720)' },
  story: { width: 1080, height: 1920, label: 'Story / Reels Cover (1080×1920)' }
};

export function parseFigmaUrl(input = '') {
  const raw = String(input || '').trim();
  const m = raw.match(/figma\.com\/(?:file|design|proto)\/([a-zA-Z0-9]+)/i);
  const fileKey = m ? m[1] : /^[a-zA-Z0-9]{10,40}$/.test(raw) ? raw : '';
  const nodeM = raw.match(/[?&]node-id=([^&]+)/i);
  const nodeId = nodeM ? decodeURIComponent(nodeM[1]).replace(/-/g, ':') : '';
  return { fileKey, nodeId };
}

function getFontStack(fontVibe = 'sans') {
  if (fontVibe === 'serif') {
    return {
      display: "'Liberation Serif', 'DejaVu Serif', Georgia, serif",
      body: "'Liberation Sans', 'DejaVu Sans', 'Segoe UI', Arial, sans-serif"
    };
  }
  if (fontVibe === 'mono') {
    return {
      display: "'Liberation Sans', 'DejaVu Sans', 'Segoe UI', Arial, sans-serif",
      body: "'DejaVu Sans Mono', 'Liberation Mono', monospace"
    };
  }
  return {
    display: "'Liberation Sans', 'DejaVu Sans', 'Segoe UI', Arial, sans-serif",
    body: "'Liberation Sans', 'DejaVu Sans', 'Segoe UI', Arial, sans-serif"
  };
}

/**
 * Bangun HTML berstandar editorial/studio (Anti-AI-Slop) siap render ke PNG via Chromium.
 */
export function buildVisualDesignHtml({
  format = 'poster',
  eyebrow = '',
  headline = 'Judul Desain',
  subheadline = '',
  bullets = [],
  statValue = '',
  statLabel = '',
  cta = '',
  footerLeft = '',
  footerRight = '',
  primaryColor = '',
  accentColor = '',
  style = null
} = {}) {
  const preset = DESIGN_PRESETS[format] || DESIGN_PRESETS.poster;
  const isLandscape = preset.width > preset.height;
  const isTall = preset.height >= 1800;

  const baseStyle = resolveStyleSpec(style || 'editorial_paper');
  const spec = {
    ...baseStyle,
    ...(accentColor && !style?.fromReference ? { accentColor } : {}),
    ...(primaryColor && baseStyle.mode === 'dark' && !style?.fromReference ? { bgColor: primaryColor } : {})
  };

  const fonts = getFontStack(spec.fontVibe);
  const safeBullets = (Array.isArray(bullets) ? bullets : [])
    .map((b) => String(b || '').replace(/^[-•*]\s*/, '').trim())
    .filter(Boolean)
    .slice(0, 5);

  const headlineSize = isLandscape
    ? (headline.length > 36 ? 58 : 74)
    : isTall
      ? (headline.length > 44 ? 70 : 86)
      : (headline.length > 44 ? 60 : 76);

  const layout = spec.layout || 'editorial';
  const borderWeight = layout === 'swiss_grid' ? '2px' : '1px';

  const itemsHtml = safeBullets.length > 0
    ? layout === 'swiss_grid'
      ? `<div class="swiss-list">${safeBullets
          .map(
            (b, i) => `
          <div class="swiss-row">
            <span class="row-idx">${String(i + 1).padStart(2, '0')}</span>
            <span class="row-text">${escapeHtml(b)}</span>
          </div>`
          )
          .join('')}</div>`
      : `<div class="ed-list">${safeBullets
          .map(
            (b, i) => `
          <div class="ed-item">
            <span class="ed-num">${String(i + 1).padStart(2, '0')}</span>
            <span class="ed-text">${escapeHtml(b)}</span>
          </div>`
          )
          .join('')}</div>`
    : '';

  const statHtml = statValue
    ? `<div class="stat-block">
        <div class="stat-val">${escapeHtml(statValue)}</div>
        ${statLabel ? `<div class="stat-lbl">${escapeHtml(statLabel)}</div>` : ''}
      </div>`
    : '';

  const accentRuleHtml =
    layout === 'swiss_grid'
      ? `<div class="swiss-bar"></div>`
      : layout === 'bold_poster'
        ? `<div class="side-rail"></div>`
        : `<div class="accent-rule"></div>`;

  return `<!doctype html>
<html lang="id">
<head>
<meta charset="utf-8" />
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body {
    width: ${preset.width}px;
    height: ${preset.height}px;
    background: ${escapeHtml(spec.bgColor)};
    color: ${escapeHtml(spec.textColor)};
    font-family: ${fonts.body};
    padding: ${isLandscape ? '56px 72px' : isTall ? '110px 76px 96px' : '76px 72px'};
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    position: relative;
    overflow: hidden;
  }
  .swiss-bar {
    position: absolute;
    top: 0; left: 0; right: 0;
    height: 16px;
    background: ${escapeHtml(spec.accentColor)};
  }
  .side-rail {
    position: absolute;
    top: 0; bottom: 0; left: 0;
    width: 18px;
    background: ${escapeHtml(spec.accentColor)};
  }
  .accent-rule {
    width: 72px;
    height: 6px;
    background: ${escapeHtml(spec.accentColor)};
    margin-bottom: 18px;
  }
  .top-bar {
    display: flex;
    justify-content: space-between;
    align-items: center;
    padding-bottom: 20px;
    border-bottom: ${borderWeight} solid ${escapeHtml(spec.borderColor)};
  }
  .eyebrow {
    font-size: ${isLandscape ? '18px' : '20px'};
    font-weight: 700;
    letter-spacing: 3px;
    text-transform: uppercase;
    color: ${escapeHtml(spec.accentColor)};
  }
  .slide-tag {
    font-size: 20px;
    font-weight: 600;
    letter-spacing: 1px;
    color: ${escapeHtml(spec.mutedColor)};
  }
  .main {
    display: flex;
    flex-direction: column;
    gap: ${isLandscape ? '22px' : '32px'};
    margin: auto 0;
    padding: ${isLandscape ? '16px 0' : '28px 0'};
  }
  .headline {
    font-family: ${fonts.display};
    font-size: ${headlineSize}px;
    line-height: 1.06;
    font-weight: ${spec.fontVibe === 'serif' ? '700' : '900'};
    letter-spacing: ${spec.fontVibe === 'serif' ? '-1px' : '-2px'};
    color: ${escapeHtml(spec.textColor)};
  }
  .subheadline {
    font-size: ${isLandscape ? '26px' : '30px'};
    line-height: 1.45;
    color: ${escapeHtml(spec.mutedColor)};
    max-width: 92%;
    font-weight: 400;
  }
  .stat-block {
    display: inline-flex;
    align-items: baseline;
    gap: 20px;
    padding: 20px 28px;
    background: ${escapeHtml(spec.surfaceColor)};
    border-left: 6px solid ${escapeHtml(spec.accentColor)};
  }
  .stat-val {
    font-family: ${fonts.display};
    font-size: ${isLandscape ? '56px' : '68px'};
    font-weight: 800;
    color: ${escapeHtml(spec.accentColor)};
    line-height: 1;
  }
  .stat-lbl {
    font-size: 24px;
    color: ${escapeHtml(spec.textColor)};
    font-weight: 600;
  }
  .ed-list {
    display: flex;
    flex-direction: column;
    gap: 16px;
    margin-top: 4px;
  }
  .ed-item {
    display: flex;
    align-items: flex-start;
    gap: 22px;
    padding: ${isLandscape ? '16px 20px' : '22px 26px'};
    background: ${escapeHtml(spec.surfaceColor)};
    border-left: 4px solid ${escapeHtml(spec.accentColor)};
    border-radius: ${layout === 'clean_minimal' ? '12px' : '2px'};
  }
  .ed-num {
    font-family: ${fonts.display};
    font-size: ${isLandscape ? '22px' : '26px'};
    font-weight: 700;
    color: ${escapeHtml(spec.accentColor)};
    min-width: 38px;
    line-height: 1.3;
  }
  .ed-text {
    font-size: ${isLandscape ? '23px' : '27px'};
    line-height: 1.38;
    color: ${escapeHtml(spec.textColor)};
    font-weight: 500;
  }
  .swiss-list {
    border-top: 2px solid ${escapeHtml(spec.borderColor)};
    margin-top: 8px;
  }
  .swiss-row {
    display: flex;
    align-items: baseline;
    gap: 28px;
    padding: ${isLandscape ? '16px 4px' : '22px 4px'};
    border-bottom: 1px solid ${escapeHtml(spec.borderColor)};
  }
  .row-idx {
    font-size: 22px;
    font-weight: 800;
    color: ${escapeHtml(spec.accentColor)};
    min-width: 40px;
  }
  .row-text {
    font-size: ${isLandscape ? '24px' : '28px'};
    line-height: 1.35;
    color: ${escapeHtml(spec.textColor)};
    font-weight: 500;
  }
  .cta {
    align-self: flex-start;
    background: ${escapeHtml(spec.accentColor)};
    color: ${escapeHtml(spec.accentTextColor)};
    font-size: 24px;
    font-weight: 700;
    letter-spacing: 0.5px;
    padding: 16px 32px;
    border-radius: ${layout === 'clean_minimal' ? '10px' : '2px'};
  }
  .footer {
    border-top: ${borderWeight} solid ${escapeHtml(spec.borderColor)};
    padding-top: 20px;
    display: flex;
    justify-content: space-between;
    align-items: center;
    font-size: 20px;
    color: ${escapeHtml(spec.mutedColor)};
    font-weight: 600;
    letter-spacing: 0.5px;
  }
</style>
</head>
<body>
  ${layout === 'swiss_grid' || layout === 'bold_poster' ? accentRuleHtml : ''}
  <div class="top-bar">
    <div class="eyebrow">${escapeHtml(eyebrow || 'EDITORIAL')}</div>
    <div class="slide-tag">${escapeHtml(footerRight)}</div>
  </div>
  <div class="main">
    ${layout !== 'swiss_grid' && layout !== 'bold_poster' ? accentRuleHtml : ''}
    <div class="headline">${escapeHtml(headline)}</div>
    ${subheadline ? `<div class="subheadline">${escapeHtml(subheadline)}</div>` : ''}
    ${statHtml}
    ${itemsHtml}
    ${cta ? `<div class="cta">${escapeHtml(cta)}</div>` : ''}
  </div>
  <div class="footer">
    <span>${escapeHtml(footerLeft)}</span>
    <span>${escapeHtml(footerRight)}</span>
  </div>
</body>
</html>`;
}

export class DesignStudio {
  constructor({ config = {}, browserCloud = null, brain = null, fetchImpl = fetch } = {}) {
    this.config = config;
    this.browserCloud = browserCloud;
    this.brain = brain;
    this.fetchImpl = fetchImpl;
  }

  isCanvaConfigured() {
    return Boolean(this.config.canvaAccessToken);
  }

  isFigmaConfigured() {
    return Boolean(this.config.figmaAccessToken);
  }

  getStatusSummary() {
    return {
      builtInRenderer: Boolean(this.browserCloud?.isChromiumAvailable?.()),
      canvaApiConfigured: this.isCanvaConfigured(),
      figmaApiConfigured: this.isFigmaConfigured(),
      referenceStyleMatchReady: true
    };
  }

  /**
   * Buat 1 poster / thumbnail atau multi-slide IG carousel PNG siap kirim ke WA.
   * Mendukung `stylePreset` (editorial_paper, swiss_bold, clean_light, warm_sage, studio_mono)
   * dan `referenceMedia` (ekstrak gaya warna & layout langsung dari foto contoh user!).
   */
  async createVisualDesign({
    format = 'poster',
    topic = '',
    brandKit = {},
    slideCount = 1,
    stylePreset = 'editorial_paper',
    referenceMedia = null
  }) {
    if (!this.browserCloud?.isChromiumAvailable?.()) {
      throw new Error('Chromium headless belum tersedia untuk merender desain visual.');
    }
    const cleanTopic = String(topic || '').trim();
    if (!cleanTopic) throw new Error('Topik / judul desain tidak boleh kosong.');

    const normFormat = DESIGN_PRESETS[format] ? format : 'poster';
    const preset = DESIGN_PRESETS[normFormat];
    const count = normFormat === 'carousel' ? Math.min(5, Math.max(2, Number(slideCount) || 3)) : 1;

    const styleSpec = referenceMedia?.base64
      ? await extractStyleFromReference({ brain: this.brain, referenceMedia, fallbackPreset: stylePreset })
      : resolveStyleSpec(stylePreset || 'editorial_paper');

    const brandHandle = brandKit.handle || brandKit.name || '';

    let slides = [
      {
        eyebrow: normFormat === 'thumbnail' ? 'SOROTAN' : 'RINGKASAN',
        headline: cleanTopic,
        subheadline: brandKit.tagline || '',
        bullets: normFormat === 'thumbnail' ? [] : ['Poin inti pertama', 'Poin inti kedua', 'Poin inti ketiga'],
        cta: ''
      }
    ];

    if (this.brain?.isConfigured?.() && typeof this.brain.createWithFallback === 'function') {
      const prompt = [
        `Kamu adalah Editorial Graphic Designer & Copywriter manusia senior. Buatkan teks visual bahasa Indonesia untuk format "${normFormat}" (${preset.label}) tentang: "${cleanTopic}".`,
        `Arah visual: ${styleSpec.moodDescription}${styleSpec.copyTone ? ` · Nada tulisan: ${styleSpec.copyTone}` : ''}.`,
        `Jumlah slide: ${count}.`,
        ANTI_SLOP_COPY_RULES,
        normFormat === 'thumbnail'
          ? 'Khusus YouTube Thumbnail: headline WAJIB 3-5 kata sangat kuat & kontras, bullets KOSONG ([]), cta KOSONG ("").'
          : 'Tiap slide: eyebrow (1-3 kata kategori nyata), headline tajam (<= 8 kata), subheadline padat (opsional, <= 14 kata), 2-4 bullets konkret (<= 11 kata per poin), statValue/statLabel opsional jika ada angka kuat, dan cta singkat hanya jika relevan.',
        'Balas HANYA JSON array valid tanpa markdown fence:',
        '[{"eyebrow":"...","headline":"...","subheadline":"...","statValue":"","statLabel":"","bullets":["..."],"cta":""}]'
      ].join('\n');

      try {
        const { response } = await this.brain.createWithFallback({
          chatJid: '__creative_design__',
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
        const m = text.match(/\[[\s\S]*\]/);
        if (m) {
          const parsed = JSON.parse(m[0]);
          if (Array.isArray(parsed) && parsed.length > 0) {
            slides = parsed.slice(0, count);
          }
        }
      } catch {
        // Fallback ke template default
      }
    }

    const images = [];
    for (let i = 0; i < slides.length; i++) {
      const s = slides[i];
      const html = buildVisualDesignHtml({
        format: normFormat,
        eyebrow: s.eyebrow || (normFormat === 'carousel' ? `BAGIAN ${i + 1}` : 'CATATAN'),
        headline: s.headline || cleanTopic,
        subheadline: s.subheadline || '',
        statValue: s.statValue || '',
        statLabel: s.statLabel || '',
        bullets: Array.isArray(s.bullets) ? s.bullets : [],
        cta: s.cta || '',
        footerLeft: brandHandle,
        footerRight: slides.length > 1 ? `${String(i + 1).padStart(2, '0')} / ${String(slides.length).padStart(2, '0')}` : '',
        style: styleSpec
      });
      const buffer = await this.browserCloud.renderHtmlToPng(html, {
        width: preset.width,
        height: preset.height
      });
      images.push({
        buffer,
        slideIndex: i + 1,
        headline: s.headline || cleanTopic,
        fileName: `desain-${normFormat}-${i + 1}.png`
      });
    }

    return {
      ok: true,
      format: normFormat,
      presetLabel: preset.label,
      styleUsed: styleSpec.label,
      matchedFromReference: Boolean(styleSpec.fromReference),
      images
    };
  }

  // ===================== CANVA CONNECT API =====================

  async listCanvaDesigns(query = '', limit = 8) {
    if (!this.isCanvaConfigured()) {
      return {
        ok: false,
        configured: false,
        error: 'CANVA_ACCESS_TOKEN belum diset di Railway. Untuk bikin poster/carousel/thumbnail langsung sekarang tanpa token Canva, ketik `/desain poster <judul>`!'
      };
    }
    const url = `https://api.canva.com/rest/v1/designs?ownership=owned&limit=${Math.min(20, Math.max(1, limit))}${query ? `&query=${encodeURIComponent(query)}` : ''}`;
    const res = await this.fetchImpl(url, {
      headers: { Authorization: `Bearer ${this.config.canvaAccessToken}` }
    });
    if (!res.ok) {
      throw new Error(`Canva API HTTP ${res.status}`);
    }
    const data = await res.json();
    const items = (data.items || []).map((d) => ({
      id: d.id,
      title: d.title || 'Tanpa Judul',
      editUrl: d.urls?.edit_url || '',
      viewUrl: d.urls?.view_url || '',
      updatedAt: d.updated_at || ''
    }));
    return { ok: true, configured: true, count: items.length, items };
  }

  // ===================== FIGMA REST API =====================

  async inspectFigmaFile(urlOrKey) {
    if (!this.isFigmaConfigured()) {
      return {
        ok: false,
        configured: false,
        error: 'FIGMA_ACCESS_TOKEN belum diset di Railway. Tambahkan Personal Access Token Figma di env `FIGMA_ACCESS_TOKEN` untuk inspeksi & ekspor PNG frame Figma.'
      };
    }
    const { fileKey, nodeId } = parseFigmaUrl(urlOrKey);
    if (!fileKey) {
      throw new Error('Link atau File Key Figma tidak valid. Contoh: https://www.figma.com/design/<FILE_KEY>/...');
    }
    const res = await this.fetchImpl(`https://api.figma.com/v1/files/${encodeURIComponent(fileKey)}?depth=2`, {
      headers: { 'X-Figma-Token': this.config.figmaAccessToken }
    });
    if (!res.ok) {
      throw new Error(`Figma API HTTP ${res.status}`);
    }
    const data = await res.json();
    const pages = (data.document?.children || []).map((p) => ({
      id: p.id,
      name: p.name,
      frames: (p.children || []).slice(0, 8).map((f) => ({ id: f.id, name: f.name, type: f.type }))
    }));
    return {
      ok: true,
      configured: true,
      fileKey,
      requestedNodeId: nodeId,
      name: data.name || fileKey,
      lastModified: data.lastModified || '',
      pages
    };
  }

  async exportFigmaNodePng(urlOrKey, explicitNodeId = '') {
    if (!this.isFigmaConfigured()) {
      throw new Error('FIGMA_ACCESS_TOKEN belum diset di Railway.');
    }
    const parsed = parseFigmaUrl(urlOrKey);
    const fileKey = parsed.fileKey;
    const nodeId = explicitNodeId || parsed.nodeId;
    if (!fileKey || !nodeId) {
      throw new Error('Butuh fileKey dan nodeId Figma (atau kirim URL Figma yang memiliki parameter `?node-id=...`).');
    }
    const imgMetaRes = await this.fetchImpl(
      `https://api.figma.com/v1/images/${encodeURIComponent(fileKey)}?ids=${encodeURIComponent(nodeId)}&format=png&scale=2`,
      { headers: { 'X-Figma-Token': this.config.figmaAccessToken } }
    );
    if (!imgMetaRes.ok) {
      throw new Error(`Figma Export API HTTP ${imgMetaRes.status}`);
    }
    const meta = await imgMetaRes.json();
    const imgUrl = meta.images?.[nodeId] || Object.values(meta.images || {})[0];
    if (!imgUrl) {
      throw new Error(`Node Figma ${nodeId} tidak menghasilkan gambar PNG.`);
    }
    const pngRes = await this.fetchImpl(imgUrl);
    if (!pngRes.ok) {
      throw new Error(`Gagal mengunduh PNG hasil ekspor Figma (HTTP ${pngRes.status}).`);
    }
    const arr = await pngRes.arrayBuffer();
    return {
      ok: true,
      fileKey,
      nodeId,
      buffer: Buffer.from(arr),
      fileName: `figma-${fileKey}-${nodeId.replace(/[^a-zA-Z0-9]/g, '_')}.png`
    };
  }
}
