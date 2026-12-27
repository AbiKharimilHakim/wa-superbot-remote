/**
 * Loader konfigurasi terpusat dari environment variables (.env).
 */

export function normalizeJid(jid) {
  if (!jid) return '';
  return String(jid).replace(/:\d+(?=@)/, '').toLowerCase().trim();
}

export function extractPhoneNumber(jid) {
  return normalizeJid(jid).split('@')[0].replace(/\D/g, '');
}

export function loadConfig(env = process.env) {
  const parseList = (raw) =>
    String(raw || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);

  const parseNumber = (raw, fallback) => {
    const n = Number(raw);
    return Number.isFinite(n) ? n : fallback;
  };

  return {
    appsScriptUrl: (env.APPS_SCRIPT_URL || '').trim(),
    appsScriptToken: (env.APPS_SCRIPT_TOKEN || '').trim(),
    financeSheetUrl: (env.FINANCE_SHEET_URL || '').trim(),

    geminiApiKey: (env.GEMINI_API_KEY || env.GOOGLE_API_KEY || '').trim(),
    geminiModel: (env.GEMINI_MODEL || 'gemini-helium').trim(),
    geminiAudioModel: (env.GEMINI_AUDIO_MODEL || 'gemini-3.5-flash-lite').trim(),
    geminiFallbackModel: (env.GEMINI_FALLBACK_MODEL || 'gemini-3.5-flash-lite').trim(),

    authDir: (env.AUTH_DIR || './auth_info').trim(),
    dataDir: (env.DATA_DIR || './data').trim(),
    port: parseNumber(env.PORT, 0),
    timezone: (env.TIMEZONE || 'Asia/Jakarta').trim(),

    pairingPhoneNumber: (env.PAIRING_PHONE_NUMBER || '').replace(/\D/g, ''),
    qrPngExtraPath: (env.QR_PNG_EXTRA_PATH || '').trim(),

    allowSelfChat: (env.ALLOW_SELF_CHAT ?? 'true').toLowerCase() === 'true',
    allowFromMeAnywhere: (env.ALLOW_FROM_ME_ANYWHERE ?? 'false').toLowerCase() === 'true',
    allowedNumbers: new Set(parseList(env.ALLOWED_NUMBERS).map((n) => n.replace(/\D/g, '')).filter(Boolean)),
    allowedGroups: new Set(parseList(env.ALLOWED_GROUPS).map(normalizeJid).filter(Boolean)),
    allowedChats: new Set(parseList(env.ALLOWED_CHATS).map(normalizeJid).filter(Boolean)),

    maxMediaMb: Math.max(1, parseNumber(env.MAX_MEDIA_MB, 25)),
    quietHoursStart: parseNumber(env.QUIET_HOURS_START, 23),
    quietHoursEnd: parseNumber(env.QUIET_HOURS_END, 6),
    morningBriefingHour: parseNumber(env.MORNING_BRIEFING_HOUR, 7),
    morningBriefingEnabled: (env.MORNING_BRIEFING_ENABLED ?? 'true').toLowerCase() === 'true',
    monthlyBudgetLimit: Math.max(0, parseNumber(env.MONTHLY_BUDGET_LIMIT, 0)),

    // Tahap 2: iOS 27 Zero-Tap Bridge & Laptop Bridge
    iosBridgeToken: (env.IOS_BRIDGE_TOKEN || '').trim(),
    laptopBridgeToken: (env.LAPTOP_BRIDGE_TOKEN || env.IOS_BRIDGE_TOKEN || '').trim(),
    iosIcloudEmail: (env.IOS_ICLOUD_EMAIL || '').trim(),
    publicBaseUrl: (env.PUBLIC_BASE_URL || '').trim().replace(/\/+$/, ''),
    pushoverAppToken: (env.PUSHOVER_APP_TOKEN || '').trim(),
    pushoverUserKey: (env.PUSHOVER_USER_KEY || '').trim(),

    // Tahap 2: Google Ecosystem OAuth2 (Gmail, Drive, Docs, Calendar)
    googleClientId: (env.GOOGLE_CLIENT_ID || '').trim(),
    googleClientSecret: (env.GOOGLE_CLIENT_SECRET || '').trim(),
    googleRefreshToken: (env.GOOGLE_REFRESH_TOKEN || '').trim(),
    googleDriveRootFolderId: (env.GOOGLE_DRIVE_ROOT_FOLDER_ID || '').trim(),

    // Tahap 2: WA Outbound Rate Limits
    waOutboundMinDelayMs: Math.max(2000, parseNumber(env.WA_OUTBOUND_MIN_DELAY_MS, 5000)),
    waOutboundMaxPerHour: Math.max(1, parseNumber(env.WA_OUTBOUND_MAX_PER_HOUR, 20)),

    // Tahap 4: Browser Cloud, Akademik (Ilmu 2 / SIAKAD), & Radar Peluang
    chromiumExecutablePath: (env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || env.CHROME_PATH || '').trim(),
    browserTimeoutMs: Math.max(8000, parseNumber(env.BROWSER_TIMEOUT_MS, 25000)),
    ilmu2Url: (env.ILMU2_URL || '').trim(),
    siakadUrl: (env.SIAKAD_URL || '').trim(),
    ilmu2IcalUrl: (env.ILMU2_ICAL_URL || '').trim(),
    radarTopics: parseList(env.RADAR_TOPICS),

    // Tahap 5: Creative Studio (Canva, Figma, FFmpeg Video Engine, GitHub Portfolio)
    ffmpegPath: (env.FFMPEG_PATH || '').trim(),
    canvaAccessToken: (env.CANVA_ACCESS_TOKEN || '').trim(),
    figmaAccessToken: (env.FIGMA_ACCESS_TOKEN || '').trim(),
    githubToken: (env.GITHUB_TOKEN || '').trim(),
    githubBlogRepo: (env.GITHUB_BLOG_REPO || '').trim()
  };
}
