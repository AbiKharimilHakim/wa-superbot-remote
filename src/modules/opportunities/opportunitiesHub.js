/**
 * Peluang, Lomba, Magang, Beasiswa (3 Jalur Aman) + Expiry Tracker 24/7:
 * - Jalur 1 (IG Publik Aman): pencarian indeks publik `site:instagram.com` via Gemini Google Search (tanpa login scraping)
 * - Jalur 2 (Portal Resmi & RSS/Atom): pantau RSS/Atom feed portal resmi + pencarian portal resmi
 * - Jalur 3 (Poster IG Screenshot): simpan hasil ekstraksi Gemini Vision ke Master Tracker + Google Calendar + Master Sheet
 * - Expiry Tracker: lacak jatuh tempo langganan, dokumen (KTP/SIM/STNK/KTM), domain/hosting, garansi, UKT/kos (alert H-7, H-3, H-1, H-0)
 */

import path from 'node:path';
import ExcelJS from 'exceljs';
import { validatePublicUrl } from '../browserAcademic/browserClient.js';

const MONTH_MAP = {
  januari: 1, jan: 1, january: 1,
  februari: 2, feb: 2, february: 2, pebruari: 2,
  maret: 3, mar: 3, march: 3,
  april: 4, apr: 4,
  mei: 5, may: 5,
  juni: 6, jun: 6, june: 6,
  juli: 7, jul: 7, july: 7,
  agustus: 8, agu: 8, agt: 8, aug: 8, august: 8,
  september: 9, sep: 9, sept: 9,
  oktober: 10, okt: 10, oct: 10, october: 10,
  november: 11, nov: 11, nopember: 11,
  desember: 12, des: 12, dec: 12, december: 12
};

const BLOCKED_JUNK_DOMAINS = [
  'kaskus.co.id',
  'forums.digitalspy.com',
  'digitalspy.com',
  'quora.com',
  'reddit.com',
  'brainly.co.id',
  'wikipedia.org',
  'chatgpt.com',
  'openai.com',
  'gemini.google.com',
  'deepai.org',
  'console.cloud.google.com',
  'youtube.com',
  'youtu.be',
  'facebook.com',
  'tiktok.com',
  'pinterest.com',
  'tokopedia.com',
  'shopee.co.id',
  'bukalapak.com',
  'lazada.co.id',
  'blibli.com',
  'scribd.com',
  'slideshare.net',
  'academia.edu',
  'researchgate.net',
  'merriam-webster.com',
  'dictionary.cambridge.org'
];

const OPPORTUNITY_SIGNAL_RE =
  /\b(?:lomba|kompetisi|competition|hackathon|hackaton|challenge|contest|olimpiade|satria\s+data|gemastik|magang|intern|internship|msib|kampus\s+merdeka|lowongan|loker|vacancy|hiring|remote\s+job|beasiswa|scholarship|lpdp|pelatihan|bootcamp|training|kursus|course|webinar|workshop|camp|sertifikasi|pendaftaran|registrasi|open\s+recruitment|open\s+reg|oprec|batch\s*\d+|fellowship|program\s+magang)\b/i;

const USER_DOMAIN_FIELD_RE =
  /\b(?:data\s+scien\w*|data\s+analy\w*|data\s+manag\w*|data\s+migrat\w*|data\s+govern\w*|data\s+visual\w*|data\s+operat\w*|product\s+analy\w*|business\s+analy\w*|analytics(?:\s+engineer)?|dashboard\w*|visualisasi|visualization|business\s+intelligence|bi\s+(?:developer|analyst|engineer)|tableau|power\s*bi|looker|machine\s+learning|deep\s+learning|mlops|artificial\s+intelligence|ai\s+engineer|ai\b|llm\b|genai|generative\s+ai|prompt\s+engineer\w*|data\s+engineer\w*|etl\b|spark|airflow|database\w*|dba\b|sql\b|postgres\w*|mysql|mongodb|bigquery|project\s+manag\w*|scrum|pmo\b|beasiswa|scholarship\w*|lpdp|kip\b|satria\s+data|gemastik|kaggle|nlp\b|computer\s+vision|big\s+data|statistik\w*)/i;

export const DEFAULT_IG_RADAR_ACCOUNTS = [
  'internshiptime',
  'infomagang',
  'info.magang',
  'magangupdate',
  'info.lomba',
  'lombamahasiswa'
];

export function isRelevantToUserFields(text = '', category = '') {
  if (String(category || '').toLowerCase() === 'beasiswa') return true;
  return USER_DOMAIN_FIELD_RE.test(String(text || ''));
}

const FOREIGN_SCOPE_RE =
  /\b(?:singapura|singapore|jepang|japan|mext|inggris|united\s+kingdom|\buk\b|hungaria|hungary|amerika|united\s+states|\busa\b|eropa|europe|australia|jerman|germany|belanda|netherlands|korea|kanada|canada|prancis|france|taiwan|malaysia|india|mumbai|chennai|bangalore|hyderabad|nagpur|mexico|ireland|portugal|vietnam|poland|israel|spain|sweden|switzerland|china|new\s+zealand|fulbright|luar\s+negeri|overseas|abroad|studyinjapan|britishcouncil|worldwide|emea|latam|north\s+america)\b/i;

const DOMESTIC_SCOPE_RE =
  /\b(?:indonesia|dalam\s+negeri|jakarta|surabaya|bandung|yogyakarta|jogja|semarang|malang|bali|tangerang|bekasi|depok|bogor|medan|makassar|palembang|balikpapan|malut|upn|ui\b|itb\b|ugm\b|its\b|stan\b|kemdikbud|komdigi|kemnaker|dicoding|bank\s+indonesia|bca\b|goto\b|tokopedia|traveloka|tiket\.com|sinar\s+mas|astra|kalbe|sampoerna|bank\s+raya|fifgroup|perfetti|daikin|kompas\s+gramedia|bfi\s+finance|bumi\s+amartha|nusantara\s+sakti|beasiswa\s+garuda|ppbp|pt\.?\s+[a-z]{2,}|cv\.?\s+[a-z]{2,})\b|\.(?:co\.id|ac\.id|go\.id|or\.id|web\.id)\b/i;

const DOMESTIC_PORTAL_SOURCES = new Set([
  'portal_dealls',
  'portal_kalibrr',
  'portal_karirhub',
  'portal_infolomba',
  'portal_lokerwfh',
  'portal_ig_gnews'
]);

const FOREIGN_PORTAL_SOURCES = new Set([
  'portal_devpost',
  'portal_zindi',
  'portal_unstop',
  'portal_himalayas',
  'portal_jobicy',
  'portal_remoteok',
  'portal_wwr',
  'portal_remotive'
]);

/**
 * Klasifikasikan apakah peluang termasuk "Dalam Negeri" (Indonesia) atau "Luar Negeri" (Internasional/Global).
 */
export function inferOpportunityScope(item = {}) {
  const existing = String(item.scope || '').trim();
  if (existing === 'Dalam Negeri' || existing === 'Luar Negeri') return existing;

  const src = String(item.source || '').toLowerCase();
  const title = String(item.title || '');
  const org = String(item.organizer || '');
  const req = String(item.requirements || '');
  const link = `${item.link || ''} ${item.registrationLink || ''}`;
  const fullText = `${title} ${org} ${req} ${link}`;

  // 1. Portal khusus Indonesia (Dealls, Kalibrr ID, Karirhub, InfoLomba, LokerWFH, IG ID)
  if (DOMESTIC_PORTAL_SOURCES.has(src)) {
    // Tetap cek jika postingan IG/beasiswa menyebut negara tujuan luar negeri (mis. Beasiswa Jepang/Inggris)
    if (String(item.category || '').toLowerCase() === 'beasiswa' && FOREIGN_SCOPE_RE.test(title)) {
      return 'Luar Negeri';
    }
    return 'Dalam Negeri';
  }

  // 2. Portal global/luar negeri (Devpost, Zindi, Unstop, Himalayas, Jobicy, RemoteOK, WWR)
  if (FOREIGN_PORTAL_SOURCES.has(src)) {
    return 'Luar Negeri';
  }

  // 3. LinkedIn Indonesia (`id.linkedin.com` atau lokasi Indonesia)
  if (src === 'portal_linkedin' || /id\.linkedin\.com/i.test(link)) {
    return 'Dalam Negeri';
  }

  // 4. Beasiswa / Pelatihan / Portal campuran: prioritaskan deteksi negara tujuan di judul/link dulu
  if (FOREIGN_SCOPE_RE.test(`${title} ${link}`)) {
    return 'Luar Negeri';
  }
  if (DOMESTIC_SCOPE_RE.test(fullText) || /glints|jobstreet|lokerwfh|fastwork|projects\.co\.id/i.test(fullText)) {
    return 'Dalam Negeri';
  }
  if (FOREIGN_SCOPE_RE.test(fullText)) {
    return 'Luar Negeri';
  }
  return 'Luar Negeri';
}

export function formatBulletSummary({ activity = '', eligibility = '', benefit = '', raw = '' } = {}) {
  const lines = [];
  if (activity) lines.push(`- Kegiatan: ${String(activity).trim()}`);
  if (eligibility) lines.push(`- Bidang/Syarat: ${String(eligibility).trim()}`);
  if (benefit) lines.push(`- Benefit/Hadiah: ${String(benefit).trim()}`);
  if (lines.length > 0) return lines.join('\n').slice(0, 450);

  const clean = String(raw || '').trim();
  if (!clean) return '-';
  if (/^- /m.test(clean)) return clean.slice(0, 450);
  const parts = clean
    .split(/\s*[•|;]\s*|\.\s+/)
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, 3);
  return parts.length > 0 ? parts.map((p) => `- ${p}`).join('\n').slice(0, 450) : `- ${clean.slice(0, 400)}`;
}

export function isJunkOrIrrelevantUrl(url = '', title = '', snippet = '') {
  const lowerUrl = String(url || '').toLowerCase();
  if (BLOCKED_JUNK_DOMAINS.some((d) => lowerUrl.includes(d))) {
    return true;
  }
  const combined = `${title} ${snippet}`.trim();
  if (!OPPORTUNITY_SIGNAL_RE.test(combined)) {
    return true;
  }
  return false;
}

/**
 * Ekstrak tanggal deadline pendaftaran (YYYY-MM-DD) dari teks Bahasa Indonesia / Inggris,
 * termasuk format rentang tanggal (mis. "10 - 25 Januari 2027" atau "Dec 10, 2026 - Jan 31, 2027").
 */
export function extractDeadlineFromText(text = '') {
  const raw = String(text || '').replace(/\s+/g, ' ');
  if (!raw) return '';

  // 0a. Rentang tanggal format Inggris: "Dec 10, 2026 - Jan 31, 2027" atau "Jan 5 - Feb 20, 2027"
  const rangeEng = raw.match(
    /\b[a-zA-Z]{3,9}\s+\d{1,2}(?:,?\s*20\d{2})?\s*(?:-|–|—|to)\s*([a-zA-Z]{3,9})\s+(\d{1,2}),?\s+(20\d{2})\b/i
  );
  if (rangeEng) {
    const monthNum = MONTH_MAP[rangeEng[1].toLowerCase()];
    if (monthNum) {
      return `${rangeEng[3]}-${String(monthNum).padStart(2, '0')}-${rangeEng[2].padStart(2, '0')}`;
    }
  }

  // 0b. Rentang tanggal format Indonesia: "10 - 25 Januari 2027" atau "6 Sep - 15 Okt 2026"
  const rangeId = raw.match(
    /\b\d{1,2}(?:\s+[a-zA-Z]{3,9})?\s*(?:-|–|—|s\.?\/?d\.?|sampai|hingga)\s*(\d{1,2})\s+([a-zA-Z]{3,9})\s+(20\d{2})\b/i
  );
  if (rangeId) {
    const monthNum = MONTH_MAP[rangeId[2].toLowerCase()];
    if (monthNum) {
      return `${rangeId[3]}-${String(monthNum).padStart(2, '0')}-${rangeId[1].padStart(2, '0')}`;
    }
  }

  // Cari di sekitar kata kunci deadline / batas akhir terlebih dahulu
  const ctxRe =
    /(?:deadline|batas\s+(?:akhir\s+|waktu\s+)?(?:pendaftaran|registrasi|submit|pengumpulan)?|pendaftaran\s+(?:ditutup|berakhir|sampai|s\.?d\.?|terakhir)|ditutup(?:\s+pada)?|tutup(?:\s+pendaftaran)?|close\s+registration|registration\s+deadline|closing(?:\s+date)?|apply\s+by|berakhir(?:\s+pada)?|hingga|sampai\s+dengan|s\.?d\.?|diperpanjang\s+(?:hingga|sampai))\s*[:\-–]?\s*([^.;\n]{4,75})/gi;
  const candidates = [];
  let m;
  while ((m = ctxRe.exec(raw)) !== null) {
    candidates.push(m[1]);
  }
  if (candidates.length === 0 && raw.length <= 500) {
    candidates.push(raw);
  }

  for (const snippet of candidates) {
    // 1. DD NamaBulan YYYY (mis. "31 Januari 2027" atau "15 Des 2026")
    const dmyText = snippet.match(/\b(\d{1,2})\s+([a-zA-Z]+)\s+(20\d{2})\b/);
    if (dmyText) {
      const monthNum = MONTH_MAP[dmyText[2].toLowerCase()];
      if (monthNum) {
        return `${dmyText[3]}-${String(monthNum).padStart(2, '0')}-${dmyText[1].padStart(2, '0')}`;
      }
    }
    // 2. NamaBulan DD, YYYY (mis. "January 31, 2027")
    const mdyText = snippet.match(/\b([a-zA-Z]+)\s+(\d{1,2}),?\s+(20\d{2})\b/);
    if (mdyText) {
      const monthNum = MONTH_MAP[mdyText[1].toLowerCase()];
      if (monthNum) {
        return `${mdyText[3]}-${String(monthNum).padStart(2, '0')}-${mdyText[2].padStart(2, '0')}`;
      }
    }
    // 3. YYYY-MM-DD
    const iso = snippet.match(/\b(20\d{2})-(\d{1,2})-(\d{1,2})\b/);
    if (iso) {
      return `${iso[1]}-${iso[2].padStart(2, '0')}-${iso[3].padStart(2, '0')}`;
    }
    // 4. DD/MM/YYYY atau DD-MM-YYYY
    const dmyNum = snippet.match(/\b(\d{1,2})[/-](\d{1,2})[/-](20\d{2})\b/);
    if (dmyNum && Number(dmyNum[2]) >= 1 && Number(dmyNum[2]) <= 12) {
      return `${dmyNum[3]}-${dmyNum[2].padStart(2, '0')}-${dmyNum[1].padStart(2, '0')}`;
    }
  }
  return '';
}

function resolveHref(href, baseUrl) {
  try {
    const u = new URL(href, baseUrl);
    if (u.protocol === 'http:' || u.protocol === 'https:') return u.toString();
  } catch {
    // Abaikan link tidak valid
  }
  return '';
}

const LINK_HUB_RE =
  /(?:linktr\.ee|heylink\.me|bio\.site|beacons\.ai|lynk\.id|taplink\.cc|campsite\.bio|carrd\.co|msha\.ke|instabio\.cc|bento\.me|solo\.to)/i;

const DIRECT_FORM_URL_RE =
  /(?:forms\.gle|docs\.google\.com\/forms|tally\.so|typeform\.com|airtable\.com|form\.jotform\.com|surveymonkey\.com)/i;

export function isLinkHubUrl(url = '') {
  return LINK_HUB_RE.test(String(url || ''));
}

/**
 * Ekstrak biaya pendaftaran dengan memprioritaskan nominal berbayar (Rp / IDR / HTM / $)
 * di atas kata "gratis" agar acara berbayar yang menyebut "sertifikat gratis" tidak salah label!
 */
export function extractFeeFromText(text = '') {
  const raw = String(text || '').replace(/\s+/g, ' ');
  if (!raw) return '';

  // 1. Prioritaskan nominal biaya eksplisit di sekitar kata kunci biaya/registrasi/HTM
  const paidCtx = raw.match(
    /(?:biaya(?:\s+pendaftaran|\s+registrasi)?|registration\s+fee|entry\s+fee|htm|tiket|investasi|fee)\s*[:\-–]?\s*(?:rp\.?|idr)\s*(\d{1,3}(?:[.,]\d{3})*(?:[.,]\d{1,2})?\s*(?:rb|ribu|k)?)/i
  );
  if (paidCtx) {
    return `Rp ${paidCtx[1].trim()}`;
  }

  // 2. Cek nominal Rp/HTM langsung (mis. "HTM Rp 50.000", "Rp 100.000/tim")
  const htmMatch = raw.match(/\b(?:htm|biaya\s+daftar)\s*[:\-–]?\s*(?:rp\.?\s*)?(\d{1,3}(?:[.,]\d{3})+|\d+\s*(?:rb|ribu|k))\b/i);
  if (htmMatch) {
    return `Rp ${htmMatch[1].trim()}`;
  }

  // 3. Cek pernyataan gratis eksplisit untuk pendaftaran
  if (/\b(?:pendaftaran\s+gratis|gratis\s+biaya\s+pendaftaran|free\s+registration|free\s+entry|biaya(?:\s+pendaftaran)?\s*[:\-–]?\s*(?:gratis|free|rp\.?\s*0\b)|100%\s*gratis)\b/i.test(raw)) {
    return 'Gratis';
  }

  // 4. Cek apakah ada nominal Rp non-hadiah sebelum menganggap gratis
  if (/\b(?:rp\.?\s*\d{2,3}\.\d{3})\b/i.test(raw) && !/\b(?:hadiah|prize|total\s+hadiah|uang\s+pembinaan|beasiswa)\b/i.test(raw)) {
    const m = raw.match(/\b(rp\.?\s*\d{2,3}\.\d{3})\b/i);
    if (m) return m[1].replace(/^rp\.?\s*/i, 'Rp ');
  }

  return '';
}

/**
 * Ekstrak Link Pendaftar (utamakan link Form langsung!), Link Hub (Linktree/Heylink),
 * Link Guidebook, Biaya, dan Deadline Terakhir Pendaftaran dari HTML halaman peluang.
 */
