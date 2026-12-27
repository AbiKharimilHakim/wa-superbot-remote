/**
 * Tahap 5 — Personal Brand Kit, AI Creative Director Content Drafts,
 * GitHub Portfolio/Blog Publisher (Level 2 Approval YA!), & iOS 27 Handoff.
 */

import path from 'node:path';
import { IOS_EDITOR_APPS } from './videoEngine.js';

const DEFAULT_BRAND_KIT = {
  name: 'Portofolio Data & AI',
  handle: '@datascience.id',
  tagline: 'Data Science · AI · Analytics',
  primaryColor: '#0F172A',
  accentColor: '#2563EB',
  tone: 'Informatif, modern, ramah mahasiswa/profesional muda Indonesia'
};

export class ContentPublisher {
  constructor({ config = {}, store, brain = null, iosBridge = null, fetchImpl = fetch } = {}) {
    this.config = config;
    this.store = store;
    this.brain = brain;
    this.iosBridge = iosBridge;
    this.fetchImpl = fetchImpl;
    this.brandFile = path.join(store.dataDir, 'brand-kit.json');
    this.draftsFile = path.join(store.dataDir, 'content-drafts.json');
  }

  getBrandKit() {
    const saved = this.store.readJson(this.brandFile, DEFAULT_BRAND_KIT);
    return { ...DEFAULT_BRAND_KIT, ...saved };
  }

  updateBrandKit(patch = {}) {
    const cur = this.getBrandKit();
    const next = { ...cur };
    if (patch.name) next.name = String(patch.name).trim().slice(0, 60);
    if (patch.handle) next.handle = String(patch.handle).trim().slice(0, 50);
    if (patch.tagline) next.tagline = String(patch.tagline).trim().slice(0, 100);
    if (patch.tone) next.tone = String(patch.tone).trim().slice(0, 140);
    if (patch.primaryColor && /^#[0-9a-fA-F]{6}$/.test(String(patch.primaryColor).trim())) {
      next.primaryColor = String(patch.primaryColor).trim().toUpperCase();
    }
    if (patch.accentColor && /^#[0-9a-fA-F]{6}$/.test(String(patch.accentColor).trim())) {
      next.accentColor = String(patch.accentColor).trim().toUpperCase();
    }
    this.store.writeJson(this.brandFile, next);
    return next;
  }

  listDrafts(limit = 10) {
    const state = this.store.readJson(this.draftsFile, { drafts: [] });
    return (state.drafts || []).slice(0, limit);
  }

  saveDraft({ platform = 'linkedin', topic = '', title = '', body = '', hashtags = '' }) {
    const state = this.store.readJson(this.draftsFile, { drafts: [] });
    const draft = {
      id: `DRF-${Date.now().toString(36).toUpperCase()}`,
      platform: String(platform || 'linkedin').toLowerCase(),
      topic: String(topic || '').slice(0, 140),
      title: String(title || topic || 'Draf Konten').slice(0, 140),
      body: String(body || '').slice(0, 4000),
      hashtags: String(hashtags || '').slice(0, 300),
      status: 'Draft',
      createdAt: new Date().toISOString()
    };
    state.drafts.unshift(draft);
    if (state.drafts.length > 100) state.drafts.length = 100;
    this.store.writeJson(this.draftsFile, state);
    return draft;
  }

  isGithubConfigured() {
    return Boolean(this.config.githubToken && this.config.githubBlogRepo);
  }

  getStatusSummary() {
    return {
      brandName: this.getBrandKit().name,
      draftsCount: this.listDrafts(100).length,
      githubPublishConfigured: this.isGithubConfigured()
    };
  }

