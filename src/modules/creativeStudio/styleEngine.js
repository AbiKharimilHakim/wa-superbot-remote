/**
 * Anti-Slop Design & Style-Match Engine:
 * - 5 preset gaya editorial & studio modern (non-AI-slop, tanpa gradasi neon murahan & tanpa watermark bot)
 * - Ekstraksi Style DNA (palet warna hex, mode terang/gelap, gaya font, layout, tone) dari foto/screenshot referensi via Gemini Vision
 * - Aturan copywriting anti-klise AI untuk Poster, Carousel, PPTX, DOCX, dan Video Motion
 */

export const ANTI_SLOP_COPY_RULES = [
  'ATURAN PENULISAN ANTI-AI-SLOP (WAJIB DIPATUHI):',
  '1. DILARANG memakai klise AI seperti "Di era digital yang terus berkembang", "Berikut adalah beberapa poin penting", "Kesimpulannya, sangat penting bagi kita", "tidak hanya ... tetapi juga ...", "revolusioner", "transformasional", atau "game-changer".',
  '2. DILARANG membanjiri teks dengan emoji (maksimal 0-1 emoji per seluruh dokumen/desain; untuk gaya editorial/akademik gunakan 0 emoji).',
  '3. Tulis kalimat langsung, tajam, konkret, spesifik (pakai angka/contoh nyata jika relevan), seperti ditulis oleh desainer & editor manusia profesional.',
  '4. DILARANG mencantumkan watermark atau nama bot ("SuperBot", "Dibuat otomatis oleh AI", dll.).'
].join('\n');

export const STYLE_PRESETS = {
  editorial_paper: {
    id: 'editorial_paper',
    label: 'Editorial Paper (Majalah Hangat)',
    mode: 'light',
    layout: 'editorial',
    fontVibe: 'serif',
    bgColor: '#F7F4ED',
    surfaceColor: '#EFECE3',
    cardColor: '#FFFFFF',
    textColor: '#161614',
    mutedColor: '#5C584F',
    accentColor: '#C2410C',
    accentSoft: '#FFEDD5',
    accentTextColor: '#FFFFFF',
    borderColor: '#D6D1C4',
    moodDescription: 'Gaya editorial majalah kertas hangat dengan tipografi serif tegas, ruang putih lega, dan aksen terakota.'
  },
  swiss_bold: {
    id: 'swiss_bold',
    label: 'Swiss Grid (Modern Tipografis)',
    mode: 'light',
    layout: 'swiss_grid',
    fontVibe: 'sans',
    bgColor: '#FFFFFF',
    surfaceColor: '#F4F4F5',
    cardColor: '#FFFFFF',
    textColor: '#0A0A0A',
    mutedColor: '#52525B',
    accentColor: '#DC2626',
    accentSoft: '#FEE2E2',
    accentTextColor: '#FFFFFF',
    borderColor: '#18181B',
    moodDescription: 'Gaya Swiss International: latar putih bersih, garis tegas hitam, hierarki huruf besar, dan aksen merah tajam.'
  },
  clean_light: {
    id: 'clean_light',
    label: 'Clean Light (Minimalis Profesional)',
    mode: 'light',
    layout: 'clean_minimal',
    fontVibe: 'sans',
    bgColor: '#F8FAFC',
    surfaceColor: '#FFFFFF',
    cardColor: '#FFFFFF',
    textColor: '#0F172A',
    mutedColor: '#475569',
    accentColor: '#1D4ED8',
    accentSoft: '#DBEAFE',
    accentTextColor: '#FFFFFF',
    borderColor: '#CBD5E1',
    moodDescription: 'Gaya minimalis korporat/produk modern: latar terang sangat bersih, kartu tipis rapi, dan aksen biru kobalt.'
  },
  warm_sage: {
    id: 'warm_sage',
    label: 'Warm Sage (Organik & Tenang)',
    mode: 'light',
    layout: 'editorial',
    fontVibe: 'serif',
    bgColor: '#F3F5F0',
    surfaceColor: '#E6ECE0',
    cardColor: '#FFFFFF',
    textColor: '#172E23',
    mutedColor: '#4A5D52',
    accentColor: '#2F6F4E',
    accentSoft: '#DCFCE7',
    accentTextColor: '#FFFFFF',
    borderColor: '#C6D3C0',
    moodDescription: 'Gaya natural sage dengan latar hijau lembut, teks hijau tua, dan komposisi tenang.'
  },
  studio_mono: {
    id: 'studio_mono',
    label: 'Studio Monochrome (Gelap Arsitektural)',
    mode: 'dark',
    layout: 'bold_poster',
    fontVibe: 'sans',
    bgColor: '#111113',
    surfaceColor: '#1C1C20',
    cardColor: '#18181B',
    textColor: '#F4F4F5',
    mutedColor: '#A1A1AA',
    accentColor: '#EAB308',
    accentSoft: '#422006',
    accentTextColor: '#111113',
    borderColor: '#2E2E34',
    moodDescription: 'Gaya studio gelap arsitektural matte tanpa gradasi neon, garis tipis presisi, dan aksen kuning emas.'
  }
};