export function extractOpportunityLinksFromHtml(html = '', baseUrl = '') {
  const rawHtml = String(html || '');
  let baseHost = '';
  try {
    baseHost = new URL(baseUrl).hostname.replace(/^www\./i, '').toLowerCase();
  } catch {
    baseHost = '';
  }

  let directFormLink = '';
  let externalRegLink = '';
  let sameHostRegLink = '';
  let linkHubUrl = '';
  let guidebookLink = '';

  const anchorRe = /<a\b[^>]*href=["']([^"'#]+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let m;
  while ((m = anchorRe.exec(rawHtml)) !== null) {
    const resolved = resolveHref(m[1].replace(/&amp;/g, '&').trim(), baseUrl);
    if (!resolved) continue;
    const anchorText = stripXmlTags(m[2]).toLowerCase();
    const lowerUrl = resolved.toLowerCase();
    const combined = `${anchorText} ${lowerUrl}`;

    let resolvedHost = '';
    try {
      resolvedHost = new URL(resolved).hostname.replace(/^www\./i, '').toLowerCase();
    } catch {
      resolvedHost = '';
    }
    const isSameHost = Boolean(baseHost && resolvedHost === baseHost);

    // Abaikan tautan menu navigasi blog / indeks kategori (mis. "Daftar Beasiswa S1", /category/, /tag/)
    if (
      isSameHost &&
      /(?:\/(?:daftar-beasiswa|pendaftaran-beasiswa|category|tag|label|search|page|author)\b|daftar\s+beasiswa)/i.test(combined)
    ) {
      continue;
    }

    if (
      !guidebookLink &&
      /(?:guidebook|guide[\s_-]?book|buku\s+panduan|panduan|juknis|booklet|rulebook|silabus|syllabus|\btor\b|drive\.google\.com\/(?:file|drive)|\.pdf(?:\?|$))/i.test(combined)
    ) {
      guidebookLink = resolved;
      continue;
    }

    if (
      !directFormLink &&
      DIRECT_FORM_URL_RE.test(lowerUrl)
    ) {
      directFormLink = resolved;
      continue;
    }

    if (!linkHubUrl && isLinkHubUrl(lowerUrl)) {
      linkHubUrl = resolved;
    }

    const isSocialOrAuth = /(?:login|sign-?in|facebook\.com|twitter\.com|whatsapp\.com|t\.me\/|instagram\.com\/|youtube\.com\/|x\.com\/|linkedin\.com\/share|pinterest\.com|wp-content\/|fonts\.googleapis)/i.test(lowerUrl);
    if (
      !isSocialOrAuth &&
      /(?:daftar|registrasi|registration|register|pendaftaran|apply|formulir|form\b|enroll|s\.id\/|bit\.ly\/|aicamp|admissions|scholarship)/i.test(combined)
    ) {
      if (!isSameHost && !externalRegLink) {
        externalRegLink = resolved;
      } else if (isSameHost && !sameHostRegLink) {
        sameHostRegLink = resolved;
      }
    }
  }

  const metaDesc =
    (rawHtml.match(/<meta[^>]+(?:property|name)=["'](?:og:description|description)["'][^>]+content=["']([^"']+)["']/i) || [])[1] || '';

  const plainText = `${stripXmlTags(metaDesc)} ${rawHtml
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()}`.trim();

  // Cari juga URL forms.gle / drive.google.com yang ditulis sebagai teks biasa di halaman (tanpa tag <a>)
  if (!directFormLink) {
    const rawForm = plainText.match(/https?:\/\/(?:forms\.gle\/[^\s<>)"']+|docs\.google\.com\/forms\/[^\s<>)"']+|tally\.so\/r\/[^\s<>)"']+)/i);
    if (rawForm) directFormLink = rawForm[0].replace(/[.,;]+$/, '');
  }
  if (!linkHubUrl) {
    const rawHub = plainText.match(/https?:\/\/(?:linktr\.ee|heylink\.me|bio\.site|beacons\.ai|lynk\.id)\/[^\s<>)"']+/i);
    if (rawHub) linkHubUrl = rawHub[0].replace(/[.,;]+$/, '');
  }

  const deadline = extractDeadlineFromText(plainText);
  const fee = extractFeeFromText(plainText);

  return {
    registrationLink: directFormLink || externalRegLink || linkHubUrl || sameHostRegLink,
    directFormLink,
    linkHubUrl,
    guidebookLink,
    deadline,
    fee,
    pageText: plainText.slice(0, 1500)
  };
}

function sanitizeSheetTabName(rawName, usedNames) {
  let clean = String(rawName || 'Lainnya')
    .replace(/[\\/*?:[\]]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  // Title-case rapi agar tab Google Sheet enak dibaca
  clean = clean
    .split(' ')
    .map((w) => (w.length <= 2 ? w.toUpperCase() : w[0].toUpperCase() + w.slice(1)))
    .join(' ')
    .slice(0, 31)
    .trim();
  if (!clean) clean = 'Umum';

  let candidate = clean;
  let suffix = 2;
  while (usedNames.has(candidate.toLowerCase())) {
    const tag = ` ${suffix++}`;
    candidate = `${clean.slice(0, 31 - tag.length).trim()}${tag}`;
  }
  usedNames.add(candidate.toLowerCase());
  return candidate;
}

export const DEFAULT_RADAR_TOPICS = [
  // Grup Lomba
  'Lomba Data Scientist',
  'Lomba Dashboard',
  'Lomba Data Analyst',
  'Lomba Machine Learning',
  // Grup Magang
  'Magang Data Analyst',
  'Magang Data Scientist',
  'Magang AI Engineer',
  'Magang Data Engineer',
  'Magang Prompt Engineer',
  'Magang Database',
  'Magang Project Management',
  // Karier, Beasiswa & Pelatihan Gratis
  'Remote Job Data & AI',
  'Info Beasiswa',
  'Pelatihan Gratis Data & AI'
];

export function classifyToStructuredTopic(text = '', category = '', availableTopics = DEFAULT_RADAR_TOPICS) {
  const hay = String(text || '').toLowerCase();
  const cat = String(category || '').toLowerCase();
  const pick = (name) => availableTopics.find((t) => t.toLowerCase() === name.toLowerCase()) || name;

  if (cat === 'beasiswa' || /\b(?:beasiswa|scholarship\w*|lpdp|kip)\b/.test(hay)) {
    return pick('Info Beasiswa');
  }
  if (cat === 'pelatihan' || /\b(?:pelatihan|bootcamp|kursus|training|workshop|sertifikasi|camp)\b/.test(hay)) {
    return pick('Pelatihan Gratis Data & AI');
  }
  if (cat === 'remote_job' || /\b(?:remote\s+job|remote\s+work|worldwide|work\s+from\s+anywhere)\b/.test(hay)) {
    return pick('Remote Job Data & AI');
  }
  if (cat === 'magang' || /\b(?:magang|intern|internship|msib|kampus\s+merdeka)\b/.test(hay)) {
    if (/\b(?:prompt\s+engineer\w*|llm\b|genai|generative\s+ai)\b/.test(hay)) return pick('Magang Prompt Engineer');
    if (/\b(?:project\s+manag\w*|scrum|pmo\b|product\s+manag\w*|strategic\s+projects?)\b/.test(hay)) return pick('Magang Project Management');
    if (/\b(?:database\w*|dba\b|sql\b|postgres\w*|mysql|mongodb|data\s+migrat\w*|data\s+manag\w*|data\s+warehouse|data\s+govern\w*)\b/.test(hay)) return pick('Magang Database');
    if (/\b(?:data\s+engineer\w*|etl\b|spark|airflow|pipeline)\b/.test(hay)) return pick('Magang Data Engineer');
    if (/\b(?:data\s+scien\w*|machine\s+learning)\b/.test(hay)) return pick('Magang Data Scientist');
    if (/\b(?:ai\s+engineer\w*|ai\s+intern|artificial\s+intelligence|deep\s+learning)\b/.test(hay)) return pick('Magang AI Engineer');
    return pick('Magang Data Analyst');
  }
  // Lomba / Hackathon (utamakan Dashboard / Data Analyst / Data Scientist yang eksplisit sebelum generic AI)
  if (/\b(?:dashboard\w*|visualisasi|visualization|tableau|power\s*bi|looker)\b/.test(hay)) {
    return pick('Lomba Dashboard');
  }
  if (/\b(?:data\s+analy\w*|analytics|business\s+intelligence)\b/.test(hay)) {
    return pick('Lomba Data Analyst');
  }
  if (/\b(?:data\s+scien\w*|kaggle|satria\s+data)\b/.test(hay)) {
    return pick('Lomba Data Scientist');
  }
  if (/\b(?:machine\s+learning|deep\s+learning|ai\b|artificial\s+intelligence|agent|llm\b|nlp\b|computer\s+vision)\b/.test(hay)) {
    return pick('Lomba Machine Learning');
  }
  return pick('Lomba Data Scientist');
}

function inferOpportunityCategory(text = '', topic = '') {
  const hay = `${topic} ${text}`.toLowerCase();
  if (/\b(?:magang|intern|internship|msib|kampus\s+merdeka)\b/.test(hay)) return 'magang';
  if (/\b(?:beasiswa|scholarship|lpdp|bidikmisi|kip)\b/.test(hay)) return 'beasiswa';
  if (/\b(?:pelatihan|bootcamp|kursus|course|training|workshop|webinar|sertifikasi|camp)\b/.test(hay)) return 'pelatihan';
  if (/\b(?:remote\s+job|lowongan|loker|hiring|kerja\s+remote|freelance)\b/.test(hay)) return 'remote_job';
  if (/\b(?:hackathon|hackaton)\b/.test(hay)) return 'hackathon';
  if (/\b(?:lomba|kompetisi|competition|olimpiade|challenge|contest|satria\s+data|gemastik)\b/.test(hay)) return 'lomba';
  return 'peluang';
}

function normalizeDedupeKey(link = '', title = '') {
  const cleanLink = String(link || '')
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\/(?:www\.)?/, '')
    .replace(/[?#].*$/, '')
    .replace(/\/+$/, '');
  if (cleanLink && cleanLink.length > 8) return `url:${cleanLink}`;
  const cleanTitle = String(title || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .slice(0, 100);
  return `title:${cleanTitle}`;
}

function stripXmlTags(str) {
  return String(str || '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/&#8211;|&ndash;/g, '–')
    .replace(/&#8212;|&mdash;/g, '—')
    .replace(/&#8216;|&#8217;/g, "'")
    .replace(/&#8220;|&#8221;/g, '"')
    .replace(/&#0*38;/g, '&')
    .replace(/&#(\d+);/g, (_, code) => {
      const n = Number(code);
      return Number.isFinite(n) && n >= 32 && n <= 126 ? String.fromCharCode(n) : ' ';
    })
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Parser ringan HTML public guest job cards dari LinkedIn (`jobs-guest/jobs/api/seeMoreJobPostings/search`).
 */
export function parseLinkedInGuestHtml(html = '', now = new Date()) {
  const raw = String(html || '');
  if (!raw) return [];
  const cards = raw.split(/<div[^>]*base-card\b/i).slice(1);
  const results = [];
  const seen = new Set();

  for (const card of cards) {
    const titleM = card.match(/<h3[^>]*base-search-card__title[^>]*>([\s\S]*?)<\/h3>/i);
    const compM = card.match(/<h4[^>]*base-search-card__subtitle[^>]*>([\s\S]*?)<\/h4>/i);
    const locM = card.match(/<span[^>]*job-search-card__location[^>]*>([\s\S]*?)<\/span>/i);
    const linkM = card.match(/<a[^>]*base-card__full-link[^>]*href=["']([^"']+)["']/i);
    const dateM = card.match(/<time[^>]*datetime=["'](\d{4}-\d{2}-\d{2})["']/i);

    const title = stripXmlTags(titleM?.[1] || '');
    const company = stripXmlTags(compM?.[1] || 'LinkedIn');
    const location = stripXmlTags(locM?.[1] || 'Indonesia');
    const link = String(linkM?.[1] || '').split('?')[0].trim();
    const postedYmd = dateM?.[1] || now.toISOString().slice(0, 10);

    if (!title || !link || seen.has(link)) continue;
    const pubDate = new Date(`${postedYmd}T00:00:00Z`);
    if (!Number.isNaN(pubDate.getTime()) && (now.getTime() - pubDate.getTime()) / 86_400_000 > 14) continue;

    seen.add(link);
    results.push({ title, company, location, link, postedYmd });
  }
  return results;
}

/**
 * Parser ringan kartu lowongan dari beranda LokerWFH.id.
 */
export function parseLokerWfhHtml(html = '') {
  const raw = String(html || '');
  if (!raw) return [];
  const results = [];
  const seen = new Set();
  const re = /<a\b[^>]*href=["'](https?:\/\/lokerwfh\.id\/loker\/\d+\/?)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let m;
  while ((m = re.exec(raw)) !== null) {
    const link = m[1];
    const text = stripXmlTags(m[2]);
    if (!text || text.length < 6 || /^(?:detail|lihat|apply|lamar)$/i.test(text) || seen.has(link)) continue;
    if (!isRelevantToUserFields(text, 'remote_job')) continue;
    seen.add(link);
    results.push({ title: text.slice(0, 180), link });
  }
  return results;
}

/**
 * Parser ringan kartu event Indonesia dari HTML beranda InfoLomba.id.
 * Hanya meloloskan lomba dengan tanggal deadline >= hari ini & relevan bidang Data/AI/IT.
 */
export function parseInfoLombaHtml(html = '', now = new Date(), timeZone = 'Asia/Jakarta') {
  const raw = String(html || '');
  if (!raw) return [];
  const results = [];
  const seen = new Set();

  // Cari anchor ke halaman detail info-... beserta konteks blok di sekitarnya
  const linkRe = /<a\b[^>]*href=["']((?:https?:\/\/www\.infolomba\.id\/)?info-[^"'#]+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let m;
  while ((m = linkRe.exec(raw)) !== null) {
    const href = m[1].startsWith('http') ? m[1] : `https://www.infolomba.id/${m[1].replace(/^\/+/, '')}`;
    const title = stripXmlTags(m[2]);
    if (!title || title.length < 5 || /^more\s+detail$/i.test(title) || seen.has(href)) continue;

    // Ambil teks konteks ~900 karakter setelah judul untuk ekstrak biaya, penyelenggara, & rentang tanggal
    const ctxHtml = raw.slice(m.index, Math.min(raw.length, m.index + 1200));
    const ctxText = stripXmlTags(ctxHtml);
    const dl = extractDeadlineFromText(ctxText);
    if (!dl) continue;
    const left = daysUntilYmd(dl, now, timeZone);
    if (left === null || left < 0) continue;

    if (!isRelevantToUserFields(`${title} ${ctxText}`, 'lomba')) continue;

    seen.add(href);
    const fee = extractFeeFromText(ctxText) || (/\bgratis\b/i.test(ctxText) ? 'Gratis' : 'Cek di link');
    const orgM = ctxText.match(/Diselenggarakan\s+oleh\s+([^|•\n]{3,60})/i);
    results.push({
      title: title.slice(0, 180),
      link: href,
      organizer: orgM ? orgM[1].trim() : 'InfoLomba.id',
      deadline: dl,
      fee,
      snippet: ctxText.slice(0, 260)
    });
  }
  return results;
}

/**
 * Parser ringan RSS 2.0 & Atom XML tanpa dependensi eksternal.
 */
export function parseRssOrAtom(xmlText, limit = 10) {
  const xml = String(xmlText || '');
  const items = [];

  // RSS 2.0 <item>
  const rssMatches = [...xml.matchAll(/<item\b[^>]*>([\s\S]*?)<\/item>/gi)];
  for (const m of rssMatches.slice(0, limit)) {
    const block = m[1];
    const title = stripXmlTags((block.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1]);
    const link = stripXmlTags((block.match(/<link[^>]*>([\s\S]*?)<\/link>/i) || [])[1]);
    const pubDate = stripXmlTags((block.match(/<pubDate[^>]*>([\s\S]*?)<\/pubDate>/i) || [])[1]);
    const desc = stripXmlTags((block.match(/<description[^>]*>([\s\S]*?)<\/description>/i) || [])[1]).slice(0, 180);
    if (title) items.push({ title, link, publishedAt: pubDate, summary: desc });
  }

  if (items.length > 0) return items;

  // Atom <entry>
  const atomMatches = [...xml.matchAll(/<entry\b[^>]*>([\s\S]*?)<\/entry>/gi)];
  for (const m of atomMatches.slice(0, limit)) {
    const block = m[1];
    const title = stripXmlTags((block.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1]);
    const linkHref = (block.match(/<link[^>]*href=["']([^"']+)["'][^>]*>/i) || [])[1] || '';
    const updated = stripXmlTags((block.match(/<(?:updated|published)[^>]*>([\s\S]*?)<\/(?:updated|published)>/i) || [])[1]);
    const summary = stripXmlTags((block.match(/<(?:summary|content)[^>]*>([\s\S]*?)<\/(?:summary|content)>/i) || [])[1]).slice(0, 180);
    if (title) items.push({ title, link: linkHref, publishedAt: updated, summary });
  }

  return items;
}

export function normalizeDateYmd(rawDate) {
  const s = String(rawDate || '').trim();
  if (!s) return '';
  // YYYY-MM-DD
  const iso = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (iso) {
    return `${iso[1]}-${iso[2].padStart(2, '0')}-${iso[3].padStart(2, '0')}`;
  }
  // DD/MM/YYYY atau DD-MM-YYYY
  const dmy = s.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  if (dmy) {
    return `${dmy[3]}-${dmy[2].padStart(2, '0')}-${dmy[1].padStart(2, '0')}`;
  }
  const dt = new Date(s);
  if (!Number.isNaN(dt.getTime())) {
    return dt.toISOString().slice(0, 10);
  }
  return '';
}

export function daysUntilYmd(ymd, now = new Date(), timeZone = 'Asia/Jakarta') {
  if (!ymd) return null;
  const todayStr = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).format(now);
  const todayMs = Date.parse(`${todayStr}T00:00:00Z`);
  const targetMs = Date.parse(`${ymd}T00:00:00Z`);
  if (Number.isNaN(todayMs) || Number.isNaN(targetMs)) return null;
  return Math.round((targetMs - todayMs) / 86_400_000);
}

const ID_MONTH_NAMES = [
  'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
  'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'
];

/**
 * Cek apakah sebuah peluang sudah kedaluwarsa / tidak punya tanggal batas pendaftaran valid (>= hari ini):
 * - requireVerifiedDeadline = true (default untuk semua hasil auto-harvest/radar):
 *   WAJIB punya tanggal deadline eksplisit YYYY-MM-DD >= hari ini! Tidak boleh kosong / "Cek di link"!
 */
export function isOutdatedOpportunity(
  { title = '', link = '', deadline = '', publishedAt = '', snippet = '' },
  now = new Date(),
  timeZone = 'Asia/Jakarta',
  { requireVerifiedDeadline = false } = {}
) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' })
      .formatToParts(now)
      .map((p) => [p.type, p.value])
  );
  const currentYear = Number(parts.year);
  const currentMonth = Number(parts.month);

  // 1. Cek tanggal deadline eksplisit (atau penanda Rolling/Aktif portal resmi <= 21 hari)
  const normDeadline = normalizeDateYmd(deadline);
  if (normDeadline) {
    const left = daysUntilYmd(normDeadline, now, timeZone);
    if (left !== null && left < 0) {
      return { outdated: true, reason: `deadline lewat (${normDeadline})` };
    }
    return { outdated: false, reason: '' };
  }

  // Izinkan lowongan remote job / magang aktif (<= 21 hari) & post IG publik terbaru (<= 14 hari)
  if (/^Aktif\s*\(/i.test(String(deadline || '').trim()) && publishedAt) {
    const pubDate = new Date(publishedAt);
    const maxDays = /Post\s+IG/i.test(String(deadline || '')) ? 14 : 21;
    if (!Number.isNaN(pubDate.getTime()) && (now.getTime() - pubDate.getTime()) / 86_400_000 <= maxDays) {
      return { outdated: false, reason: '' };
    }
  }

  // Jika mode ketat (radar otomatis) dan tidak ada tanggal deadline terverifikasi -> TOLAK!
  if (requireVerifiedDeadline) {
    return { outdated: true, reason: 'tidak ada tanggal batas pendaftaran terverifikasi (>= hari ini)' };
  }

  // 2. Cek tahun lampau di judul/URL (mis. "Lomba 2024", "Beasiswa 2025")
  const years = [...`${title} ${link}`.matchAll(/\b(20\d{2})\b/g)].map((m) => Number(m[1]));
  if (years.length > 0) {
    const maxYear = Math.max(...years);
    if (maxYear < currentYear) {
      return { outdated: true, reason: `tahun lampau (${maxYear})` };
    }
  }

  // 3. Cek bulan lampau di tahun berjalan (mis. "Oktober 2026" saat sekarang Desember 2026)
  const monthYearRe = /\b([a-zA-Z]+)\s+(20\d{2})\b/g;
  const monthHits = [...`${title} ${snippet}`.matchAll(monthYearRe)]
    .map((m) => ({ month: MONTH_MAP[m[1].toLowerCase()], year: Number(m[2]) }))
    .filter((x) => x.month);
  if (monthHits.length > 0) {
    const latest = monthHits.reduce((best, cur) =>
      cur.year > best.year || (cur.year === best.year && cur.month > best.month) ? cur : best
    );
    if (latest.year < currentYear || (latest.year === currentYear && latest.month < currentMonth)) {
      return { outdated: true, reason: `bulan lampau (${latest.month}/${latest.year})` };
    }
  }

  // 4. Cek tanggal publikasi artikel (maksimal 60 hari terakhir)
  if (publishedAt) {
    const pubDate = new Date(publishedAt);
    if (!Number.isNaN(pubDate.getTime())) {
      const ageDays = (now.getTime() - pubDate.getTime()) / 86_400_000;
      if (ageDays > 60) {
        return { outdated: true, reason: `artikel lama (${Math.round(ageDays)} hari lalu)` };
      }
    }
  }

  return { outdated: false, reason: '' };
}

function csvEscape(val) {
  const s = String(val ?? '').replace(/\r?\n/g, ' ');
  if (/[",]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export class OpportunitiesHub {
  constructor({ config, store, fetchImpl = fetch }) {
    this.config = config || {};
    this.store = store;
    this.fetchImpl = fetchImpl;
    this.oppFile = path.join(store.dataDir, 'opportunities.json');
    this.expiryFile = path.join(store.dataDir, 'expiry-tracker.json');
  }

  // ===================== STATE HELPERS =====================

  readOppState() {
    const defaults = {
      opportunities: [],
      radarTopics: [],
      rssFeeds: [],
      masterSheetFileId: '',
      masterSheetUrl: '',
      remindedKeys: {},
      lastRadarScanDate: null,
      autoHarvestEnabled: true,
      radarCursor: 0,
      lastHarvestAt: null,
      lastHarvestAdded: 0,
      totalHarvestRuns: 0
    };
    const saved = this.store.readJson(this.oppFile, defaults);
    return { ...defaults, ...saved };
  }

  saveOppState(state) {
    this.store.writeJson(this.oppFile, state);
  }

  readExpiryState() {
    const defaults = {
      items: [],
      remindedKeys: {}
    };
    const saved = this.store.readJson(this.expiryFile, defaults);
    return { ...defaults, ...saved };
  }

  saveExpiryState(state) {
    this.store.writeJson(this.expiryFile, state);
  }

  getStatusSummary() {
    const opp = this.readOppState();
    const exp = this.readExpiryState();
    return {
      opportunitiesCount: opp.opportunities.length,
      radarTopicsCount: this.getRadarTopics().length,
      rssFeedsCount: opp.rssFeeds.length,
      masterSheetUrl: opp.masterSheetUrl || null,
      autoHarvestEnabled: opp.autoHarvestEnabled !== false,
      lastHarvestAt: opp.lastHarvestAt || null,
      lastHarvestAdded: opp.lastHarvestAdded || 0,
      totalHarvestRuns: opp.totalHarvestRuns || 0,
      expiryCount: exp.items.length
    };
  }

  // ===================== PELUANG TRACKER =====================

  addOpportunity({
    title,
    category = 'lomba',
    topic = '',
    organizer = '',
    deadline = '',
    fee = '',
    requirements = '',
    link = '',
    registrationLink = '',
    guidebookLink = '',
    source = 'manual',
    status = 'Baru'
  }) {
    const cleanTitle = String(title || '').trim();
    if (!cleanTitle) throw new Error('Nama lomba/peluang tidak boleh kosong.');

    const st = this.readOppState();
    const key = normalizeDedupeKey(registrationLink || link, cleanTitle);
    const existing = st.opportunities.find((o) => normalizeDedupeKey(o.registrationLink || o.link, o.title) === key);
    if (existing) {
      // Lengkapi field baru jika sebelumnya kosong
      if (registrationLink && !existing.registrationLink) existing.registrationLink = String(registrationLink).trim();
      if (guidebookLink && !existing.guidebookLink) existing.guidebookLink = String(guidebookLink).trim();
      if (deadline && !existing.deadline) existing.deadline = normalizeDateYmd(deadline);
      this.saveOppState(st);
      return existing;
    }

    const normDeadline = normalizeDateYmd(deadline) || extractDeadlineFromText(`${cleanTitle} ${requirements}`);
    const cleanLink = String(link || '').trim();
    const cleanReg = String(registrationLink || cleanLink).trim();
    const item = {
      id: `OPP-${Date.now().toString(36).toUpperCase()}-${Math.floor(Math.random() * 90 + 10)}`,
      title: cleanTitle,
      category: String(category || inferOpportunityCategory(cleanTitle, topic)).trim().toLowerCase(),
      topic: String(topic || category || 'Umum').trim(),
      organizer: String(organizer || '').trim(),
      deadline: normDeadline,
      fee: String(fee || '').trim(),
      requirements: String(requirements || '').trim().slice(0, 400),
      link: cleanLink,
      registrationLink: cleanReg,
      guidebookLink: String(guidebookLink || '').trim(),
      source: String(source || 'manual').trim(),
      status: String(status || 'Baru').trim(),
      calendarEventId: '',
      createdAt: new Date().toISOString()
    };

    st.opportunities.unshift(item);
    if (st.opportunities.length > 1500) st.opportunities.length = 1500;
    this.saveOppState(st);
    return item;
  }

  listOpportunities({ category = '', activeOnly = true, limit = 20, now = new Date() } = {}) {
    const st = this.readOppState();
    const catFilter = String(category || '').trim().toLowerCase();
    const tz = this.config.timezone || 'Asia/Jakarta';

    let list = st.opportunities.map((o) => ({
      ...o,
      daysLeft: o.deadline ? daysUntilYmd(o.deadline, now, tz) : null
    }));

    if (catFilter) {
      list = list.filter((o) => o.category.includes(catFilter));
    }
    if (activeOnly) {
      list = list.filter((o) => o.status !== 'Selesai' && (o.daysLeft === null || o.daysLeft >= -1));
    }

    list.sort((a, b) => {
      if (a.daysLeft === null && b.daysLeft === null) return 0;
      if (a.daysLeft === null) return 1;
      if (b.daysLeft === null) return -1;
      return a.daysLeft - b.daysLeft;
    });

    return list.slice(0, limit);
  }

  updateOpportunityStatus(idOrIndex, newStatus) {
    const st = this.readOppState();
    let target = null;
    if (typeof idOrIndex === 'number' || /^\d+$/.test(String(idOrIndex))) {
      const n = Number(idOrIndex);
      if (n >= 1 && n <= st.opportunities.length) target = st.opportunities[n - 1];
    } else {
      const q = String(idOrIndex || '').trim().toUpperCase();
      target = st.opportunities.find((o) => o.id.toUpperCase() === q || o.title.toUpperCase().includes(q));
    }
    if (!target) return null;
    target.status = String(newStatus || 'Tertarik').trim();
    this.saveOppState(st);
    return target;
  }

  deleteOpportunity(idOrIndex) {
    const st = this.readOppState();
    let idx = -1;
    if (typeof idOrIndex === 'number' || /^\d+$/.test(String(idOrIndex))) {
      const n = Number(idOrIndex);
      if (n >= 1 && n <= st.opportunities.length) idx = n - 1;
    } else {
      const q = String(idOrIndex || '').trim().toUpperCase();
      idx = st.opportunities.findIndex((o) => o.id.toUpperCase() === q);
    }
    if (idx === -1) return null;
    const [removed] = st.opportunities.splice(idx, 1);
    this.saveOppState(st);
    return removed;
  }

  buildMasterCsv() {
    const st = this.readOppState();
    const header = [
      'ID',
      'Kategori',
      'Topik Minat',
      'Wilayah',
      'Nama Peluang / Acara',
      'Penyelenggara',
      'Deadline Terakhir Pendaftaran',
      'Biaya',
      'Link Pendaftar',
      'Link Guidebook',
      'Link Sumber',
      'Status',
      'Ringkasan / Syarat',
      'Sumber',
      'Ditemukan'
    ];
    const rows = [header.join(',')];
    for (const o of st.opportunities) {
      rows.push(
        [
          o.id,
          o.category,
          o.topic || '-',
          inferOpportunityScope(o),
          o.title,
          o.organizer || '-',
          o.deadline || 'Cek di link',
          o.fee || '-',
          o.registrationLink || o.link || '-',
          o.guidebookLink || '-',
          o.link || '-',
          o.status,
          o.requirements || '-',
          o.source,
          (o.createdAt || '').slice(0, 10)
        ]
          .map(csvEscape)
          .join(',')
      );
    }
    return '\uFEFF' + rows.join('\n');
  }

  /**
   * Bangun Workbook Excel (.xlsx) MULTI-TAB dengan 1 tab Ringkasan + 1 tab khusus per topik minat,
   * lengkap dengan kolom Link Pendaftar, Link Guidebook, & Deadline Terakhir Pendaftaran.
   */
  async buildMasterWorkbookBuffer() {
    const st = this.readOppState();
    const workbook = new ExcelJS.Workbook();
    workbook.creator = 'Super-Bot WA 24/7';
    workbook.created = new Date();

    const columns = [
      { header: 'No', key: 'no', width: 5 },
      { header: 'Kategori', key: 'category', width: 14 },
      { header: 'Topik Minat', key: 'topic', width: 22 },
      { header: 'Wilayah', key: 'scope', width: 15 },
      { header: 'Nama Peluang / Acara', key: 'title', width: 38 },
      { header: 'Penyelenggara', key: 'organizer', width: 20 },
      { header: 'Deadline Terakhir Pendaftaran', key: 'deadline', width: 24 },
      { header: 'Biaya', key: 'fee', width: 13 },
      { header: 'Link Pendaftar', key: 'registrationLink', width: 34 },
      { header: 'Link Guidebook', key: 'guidebookLink', width: 32 },
      { header: 'Link Sumber', key: 'sourceLink', width: 30 },
      { header: 'Status', key: 'status', width: 14 },
      { header: 'Ringkasan / Syarat', key: 'requirements', width: 52 },
      { header: 'Ditemukan', key: 'createdAt', width: 13 }
    ];

    const populateSheet = (sheet, items) => {
      const tz = this.config.timezone || 'Asia/Jakarta';
      const now = new Date();
      // Urutkan: deadline aktif terdekat di paling atas, lalu temuan terbaru
      const sorted = [...items].sort((a, b) => {
        const dA = a.deadline ? daysUntilYmd(a.deadline, now, tz) : null;
        const dB = b.deadline ? daysUntilYmd(b.deadline, now, tz) : null;
        if (dA !== null && dB !== null) return dA - dB;
        if (dA !== null) return -1;
        if (dB !== null) return 1;
        return String(b.createdAt || '').localeCompare(String(a.createdAt || ''));
      });

      sheet.columns = columns;
      sheet.views = [{ state: 'frozen', ySplit: 1 }];
      sheet.autoFilter = {
        from: { row: 1, column: 1 },
        to: { row: Math.max(1, sorted.length + 1), column: columns.length }
      };

      const headerRow = sheet.getRow(1);
      headerRow.height = 28;
      headerRow.eachCell((cell) => {
        cell.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 10 };
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E3A8A' } };
        cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
        cell.border = {
          bottom: { style: 'medium', color: { argb: 'FF0F172A' } }
        };
      });

      sorted.forEach((o, idx) => {
        let regUrl = String(o.registrationLink || o.link || '').trim();
        // Otomatis arahkan link pendaftar Devpost langsung ke /register
        if (/^https?:\/\/[^/]+\.devpost\.com\/?$/i.test(regUrl)) {
          regUrl = `${regUrl.replace(/\/+$/, '')}/register`;
        }
        const guideUrl = String(o.guidebookLink || '').trim();
        const srcUrl = String(o.link || '').trim();

        const scopeLabel = inferOpportunityScope(o);

        const row = sheet.addRow({
          no: idx + 1,
          category: String(o.category || 'peluang').toUpperCase(),
          topic: o.topic || '-',
          scope: scopeLabel,
          title: o.title || '-',
          organizer: o.organizer || '-',
          deadline: o.deadline || 'Cek di link',
          fee: o.fee || 'Cek di link',
          registrationLink: regUrl ? { text: 'Buka Pendaftaran', hyperlink: regUrl } : '-',
          guidebookLink: guideUrl ? { text: 'Buka Guidebook', hyperlink: guideUrl } : '-',
          sourceLink: srcUrl ? { text: srcUrl.slice(0, 55), hyperlink: srcUrl } : '-',
          status: o.status || 'Baru',
          requirements: formatBulletSummary({ raw: o.requirements || '-' }),
          createdAt: (o.createdAt || '').slice(0, 10)
        });

        row.alignment = { vertical: 'top', wrapText: true };
        if (idx % 2 === 1) {
          row.eachCell((cell) => {
            cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF8FAFC' } };
          });
        }
        // Highlight kolom Wilayah (Hijau = Dalam Negeri, Biru = Luar Negeri)
        const scopeCell = row.getCell('scope');
        scopeCell.font = {
          bold: true,
          color: { argb: scopeLabel === 'Dalam Negeri' ? 'FF047857' : 'FF1D4ED8' }
        };
        scopeCell.alignment = { vertical: 'top', horizontal: 'center', wrapText: true };
        // Warna link biru bergaris bawah
        for (const colKey of ['registrationLink', 'guidebookLink', 'sourceLink']) {
          const cell = row.getCell(colKey);
          if (cell.value && typeof cell.value === 'object' && cell.value.hyperlink) {
            cell.font = { color: { argb: 'FF1D4ED8' }, underline: true };
          }
        }
        // Highlight kolom Deadline
        const dlCell = row.getCell('deadline');
        if (o.deadline) {
          dlCell.font = { bold: true, color: { argb: 'FFB91C1C' } };
        }
      });
    };

    const usedNames = new Set();

    // Tab 1: Ringkasan Semua Peluang
    const allSheet = workbook.addWorksheet(sanitizeSheetTabName('Ringkasan Semua', usedNames));
    populateSheet(allSheet, st.opportunities);

    // Tab 2: All Lomba (gabungan seluruh lomba & hackathon aktif)
    const allLombaItems = st.opportunities.filter(
      (o) =>
        ['lomba', 'hackathon'].includes(String(o.category || '').toLowerCase()) ||
        /^lomba\b/i.test(String(o.topic || ''))
    );
    const allLombaSheet = workbook.addWorksheet(sanitizeSheetTabName('All Lomba', usedNames));
    populateSheet(allLombaSheet, allLombaItems);

    // Tab 3: All Magang (gabungan seluruh magang & internship dari semua bidang)
    const allMagangItems = st.opportunities.filter(
      (o) =>
        String(o.category || '').toLowerCase() === 'magang' ||
        /^magang\b/i.test(String(o.topic || '')) ||
        /\b(?:magang|intern|internship|msib)\b/i.test(`${o.title || ''} ${o.requirements || ''}`)
    );
    const allMagangSheet = workbook.addWorksheet(sanitizeSheetTabName('All Magang', usedNames));
    populateSheet(allMagangSheet, allMagangItems);

    // Kumpulkan semua topik dari daftar minat user + topik yang ada di data
    const topicOrder = [];
    const topicMap = new Map();
    const ensureTopic = (rawTopic) => {
      const label = String(rawTopic || '').trim();
      if (!label) return null;
      const norm = label.toLowerCase();
      if (!topicMap.has(norm)) {
        topicMap.set(norm, { label, items: [] });
        topicOrder.push(norm);
      }
      return topicMap.get(norm);
    };

    for (const t of this.getRadarTopics()) {
      ensureTopic(t);
    }
    for (const o of st.opportunities) {
      const bucket = ensureTopic(o.topic || o.category || 'Lainnya');
      if (bucket) bucket.items.push(o);
    }

    // Buat 1 tab tabel terpisah untuk setiap topik minat!
    for (const normKey of topicOrder) {
      const bucket = topicMap.get(normKey);
      const tabName = sanitizeSheetTabName(bucket.label, usedNames);
      const ws = workbook.addWorksheet(tabName);
      populateSheet(ws, bucket.items);
    }

    const arrayBuf = await workbook.xlsx.writeBuffer();
    return {
      buffer: Buffer.from(arrayBuf),
      sheetCount: workbook.worksheets.length,
      sheetNames: workbook.worksheets.map((w) => w.name)
    };
  }

  /**
   * Hapus otomatis peluang yang deadline-nya sudah lewat (< hari ini), tidak punya tanggal deadline valid,
   * atau link sampah — agar Google Sheet 100% hanya berisi info yang MASIH BISA DIDAFTAR hari ini!
   */
  pruneOutdatedOpportunities(now = new Date()) {
    const st = this.readOppState();
    const tz = this.config.timezone || 'Asia/Jakarta';
    const before = st.opportunities.length;
    st.opportunities = st.opportunities.filter((o) => {
      const isUserManual = o.source === 'manual' || o.source === 'poster_ig';
      const check = isOutdatedOpportunity(
        { title: o.title, link: o.link, deadline: o.deadline, publishedAt: o.publishedAt, snippet: o.requirements },
        now,
        tz,
        { requireVerifiedDeadline: !isUserManual }
      );
      if (check.outdated) {
        return false;
      }
      if (!isUserManual && isJunkOrIrrelevantUrl(o.link, o.title, o.requirements)) {
        return false;
      }
      if (!isUserManual && o.source !== 'portal_ig_gnews' && !isRelevantToUserFields(`${o.title} ${o.requirements}`, o.category)) {
        return false;
      }
      // Pastikan topik tab selalu akurat dengan aturan klasifikasi terbaru
      if (!isUserManual) {
        const currentTopics = this.getRadarTopics();
        o.topic = classifyToStructuredTopic(`${o.title || ''} ${o.requirements || ''}`, o.category, currentTopics);
      }
      return true;
    });
    const removedCount = before - st.opportunities.length;
    this.saveOppState(st);
    return removedCount;
  }

  async syncMasterSheet(googleHub, { now = new Date() } = {}) {
    if (!googleHub?.isConfigured?.()) {
      throw new Error('Google Drive belum terhubung.');
    }
    const prunedCount = this.pruneOutdatedOpportunities(now);
    const st = this.readOppState();

    // Utamakan format multi-tab XLSX (1 tabel per topik + header warna + hyperlink)
    if (typeof googleHub.uploadOrUpdateSpreadsheetXlsx === 'function') {
      const { buffer, sheetCount, sheetNames } = await this.buildMasterWorkbookBuffer();
      const res = await googleHub.uploadOrUpdateSpreadsheetXlsx({
        fileId: st.masterSheetFileId || undefined,
        name: 'Master Tracker Peluang, Lomba & Beasiswa — SuperBot',
        xlsxBuffer: buffer
      });
      st.masterSheetFileId = res.id;
      st.masterSheetUrl = res.webViewLink;
      this.saveOppState(st);
      return {
        ok: true,
        count: st.opportunities.length,
        prunedCount,
        sheetCount,
        sheetNames,
        fileId: res.id,
        url: res.webViewLink
      };
    }

    // Fallback CSV jika googleHub mock hanya menyediakan upload CSV
    const csvText = this.buildMasterCsv();
    const res = await googleHub.uploadOrUpdateSpreadsheetCsv({
      fileId: st.masterSheetFileId || undefined,
      name: 'Master Tracker Peluang, Lomba & Beasiswa — SuperBot',
      csvText
    });
    st.masterSheetFileId = res.id;
    st.masterSheetUrl = res.webViewLink;
    this.saveOppState(st);
    return {
      ok: true,
      count: st.opportunities.length,
      prunedCount,
      fileId: res.id,
      url: res.webViewLink
    };
  }

  // ===================== RADAR 3 JALUR AMAN =====================

  getRadarTopics() {
    const st = this.readOppState();
    // Auto-migrasi 1x jika daftar lama masih memakai format typo/terpotong sebelum pemisahan tab Lomba & Magang
    const hasLegacyTypo = st.radarTopics.some((t) => /scintetist|magang\s+data\s+analis|projemanagement/i.test(t));
    if (hasLegacyTypo) {
      st.radarTopics = [...DEFAULT_RADAR_TOPICS];
      st.radarCursor = 0;
      this.saveOppState(st);
      return st.radarTopics;
    }
    if (st.radarTopics.length > 0) return st.radarTopics;
    if (Array.isArray(this.config.radarTopics) && this.config.radarTopics.length > 0) {
      return this.config.radarTopics;
    }
    return [...DEFAULT_RADAR_TOPICS];
  }

  applyDefaultStructuredTopics() {
    const st = this.readOppState();
    st.radarTopics = [...DEFAULT_RADAR_TOPICS];
    st.radarCursor = 0;
    // Petakan ulang data yang masih aktif ke tab topik terstruktur yang tepat
    for (const o of st.opportunities) {
      o.topic = classifyToStructuredTopic(`${o.topic || ''} ${o.title || ''} ${o.requirements || ''}`, o.category, st.radarTopics);
    }
    this.saveOppState(st);
    return st.radarTopics;
  }

  setRadarTopics(topics) {
    const clean = [
      ...new Set(
        (Array.isArray(topics) ? topics : String(topics || '').split(/[,;\n]+/))
          .map((t) => String(t).trim())
          .filter(Boolean)
      )
    ].slice(0, 25);
    const st = this.readOppState();
    st.radarTopics = clean;
    st.radarCursor = 0;
    this.saveOppState(st);
    return this.getRadarTopics();
  }

  addRadarTopics(topics) {
    const incoming = (Array.isArray(topics) ? topics : String(topics || '').split(/[,;\n]+/))
      .map((t) => String(t).trim())
      .filter(Boolean);
    const existing = this.getRadarTopics();
    const seen = new Set(existing.map((t) => t.toLowerCase()));
    const merged = [...existing];
    for (const t of incoming) {
      if (!seen.has(t.toLowerCase())) {
        seen.add(t.toLowerCase());
        merged.push(t);
      }
    }
    const st = this.readOppState();
    st.radarTopics = merged.slice(0, 25);
    this.saveOppState(st);
    return this.getRadarTopics();
  }

  setAutoHarvestEnabled(enabled) {
    const st = this.readOppState();
    st.autoHarvestEnabled = Boolean(enabled);
    this.saveOppState(st);
    return st.autoHarvestEnabled;
  }

  isAutoHarvestEnabled() {
    return this.readOppState().autoHarvestEnabled !== false;
  }

  /**
   * Ambil langsung peluang TERBUKA & TERVERIFIKASI dari 7+ Portal Resmi & RSS Gratis (multi-sumber, bukan cuma Devpost!):
   * 1. Devpost Open Hackathons API (AI/ML & Databases) -> deadline nyata >= hari ini
   * 2. Unstop Public API (Online Hackathons, Data Competitions, WFH Internships/Magang, Online Data/AI Workshops) -> deadline nyata >= hari ini + info Gratis/Berbayar
   * 3. IndBeasiswa.com RSS (Beasiswa Indonesia & Pelatihan Gratis seperti AI Camp DBS Foundation) -> diperkaya halaman asli untuk deadline & link daftar langsung
   * 4. BeasiswaPascasarjana.com RSS (Beasiswa S1/S2/Pertukaran 2027 Indonesia) -> diperkaya halaman asli untuk deadline & link resmi
   * 5. Himalayas Remote Jobs API (Data/AI/ML/Database/PM) -> punya expiryDate nyata >= hari ini & applicationLink
   * 6. Jobicy Remote Jobs API (industry=data-science) -> loker remote Data/AI terbaru <= 14 hari
   * 7. RemoteOK Public API -> loker remote & intern Data/AI/ML/PM terbaru <= 14 hari
   * 8. InfoLomba.id -> lomba Indonesia aktif (Gratis & Berbayar) bidang Data/AI/IT
   */
  async fetchCuratedOpenPortals({ topics = [], now = new Date() } = {}) {
    const tz = this.config.timezone || 'Asia/Jakarta';
    const targetTopics = topics.length ? topics : DEFAULT_RADAR_TOPICS;
    const items = [];
    const seenUrls = new Set();

    const pushUnique = (item) => {
      const k = normalizeDedupeKey(item.link, item.title);
      if (seenUrls.has(k)) return;
      seenUrls.add(k);
      items.push(item);
    };

    const fetchJson = async (url, timeoutMs = 8500) => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      try {
        const res = await this.fetchImpl(url, {
          headers: {
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
            Accept: 'application/json, */*;q=0.8'
          },
          signal: controller.signal
        });
        if (!res.ok) return null;
        return await res.json();
      } catch {
        return null;
      } finally {
        clearTimeout(timer);
      }
    };

    const fetchText = async (url, timeoutMs = 8500) => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      try {
        const res = await this.fetchImpl(url, {
          headers: {
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
            'Accept-Language': 'id-ID,id;q=0.9,en;q=0.8'
          },
          signal: controller.signal
        });
        if (!res.ok) return '';
        return await res.text();
      } catch {
        return '';
      } finally {
        clearTimeout(timer);
      }
    };

    const [
      devpostAi,
      devpostDb,
      zindiComps,
      unstopHackData,
      unstopCompData,
      unstopCompDash,
      unstopInternData,
      unstopInternDs,
      unstopInternAi,
      unstopInternPm,
      unstopWorkshops,
      deallsData,
      deallsAnalyst,
      deallsAi,
      deallsPm,
      kalibrrMagang,
      kalibrrData,
      karirhubData,
      wwrAllXml,
      lokerWfhHtml,
      gnewsGlintsJobstreetXml,
      gnewsFreelancePortalsXml,
      himalayasData,
      himalayasAi,
      jobicyDs,
      remoteOkRaw,
      indBeasiswaXml,
      beasiswaPascaXml,
      beasiswaKitaXml,
      infoLombaHtml,
      infoLombaDataHtml,
      igInternTimeXml,
      igInfoMagangXml,
      igMagangUpdateXml,
      igInfoLombaXml,
      igBeasiswaXml
    ] = await Promise.all([
      fetchJson('https://devpost.com/api/hackathons?status[]=open&themes[]=Machine%20Learning/AI&order_by=deadline&per_page=15'),
      fetchJson('https://devpost.com/api/hackathons?status[]=open&themes[]=Databases&order_by=deadline&per_page=10'),
      fetchJson('https://api.zindi.africa/v1/competitions?active=true&per_page=15'),
      fetchJson('https://unstop.com/api/public/opportunity/search-result?opportunity=hackathons&per_page=12&oppstatus=open&searchTerm=data'),
      fetchJson('https://unstop.com/api/public/opportunity/search-result?opportunity=competitions&per_page=12&oppstatus=open&searchTerm=data'),
      fetchJson('https://unstop.com/api/public/opportunity/search-result?opportunity=competitions&per_page=10&oppstatus=open&searchTerm=dashboard'),
      fetchJson('https://unstop.com/api/public/opportunity/search-result?opportunity=internships&per_page=15&oppstatus=open&searchTerm=data'),
      fetchJson('https://unstop.com/api/public/opportunity/search-result?opportunity=internships&per_page=12&oppstatus=open&searchTerm=data+science'),
      fetchJson('https://unstop.com/api/public/opportunity/search-result?opportunity=internships&per_page=12&oppstatus=open&searchTerm=ai'),
      fetchJson('https://unstop.com/api/public/opportunity/search-result?opportunity=internships&per_page=10&oppstatus=open&searchTerm=project+management'),
      fetchJson('https://unstop.com/api/public/opportunity/search-result?opportunity=workshops&per_page=12&oppstatus=open&searchTerm=data'),
      fetchJson('https://api.sejutacita.id/v1/explore-job/job?page=1&limit=15&sortParam=mostRelevant&employmentTypes=internship&search=data'),
      fetchJson('https://api.sejutacita.id/v1/explore-job/job?page=1&limit=15&sortParam=mostRelevant&employmentTypes=internship&search=analyst'),
      fetchJson('https://api.sejutacita.id/v1/explore-job/job?page=1&limit=15&sortParam=mostRelevant&employmentTypes=internship&search=ai'),
      fetchJson('https://api.sejutacita.id/v1/explore-job/job?page=1&limit=15&sortParam=mostRelevant&employmentTypes=internship&search=project'),
      fetchJson('https://www.kalibrr.com/kjs/job_board/search?limit=15&offset=0&country=Indonesia&text=magang+data'),
      fetchJson('https://www.kalibrr.com/kjs/job_board/search?limit=15&offset=0&country=Indonesia&text=data+analyst'),
      fetchJson('https://api.kemnaker.go.id/karirhub/catalogue/v1/industrial-vacancies?limit=15&keyword=data'),
      fetchText('https://weworkremotely.com/remote-jobs.rss'),
      fetchText('https://lokerwfh.id/'),
      fetchText(`https://news.google.com/rss/search?q=${encodeURIComponent('(site:glints.com OR site:id.jobstreet.com OR site:id.indeed.com) ("data analyst" OR "data scientist" OR "ai engineer" OR "database" OR "project management" OR "magang data") when:14d')}&hl=id&gl=ID&ceid=ID:id`),
      fetchText(`https://news.google.com/rss/search?q=${encodeURIComponent('(site:upwork.com OR site:projects.co.id OR site:lokerwfh.id OR site:fastwork.id OR site:fiverr.com) ("data analyst" OR "data science" OR "dashboard" OR "machine learning" OR "sql" OR "remote") when:14d')}&hl=id&gl=ID&ceid=ID:id`),
      fetchJson('https://himalayas.app/jobs/api/search?q=data&limit=15'),
      fetchJson('https://himalayas.app/jobs/api/search?q=machine+learning&limit=10'),
      fetchJson('https://jobicy.com/api/v2/remote-jobs?count=20&industry=data-science'),
      fetchJson('https://remoteok.com/api'),
      fetchText('https://indbeasiswa.com/feed/'),
      fetchText('https://www.beasiswapascasarjana.com/feeds/posts/default?alt=rss'),
      fetchText('https://www.beasiswakita.com/feeds/posts/default?alt=rss'),
      fetchText('https://www.infolomba.id/'),
      fetchText('https://www.infolomba.id/search?q=data'),
      fetchText(`https://news.google.com/rss/search?q=${encodeURIComponent('site:instagram.com internshiptime when:14d')}&hl=id&gl=ID&ceid=ID:id`),
      fetchText(`https://news.google.com/rss/search?q=${encodeURIComponent('site:instagram.com (infomagang OR "info.magang") when:14d')}&hl=id&gl=ID&ceid=ID:id`),
      fetchText(`https://news.google.com/rss/search?q=${encodeURIComponent('site:instagram.com (magangupdate OR "magang data") when:14d')}&hl=id&gl=ID&ceid=ID:id`),
      fetchText(`https://news.google.com/rss/search?q=${encodeURIComponent('site:instagram.com ("info.lomba" OR lombamahasiswa) (data OR teknologi OR inovasi OR ai OR dashboard) when:14d')}&hl=id&gl=ID&ceid=ID:id`),
      fetchText(`https://news.google.com/rss/search?q=${encodeURIComponent('site:instagram.com beasiswa dibuka 2027 when:14d')}&hl=id&gl=ID&ceid=ID:id`)
    ]);

    // 1. Devpost Open Hackathons (KHUSUS bidang Data, AI, Machine Learning, Analytics, & Database!)
    const allDevpost = [...(devpostAi?.hackathons || []), ...(devpostDb?.hackathons || [])];
    for (const h of allDevpost) {
      if (h.open_state && h.open_state !== 'open') continue;
      const baseUrl = String(h.url || '').trim();
      if (!baseUrl) continue;

      const themes = (h.themes || []).map((t) => t.name || '').filter(Boolean).join(', ');
      if (!isRelevantToUserFields(`${h.title} ${themes}`, 'hackathon')) continue;

      const dl = extractDeadlineFromText(h.submission_period_dates || '');
      if (!dl) continue;
      const left = daysUntilYmd(dl, now, tz);
      if (left === null || left < 0) continue;

      const rulesUrl = `${baseUrl.replace(/\/+$/, '')}/rules`;
      const registerUrl = `${baseUrl.replace(/\/+$/, '')}/register`;
      const topic = classifyToStructuredTopic(`${h.title} ${themes}`, 'lomba', targetTopics);
      const prizeClean = h.prize_amount ? stripXmlTags(h.prize_amount) : '';
      const hasCashPrize = prizeClean && !/\$\s*0\b/.test(prizeClean);

      pushUnique({
        id: `OPP-${Date.now().toString(36).toUpperCase()}-${Math.floor(Math.random() * 900 + 100)}`,
        title: String(h.title || '').slice(0, 180),
        category: 'hackathon',
        topic,
        organizer: String(h.organization_name || 'Devpost').slice(0, 80),
        deadline: dl,
        publishedAt: now.toISOString(),
        fee: 'Gratis (cek rules)',
        requirements: formatBulletSummary({
          activity: `Hackathon online bidang ${themes || 'AI & Data'} oleh ${h.organization_name || 'Devpost'}`,
          eligibility: `Terbuka untuk mahasiswa/umum · Periode: ${h.submission_period_dates || dl}`,
          benefit: hasCashPrize ? `Total hadiah ${prizeClean} + pengalaman portofolio` : 'Gratis ikut + portofolio & pengalaman proyek AI/Data'
        }),
        link: baseUrl,
        registrationLink: registerUrl,
        guidebookLink: rulesUrl,
        source: 'portal_devpost',
        status: 'Baru',
        calendarEventId: '',
        createdAt: now.toISOString()
      });
    }

    // 1b. Zindi Data Science & Machine Learning Competitions (aktif, publik, hadiah tunai nyata!)
    for (const c of Array.isArray(zindiComps?.data) ? zindiComps.data : []) {
      if (c.secret_code_required || c.is_access_restricted) continue;
      if (c.kind && String(c.kind).toLowerCase() !== 'competition') continue;
      const slug = String(c.id || '').trim();
      const title = String(c.title || '').trim();
      if (!slug || !title) continue;

      const dl = normalizeDateYmd(c.end_time || '');
      if (!dl) continue;
      const left = daysUntilYmd(dl, now, tz);
      if (left === null || left < 0) continue;

      const compUrl = `https://zindi.africa/competitions/${slug}`;
      const orgName = String(c.organization || 'Zindi').trim();
      const topic = classifyToStructuredTopic(`${title} machine learning data science`, 'lomba', targetTopics);
      const rewardStr = String(c.reward || '').trim();

      pushUnique({
        id: `OPP-${Date.now().toString(36).toUpperCase()}-${Math.floor(Math.random() * 900 + 100)}`,
        title: title.slice(0, 180),
        category: 'lomba',
        topic,
        organizer: orgName.slice(0, 80),
        deadline: dl,
        publishedAt: now.toISOString(),
        fee: 'Gratis',
        requirements: formatBulletSummary({
          activity: `Kompetisi Data Science & Machine Learning online "${title}" di Zindi`,
          eligibility: `Terbuka global/online · Batas submit: ${dl}${c.is_beginner_friendly ? ' · Ramah pemula' : ''}`,
          benefit: rewardStr ? `Hadiah ${rewardStr} + portofolio leaderboard Data Science` : 'Gratis ikut + portofolio & poin ranking Data Science'
        }),
        link: compUrl,
        registrationLink: compUrl,
        guidebookLink: `${compUrl}/rules`,
        source: 'portal_zindi',
        status: 'Baru',
        calendarEventId: '',
        createdAt: now.toISOString()
      });
    }

    // 2. Unstop Public API (Online Hackathons, Data/Dashboard Competitions, Remote/WFH Internships, Online Workshops)
    const unstopBuckets = [
      { list: unstopHackData?.data?.data || [], kind: 'hackathon' },
      { list: unstopCompData?.data?.data || [], kind: 'lomba' },
      { list: unstopCompDash?.data?.data || [], kind: 'lomba', allowHybrid: true },
      { list: unstopInternData?.data?.data || [], kind: 'magang' },
      { list: unstopInternDs?.data?.data || [], kind: 'magang' },
      { list: unstopInternAi?.data?.data || [], kind: 'magang' },
      { list: unstopInternPm?.data?.data || [], kind: 'magang' },
      { list: unstopWorkshops?.data?.data || [], kind: 'pelatihan' }
    ];
    for (const { list, kind, allowHybrid } of unstopBuckets) {
      for (const x of list) {
        const title = String(x.title || '').trim();
        const url = String(x.seo_url || (x.public_url ? `https://unstop.com/${x.public_url.replace(/^\/+/, '')}` : '')).trim();
        if (!title || !url) continue;

        // Pastikan online/WFH agar bisa diikuti dari Indonesia!
        const regMode = String(x.region || '').toLowerCase();
        if (kind === 'magang') {
          const jType = String(x.jobDetail?.type || '').toLowerCase();
          if (jType && jType !== 'wfh' && jType !== 'remote') continue;
          if (!jType && regMode !== 'online') continue;
        } else if (regMode && regMode !== 'online' && !(allowHybrid && regMode === 'hybrid')) {
          continue;
        }

        const endRaw = x.regnRequirements?.end_regn_dt || '';
        const dl = normalizeDateYmd(endRaw);
        if (!dl) continue;
        const left = daysUntilYmd(dl, now, tz);
        if (left === null || left < 0) continue;

        const orgName = String(x.organisation?.name || 'Unstop').trim();
        const hay = `${title} ${orgName} ${x.subtype || ''} ${(x.filters || []).map((f) => f.name).join(' ')}`;
        if (!isRelevantToUserFields(hay, kind)) continue;

        const topic = classifyToStructuredTopic(hay, kind, targetTopics);
        const feeLabel = x.isPaid ? 'Berbayar (cek link)' : 'Gratis';
        const prizeCash = (x.prizes || []).find((p) => Number(p.cash) > 0);
        const benefitText =
          kind === 'magang'
            ? x.jobDetail?.min_salary
              ? `Magang Remote/WFH berbayar (stipend ${x.jobDetail.min_salary}) + sertifikat pengalaman`
              : 'Magang Remote/WFH + pengalaman industri Data/AI'
            : prizeCash
              ? `Hadiah uang tunai & sertifikat (cek detail nominal di link)`
              : kind === 'pelatihan'
                ? 'Workshop/webinar online + e-sertifikat'
                : 'Kompetisi online + portofolio & sertifikat';

        const activityLabel =
          kind === 'magang'
            ? `Magang Remote (WFH) posisi ${title} di ${orgName}`
            : kind === 'pelatihan'
              ? `Pelatihan / Workshop online "${title}" oleh ${orgName}`
              : `${kind === 'hackathon' ? 'Hackathon' : 'Kompetisi'} online "${title}" oleh ${orgName}`;

        pushUnique({
          id: `OPP-${Date.now().toString(36).toUpperCase()}-${Math.floor(Math.random() * 900 + 100)}`,
          title: `${title}${kind === 'magang' ? ` — ${orgName}` : ''}`.slice(0, 180),
          category: kind,
          topic,
          organizer: orgName.slice(0, 80),
          deadline: dl,
          publishedAt: now.toISOString(),
          fee: kind === 'magang' ? 'Gratis' : feeLabel,
          requirements: formatBulletSummary({
            activity: activityLabel,
            eligibility: `Mode: Online / Remote · Batas daftar: ${dl} · Via Unstop`,
            benefit: benefitText
          }),
          link: url,
          registrationLink: url,
          guidebookLink: '',
          source: 'portal_unstop',
          status: 'Baru',
          calendarEventId: '',
          createdAt: now.toISOString()
        });
      }
    }

    // 2b. Dealls / SejutaCita Indonesia (MAGANG INDONESIA NYATA: BCA Digital, Sinar Mas, dll!)
    const allDealls = [
      ...(deallsData?.data?.docs || []),
      ...(deallsAnalyst?.data?.docs || []),
      ...(deallsAi?.data?.docs || []),
      ...(deallsPm?.data?.docs || [])
    ];
    for (const j of allDealls) {
      const role = String(j.role || '').trim();
      const compName = String(j.company?.name || '').trim();
      const slug = String(j.slug || '').trim();
      const compSlug = String(j.company?.slug || '').trim();
      if (!role || !slug) continue;

      if (!isRelevantToUserFields(`${role} ${compName}`, 'magang')) continue;

      const updDate = new Date(j.updatedAt || j.createdAt || '');
      if (Number.isNaN(updDate.getTime())) continue;
      const ageDays = (now.getTime() - updDate.getTime()) / 86_400_000;
      if (ageDays > 21 || ageDays < -1) continue;

      const pubYmd = updDate.toISOString().slice(0, 10);
      const url = compSlug ? `https://dealls.com/loker/${slug}~${compSlug}` : `https://dealls.com/loker/${slug}`;
      const city = j.city?.name || 'Indonesia';
      const workMode = j.workplaceType === 'remote' ? 'Remote' : j.workplaceType === 'hybrid' ? 'Hybrid' : 'Onsite';
      const topic = classifyToStructuredTopic(role, 'magang', targetTopics);

      pushUnique({
        id: `OPP-${Date.now().toString(36).toUpperCase()}-${Math.floor(Math.random() * 900 + 100)}`,
        title: `${role} — ${compName || 'Dealls Indonesia'}`.slice(0, 180),
        category: 'magang',
        topic,
        organizer: (compName || 'Dealls Indonesia').slice(0, 80),
        deadline: `Aktif (Rilis ${pubYmd})`,
        publishedAt: updDate.toISOString(),
        fee: 'Gratis',
        requirements: formatBulletSummary({
          activity: `Program Magang Indonesia posisi ${role} di ${compName || 'perusahaan Indonesia'}`,
          eligibility: `Lokasi: ${city} (${workMode}) · Via Dealls Indonesia`,
          benefit: 'Pengalaman magang industri di Indonesia (cek uang saku & detail syarat di link)'
        }),
        link: url,
        registrationLink: url,
        guidebookLink: '',
        source: 'portal_dealls',
        status: 'Baru',
        calendarEventId: '',
        createdAt: now.toISOString()
      });
    }

    // 2c. Kalibrr Indonesia (Magang & Lowongan Data/AI/Database/PM Indonesia dengan deadline nyata!)
    const allKalibrr = [
      ...(Array.isArray(kalibrrMagang?.jobs) ? kalibrrMagang.jobs : []),
      ...(Array.isArray(kalibrrData?.jobs) ? kalibrrData.jobs : [])
    ];
    for (const j of allKalibrr) {
      const title = String(j.name || '').trim();
      const compName = String(j.company_name || j.company?.name || '').trim();
      const compCode = String(j.company?.code || '').trim();
      if (!title || !j.id || !j.slug) continue;

      if (!isRelevantToUserFields(`${title} ${j.function || ''}`, 'magang')) continue;

      const dl = normalizeDateYmd(j.application_end_date || '');
      if (!dl) continue;
      const left = daysUntilYmd(dl, now, tz);
      if (left === null || left < 0) continue;

      const isIntern = /\b(?:magang|intern|internship)\b/i.test(`${title} ${j.tenure || ''}`);
      const isRemote = Boolean(j.is_work_from_home);
      // Fokus Kalibrr ke Magang Indonesia atau Remote/Data Indonesia
      if (!isIntern && !isRemote && !/\b(?:data\s+analy|data\s+scien|data\s+visual|data\s+engineer|ai\s+engineer|machine\s+learning|database)\b/i.test(title)) {
        continue;
      }

      const cat = isIntern ? 'magang' : 'remote_job';
      const topic = classifyToStructuredTopic(title, cat, targetTopics);
      const url = compCode
        ? `https://www.kalibrr.com/c/${compCode}/jobs/${j.id}/${j.slug}`
        : `https://www.kalibrr.com/jobs/${j.id}/${j.slug}`;
      const city = j.google_location?.address_components?.city || 'Indonesia';

      pushUnique({
        id: `OPP-${Date.now().toString(36).toUpperCase()}-${Math.floor(Math.random() * 900 + 100)}`,
        title: `${title} — ${compName || 'Kalibrr Indonesia'}`.slice(0, 180),
        category: cat,
        topic,
        organizer: (compName || 'Kalibrr Indonesia').slice(0, 80),
        deadline: dl,
        publishedAt: now.toISOString(),
        fee: 'Gratis',
        requirements: formatBulletSummary({
          activity: `${isIntern ? 'Program Magang' : 'Lowongan'} Indonesia posisi ${title} di ${compName || 'perusahaan Indonesia'}`,
          eligibility: `Lokasi: ${city}${isRemote ? ' (WFH/Remote)' : ''} · Batas lamar: ${dl} · Via Kalibrr`,
          benefit: 'Kesempatan karier/magang bidang Data & AI di Indonesia (cek kompensasi di link)'
        }),
        link: url,
        registrationLink: url,
        guidebookLink: '',
        source: 'portal_kalibrr',
        status: 'Baru',
        calendarEventId: '',
        createdAt: now.toISOString()
      });
    }

    // 2d. Karirhub Kemnaker RI (Portal Resmi Pemerintah Indonesia — hanya yang belum kedaluwarsa!)
    for (const j of Array.isArray(karirhubData?.data) ? karirhubData.data : []) {
      const title = String(j.title || '').trim();
      const id = String(j.id || '').trim();
      if (!title || !id) continue;
      if (!isRelevantToUserFields(`${title} ${(j.skills || []).join(' ')}`, 'magang')) continue;

      const expMs = Number(j.expires_at) ? Number(j.expires_at) * 1000 : NaN;
      if (Number.isNaN(expMs)) continue;
      const dl = new Date(expMs).toISOString().slice(0, 10);
      const left = daysUntilYmd(dl, now, tz);
      if (left === null || left < 0) continue;

      const isIntern = /\b(?:magang|intern|internship)\b/i.test(`${title} ${j.job_type_name || ''}`);
      const cat = isIntern ? 'magang' : 'remote_job';
      const topic = classifyToStructuredTopic(title, cat, targetTopics);
      const compName = String(j.company_name || 'Karirhub Kemnaker').trim();
      const url = `https://karirhub.kemnaker.go.id/lowongan-dalam-negeri/lowongan/${id}`;

      pushUnique({
        id: `OPP-${Date.now().toString(36).toUpperCase()}-${Math.floor(Math.random() * 900 + 100)}`,
        title: `${title} — ${compName}`.slice(0, 180),
        category: cat,
        topic,
        organizer: compName.slice(0, 80),
        deadline: dl,
        publishedAt: now.toISOString(),
        fee: 'Gratis',
        requirements: formatBulletSummary({
          activity: `Lowongan resmi Karirhub Kemnaker posisi ${title} di ${compName}`,
          eligibility: `Lokasi: ${j.city_name || 'Indonesia'} · Batas lamar: ${dl}`,
          benefit: 'Lowongan terverifikasi resmi Kemnaker RI (cek detail di link)'
        }),
        link: url,
        registrationLink: url,
        guidebookLink: '',
        source: 'portal_karirhub',
        status: 'Baru',
        calendarEventId: '',
        createdAt: now.toISOString()
      });
    }

    // 2e. LinkedIn Public Jobs Indonesia (diambil bertahap dengan jeda ringan 350ms agar tidak kena rate-limit burst!)
    const linkedinQueries = [
      { url: 'https://www.linkedin.com/jobs-guest/jobs/api/seeMoreJobPostings/search?keywords=data%20analyst%20intern&location=Indonesia&f_TPR=r604800&start=0', defaultCat: 'magang', mode: 'Indonesia' },
      { url: 'https://www.linkedin.com/jobs-guest/jobs/api/seeMoreJobPostings/search?keywords=data%20scientist%20OR%20ai%20OR%20project%20management%20intern&location=Indonesia&f_TPR=r604800&start=0', defaultCat: 'magang', mode: 'Indonesia' },
      { url: 'https://www.linkedin.com/jobs-guest/jobs/api/seeMoreJobPostings/search?keywords=data%20analyst%20OR%20data%20scientist&location=Indonesia&f_WT=2&f_TPR=r604800&start=0', defaultCat: 'remote_job', mode: 'Remote Indonesia' }
    ];
    for (let liIdx = 0; liIdx < linkedinQueries.length; liIdx++) {
      if (liIdx > 0) await new Promise((r) => setTimeout(r, 350));
      const { url: liUrl, defaultCat, mode } = linkedinQueries[liIdx];
      const html = await fetchText(liUrl, 7000);
      for (const j of parseLinkedInGuestHtml(html, now).slice(0, 8)) {
        if (!isRelevantToUserFields(`${j.title} ${j.company}`, defaultCat)) continue;
        const isIntern = /\b(?:intern|internship|magang)\b/i.test(j.title);
        const cat = isIntern ? 'magang' : defaultCat;
        const topic = classifyToStructuredTopic(j.title, cat, targetTopics);
        pushUnique({
          id: `OPP-${Date.now().toString(36).toUpperCase()}-${Math.floor(Math.random() * 900 + 100)}`,
          title: `${j.title} — ${j.company}`.slice(0, 180),
          category: cat,
          topic,
          organizer: j.company.slice(0, 80),
          deadline: `Aktif (Rilis ${j.postedYmd})`,
          publishedAt: `${j.postedYmd}T00:00:00Z`,
          fee: 'Gratis',
          requirements: formatBulletSummary({
            activity: `${cat === 'magang' ? 'Program Magang' : 'Lowongan Remote'} posisi ${j.title} di ${j.company}`,
            eligibility: `Lokasi: ${j.location} (${mode}) · Via LinkedIn`,
            benefit: 'Lowongan resmi perusahaan Indonesia/global di LinkedIn (cek syarat & lamar langsung di link)'
          }),
          link: j.link,
          registrationLink: j.link,
          guidebookLink: '',
          source: 'portal_linkedin',
          status: 'Baru',
          calendarEventId: '',
          createdAt: now.toISOString()
        });
      }
    }

    // 2f. We Work Remotely RSS (loker remote Data/AI/ML/PM terbaru <= 14 hari)
    let wwrAdded = 0;
    for (const it of parseRssOrAtom(wwrAllXml, 40)) {
      if (wwrAdded >= 8) break;
      const title = String(it.title || '').trim();
      const link = String(it.link || '').split('?')[0].trim();
      if (!title || !link) continue;
      if (!isRelevantToUserFields(`${title} ${it.summary || ''}`, 'remote_job')) continue;
      const pubDate = new Date(it.publishedAt || '');
      if (Number.isNaN(pubDate.getTime())) continue;
      const ageDays = (now.getTime() - pubDate.getTime()) / 86_400_000;
      if (ageDays > 14 || ageDays < -1) continue;

      const pubYmd = pubDate.toISOString().slice(0, 10);
      const isIntern = /\b(?:intern|internship|magang)\b/i.test(title);
      const cat = isIntern ? 'magang' : 'remote_job';
      const topic = classifyToStructuredTopic(title, cat, targetTopics);
      const [compPart, rolePart] = title.includes(':') ? title.split(/:(.+)/) : ['We Work Remotely', title];

      wwrAdded++;
      pushUnique({
        id: `OPP-${Date.now().toString(36).toUpperCase()}-${Math.floor(Math.random() * 900 + 100)}`,
        title: `${(rolePart || title).trim()} — ${compPart.trim()}`.slice(0, 180),
        category: cat,
        topic,
        organizer: compPart.trim().slice(0, 80),
        deadline: `Aktif (Rilis ${pubYmd})`,
        publishedAt: pubDate.toISOString(),
        fee: 'Gratis',
        requirements: formatBulletSummary({
          activity: `Lowongan kerja remote posisi ${(rolePart || title).trim()} di ${compPart.trim()}`,
          eligibility: `Mode: Full Remote · Rilis ${pubYmd} · Via We Work Remotely`,
          benefit: 'Kerja remote penuh (cek detail kompensasi & zona waktu di link)'
        }),
        link,
        registrationLink: link,
        guidebookLink: '',
        source: 'portal_wwr',
        status: 'Baru',
        calendarEventId: '',
        createdAt: now.toISOString()
      });
    }

    // 2g. LokerWFH.id (Lowongan WFH Indonesia bidang Data/AI/Database/PM)
    for (const lw of parseLokerWfhHtml(lokerWfhHtml).slice(0, 6)) {
      const isIntern = /\b(?:magang|intern|internship)\b/i.test(lw.title);
      const cat = isIntern ? 'magang' : 'remote_job';
      const topic = classifyToStructuredTopic(lw.title, cat, targetTopics);
      const todayYmd = now.toISOString().slice(0, 10);
      pushUnique({
        id: `OPP-${Date.now().toString(36).toUpperCase()}-${Math.floor(Math.random() * 900 + 100)}`,
        title: `${lw.title} — LokerWFH.id`.slice(0, 180),
        category: cat,
        topic,
        organizer: 'LokerWFH.id',
        deadline: `Aktif (Rilis ${todayYmd})`,
        publishedAt: now.toISOString(),
        fee: 'Gratis',
        requirements: formatBulletSummary({
          activity: `Lowongan WFH / Remote Indonesia: ${lw.title}`,
          eligibility: 'Mode: Work From Home (WFH) · Via LokerWFH.id',
          benefit: 'Lowongan remote khusus Indonesia (cek syarat & cara lamar di link)'
        }),
        link: lw.link,
        registrationLink: lw.link,
        guidebookLink: '',
        source: 'portal_lokerwfh',
        status: 'Baru',
        calendarEventId: '',
        createdAt: now.toISOString()
      });
    }

    // 2h. Indeks Publik Portal Loker & Freelance (Glints, JobStreet, Indeed, Upwork, Projects.co.id, Fastwork, Fiverr — aman via Google News RSS <= 14 hari tanpa bypass CAPTCHA)
    const jobIndexBuckets = [
      { xml: gnewsGlintsJobstreetXml, defaultSrc: 'portal_job_index' },
      { xml: gnewsFreelancePortalsXml, defaultSrc: 'portal_freelance_index' }
    ];
    for (const { xml, defaultSrc } of jobIndexBuckets) {
      if (!xml) continue;
      for (const it of parseRssOrAtom(xml, 10)) {
        const rawTitle = String(it.title || '').trim();
        const link = String(it.link || '').trim();
        if (!rawTitle || !link) continue;
        // Tolak halaman statistik gaji / review / artikel blog / iklan jasa freelancer (bukan loker)
        if (/^\s*(?:gaji|salary|review|ulasan|tips|cara\s+|jasa\s+|open\s+jasa|terima\s+jasa|i\s+will\s+)/i.test(rawTitle)) continue;
        if (!isRelevantToUserFields(rawTitle, 'remote_job')) continue;

        const pubDate = new Date(it.publishedAt || '');
        if (Number.isNaN(pubDate.getTime())) continue;
        const ageDays = (now.getTime() - pubDate.getTime()) / 86_400_000;
        if (ageDays > 14 || ageDays < -1) continue;

        const pubYmd = pubDate.toISOString().slice(0, 10);
        const isIntern = /\b(?:magang|intern|internship)\b/i.test(rawTitle);
        const cat = isIntern ? 'magang' : 'remote_job';
        const topic = classifyToStructuredTopic(rawTitle, cat, targetTopics);
        const portalTag = /glints/i.test(rawTitle) ? 'Glints'
          : /jobstreet/i.test(rawTitle) ? 'JobStreet'
            : /indeed/i.test(rawTitle) ? 'Indeed'
              : /upwork/i.test(rawTitle) ? 'Upwork'
                : /projects\.co\.id/i.test(rawTitle) ? 'Projects.co.id'
                  : /fastwork/i.test(rawTitle) ? 'Fastwork'
                    : /fiverr/i.test(rawTitle) ? 'Fiverr'
                      : 'Portal Loker';

        pushUnique({
          id: `OPP-${Date.now().toString(36).toUpperCase()}-${Math.floor(Math.random() * 900 + 100)}`,
          title: rawTitle.slice(0, 180),
          category: cat,
          topic,
          organizer: portalTag,
          deadline: `Aktif (Rilis ${pubYmd})`,
          publishedAt: pubDate.toISOString(),
          fee: 'Gratis',
          requirements: formatBulletSummary({
            activity: `Lowongan ${cat === 'magang' ? 'magang' : 'kerja remote / proyek'} via ${portalTag}`,
            eligibility: `Dipublikasikan ${pubYmd} (≤14 hari) · Cek detail posisi & kualifikasi di link`,
            benefit: 'Lamar langsung melalui halaman resmi portal terkait'
          }),
          link,
          registrationLink: link,
          guidebookLink: '',
          source: defaultSrc,
          status: 'Baru',
          calendarEventId: '',
          createdAt: now.toISOString()
        });
      }
    }

    // 3 & 4. Portal Beasiswa & Pelatihan Indonesia (IndBeasiswa.com + BeasiswaPascasarjana.com + BeasiswaKita.com RSS)
    const idRssEntries = [
      ...parseRssOrAtom(indBeasiswaXml, 10).map((it) => ({ ...it, _feed: 'IndBeasiswa.com', _src: 'portal_indbeasiswa' })),
      ...parseRssOrAtom(beasiswaPascaXml, 10).map((it) => ({ ...it, _feed: 'BeasiswaPascasarjana', _src: 'portal_beasiswa' })),
      ...parseRssOrAtom(beasiswaKitaXml, 8).map((it) => ({ ...it, _feed: 'BeasiswaKita.com', _src: 'portal_beasiswakita' }))
    ].filter((it) => {
      if (!it.link || !it.title) return false;
      // Hanya artikel baru (<= 45 hari) agar relevan dengan periode pendaftaran aktif
      if (it.publishedAt) {
        const pd = new Date(it.publishedAt);
        if (!Number.isNaN(pd.getTime()) && (now.getTime() - pd.getTime()) / 86_400_000 > 45) return false;
      }
      return true;
    });

    // Perkaya hingga 14 artikel beasiswa/pelatihan Indonesia secara paralel untuk ekstrak Deadline & Link Daftar Langsung
    const enrichedIdRss = await Promise.all(
      idRssEntries.slice(0, 14).map(async (it) => {
        const meta = await this.enrichOpportunityFromPage(it.link, { browserCloud: null, followHub: true });
        return { it, meta };
      })
    );
    for (const { it, meta } of enrichedIdRss) {
      const dl = normalizeDateYmd(meta.deadline || extractDeadlineFromText(`${it.title} ${it.summary}`));
      if (!dl) continue;
      const left = daysUntilYmd(dl, now, tz);
      if (left === null || left < 0) continue;

      const isTraining = /\b(?:pelatihan|bootcamp|kursus|ai\s+camp|training|workshop|sertifikasi)\b/i.test(it.title) &&
        !/\b(?:beasiswa\s+pelatihan\s+guru|full\s+scholarship)\b/i.test(it.title);
      const cat = isTraining ? 'pelatihan' : 'beasiswa';

      // Jika pelatihan, pastikan sesuai bidang Data/AI/Database/PM; jika beasiswa, loloskan untuk mahasiswa!
      if (cat === 'pelatihan' && !isRelevantToUserFields(`${it.title} ${it.summary} ${meta.pageText}`, 'pelatihan')) {
        continue;
      }
      // Lewati beasiswa khusus guru/SD/SMP jika tidak untuk mahasiswa/umum/S1/S2
      if (cat === 'beasiswa' && /\b(?:guru\s+sd|khusus\s+guru|pelatihan\s+guru|bantuan\s+.*untuk\s+sma\s+dan\s+smk)\b/i.test(it.title)) {
        continue;
      }

      const topic = classifyToStructuredTopic(it.title, cat, targetTopics);
      const regUrl = meta.directFormLink || meta.registrationLink || it.link;
      const fee = meta.fee || (cat === 'beasiswa' ? 'Gratis (Beasiswa)' : /\bgratis\b/i.test(`${it.title} ${meta.pageText}`) ? 'Gratis' : 'Cek di link');
      const orgM = (meta.pageText || '').match(/Penyelenggara\s*[:\-–]?\s*([A-Za-z0-9 &.,()/-]{3,55}?)(?:\s+(?:Lokasi|Deadline|Informasi|Jenjang|Batas)|$)/i);
      const organizer = orgM ? orgM[1].trim() : it._feed;

      pushUnique({
        id: `OPP-${Date.now().toString(36).toUpperCase()}-${Math.floor(Math.random() * 900 + 100)}`,
        title: it.title.slice(0, 180),
        category: cat,
        topic,
        organizer: organizer.slice(0, 80),
        deadline: dl,
        publishedAt: it.publishedAt || now.toISOString(),
        fee,
        requirements: formatBulletSummary({
          activity: cat === 'pelatihan' ? `Program pelatihan ${it.title}` : `Program beasiswa ${it.title}`,
          eligibility: `Penyelenggara: ${organizer} · Batas pendaftaran: ${dl}`,
          benefit: cat === 'beasiswa' ? 'Beasiswa pendidikan (cek cakupan biaya & syarat lengkap di link)' : 'Pelatihan terstruktur + sertifikat & portofolio'
        }),
        link: it.link,
        registrationLink: regUrl,
        guidebookLink: meta.guidebookLink || '',
        source: it._src,
        status: 'Baru',
        calendarEventId: '',
        createdAt: now.toISOString()
      });
    }

    // 5. Himalayas Remote Jobs API (punya expiryDate eksplisit >= hari ini & applicationLink langsung!)
    const allHimalayas = [...(himalayasData?.jobs || []), ...(himalayasAi?.jobs || [])];
    let himalayasAdded = 0;
    for (const j of allHimalayas) {
      if (himalayasAdded >= 12) break;
      const title = String(j.title || '').trim();
      const url = String(j.applicationLink || j.guid || '').trim();
      if (!title || !url) continue;

      const catsStr = (j.categories || []).slice(0, 3).map((c) => String(c).replace(/-/g, ' ')).join(', ');
      const jobHay = `${title} ${catsStr}`;
      if (!isRelevantToUserFields(jobHay, 'remote_job')) continue;

      const pubMs = Number(j.pubDate) ? Number(j.pubDate) * 1000 : NaN;
      const expMs = Number(j.expiryDate) ? Number(j.expiryDate) * 1000 : NaN;
      const dl = !Number.isNaN(expMs) ? new Date(expMs).toISOString().slice(0, 10) : '';
      if (!dl) continue;
      const left = daysUntilYmd(dl, now, tz);
      if (left === null || left < 0) continue;

      const jobCat = /\bintern\b/i.test(title) ? 'magang' : 'remote_job';
      const topic = classifyToStructuredTopic(jobHay, jobCat, targetTopics);
      const locs = Array.isArray(j.locationRestrictions) && j.locationRestrictions.length > 0
        ? j.locationRestrictions.slice(0, 3).join(', ')
        : 'Remote / Global';
      const comp = String(j.companyName || 'Himalayas').trim();

      himalayasAdded++;
      pushUnique({
        id: `OPP-${Date.now().toString(36).toUpperCase()}-${Math.floor(Math.random() * 900 + 100)}`,
        title: `${title} — ${comp}`.slice(0, 180),
        category: jobCat,
        topic,
        organizer: comp.slice(0, 80),
        deadline: dl,
        publishedAt: !Number.isNaN(pubMs) ? new Date(pubMs).toISOString() : now.toISOString(),
        fee: 'Gratis',
        requirements: formatBulletSummary({
          activity: `Lowongan ${jobCat === 'magang' ? 'magang remote' : 'kerja remote'} posisi ${title} di ${comp}`,
          eligibility: `Bidang: ${catsStr || 'Data & AI'} · Lokasi: ${locs} · Aktif s.d. ${dl}`,
          benefit: j.minSalary ? `Gaji estimasi mulai ${j.currency || 'USD'} ${j.minSalary}` : 'Kerja remote penuh (cek detail kompensasi di link)'
        }),
        link: String(j.guid || url).trim(),
        registrationLink: url,
        guidebookLink: '',
        source: 'portal_himalayas',
        status: 'Baru',
        calendarEventId: '',
        createdAt: now.toISOString()
      });
    }

    // 6. Jobicy Remote Jobs API (khusus industry=data-science terbaru <= 14 hari)
    for (const j of (jobicyDs?.jobs || []).slice(0, 12)) {
      const title = stripXmlTags(j.jobTitle || '');
      const url = String(j.url || '').trim();
      if (!title || !url) continue;

      const pubDate = new Date(j.pubDate || '');
      if (Number.isNaN(pubDate.getTime())) continue;
      const ageDays = (now.getTime() - pubDate.getTime()) / 86_400_000;
      if (ageDays > 14 || ageDays < -1) continue;

      const jobHay = `${title} ${(j.jobIndustry || []).join(' ')}`;
      if (!isRelevantToUserFields(jobHay, 'remote_job')) continue;

      const pubYmd = pubDate.toISOString().slice(0, 10);
      const jobCat = /\bintern\b/i.test(title) ? 'magang' : 'remote_job';
      const topic = classifyToStructuredTopic(jobHay, jobCat, targetTopics);
      const comp = stripXmlTags(j.companyName || 'Jobicy');

      pushUnique({
        id: `OPP-${Date.now().toString(36).toUpperCase()}-${Math.floor(Math.random() * 900 + 100)}`,
        title: `${title} — ${comp}`.slice(0, 180),
        category: jobCat,
        topic,
        organizer: comp.slice(0, 80),
        deadline: `Aktif (Rilis ${pubYmd})`,
        publishedAt: pubDate.toISOString(),
        fee: 'Gratis',
        requirements: formatBulletSummary({
          activity: `Lowongan ${jobCat === 'magang' ? 'magang remote' : 'kerja remote'} posisi ${title} di ${comp}`,
          eligibility: `Tipe: ${(j.jobType || ['Remote']).join(', ')} · Lokasi: ${j.jobGeo || 'Remote'} · Via Jobicy`,
          benefit: j.annualSalaryMin ? `Estimasi gaji ${j.salaryCurrency || 'USD'} ${j.annualSalaryMin}/thn` : 'Kerja remote (cek detail & kompensasi di link)'
        }),
        link: url,
        registrationLink: url,
        guidebookLink: '',
        source: 'portal_jobicy',
        status: 'Baru',
        calendarEventId: '',
        createdAt: now.toISOString()
      });
    }

    // 7. RemoteOK Public API (khusus loker Data/AI/ML/Database/PM/Intern terbaru <= 14 hari)
    const remoteOkJobs = Array.isArray(remoteOkRaw) ? remoteOkRaw.slice(1) : [];
    let remoteOkAdded = 0;
    for (const j of remoteOkJobs) {
      if (remoteOkAdded >= 10) break;
      const title = stripXmlTags(j.position || '');
      const url = String(j.apply_url || j.url || '').trim();
      if (!title || !url) continue;

      const pubDate = new Date(j.date || '');
      if (Number.isNaN(pubDate.getTime())) continue;
      const ageDays = (now.getTime() - pubDate.getTime()) / 86_400_000;
      if (ageDays > 14 || ageDays < -1) continue;

      const jobHay = `${title} ${(j.tags || []).join(' ')}`;
      if (!isRelevantToUserFields(jobHay, 'remote_job')) continue;

      const pubYmd = pubDate.toISOString().slice(0, 10);
      const jobCat = /\bintern\b/i.test(title) ? 'magang' : 'remote_job';
      const topic = classifyToStructuredTopic(jobHay, jobCat, targetTopics);
      const comp = stripXmlTags(j.company || 'RemoteOK');

      remoteOkAdded++;
      pushUnique({
        id: `OPP-${Date.now().toString(36).toUpperCase()}-${Math.floor(Math.random() * 900 + 100)}`,
        title: `${title} — ${comp}`.slice(0, 180),
        category: jobCat,
        topic,
        organizer: comp.slice(0, 80),
        deadline: `Aktif (Rilis ${pubYmd})`,
        publishedAt: pubDate.toISOString(),
        fee: 'Gratis',
        requirements: formatBulletSummary({
          activity: `Lowongan ${jobCat === 'magang' ? 'magang remote' : 'kerja remote'} posisi ${title} di ${comp}`,
          eligibility: `Lokasi: ${j.location || 'Remote / Worldwide'} · Via RemoteOK`,
          benefit: Number(j.salary_min) > 0 ? `Estimasi gaji USD ${j.salary_min}${j.salary_max ? `–${j.salary_max}` : ''}/thn` : 'Kerja remote penuh (cek detail di link)'
        }),
        link: String(j.url || url).trim(),
        registrationLink: url,
        guidebookLink: '',
        source: 'portal_remoteok',
        status: 'Baru',
        calendarEventId: '',
        createdAt: now.toISOString()
      });
    }

    // 8. InfoLomba.id (Beranda + pencarian Data — Lomba Indonesia aktif Gratis & Berbayar bidang Data/AI/IT)
    const idLombas = [
      ...parseInfoLombaHtml(infoLombaHtml, now, tz),
      ...parseInfoLombaHtml(infoLombaDataHtml, now, tz)
    ];
    for (const ev of idLombas.slice(0, 12)) {
      const topic = classifyToStructuredTopic(`${ev.title} ${ev.snippet}`, 'lomba', targetTopics);
      pushUnique({
        id: `OPP-${Date.now().toString(36).toUpperCase()}-${Math.floor(Math.random() * 900 + 100)}`,
        title: ev.title,
        category: 'lomba',
        topic,
        organizer: ev.organizer.slice(0, 80),
        deadline: ev.deadline,
        publishedAt: now.toISOString(),
        fee: ev.fee,
        requirements: formatBulletSummary({
          activity: `Lomba Indonesia "${ev.title}" oleh ${ev.organizer}`,
          eligibility: `Batas pendaftaran: ${ev.deadline} · Biaya: ${ev.fee}`,
          benefit: 'Hadiah & sertifikat kompetisi nasional (cek detail lengkap di link)'
        }),
        link: ev.link,
        registrationLink: ev.link,
        guidebookLink: '',
        source: 'portal_infolomba',
        status: 'Baru',
        calendarEventId: '',
        createdAt: now.toISOString()
      });
    }

    // 9. Indeks Publik Instagram Indonesia via Google News RSS (Jalur 1 Aman: @internshiptime, @infomagang, @info.magang, @magangupdate, @info.lomba, Beasiswa IG — KHUSUS post <= 14 hari!)
    const igBuckets = [
      { xml: igInternTimeXml, cat: 'magang', tag: 'Instagram (@internshiptime)' },
      { xml: igInfoMagangXml, cat: 'magang', tag: 'Instagram (@infomagang)' },
      { xml: igMagangUpdateXml, cat: 'magang', tag: 'Instagram (@magangupdate / Magang ID)' },
      { xml: igInfoLombaXml, cat: 'lomba', tag: 'Instagram (@info.lomba)' },
      { xml: igBeasiswaXml, cat: 'beasiswa', tag: 'Instagram (Beasiswa 2027)' }
    ];
    const igNoiseRe =
      /\b(?:selamat\s+kepada|the\s+winners|pemenang|meraih\s+juara|juara\s+[123]|prestasi\s+itb|prestasi\s+ui|tarian|dance|resolusi\s+tahun\s+baru|ternyata\s+bisa\s+ya|kerentanan\s+pada\s+php|komen\s+["“]?mau|learning\s*&\s*development\s+intern|sales\s+intern|marketing\s+intern|content\s+creator\s+intern|hr\s+intern|social\s+media\s+intern|esai\s+competition|cipta\s+puisi|aquaevent|academy\s+of\s+champions|siswa\s+sma\/smk)\b/i;
    const igOpenSignalRe =
      /\b(?:magang|intern|internship|hiring|lowongan|vacancy|pendaftaran\s+dibuka|resmi\s+dibuka|masih\s+dibuka|pembukaan|open\s+for\s+internship|open\s+recruitment|batch\s*\d+|beasiswa|scholarship|competition|kompetisi|hackathon)\b/i;

    for (const { xml, cat, tag } of igBuckets) {
      if (!xml) continue;
      for (const it of parseRssOrAtom(xml, 6)) {
        const rawTitle = String(it.title || '').replace(/\s*-\s*Instagram\s*$/i, '').trim();
        const link = String(it.link || '').trim();
        if (!rawTitle || rawTitle.length < 15 || !link) continue;
        if (igNoiseRe.test(rawTitle)) continue;
        if (!igOpenSignalRe.test(rawTitle)) continue;

        const pubDate = new Date(it.publishedAt || '');
        if (Number.isNaN(pubDate.getTime())) continue;
        const ageDays = (now.getTime() - pubDate.getTime()) / 86_400_000;
        if (ageDays > 14 || ageDays < -1) continue;

        // Untuk lomba IG, wajib relevan dengan teknologi/data/AI/inovasi
        if (cat === 'lomba' && !/\b(?:data|ai\b|machine\s+learning|dashboard|teknologi|technology|inovasi|innovation|analytics|hackathon|database|coding|digital)\b/i.test(rawTitle)) {
          continue;
        }

        const pubYmd = pubDate.toISOString().slice(0, 10);
        const extractedDl = extractDeadlineFromText(rawTitle);
        const dlValid = extractedDl && (daysUntilYmd(extractedDl, now, tz) ?? -1) >= 0 ? extractedDl : '';
        const deadlineLabel = dlValid || `Aktif (Post IG ${pubYmd})`;
        const topic = classifyToStructuredTopic(rawTitle, cat, targetTopics);

        pushUnique({
          id: `OPP-${Date.now().toString(36).toUpperCase()}-${Math.floor(Math.random() * 900 + 100)}`,
          title: `[IG] ${rawTitle}`.slice(0, 180),
          category: cat,
          topic,
          organizer: tag,
          deadline: deadlineLabel,
          publishedAt: pubDate.toISOString(),
          fee: cat === 'beasiswa' ? 'Gratis (Beasiswa)' : cat === 'magang' ? 'Gratis' : 'Cek di post IG',
          requirements: formatBulletSummary({
            activity: `Info ${cat === 'magang' ? 'magang Indonesia' : cat === 'beasiswa' ? 'beasiswa 2027' : 'lomba'} terbaru dari ${tag}`,
            eligibility: `Diposting ${pubYmd} (≤14 hari) · Cek detail syarat, posisi, & link form di caption/bio IG`,
            benefit: 'Buka link post IG lalu screenshot poster ke WA bot jika ingin langsung scan QR & ekstrak deadline otomatis!'
          }),
          link,
          registrationLink: link,
          guidebookLink: '',
          source: 'portal_ig_gnews',
          status: 'Baru',
          calendarEventId: '',
          createdAt: now.toISOString()
        });
      }
    }

    return items;
  }

  /**
   * Jika sebuah URL mengarah ke Linktree / Heylink / Bio Hub, buka 1 langkah untuk mengambil
   * link Google Form (Link Pendaftar) & Link Guidebook asli di dalamnya!
   */
  async expandLinkHubIfNeeded(hubUrl, { browserCloud = null } = {}) {
    const clean = String(hubUrl || '').trim();
    if (!clean || !isLinkHubUrl(clean)) {
      return { registrationLink: '', guidebookLink: '', deadline: '', fee: '' };
    }
    return await this.enrichOpportunityFromPage(clean, { browserCloud, followHub: false });
  }

  async enrichOpportunityFromPage(url, { browserCloud = null, followHub = true } = {}) {
    const cleanUrl = String(url || '').trim();
    if (!cleanUrl || /tiktok\.com|facebook\.com|news\.google\.com/i.test(cleanUrl)) {
      return { registrationLink: '', guidebookLink: '', deadline: '', fee: '', pageText: '' };
    }
    let result = { registrationLink: '', directFormLink: '', linkHubUrl: '', guidebookLink: '', deadline: '', fee: '', pageText: '' };
    try {
      const safeUrl = validatePublicUrl(cleanUrl);
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 5500);
      const res = await this.fetchImpl(safeUrl, {
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
          'Accept-Language': 'id-ID,id;q=0.9,en;q=0.8'
        },
        redirect: 'follow',
        signal: controller.signal
      }).finally(() => clearTimeout(timer));
      if (res.ok) {
        const ct = String(res.headers?.get?.('content-type') || '');
        if (!ct || ct.includes('html') || ct.includes('text')) {
          const html = (await res.text()).slice(0, 150_000);
          result = extractOpportunityLinksFromHtml(html, res.url || safeUrl);
        }
      }
    } catch {
      // Lanjut fallback browser jika tersedia
    }

    // Jika HTML statis belum memunculkan tanggal/link (mis. situs SPA/JS atau Linktree JS) & Chromium siap -> buka pakai Chromium!
    if (
      (!result.deadline || (isLinkHubUrl(cleanUrl) && !result.directFormLink)) &&
      browserCloud?.isChromiumAvailable?.() &&
      !/instagram\.com|linkedin\.com/i.test(cleanUrl)
    ) {
      try {
        const rendered = await browserCloud.openPage(cleanUrl, { maxChars: 6000, forceBrowser: true });
        if (rendered && !rendered.challengeDetected && rendered.text) {
          const dl = extractDeadlineFromText(rendered.text);
          if (dl && !result.deadline) result.deadline = dl;
          const fee = extractFeeFromText(rendered.text);
          if (fee && !result.fee) result.fee = fee;
          if (!result.pageText || rendered.text.length > result.pageText.length) {
            result.pageText = rendered.text.slice(0, 1500);
          }
        }
      } catch {
        // Abaikan jika render browser timeout
      }
    }

    // Auto-Expand Linktree / Bio Hub (1 langkah) jika belum ketemu link form langsung atau guidebook
    if (followHub && result.linkHubUrl && result.linkHubUrl !== cleanUrl && (!result.directFormLink || !result.guidebookLink)) {
      const hubMeta = await this.enrichOpportunityFromPage(result.linkHubUrl, { browserCloud, followHub: false });
      if (hubMeta.directFormLink) {
        result.directFormLink = hubMeta.directFormLink;
        result.registrationLink = hubMeta.directFormLink;
      } else if (hubMeta.registrationLink && !result.directFormLink) {
        result.registrationLink = hubMeta.registrationLink;
      }
      if (hubMeta.guidebookLink && !result.guidebookLink) {
        result.guidebookLink = hubMeta.guidebookLink;
      }
      if (hubMeta.deadline && !result.deadline) {
        result.deadline = hubMeta.deadline;
      }
      if (hubMeta.fee && !result.fee) {
        result.fee = hubMeta.fee;
      }
    }

    return result;
  }

  /**
   * Kurator AI batch (1 panggilan ringan ke Gemini biasa) untuk memverifikasi kelayakan peluang,
   * mengekstrak tanggal deadline persis (YYYY-MM-DD), penyelenggara asli, link daftar, & link guidebook.
   */
  async curateCandidatesWithAi(candidates, brain, now = new Date()) {
    if (!brain?.isConfigured?.() || typeof brain.createWithFallback !== 'function' || candidates.length === 0) {
      return candidates;
    }
    const todayStr = new Intl.DateTimeFormat('en-CA', {
      timeZone: this.config.timezone || 'Asia/Jakarta',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    }).format(now);

    const compact = candidates.slice(0, 20).map((c, idx) => ({
      idx,
      topic: c.topic,
      title: c.title,
      link: c.link,
      registrationLink: c.registrationLink,
      guidebookLink: c.guidebookLink,
      detectedDeadline: c.deadline || '',
      text: `${c.requirements || ''} ${c._pageText || ''}`.slice(0, 550)
    }));

    const prompt = [
      `Hari ini tanggal: ${todayStr}.`,
      'Tugasmu adalah KURATOR PELUANG SUPER KETAT untuk mahasiswa Data/AI Indonesia.',
      'Periksa daftar kandidat JSON berikut:',
      `1. SET \`keep: false\` jika: (a) kandidat BUKAN lomba/hackathon/magang/remote job/beasiswa/pelatihan nyata yang bisa didaftar, (b) deadline pendaftarannya SUDAH LEWAT (< ${todayStr}), ATAU (c) di teks TIDAK TERCANTUM tanggal deadline pendaftaran yang jelas >= ${todayStr}!`,
      '2. JANGAN PERNAH MENGARANG TANGGAL! Hanya set `keep: true` jika ada tanggal batas akhir pendaftaran nyata yang tertulis di teks DAN tanggalnya >= ' + todayStr + '.',
      '3. Jika VALID (`keep: true`), ekstrak dari teks:',
      '   - `title`: nama program/lomba/magang yang bersih',
      '   - `organizer`: nama penyelenggara asli (bukan nama search engine)',
      '   - `category`: salah satu dari lomba, hackathon, magang, remote_job, beasiswa, pelatihan',
      `   - \`deadline\`: WAJIB tanggal batas akhir pendaftaran PERSIS format \`YYYY-MM-DD\` (>= ${todayStr}).`,
      '   - `fee`: "Gratis" atau nominal biaya bila disebutkan, else ""',
      '   - `registrationLink`: URL pendaftaran langsung bila ada di teks, else link asli',
      '   - `guidebookLink`: URL guidebook/panduan/PDF bila ada, else ""',
      '   - `requirements`: WAJIB dalam bahasa Indonesia berbentuk 3 poin berbaris baru diawali "- ":\n- Kegiatan: ...\n- Bidang/Syarat: ...\n- Benefit/Hadiah: ...',
      'Balas HANYA JSON array valid tanpa markdown fence, format: [{"idx":0,"keep":true,"title":"...","organizer":"...","category":"...","deadline":"YYYY-MM-DD","fee":"...","registrationLink":"...","guidebookLink":"...","requirements":"- Kegiatan: ...\\n- Bidang/Syarat: ...\\n- Benefit/Hadiah: ..."}]',
      '',
      JSON.stringify(compact)
    ].join('\n');

    try {
      const { response } = await brain.createWithFallback({
        chatJid: '__radar_curator__',
        preferredModel: brain.model,
        input: prompt,
        useHistory: false
      });
      const rawText =
        typeof response?.output_text === 'string'
          ? response.output_text
          : (response?.steps || [])
              .flatMap((s) => (s.type === 'model_output' ? s.content || [] : []))
              .map((p) => p.text || '')
              .join('\n');
      const jsonMatch = rawText.match(/\[[\s\S]*\]/);
      if (!jsonMatch) return candidates;
      const parsed = JSON.parse(jsonMatch[0]);
      if (!Array.isArray(parsed)) return candidates;

      const byIdx = new Map(parsed.map((p) => [Number(p.idx), p]));
      const curated = [];
      for (let i = 0; i < candidates.length; i++) {
        const orig = candidates[i];
        if (i >= 20) {
          curated.push(orig);
          continue;
        }
        const ai = byIdx.get(i);
        if (!ai) {
          curated.push(orig);
          continue;
        }
        if (ai.keep === false) continue;
        const normDl = normalizeDateYmd(ai.deadline || orig.deadline || '');
        if (normDl) {
          const left = daysUntilYmd(normDl, now, this.config.timezone || 'Asia/Jakarta');
          if (left !== null && left < 0) continue; // Tolak deadline lampau!
        }
        curated.push({
          ...orig,
          title: String(ai.title || orig.title).slice(0, 180),
          organizer: String(ai.organizer || orig.organizer || '').slice(0, 80),
          category: String(ai.category || orig.category || 'peluang').toLowerCase(),
          deadline: normDl,
          fee: String(ai.fee || orig.fee || '').slice(0, 40),
          registrationLink: String(ai.registrationLink || orig.registrationLink || orig.link || '').trim(),
          guidebookLink: String(ai.guidebookLink || orig.guidebookLink || '').trim(),
          requirements: String(ai.requirements || orig.requirements || '').slice(0, 350)
        });
      }
      return curated;
    } catch {
      return candidates;
    }
  }

  /**
   * Bangun kueri pencarian bersih khusus sesuai jenis tab (Lomba, Magang, Remote Job, Beasiswa, Pelatihan Gratis).
   */
  buildTopicSearchQuery(topic, year, nextMonthName = '') {
    const t = String(topic || '').trim();
    const lower = t.toLowerCase();
    const timeTag = nextMonthName ? `${nextMonthName} ${year}` : `${year}`;
    if (/\bbeasiswa\b/.test(lower)) {
      return `pendaftaran beasiswa S1 mahasiswa Indonesia deadline ${timeTag}`;
    }
    if (/\b(?:pelatihan|bootcamp|kursus)\b/.test(lower)) {
      return `pelatihan bootcamp gratis data science analyst AI machine learning database project management ${timeTag}`;
    }
    if (/\b(?:remote\s+job|loker)\b/.test(lower)) {
      return `remote job data analyst scientist AI engineer database project management ${year}`;
    }
    if (/\b(?:magang|intern)\b/.test(lower)) {
      return `lowongan ${t} mahasiswa Indonesia ${timeTag}`;
    }
    if (/\b(?:lomba|hackathon|kompetisi)\b/.test(lower)) {
      return `pendaftaran ${t} mahasiswa deadline ${timeTag}`;
    }
    return `lomba magang pelatihan ${t} deadline ${timeTag}`;
  }

  /**
   * Panen otomatis 24/7: memindai topik minat (bergilir), menyaring link sampah & kedaluwarsa,
   * mengekstrak Link Pendaftar + Link Guidebook + Deadline Terakhir Pendaftaran (HTML + Kurator AI),
   * lalu sinkron otomatis ke Google Sheet MULTI-TAB.
   */
  async autoHarvestToSheet({
    searchFn,
    googleHub = null,
    brain = null,
    browserCloud = null,
    topicsOverride = null,
    maxTopicsPerRun = 4,
    includeInstagram = true,
    includePortals = true,
    enrichPages = true
  } = {}) {
    if (typeof searchFn !== 'function') {
      throw new Error('searchFn wajib disediakan untuk autoHarvestToSheet.');
    }

    const st = this.readOppState();
    const allTopics = topicsOverride
      ? (Array.isArray(topicsOverride) ? topicsOverride : [String(topicsOverride)])
          .map((t) => String(t).trim())
          .filter(Boolean)
      : this.getRadarTopics();

    if (allTopics.length === 0) {
      return { ok: true, scannedTopics: [], addedCount: 0, totalCount: st.opportunities.length, sheetUrl: st.masterSheetUrl || null };
    }

    // Ambil batch topik secara bergilir (round-robin) agar semua topik terpantau terus 24/7
    const startIdx = topicsOverride ? 0 : (st.radarCursor || 0) % allTopics.length;
    const batchCount = Math.min(allTopics.length, Math.max(1, Number(maxTopicsPerRun) || 4));
    const batchTopics = [];
    for (let i = 0; i < batchCount; i++) {
      batchTopics.push(allTopics[(startIdx + i) % allTopics.length]);
    }

    const existingKeys = new Set(st.opportunities.map((o) => normalizeDedupeKey(o.link, o.title)));
    const now = new Date();
    const tz = this.config.timezone || 'Asia/Jakarta';
    const currentYear = Number(new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric' }).format(now));
    const currentMonth = Number(new Intl.DateTimeFormat('en-CA', { timeZone: tz, month: 'numeric' }).format(now));
    const nextMonthIdx = currentMonth % 12; // 0-indexed bulan depan (Des -> Jan)
    const targetYear = currentMonth === 12 ? currentYear + 1 : currentYear;
    const nextMonthName = ID_MONTH_NAMES[nextMonthIdx];
    const rawCandidates = [];
    let skippedExpiredCount = 0;

    // 1. Panen dari pencarian web + indeks publik Instagram per topik (fokus deadline >= hari ini)
    for (const topic of batchTopics) {
      const webQ = this.buildTopicSearchQuery(topic, targetYear, nextMonthName);
      const queries = [{ q: webQ, src: 'radar_web' }];
      if (includeInstagram) {
        queries.push({ q: `site:instagram.com pendaftaran ${topic} ${nextMonthName} ${targetYear}`, src: 'radar_ig' });
      }

      const batches = await Promise.all(
        queries.map(async ({ q, src }) => {
          try {
            const items = await searchFn(q);
            return (Array.isArray(items) ? items : []).map((it) => ({ ...it, _src: src }));
          } catch {
            return [];
          }
        })
      );

      for (const item of batches.flat()) {
        const title = String(item.title || '').trim();
        const link = String(item.link || '').trim();
        const snippet = String(item.snippet || item.summary || '').trim();
        if (!title || title.length < 6) continue;
        if (isJunkOrIrrelevantUrl(link, title, snippet)) {
          skippedExpiredCount++;
          continue;
        }
        const key = normalizeDedupeKey(link, title);
        if (existingKeys.has(key)) continue;

        const snippetDeadline = extractDeadlineFromText(`${title} ${snippet}`);
        const check = isOutdatedOpportunity(
          { title, link, deadline: snippetDeadline, publishedAt: item.publishedAt || '' },
          now,
          tz
        );
        if (check.outdated) {
          skippedExpiredCount++;
          continue;
        }

        existingKeys.add(key);
        rawCandidates.push({
          id: `OPP-${Date.now().toString(36).toUpperCase()}-${Math.floor(Math.random() * 900 + 100)}`,
          title: title.slice(0, 180),
          category: inferOpportunityCategory(title, topic),
          topic,
          organizer: '',
          deadline: snippetDeadline || '',
          publishedAt: item.publishedAt || '',
          fee: extractFeeFromText(`${title} ${snippet}`),
          requirements: snippet.slice(0, 350),
          link,
          registrationLink: link,
          guidebookLink: '',
          source: item._src || 'radar_web',
          status: 'Baru',
          calendarEventId: '',
          createdAt: now.toISOString(),
          _pageText: ''
        });
      }
    }

    // 1a. Indeks Publik Akun Instagram Indonesia pilihan (internshiptime, infomagang, info.magang, magangupdate, info.lomba, lombamahasiswa)
    if (includeInstagram && !topicsOverride) {
      const igAccountQueries = [
        {
          q: `site:instagram.com ("internshiptime" OR "infomagang" OR "info.magang" OR "magangupdate") (data OR analyst OR ai OR database OR "project management") ${targetYear}`,
          fallbackTopic: 'Magang Data Analyst',
          cat: 'magang'
        },
        {
          q: `site:instagram.com ("info.lomba" OR "lombamahasiswa") (data OR dashboard OR "machine learning" OR ai) ${targetYear}`,
          fallbackTopic: 'Lomba Data Scientist',
          cat: 'lomba'
        }
      ];
      const igBatches = await Promise.all(
        igAccountQueries.map(async (cfg) => {
          try {
            const items = await searchFn(cfg.q);
            return (Array.isArray(items) ? items : []).map((it) => ({ ...it, _cfg: cfg }));
          } catch {
            return [];
          }
        })
      );
      for (const item of igBatches.flat()) {
        const title = String(item.title || '').trim();
        const link = String(item.link || '').trim();
        const snippet = String(item.snippet || item.summary || '').trim();
        if (!title || title.length < 6) continue;
        if (isJunkOrIrrelevantUrl(link, title, snippet)) continue;
        if (!isRelevantToUserFields(`${title} ${snippet}`, item._cfg.cat)) continue;
        const key = normalizeDedupeKey(link, title);
        if (existingKeys.has(key)) continue;

        const snippetDeadline = extractDeadlineFromText(`${title} ${snippet}`);
        if (isOutdatedOpportunity({ title, link, deadline: snippetDeadline, publishedAt: item.publishedAt || '' }, now, tz).outdated) {
          skippedExpiredCount++;
          continue;
        }
        existingKeys.add(key);
        rawCandidates.push({
          id: `OPP-${Date.now().toString(36).toUpperCase()}-${Math.floor(Math.random() * 900 + 100)}`,
          title: title.slice(0, 180),
          category: item._cfg.cat,
          topic: classifyToStructuredTopic(`${title} ${snippet}`, item._cfg.cat, allTopics),
          organizer: 'Instagram Publik',
          deadline: snippetDeadline || '',
          publishedAt: item.publishedAt || '',
          fee: extractFeeFromText(`${title} ${snippet}`),
          requirements: snippet.slice(0, 350),
          link,
          registrationLink: link,
          guidebookLink: '',
          source: 'radar_ig_account',
          status: 'Baru',
          calendarEventId: '',
          createdAt: now.toISOString(),
          _pageText: ''
        });
      }
    }

    // Perkaya kandidat web secara paralel: langsung cek isi link (+ auto-buka Linktree) -> cari Link Pendaftar, Link Guidebook, Biaya, & Deadline Terakhir
    if (enrichPages && rawCandidates.length > 0) {
      const toEnrich = rawCandidates.filter((it) => it.link).slice(0, 28);
      // Batasi penggunaan Chromium (maks 6 situs JS per putaran) agar cepat & hemat RAM
      let browserSlots = 6;
      await Promise.all(
        toEnrich.map(async (item) => {
          const useBrowser = item.source === 'radar_web' && browserCloud && browserSlots > 0 ? browserCloud : null;
          if (useBrowser) browserSlots--;
          const meta = await this.enrichOpportunityFromPage(item.link, { browserCloud: useBrowser });
          if (meta.registrationLink) item.registrationLink = meta.registrationLink;
          if (meta.guidebookLink) item.guidebookLink = meta.guidebookLink;
          if (meta.deadline && !item.deadline) item.deadline = meta.deadline;
          if (meta.fee) item.fee = meta.fee;
          if (meta.pageText) item._pageText = meta.pageText;
        })
      );
    }

    // Kurasi & ekstrak tanggal deadline persis via 1 panggilan batch ringan Gemini (jika tersedia)
    let filteredCandidates = rawCandidates;
    if (brain && filteredCandidates.length > 0) {
      const beforeAi = filteredCandidates.length;
      filteredCandidates = await this.curateCandidatesWithAi(filteredCandidates, brain, now);
      skippedExpiredCount += Math.max(0, beforeAi - filteredCandidates.length);
    }

    // ATURAN SUPER KETAT: HANYA loloskan kandidat yang BENAR-BENAR punya tanggal deadline valid >= HARI INI!
    const verifiedCandidates = [];
    for (const item of filteredCandidates) {
      const normDl = normalizeDateYmd(item.deadline || '');
      const left = normDl ? daysUntilYmd(normDl, now, tz) : null;
      if (!normDl || left === null || left < 0) {
        skippedExpiredCount++;
        continue;
      }
      verifiedCandidates.push({ ...item, deadline: normDl });
    }

    const addedItems = [];
    for (const c of verifiedCandidates) {
      const cleanItem = { ...c };
      delete cleanItem._pageText;
      st.opportunities.unshift(cleanItem);
      addedItems.push(cleanItem);
    }

    // 1b. Panen dari Portal Resmi Terstruktur (Devpost Open Hackathons + Remotive Remote Jobs <= 21 hari)
    if (includePortals) {
      const portalItems = await this.fetchCuratedOpenPortals({ topics: allTopics, now });
      for (const pItem of portalItems) {
        const key = normalizeDedupeKey(pItem.link, pItem.title);
        if (existingKeys.has(key)) continue;
        existingKeys.add(key);
        st.opportunities.unshift(pItem);
        addedItems.push(pItem);
      }
    }

    // 2. Panen juga dari RSS feeds portal resmi user (Jalur 2 — tetap WAJIB deadline >= hari ini)
    const rssDigests = await this.fetchRssDigest(5);
    for (const digest of rssDigests) {
      for (const it of digest.items) {
        const key = normalizeDedupeKey(it.link, it.title);
        if (existingKeys.has(key)) continue;
        const dl = extractDeadlineFromText(`${it.title} ${it.summary || ''}`);
        if (
          isOutdatedOpportunity(
            { title: it.title, link: it.link, deadline: dl, publishedAt: it.publishedAt, snippet: it.summary },
            now,
            tz,
            { requireVerifiedDeadline: true }
          ).outdated
        ) {
          skippedExpiredCount++;
          continue;
        }
        existingKeys.add(key);
        const created = {
          id: `OPP-${Date.now().toString(36).toUpperCase()}-${Math.floor(Math.random() * 900 + 100)}`,
          title: String(it.title || '').slice(0, 180),
          category: inferOpportunityCategory(it.title, digest.feedLabel),
          topic: digest.feedLabel,
          organizer: digest.feedLabel,
          deadline: dl,
          publishedAt: it.publishedAt || '',
          fee: '',
          requirements: String(it.summary || '').slice(0, 350),
          link: String(it.link || '').trim(),
          registrationLink: String(it.link || '').trim(),
          guidebookLink: '',
          source: 'radar_rss',
          status: 'Baru',
          calendarEventId: '',
          createdAt: now.toISOString()
        };
        st.opportunities.unshift(created);
        addedItems.push(created);
      }
    }

    // Bersihkan semua data lama yang sudah melewati deadline hari ini ATAU tidak punya tanggal deadline valid
    const beforePrune = st.opportunities.length;
    st.opportunities = st.opportunities.filter((o) => {
      const isUserManual = o.source === 'manual' || o.source === 'poster_ig';
      if (
        isOutdatedOpportunity(
          { title: o.title, link: o.link, deadline: o.deadline, publishedAt: o.publishedAt, snippet: o.requirements },
          now,
          tz,
          { requireVerifiedDeadline: !isUserManual }
        ).outdated
      ) {
        return false;
      }
      if (!isUserManual && isJunkOrIrrelevantUrl(o.link, o.title, o.requirements)) {
        return false;
      }
      if (!isUserManual && o.source !== 'portal_ig_gnews' && !isRelevantToUserFields(`${o.title} ${o.requirements}`, o.category)) {
        return false;
      }
      return true;
    });
    const prunedCount = beforePrune - st.opportunities.length;

    if (st.opportunities.length > 1500) {
      st.opportunities.length = 1500;
    }

    if (!topicsOverride) {
      st.radarCursor = (startIdx + batchCount) % allTopics.length;
    }
    st.lastHarvestAt = new Date().toISOString();
    st.lastHarvestAdded = addedItems.length;
    st.totalHarvestRuns = (st.totalHarvestRuns || 0) + 1;
    st.lastRadarScanDate = new Date().toISOString().slice(0, 10);
    this.saveOppState(st);

    // 3. Sinkron otomatis ke Google Spreadsheet MULTI-TAB di Google Drive
    let sheetUrl = st.masterSheetUrl || null;
    let sheetCount = null;
    if (googleHub?.isConfigured?.() && (addedItems.length > 0 || prunedCount > 0 || !st.masterSheetFileId)) {
      try {
        const synced = await this.syncMasterSheet(googleHub, { now });
        sheetUrl = synced.url;
        sheetCount = synced.sheetCount || null;
      } catch (err) {
        console.warn('[RADAR-HARVEST] Gagal sync Google Sheet:', err.message);
      }
    }

    return {
      ok: true,
      scannedTopics: batchTopics,
      addedCount: addedItems.length,
      skippedExpiredCount,
      prunedCount,
      addedSample: addedItems.slice(0, 5),
      totalCount: st.opportunities.length,
      sheetCount,
      sheetUrl
    };
  }

  addRssFeed({ url, label = '' }) {
    const safeUrl = validatePublicUrl(url);
    const st = this.readOppState();
    if (st.rssFeeds.some((f) => f.url === safeUrl)) {
      return { alreadyExists: true, feed: st.rssFeeds.find((f) => f.url === safeUrl) };
    }
    const feed = {
      id: `RSS-${Date.now().toString(36).toUpperCase()}`,
      label: String(label || new URL(safeUrl).hostname).slice(0, 80),
      url: safeUrl
    };
    st.rssFeeds.push(feed);
    this.saveOppState(st);
    return { alreadyExists: false, feed };
  }

  listRssFeeds() {
    return this.readOppState().rssFeeds;
  }

  removeRssFeed(idOrIndex) {
    const st = this.readOppState();
    let idx = -1;
    if (typeof idOrIndex === 'number' || /^\d+$/.test(String(idOrIndex))) {
      const n = Number(idOrIndex);
      if (n >= 1 && n <= st.rssFeeds.length) idx = n - 1;
    } else {
      const q = String(idOrIndex || '').trim().toUpperCase();
      idx = st.rssFeeds.findIndex((f) => f.id.toUpperCase() === q);
    }
    if (idx === -1) return null;
    const [removed] = st.rssFeeds.splice(idx, 1);
    this.saveOppState(st);
    return removed;
  }

  async fetchRssDigest(limitPerFeed = 3) {
    const feeds = this.listRssFeeds();
    const out = [];
    for (const feed of feeds) {
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 12_000);
        const res = await this.fetchImpl(feed.url, {
          headers: { 'User-Agent': 'SuperBot-WA/4.0 (Opportunity Radar)' },
          signal: controller.signal
        }).finally(() => clearTimeout(timer));
        if (!res.ok) continue;
        const xml = await res.text();
        const items = parseRssOrAtom(xml, limitPerFeed);
        if (items.length > 0) {
          out.push({ feedLabel: feed.label, items });
        }
      } catch {
        // Lewati feed yang sedang bermasalah
      }
    }
    return out;
  }

  /**
   * Jalankan Radar Peluang (Jalur 1: indeks publik site:instagram.com + web resmi gratis, Jalur 2: RSS feeds).
   */
  async scanRadar({ query = '', brain }) {
    if (!brain?.isConfigured?.()) {
      throw new Error('GEMINI_API_KEY belum aktif untuk Radar Peluang.');
    }

    const topics = String(query || '').trim()
      ? [String(query).trim()]
      : this.getRadarTopics();
    const topicText = topics.join(', ');
    const primaryTopic = topics[0] || 'lomba mahasiswa Indonesia';
    const year = new Date().getFullYear();

    // Jalankan pencarian portal web resmi + indeks publik Instagram + RSS user secara paralel (tanpa kena 429 grounding!)
    const webQuery = `${primaryTopic} pendaftaran ${year}`;
    const igQuery = `site:instagram.com ${primaryTopic} pendaftaran`;

    const [webResult, igResult, rssDigests] = await Promise.all([
      brain.searchWeb(webQuery, {
        extraInstruction: `Dari hasil pencarian portal resmi & berita berikut, pilih maksimal 5 info peluang TERBAIK (lomba/hackathon/beasiswa/magang) terkait "${topicText}". Format rapi per poin: *Nama Acara*, ringkasan singkat, dan 🔗 Link sumber.`
      }),
      brain.searchWeb(igQuery, {
        extraInstruction: `Dari hasil indeks publik Instagram berikut, rangkum maksimal 3 postingan info lomba/beasiswa/magang yang relevan dengan "${topicText}" beserta 🔗 link Instagram-nya. Jika tidak relevan, jawab singkat "Belum ada indeks IG baru".`
      }),
      this.fetchRssDigest(3)
    ]);

    const lines = [
      `🚀 *RADAR PELUANG TERBARU*`,
      `_Minat aktif: ${topicText}_`,
      '',
      '🌐 *Portal Web & Berita Resmi:*',
      webResult
    ];

    if (igResult && !/tidak ditemukan|belum ditemukan|belum ada indeks ig baru/i.test(igResult)) {
      lines.push('', '📸 *Indeks Publik Instagram (Jalur 1 Aman):*', igResult);
    }

    if (rssDigests.length > 0) {
      lines.push('', '📰 *Update Portal RSS Terpantau:*');
      for (const d of rssDigests) {
        lines.push(`• *${d.feedLabel}*`);
        for (const it of d.items) {
          lines.push(`  - ${it.title}${it.link ? ` (${it.link})` : ''}`);
        }
      }
    }

    lines.push(
      '',
      '⚙️ Ubah minat: `/radar topik hackathon AI, magang IT, beasiswa S1`',
      '💡 *Jalur 3:* Ketemu poster di IG? Screenshot kirim ke sini → balas `3` untuk masuk Master Tracker + Calendar!'
    );

    const st = this.readOppState();
    st.lastRadarScanDate = new Date().toISOString().slice(0, 10);
    this.saveOppState(st);

    return lines.join('\n');
  }

  checkOpportunityDeadlineAlerts(now = new Date()) {
    const st = this.readOppState();
    const tz = this.config.timezone || 'Asia/Jakarta';
    const alerts = [];

    for (const o of st.opportunities) {
      if (!o.deadline || o.status === 'Selesai' || o.status === 'Sudah Daftar') continue;
      const daysLeft = daysUntilYmd(o.deadline, now, tz);
      if (daysLeft === null || daysLeft < 0) continue;

      let tier = null;
      if (daysLeft === 0) tier = 'H-0';
      else if (daysLeft === 1) tier = 'H-1';
      else if (daysLeft <= 3) tier = 'H-3';

      if (!tier) continue;
      const key = `${o.id}:${tier}`;
      if (st.remindedKeys[key]) continue;
      st.remindedKeys[key] = now.toISOString();
      alerts.push({ ...o, daysLeft, tier });
    }

    if (alerts.length === 0) return null;
    this.saveOppState(st);

    const lines = ['🚀 *PENGINGAT DEADLINE PELUANG / LOMBA*', ''];
    alerts.forEach((a, i) => {
      const badge = a.daysLeft === 0 ? '🚨 *HARI INI TUTUP!*' : `⏰ *${a.tier} (${a.daysLeft} hari lagi)*`;
      lines.push(`${i + 1}. ${badge} [${a.category.toUpperCase()}] *${a.title}*`);
      lines.push(`   📅 Deadline: ${a.deadline}${a.link ? ` · ${a.link}` : ''}`);
    });
    return lines.join('\n');
  }

  // ===================== EXPIRY TRACKER =====================

  addExpiry({ name, expiryDate, category = 'lainnya', notes = '' }) {
    const cleanName = String(name || '').trim();
    if (!cleanName) throw new Error('Nama item expiry tidak boleh kosong.');
    const ymd = normalizeDateYmd(expiryDate);
    if (!ymd) {
      throw new Error(`Format tanggal tidak valid: "${expiryDate}". Gunakan YYYY-MM-DD (mis. 2027-01-15) atau DD/MM/YYYY.`);
    }

    const st = this.readExpiryState();
    const item = {
      id: `EXP-${Date.now().toString(36).toUpperCase()}`,
      name: cleanName,
      category: String(category || 'lainnya').trim().toLowerCase(),
      expiryDate: ymd,
      notes: String(notes || '').trim(),
      createdAt: new Date().toISOString()
    };
    st.items.unshift(item);
    if (st.items.length > 200) st.items.length = 200;
    this.saveExpiryState(st);
    return item;
  }

  listExpiries({ withinDays = null, now = new Date() } = {}) {
    const st = this.readExpiryState();
    const tz = this.config.timezone || 'Asia/Jakarta';
    let list = st.items.map((it) => ({
      ...it,
      daysLeft: daysUntilYmd(it.expiryDate, now, tz)
    }));

    if (withinDays !== null) {
      list = list.filter((it) => it.daysLeft !== null && it.daysLeft <= withinDays);
    }

    list.sort((a, b) => (a.daysLeft ?? 9999) - (b.daysLeft ?? 9999));
    return list;
  }

  removeExpiry(idOrIndex) {
    const st = this.readExpiryState();
    let idx = -1;
    if (typeof idOrIndex === 'number' || /^\d+$/.test(String(idOrIndex))) {
      const n = Number(idOrIndex);
      if (n >= 1 && n <= st.items.length) idx = n - 1;
    } else {
      const q = String(idOrIndex || '').trim().toUpperCase();
      idx = st.items.findIndex((it) => it.id.toUpperCase() === q || it.name.toUpperCase().includes(q));
    }
    if (idx === -1) return null;
    const [removed] = st.items.splice(idx, 1);
    this.saveExpiryState(st);
    return removed;
  }

  checkExpiryAlerts(now = new Date()) {
    const st = this.readExpiryState();
    const tz = this.config.timezone || 'Asia/Jakarta';
    const alerts = [];

    for (const it of st.items) {
      const daysLeft = daysUntilYmd(it.expiryDate, now, tz);
      if (daysLeft === null || daysLeft < 0) continue;

      let tier = null;
      if (daysLeft === 0) tier = 'H-0';
      else if (daysLeft === 1) tier = 'H-1';
      else if (daysLeft === 3) tier = 'H-3';
      else if (daysLeft === 7) tier = 'H-7';

      if (!tier) continue;
      const key = `${it.id}:${tier}`;
      if (st.remindedKeys[key]) continue;
      st.remindedKeys[key] = now.toISOString();
      alerts.push({ ...it, daysLeft, tier });
    }

    if (alerts.length === 0) return null;
    this.saveExpiryState(st);

    const lines = ['⏳ *EXPIRY TRACKER — PENGINGAT MASA BERLAKU*', ''];
    alerts.forEach((a, i) => {
      const badge = a.daysLeft === 0 ? '🚨 *JATUH TEMPO HARI INI!*' : `⚠️ *${a.tier} (${a.daysLeft} hari lagi)*`;
      lines.push(`${i + 1}. ${badge} [${a.category}] *${a.name}* — ${a.expiryDate}`);
      if (a.notes) lines.push(`   _${a.notes}_`);
    });
    return lines.join('\n');
  }
}
