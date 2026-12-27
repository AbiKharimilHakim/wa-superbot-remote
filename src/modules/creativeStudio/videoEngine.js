/**
 * Tahap 5 — Video Engine 24/7 (FFmpeg + AI Auto-Subtitle + Promo Motion Video + iOS 27 Handoff):
 * - Video -> Audio MP3
 * - Kompres Video WA (720p ringan)
 * - Potong / Trim Video (start - end timestamp)
 * - AI Auto-Subtitle (.srt) via Gemini Audio + Burn-In Subtitle ke MP4
 * - Promo Motion Video MP4 (Remotion-style 9:16 Reels/TikTok atau 16:9 via Chromium slides + FFmpeg zoom/fade)
 * - Handoff iOS 27 ke CapCut / VN / Alight Motion / InShot
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { buildVisualDesignHtml } from './designStudio.js';
import {
  ANTI_SLOP_COPY_RULES,
  extractStyleFromReference,
  resolveStyleSpec
} from './styleEngine.js';

const execFileAsync = promisify(execFile);

export function detectFfmpegExecutable(configuredPath = '') {
  const candidates = [
    configuredPath,
    process.env.FFMPEG_PATH,
    '/usr/bin/ffmpeg',
    '/usr/local/bin/ffmpeg',
    'C:\\ffmpeg\\bin\\ffmpeg.exe',
    'ffmpeg'
  ].filter(Boolean);

  for (const c of candidates) {
    if (c === 'ffmpeg') return c;
    if (fs.existsSync(c)) return c;
  }
  return 'ffmpeg';
}

export function normalizeTimestamp(raw = '00:00') {
  const s = String(raw || '').trim();
  if (/^\d{1,2}:\d{2}:\d{2}(?:\.\d+)?$/.test(s)) return s;
  if (/^\d{1,2}:\d{2}(?:\.\d+)?$/.test(s)) return `00:${s.padStart(5, '0')}`;
  if (/^\d+(?:\.\d+)?$/.test(s)) {
    const sec = Math.max(0, Number(s));
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    const r = (sec % 60).toFixed(0).padStart(2, '0');
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${r}`;
  }
  throw new Error(`Format waktu tidak valid: "${raw}". Gunakan format detik (mis. 15) atau MM:SS (mis. 00:15).`);
}

export function sanitizeSrtContent(raw = '') {
  const text = String(raw || '')
    .replace(/```(?:srt)?/gi, '')
    .replace(/```/g, '')
    .trim();
  // Pastikan ada minimal 1 blok timestamp SRT valid
  if (!/\d{2}:\d{2}:\d{2},\d{3}\s*-->\s*\d{2}:\d{2}:\d{2},\d{3}/.test(text)) {
    return '';
  }
  return text + '\n';
}

export const IOS_EDITOR_APPS = {
  capcut: { name: 'CapCut', scheme: 'capcut://' },
  vn: { name: 'VN Video Editor', scheme: 'vlognow://' },
  inshot: { name: 'InShot', scheme: 'inshot://' },
  alightmotion: { name: 'Alight Motion', scheme: 'alightmotion://' },
  instagram: { name: 'Instagram', scheme: 'instagram://camera' },
  tiktok: { name: 'TikTok', scheme: 'snssdk1233://' }
};

export class VideoEngine {
  constructor({ config = {}, browserCloud = null, brain = null, execFileImpl = execFileAsync } = {}) {
    this.config = config;
    this.browserCloud = browserCloud;
    this.brain = brain;
    this.execFileImpl = execFileImpl;
    this.ffmpegPath = detectFfmpegExecutable(config.ffmpegPath || '');
    this._ffmpegChecked = null;
  }

  async isFfmpegAvailable() {
    if (this._ffmpegChecked !== null) return this._ffmpegChecked;
    try {
      await this.execFileImpl(this.ffmpegPath, ['-version'], { timeout: 5000 });
      this._ffmpegChecked = true;
    } catch {
      this._ffmpegChecked = false;
    }
    return this._ffmpegChecked;
  }

  getStatusSummary() {
    return {
      ffmpegPath: this.ffmpegPath,
      ffmpegAvailable: this._ffmpegChecked === true
    };
  }

  async withTempWorkDir(fn) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'superbot-vid-'));
    try {
      return await fn(dir);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }

  async runFfmpeg(args, { timeoutMs = 120_000, cwd } = {}) {
    const avail = await this.isFfmpegAvailable();
    if (!avail) {
      throw new Error('FFmpeg tidak ditemukan di server. Pastikan `ffmpeg` terinstal di Dockerfile/lingkungan.');
    }
    await this.execFileImpl(this.ffmpegPath, ['-y', ...args], {
      timeout: timeoutMs,
      maxBuffer: 10 * 1024 * 1024,
      ...(cwd ? { cwd } : {})
    });
  }

  async extractMp3(videoBuffer, baseName = 'audio') {
    return await this.withTempWorkDir(async (dir) => {
      const inPath = path.join(dir, 'input.mp4');
      const outPath = path.join(dir, 'output.mp3');
      fs.writeFileSync(inPath, videoBuffer);
      await this.runFfmpeg(['-i', inPath, '-vn', '-acodec', 'libmp3lame', '-b:a', '128k', outPath]);
      return {
        buffer: fs.readFileSync(outPath),
        fileName: `${baseName.replace(/\.[^.]+$/, '')}.mp3`,
        mimeType: 'audio/mpeg'
      };
    });
  }

  async compressVideo(videoBuffer, baseName = 'video') {
    return await this.withTempWorkDir(async (dir) => {
      const inPath = path.join(dir, 'input.mp4');
      const outPath = path.join(dir, 'compressed.mp4');
      fs.writeFileSync(inPath, videoBuffer);
      await this.runFfmpeg([
        '-i', inPath,
        '-vf', 'scale=\'min(720,iw)\':-2',
        '-c:v', 'libx264',
        '-preset', 'veryfast',
        '-crf', '28',
        '-c:a', 'aac',
        '-b:a', '96k',
        '-movflags', '+faststart',
        outPath
      ]);
      const outBuf = fs.readFileSync(outPath);
      return {
        buffer: outBuf,
        originalKb: Math.round(videoBuffer.length / 1024),
        compressedKb: Math.round(outBuf.length / 1024),
        fileName: `${baseName.replace(/\.[^.]+$/, '')}-kompres.mp4`,
        mimeType: 'video/mp4'
      };
    });
  }

  async trimVideo(videoBuffer, { start = '00:00', end = '00:15', baseName = 'video' } = {}) {
    const startTs = normalizeTimestamp(start);
    const endTs = normalizeTimestamp(end);
    return await this.withTempWorkDir(async (dir) => {
      const inPath = path.join(dir, 'input.mp4');
      const outPath = path.join(dir, 'trimmed.mp4');
      fs.writeFileSync(inPath, videoBuffer);
      await this.runFfmpeg([
        '-ss', startTs,
        '-to', endTs,
        '-i', inPath,
        '-c:v', 'libx264',
        '-preset', 'veryfast',
        '-crf', '24',
        '-c:a', 'aac',
        '-movflags', '+faststart',
        outPath
      ]);
      return {
        buffer: fs.readFileSync(outPath),
        startTs,
        endTs,
        fileName: `${baseName.replace(/\.[^.]+$/, '')}-potong.mp4`,
        mimeType: 'video/mp4'
      };
    });
  }

  /**
   * AI Auto-Subtitle (.srt) + Burn-In Subtitle ke video MP4:
   * 1. Ekstrak audio MP3 ringan pakai FFmpeg
   * 2. Kirim audio ke Gemini multimodal untuk transkripsi ber-timestamp SRT
   * 3. Burn-in subtitle langsung ke video MP4 (dengan gaya teks putih border hitam mudah dibaca)
   */
  async addAiSubtitles(videoBuffer, { language = 'Indonesia', burnIn = true, baseName = 'video' } = {}) {
    if (!this.brain?.isConfigured?.() || typeof this.brain.createWithFallback !== 'function') {
      throw new Error('Gemini AI belum aktif untuk transkripsi AI Auto-Subtitle.');
    }

    return await this.withTempWorkDir(async (dir) => {
      const inPath = path.join(dir, 'input.mp4');
      const mp3Path = path.join(dir, 'audio.mp3');
      const srtPath = path.join(dir, 'subs.srt');
      const outPath = path.join(dir, 'subtitled.mp4');
      fs.writeFileSync(inPath, videoBuffer);

      await this.runFfmpeg(['-i', inPath, '-vn', '-ac', '1', '-ar', '16000', '-b:a', '48k', mp3Path]);
      const mp3Base64 = fs.readFileSync(mp3Path).toString('base64');

      const prompt = [
        `Transkripsikan ucapan dalam audio ini ke format subtitle SRT (.srt) berbahasa ${language} yang rapi dan akurat.`,
        'Aturan ketat:',
        '- Setiap baris maksimal 7-9 kata agar enak dibaca di layar HP.',
        '- Gunakan format timestamp SRT persis: `00:00:00,000 --> 00:00:03,500`.',
        '- Balas HANYA isi file .srt valid tanpa penjelasan tambahan atau markdown fence.'
      ].join('\n');

      const { response } = await this.brain.createWithFallback({
        chatJid: '__creative_srt__',
        preferredModel: this.brain.audioModel || this.brain.model,
        input: [
          { type: 'text', text: prompt },
          { type: 'audio', data: mp3Base64, mime_type: 'audio/mpeg' }
        ],
        useHistory: false
      });

      const rawSrt = typeof response?.output_text === 'string'
        ? response.output_text
        : (response?.steps || [])
            .flatMap((s) => (s.type === 'model_output' ? s.content || [] : []))
            .map((p) => p.text || '')
            .join('\n');

      const srtText = sanitizeSrtContent(rawSrt);
      if (!srtText) {
        throw new Error('Audio tidak mengandung ucapan yang cukup jelas untuk dibuatkan subtitle SRT.');
      }

      fs.writeFileSync(srtPath, srtText, 'utf8');

      let videoOutBuffer = null;
      if (burnIn) {
        await this.runFfmpeg(
          [
            '-i', 'input.mp4',
            '-vf', "subtitles=subs.srt:force_style='FontName=DejaVu Sans,FontSize=18,PrimaryColour=&H00FFFFFF,OutlineColour=&H00000000,Outline=2,Alignment=2,MarginV=28'",
            '-c:v', 'libx264',
            '-preset', 'veryfast',
            '-crf', '24',
            '-c:a', 'copy',
            '-movflags', '+faststart',
            'subtitled.mp4'
          ],
          { cwd: dir }
        );
        videoOutBuffer = fs.readFileSync(outPath);
      }

      return {
        ok: true,
        srtText,
        srtBuffer: Buffer.from(srtText, 'utf8'),
        srtFileName: `${baseName.replace(/\.[^.]+$/, '')}.srt`,
        videoBuffer: videoOutBuffer,
        videoFileName: `${baseName.replace(/\.[^.]+$/, '')}-subtitle.mp4`
      };
    });
  }

  /**
   * Motion Video MP4 (9:16 Reels/TikTok/Shorts atau 16:9 horizontal) bergaya Editorial Anti-Slop:
   * - Mendukung `stylePreset` (editorial_paper, swiss_bold, clean_light, warm_sage, studio_mono)
   * - Mendukung `referenceMedia` (tiru palet warna, tipografi & vibe dari gambar referensi user!)
   * - Copywriting disusun tajam oleh AI (tanpa watermark/klise), dirender dengan gerak halus Ken Burns + fade!
   */
  async renderPromoMotionVideo({
    title = 'Video Motion',
    points = [],
    orientation = 'vertical',
    brandKit = {},
    stylePreset = 'editorial_paper',
    referenceMedia = null,
    secondsPerSlide = 3
  } = {}) {
    if (!this.browserCloud?.isChromiumAvailable?.()) {
      throw new Error('Chromium headless belum tersedia untuk merender frame video.');
    }
    const avail = await this.isFfmpegAvailable();
    if (!avail) {
      throw new Error('FFmpeg belum tersedia di server untuk merender video MP4.');
    }

    const isVertical = orientation !== 'horizontal';
    const format = isVertical ? 'story' : 'thumbnail';
    const width = isVertical ? 720 : 1280;
    const height = isVertical ? 1280 : 720;
    const dur = Math.min(6, Math.max(2, Number(secondsPerSlide) || 3));

    const styleSpec = referenceMedia?.base64
      ? await extractStyleFromReference({ brain: this.brain, referenceMedia, fallbackPreset: stylePreset })
      : resolveStyleSpec(stylePreset || 'editorial_paper');

    const cleanPoints = (Array.isArray(points) ? points : String(points || '').split(/[;\n|]+/))
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 5);

    let slideSpecs = [
      {
        eyebrow: brandKit.name || 'RINGKASAN',
        headline: String(title || 'Video Motion').slice(0, 80),
        subheadline: brandKit.tagline || '',
        bullets: []
      },
      {
        eyebrow: 'INTI PEMBAHASAN',
        headline: cleanPoints[0] || String(title).slice(0, 60),
        subheadline: '',
        bullets: cleanPoints.length > 0 ? cleanPoints : ['Fokus pada data konkret & alur yang jelas']
      },
      {
        eyebrow: 'PENUTUP',
        headline: cleanPoints[cleanPoints.length - 1] || String(title).slice(0, 60),
        subheadline: brandKit.handle || '',
        cta: '',
        bullets: []
      }
    ];

    // Susun storyboard editorial yang tajam via Gemini (anti-slop!) bila AI aktif
    if (this.brain?.isConfigured?.() && typeof this.brain.createWithFallback === 'function') {
      const prompt = [
        `Kamu adalah Motion Graphic Director. Buatkan storyboard 3 slide singkat bahasa Indonesia untuk video motion (${isVertical ? '9:16 vertikal' : '16:9 horizontal'}) tentang: "${title}".`,
        cleanPoints.length > 0 ? `Poin dari user: ${cleanPoints.join('; ')}` : '',
        `Gaya visual: ${styleSpec.moodDescription}`,
        ANTI_SLOP_COPY_RULES,
        'Slide 1: Hook kuat (<= 7 kata) + subheadline singkat (<= 12 kata), bullets [].',
        'Slide 2: Inti materi / 3 poin paling konkret (<= 10 kata per poin).',
        'Slide 3: Kesimpulan tajam / takeaway (<= 8 kata), tanpa kalimat klise "Cek link di bio" kecuali topiknya memang jualan/promo.',
        'Balas HANYA JSON array 3 objek tanpa markdown fence:',
        '[{"eyebrow":"...","headline":"...","subheadline":"...","statValue":"","statLabel":"","bullets":["..."],"cta":""}]'
      ].filter(Boolean).join('\n');

      try {
        const { response } = await this.brain.createWithFallback({
          chatJid: '__creative_video_story__',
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
          if (Array.isArray(parsed) && parsed.length >= 2) {
            slideSpecs = parsed.slice(0, 4);
          }
        }
      } catch {
        // Fallback ke slideSpecs default
      }
    }

    return await this.withTempWorkDir(async (dir) => {
      const slidePaths = [];
      for (let i = 0; i < slideSpecs.length; i++) {
        const html = buildVisualDesignHtml({
          format,
          eyebrow: slideSpecs[i].eyebrow || `0${i + 1}`,
          headline: slideSpecs[i].headline || title,
          subheadline: slideSpecs[i].subheadline || '',
          statValue: slideSpecs[i].statValue || '',
          statLabel: slideSpecs[i].statLabel || '',
          bullets: Array.isArray(slideSpecs[i].bullets) ? slideSpecs[i].bullets : [],
          cta: slideSpecs[i].cta || '',
          footerLeft: brandKit.handle || brandKit.name || '',
          footerRight: `${String(i + 1).padStart(2, '0')} / ${String(slideSpecs.length).padStart(2, '0')}`,
          style: styleSpec
        });
        const rawPng = await this.browserCloud.renderHtmlToPng(html, {
          width: isVertical ? 1080 : 1280,
          height: isVertical ? 1920 : 720
        });
        const imgPath = path.join(dir, `slide-${i}.png`);
        fs.writeFileSync(imgPath, rawPng);
        slidePaths.push(imgPath);
      }

      // Render tiap slide dengan gerak halus Ken Burns (subtle zoom 1.00 -> 1.04) + fade in/out
      const fps = 24;
      const totalFrames = dur * fps;
      const clipPaths = [];
      for (let i = 0; i < slidePaths.length; i++) {
        const clipPath = path.join(dir, `clip-${i}.mp4`);
        await this.runFfmpeg([
          '-loop', '1',
          '-t', String(dur),
          '-i', slidePaths[i],
          '-vf', `scale=${Math.round(width * 1.1)}:${Math.round(height * 1.1)},zoompan=z='min(zoom+0.0006,1.05)':d=${totalFrames}:x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':s=${width}x${height}:fps=${fps},fade=t=in:st=0:d=0.35,fade=t=out:st=${Math.max(0.5, dur - 0.35)}:d=0.35,format=yuv420p`,
          '-r', String(fps),
          '-c:v', 'libx264',
          '-preset', 'veryfast',
          '-crf', '23',
          clipPath
        ]);
        clipPaths.push(clipPath);
      }

      const listFile = path.join(dir, 'concat.txt');
      fs.writeFileSync(listFile, clipPaths.map((p) => `file '${p.replace(/'/g, "'\\''")}'`).join('\n'), 'utf8');
      const outPath = path.join(dir, 'promo.mp4');
      await this.runFfmpeg(['-f', 'concat', '-safe', '0', '-i', listFile, '-c', 'copy', '-movflags', '+faststart', outPath]);

      return {
        ok: true,
        buffer: fs.readFileSync(outPath),
        durationSeconds: dur * slidePaths.length,
        orientation,
        styleUsed: styleSpec.label,
        matchedFromReference: Boolean(styleSpec.fromReference),
        fileName: `video-${isVertical ? 'reels' : 'landscape'}.mp4`,
        mimeType: 'video/mp4'
      };
    });
  }
}