  /**
   * AI Creative Director: buat script Reels/TikTok, caption IG, post LinkedIn, atau artikel Blog Markdown.
   */
  async generateContentDraft({ platform = 'linkedin', topic = '', notes = '' }) {
    const cleanTopic = String(topic || '').trim();
    if (!cleanTopic) throw new Error('Topik konten tidak boleh kosong.');
    const plat = String(platform || 'linkedin').toLowerCase();
    const brand = this.getBrandKit();

    let body = `Draf konten ${plat.toUpperCase()} tentang "${cleanTopic}".`;
    if (this.brain?.isConfigured?.() && typeof this.brain.createWithFallback === 'function') {
      const formatGuide =
        plat === 'tiktok' || plat === 'reels'
          ? 'Buat SCRIPT VIDEO pendek 30-45 detik dengan struktur: [HOOK 0-3 dtk], [ISI 3-30 dtk], [CTA 30-45 dtk], plus Caption & 5 Hashtag.'
          : plat === 'blog' || plat === 'portofolio'
            ? 'Buat artikel Markdown portofolio/blog terstruktur (Judul H1, Ringkasan, Poin Teknis, Kesimpulan).'
            : plat === 'ig' || plat === 'instagram'
              ? 'Buat teks Carousel Instagram 4 slide + Caption menarik + 6 Hashtag relevan.'
              : 'Buat postingan LinkedIn profesional yang engaging (hook kuat, cerita/insight terstruktur bullet pendek, pertanyaan penutup, 4 hashtag).';

      const prompt = [
        `Kamu adalah AI Creative Director untuk brand "${brand.name}" (${brand.handle}) dengan gaya: ${brand.tone}.`,
        `Platform: ${plat.toUpperCase()}.`,
        `Topik: "${cleanTopic}".`,
        notes ? `Catatan tambahan: ${notes}` : '',
        formatGuide,
        'Tulis dalam Bahasa Indonesia natural, rapi, dan siap copy-paste.'
      ].filter(Boolean).join('\n');

      try {
        const { response } = await this.brain.createWithFallback({
          chatJid: '__creative_content__',
          preferredModel: this.brain.model,
          input: prompt,
          useHistory: false
        });
        const text = typeof response?.output_text === 'string'
          ? response.output_text.trim()
          : (response?.steps || [])
              .flatMap((s) => (s.type === 'model_output' ? s.content || [] : []))
              .map((p) => p.text || '')
              .join('\n')
              .trim();
        if (text) body = text;
      } catch {
        // Gunakan draf fallback
      }
    }

    return this.saveDraft({ platform: plat, topic: cleanTopic, title: cleanTopic, body });
  }

  /**
   * Publikasikan artikel Markdown ke repo GitHub Blog/Portofolio (WAJIB dipanggil hanya setelah Approval YA Level 2!).
   */
  async publishMarkdownToGithub({ filePath, title, markdownContent, commitMessage = '' }) {
    if (!this.isGithubConfigured()) {
      throw new Error('GITHUB_TOKEN atau GITHUB_BLOG_REPO (format `user/repo`) belum diset di Railway.');
    }
    const cleanPath = String(filePath || '')
      .replace(/^\/+/, '')
      .replace(/\.\./g, '')
      .trim() || `posts/${new Date().toISOString().slice(0, 10)}-${String(title || 'artikel').toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 40)}.md`;

    const apiUrl = `https://api.github.com/repos/${this.config.githubBlogRepo}/contents/${cleanPath}`;
    const headers = {
      Authorization: `Bearer ${this.config.githubToken}`,
      Accept: 'application/vnd.github+json',
      'User-Agent': 'SuperBot-WA/5.0'
    };

    // Cek apakah file sudah ada (untuk dapat sha)
    let sha;
    const getRes = await this.fetchImpl(apiUrl, { headers });
    if (getRes.ok) {
      const existing = await getRes.json();
      sha = existing.sha;
    }

    const putRes = await this.fetchImpl(apiUrl, {
      method: 'PUT',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        message: commitMessage || `feat(blog): publish ${title || cleanPath} via SuperBot WA`,
        content: Buffer.from(String(markdownContent || ''), 'utf8').toString('base64'),
        ...(sha ? { sha } : {})
      })
    });

    if (!putRes.ok) {
      const errTxt = await putRes.text().catch(() => '');
      throw new Error(`GitHub API HTTP ${putRes.status}: ${errTxt.slice(0, 150)}`);
    }
    const data = await putRes.json();
    return {
      ok: true,
      path: cleanPath,
      htmlUrl: data.content?.html_url || `https://github.com/${this.config.githubBlogRepo}/blob/main/${cleanPath}`
    };
  }

  /**
   * Handoff ke iPhone (iOS 27 Bridge): kirim caption + buka CapCut / VN / InShot / Alight Motion / IG / TikTok.
   */
  async handoffToIphone({ app = 'capcut', caption = '', mediaUrl = '' }) {
    if (!this.iosBridge?.isConfigured?.()) {
      throw new Error('iOS 27 Bridge belum dikonfigurasi.');
    }
    const key = String(app || 'capcut').toLowerCase().replace(/\s+/g, '');
    const appInfo = IOS_EDITOR_APPS[key] || IOS_EDITOR_APPS.capcut;
    const queued = await this.iosBridge.enqueueCommand({
      action: 'handoff_media',
      params: {
        openApp: appInfo.name,
        url: mediaUrl || appInfo.scheme,
        caption: String(caption || '').slice(0, 1500)
      }
    });
    return {
      ok: true,
      appName: appInfo.name,
      scheme: appInfo.scheme,
      queued
    };
  }
}