// Pemetaan alias tema lama agar tetap kompatibel mundur
const LEGACY_THEME_MAP = {
  navy: 'clean_light',
  emerald: 'warm_sage',
  purple: 'studio_mono',
  coral: 'editorial_paper',
  editorial: 'editorial_paper',
  majalah: 'editorial_paper',
  swiss: 'swiss_bold',
  minimal: 'clean_light',
  light: 'clean_light',
  terang: 'clean_light',
  sage: 'warm_sage',
  dark: 'studio_mono',
  gelap: 'studio_mono',
  mono: 'studio_mono'
};

export function sanitizeHexColor(hex, fallback) {
  const s = String(hex || '').trim();
  if (/^#[0-9a-fA-F]{6}$/.test(s)) return s.toUpperCase();
  if (/^[0-9a-fA-F]{6}$/.test(s)) return `#${s.toUpperCase()}`;
  return fallback;
}

export function stripHash(hex, fallback = '0F172A') {
  return sanitizeHexColor(hex, `#${fallback}`).replace(/^#/, '');
}

export function resolveStyleSpec(styleOrName = 'editorial_paper', overrides = {}) {
  if (styleOrName && typeof styleOrName === 'object' && styleOrName.bgColor) {
    const base = STYLE_PRESETS[styleOrName.id] || STYLE_PRESETS.editorial_paper;
    return {
      ...base,
      ...styleOrName,
      bgColor: sanitizeHexColor(styleOrName.bgColor, base.bgColor),
      surfaceColor: sanitizeHexColor(styleOrName.surfaceColor, base.surfaceColor),
      cardColor: sanitizeHexColor(styleOrName.cardColor, base.cardColor),
      textColor: sanitizeHexColor(styleOrName.textColor, base.textColor),
      mutedColor: sanitizeHexColor(styleOrName.mutedColor, base.mutedColor),
      accentColor: sanitizeHexColor(styleOrName.accentColor, base.accentColor),
      accentSoft: sanitizeHexColor(styleOrName.accentSoft, base.accentSoft),
      accentTextColor: sanitizeHexColor(styleOrName.accentTextColor, base.accentTextColor),
      borderColor: sanitizeHexColor(styleOrName.borderColor, base.borderColor)
    };
  }

  const key = String(styleOrName || 'editorial_paper').trim().toLowerCase();
  const mappedKey = STYLE_PRESETS[key] ? key : (LEGACY_THEME_MAP[key] || 'editorial_paper');
  const base = STYLE_PRESETS[mappedKey] || STYLE_PRESETS.editorial_paper;
  return {
    ...base,
    ...(overrides && typeof overrides === 'object' ? overrides : {})
  };
}

/**
 * Ekstrak Style DNA (palet warna hex, mode terang/gelap, gaya font, layout, tone)
 * dari foto/screenshot referensi user menggunakan Gemini Vision.
 */
export async function extractStyleFromReference({ brain, referenceMedia, fallbackPreset = 'editorial_paper' } = {}) {
  const fallback = resolveStyleSpec(fallbackPreset);
  if (!referenceMedia?.base64 || !brain?.isConfigured?.() || typeof brain.createWithFallback !== 'function') {
    return fallback;
  }

  const prompt = [
    'Kamu adalah Art Director & Brand Designer senior.',
    'Analisis gambar REFERENSI desain ini dan ekstrak DNA visualnya secara presisi agar desain baru (poster/PPT/video/dokumen) benar-benar mengikuti rasa, warna, dan gaya gambar ini.',
    'Perhatikan dengan teliti:',
    '- Apakah latar belakangnya terang (light) atau gelap (dark)? Ambil warna hex ASLI latar belakangnya.',
    '- Apa warna teks utama, warna teks sekunder, warna kotak/surface, warna garis/border, dan warna aksen utamanya?',
    '- Gaya tipografinya lebih dekat ke "serif" (majalah/editorial/akademik), "sans" (modern/swiss/minimal), atau "mono" (teknis/data)?',
    '- Layout-nya lebih dekat ke "editorial", "swiss_grid", "clean_minimal", atau "bold_poster"?',
    'Pastikan kontras antara textColor dan bgColor sangat mudah dibaca!',
    'Balas HANYA JSON valid tanpa markdown fence:',
    '{"mode":"light|dark","layout":"editorial|swiss_grid|clean_minimal|bold_poster","fontVibe":"serif|sans|mono","bgColor":"#RRGGBB","surfaceColor":"#RRGGBB","cardColor":"#RRGGBB","textColor":"#RRGGBB","mutedColor":"#RRGGBB","accentColor":"#RRGGBB","accentSoft":"#RRGGBB","accentTextColor":"#RRGGBB","borderColor":"#RRGGBB","moodDescription":"ringkasan 1 kalimat gaya referensi","copyTone":"gaya bahasa yang cocok"}'
  ].join('\n');

  try {
    const input = [
      { type: 'text', text: prompt },
      { type: 'image', data: referenceMedia.base64, mime_type: referenceMedia.mimeType || 'image/jpeg' }
    ];
    const { response } = await brain.createWithFallback({
      chatJid: '__style_extract__',
      preferredModel: brain.model,
      input,
      useHistory: false
    });
    const text = typeof response?.output_text === 'string'
      ? response.output_text
      : (response?.steps || [])
          .flatMap((s) => (s.type === 'model_output' ? s.content || [] : []))
          .map((p) => p.text || '')
          .join('\n');
    const m = text.match(/\{[\s\S]*\}/);
    if (!m) return fallback;

    const parsed = JSON.parse(m[0]);
    const isDark = String(parsed.mode || '').toLowerCase() === 'dark';
    const base = isDark ? STYLE_PRESETS.studio_mono : STYLE_PRESETS.editorial_paper;
    const validLayouts = new Set(['editorial', 'swiss_grid', 'clean_minimal', 'bold_poster']);
    const validFonts = new Set(['serif', 'sans', 'mono']);

    return {
      ...base,
      id: 'reference_match',
      label: 'Style Match dari Referensi',
      fromReference: true,
      mode: isDark ? 'dark' : 'light',
      layout: validLayouts.has(parsed.layout) ? parsed.layout : base.layout,
      fontVibe: validFonts.has(parsed.fontVibe) ? parsed.fontVibe : base.fontVibe,
      bgColor: sanitizeHexColor(parsed.bgColor, base.bgColor),
      surfaceColor: sanitizeHexColor(parsed.surfaceColor, base.surfaceColor),
      cardColor: sanitizeHexColor(parsed.cardColor, base.cardColor),
      textColor: sanitizeHexColor(parsed.textColor, base.textColor),
      mutedColor: sanitizeHexColor(parsed.mutedColor, base.mutedColor),
      accentColor: sanitizeHexColor(parsed.accentColor, base.accentColor),
      accentSoft: sanitizeHexColor(parsed.accentSoft, base.accentSoft),
      accentTextColor: sanitizeHexColor(parsed.accentTextColor, base.accentTextColor),
      borderColor: sanitizeHexColor(parsed.borderColor, base.borderColor),
      moodDescription: String(parsed.moodDescription || 'Mengikuti gaya visual contoh referensi.').slice(0, 180),
      copyTone: String(parsed.copyTone || 'lugas & modern').slice(0, 80)
    };
  } catch (err) {
    console.warn('[STYLE] Gagal ekstrak referensi, memakai preset default:', err?.message || err);
    return fallback;
  }
}
