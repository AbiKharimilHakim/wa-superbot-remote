/**
 * Parser pesan WhatsApp pencatatan keuangan (Fast-Path 0 Token AI)
 * dengan proteksi anti-bentrok untuk Super-Bot multitasking.
 */

const KELUAR_PREFIX_RE = /^(?:dana\s+makin\s+nipis\s+bosku+|dana\s+keluar\s+bosku+|keluar|pengeluaran|out|k)\b[\s:,\-–—]*/i;
const MASUK_PREFIX_RE = /^(?:dana\s+masuk\s+bosku+|masuk|pemasukan|income|in|m)\b[\s:,\-–—]*/i;

const SUMMARY_CMD_RE = /^(dana(\s+sekarang|\s+berapa)?\??|sisa\s+dana\??|cek\s+dana\??|cek\s+saldo\??|saldo\??|rekap(\s+keuangan)?)$/i;
const UNDO_CMD_RE = /^(?:(?:hapus|batal)(?:\s+(\d+))?\s+terakhir(?:\s+(\d+))?|undo(?:\s+(\d+))?)$/i;
const CLEAR_ALL_CMD_RE = /^(?:(?:hapus|bersihkan|reset)\s+semua(?:nya)?(?:\s+(?:transaksi|data|catatan))?|reset\s+keuangan)$/i;
const CLEAR_MONTH_CMD_RE = /^(?:(?:hapus|bersihkan|reset)\s+(?:(?:transaksi|data|catatan)\s+)?bulan\s+ini)$/i;
const CONFIRM_DELETE_CMD_RE = /^(?:ya\s+hapus|iya\s+hapus|gas\s+hapus|konfirmasi\s+hapus)$/i;
const HELP_CMD_RE = /^(format\s+keuangan|menu\s+keuangan|bantuan\s+keuangan)$/i;

// Pola nominal di awal kalimat: "+Rp 50.000", "-25rb", "1,5jt", "11", "11k", "11rb"
const LEADING_AMOUNT_RE = /^([+-])?\s*(rp\.?|idr)?\s*(\d+(?:[.,]\d+)*)\s*(rb|ribu|k|jt|juta)?(?=\s|$|[,.\-–—;])/i;
// Pola nominal di akhir kalimat: "beli kopi 11", "beli kopi 11rb", "gaji bulanan 5jt"
const TRAILING_AMOUNT_RE = /(?:^|\s)([+-])?\s*(rp\.?|idr)?\s*(\d+(?:[.,]\d+)*)\s*(rb|ribu|k|jt|juta)?\s*$/i;

// Kata kunci otomatis untuk mendeteksi DANA MASUK dari keterangan
const INCOME_KEYWORDS_RE = /\b(gaji|gajian|bonus|thr|komisi|fee|proyek|project|freelance|omzet|omset|jualan|penjualan|laku|terjual|orderan|bayaran|dibayar|terima|diterima|dapat|dapet|hadiah|angpao|cashback|refund|kembalian|saldo\s+awal|modal|setor|setoran|transfer\s+masuk|tf\s+masuk|tf\s+dari|transfer\s+dari|pembayaran\s+dari|pelunasan\s+dari|dari\s+klien|dari\s+client|dari\s+bos|dari\s+ortu|dari\s+mama|dari\s+papa|dari\s+ayah|dari\s+ibu|uang\s+saku|uang\s+jajan|sangu|ngojek|narik|beasiswa|dividen|bunga\s+bank|profit|untung|cuan|pemasukan|income|masuk|pencairan|cair|honor|insentif|tunjangan|tip|tips)\b/i;

// Konteks kata kerja pengeluaran yang mengalahkan kata kunci masuk (mis. "bayar gaji", "kasih uang jajan")
const EXPENSE_OVERRIDE_RE = /\b(beli|bayar|kasih|kirim|transfer\s+ke|tf\s+ke|sedekah|infak|zakat|donasi|cicilan|tagihan|ongkir|biaya|sewa|kos|kontrakan)\b/i;

// Guard anti-bentrok untuk kalimat non-keuangan saat tidak ada satuan uang eksplisit (Rp/rb/k/jt/+/-)
const URL_RE = /(?:https?:\/\/|www\.)/i;
const CLOCK_TIME_RE = /\b(?:jam|pukul|alarm|bangunin|bangunkan|timer)\s+\d{1,2}(?:[:.]\d{2})?\b/i;
const NON_FINANCE_LEADING_VERB_RE = /^(?:cek|cari|carikan|bangunin|bangunkan|pasang|atur|set|ubah|ganti|nyalain|nyalakan|matikan|matikin|kecilkan|kecilin|besarkan|besarin|naikkan|naikin|turunkan|turunin|jadikan|jadiin|buka|tutup|kirim|balas|ringkas|rangkum|jelasin|jelaskan|buat|buatin|buatkan|bikin|bikinin|edit|potong|kompres|gabung|gabungkan|transkrip|simpan|ingat|ingetin|ingatkan|jadwalkan|jadwal|download|unduh|upload|unggah|pantau|lacak|split\s+bill|forward|tolong|coba|apa|apakah|siapa|kapan|dimana|di\s+mana|bagaimana|gimana|kenapa|berapa|status|stop|pause|resume)\b/i;
const NON_FINANCE_CONTEXT_ANYWHERE_RE = /\b(?:volume|vol|suara|sound|audio|speaker|youtube|yt|spotify|tiktok|instagram|ig|reels|lagu|musik|video|chrome|laptop|iphone|brightness|kecerahan|jadikan|jadiin|kecilkan|kecilin|besarkan|besarin|naikkan|naikin|turunkan|turunin|scroll|scrool|unmute|fullscreen|persen|nama\s+file|ganti\s+nama|rename|submission|ilmu\s*2|upload|unggah|kumpul\s+tugas|kelompok|pdf|docx|pptx|sql|zip)\b|%/i;
const NON_MONEY_BEFORE_TRAILING_NUM_RE = /(?:^|[\s_\-/])(?:ilmu|jam|pukul|alarm|nomor|no|bab|pertemuan|modul|slide|halaman|hal|tahap|fase|gelombang|level|ios|android|versi|menu|opsi|pilihan|kelompok|kel|kelas|semester|smt|ruang|lantai|gedung|tanggal|tgl|bulan|tahun|menit|detik|hari|minggu|orang|kali|nomor\s+hp|volume|vol|suara|file|nya)\s*$/i;
const NON_MONEY_AFTER_LEADING_NUM_RE = /^(?:jam|menit|detik|hari|minggu|bulan|tahun|orang|slide|halaman|file|pdf|foto|video|klip|lomba|hackathon|beasiswa|magang|email|pesan|grup|kali|persen|%|mb|gb|kb|px|fps)\b/i;

/**
 * Mengubah string angka + satuan Indonesia menjadi bilangan bulat Rupiah.
 * Angka singkat tanpa satuan (< 1000) tanpa awalan "Rp" otomatis dianggap ribuan:
 * contoh: "11", "11k", "11rb" -> 11000; "11,5" -> 11500.
 */
export function parseNominal(rawNumber, unit, { hasCurrencyPrefix = false } = {}) {
  if (!rawNumber) return null;

  const cleanUnit = (unit || '').toLowerCase();
  let multiplier = 1;
  if (cleanUnit === 'rb' || cleanUnit === 'ribu' || cleanUnit === 'k') {
    multiplier = 1_000;
  } else if (cleanUnit === 'jt' || cleanUnit === 'juta') {
    multiplier = 1_000_000;
  }

  let normalized = rawNumber.trim();

  if (multiplier > 1) {
    if (/^\d{1,3}(?:\.\d{3})+$/.test(normalized)) {
      normalized = normalized.replace(/\./g, '');
    } else if (/^\d{1,3}(?:,\d{3})+$/.test(normalized)) {
      normalized = normalized.replace(/,/g, '');
    } else {
      normalized = normalized.replace(/,/g, '.');
    }
  } else {
    if (/^\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?$/.test(normalized)) {
      normalized = normalized.replace(/\./g, '').replace(',', '.');
    } else if (/^\d{1,3}(?:,\d{3})+(?:\.\d{1,2})?$/.test(normalized)) {
      normalized = normalized.replace(/,/g, '');
    } else if (/^\d+[.,]\d{1,2}$/.test(normalized)) {
      normalized = normalized.replace(',', '.');
    } else {
      normalized = normalized.replace(/[.,]/g, '');
    }
  }

  const baseNum = Number(normalized);
  if (!Number.isFinite(baseNum) || baseNum <= 0) {
    return null;
  }

  if (multiplier === 1 && !hasCurrencyPrefix && baseNum < 1000) {
    multiplier = 1_000;
  }

  const value = Math.round(baseNum * multiplier);
  if (!Number.isFinite(value) || value <= 0) {
    return null;
  }
  return value;
}

export function inferTransactionType(keterangan, sign) {
  if (sign === '+') return 'Masuk';
  if (sign === '-') return 'Keluar';

  const text = String(keterangan || '').trim();
  if (!text || text === '-') return 'Keluar';

  if (INCOME_KEYWORDS_RE.test(text) && !EXPENSE_OVERRIDE_RE.test(text)) {
    return 'Masuk';
  }

  return 'Keluar';
}

function isLikelyNonFinanceText(cleanedBody, { hasExplicitCurrencyHint, position, keterangan, financeMode, rawNumber = '' }) {
  if (URL_RE.test(cleanedBody)) {
    return true;
  }
  if (CLOCK_TIME_RE.test(cleanedBody)) {
    return true;
  }
  // Angka diawali 0 tanpa satuan uang jelas (mis. "02", "01", "09" dari "Kelompok 02" / tanggal) BUKAN nominal Rupiah!
  if (!hasExplicitCurrencyHint && /^0\d+$/.test(String(rawNumber || '').trim())) {
    return true;
  }
  // Jika pengguna memakai satuan uang jelas (Rp/rb/k/jt/+/-) atau eksplisit berada di Mode Keuangan,
  // tetap izinkan (kecuali jika jelas-jelas perintah non-keuangan berawalan kata kerja + tidak ada satuan uang).
  if (!hasExplicitCurrencyHint) {
    if (!financeMode && NON_FINANCE_LEADING_VERB_RE.test(cleanedBody)) {
      return true;
    }
    if (!financeMode && NON_FINANCE_CONTEXT_ANYWHERE_RE.test(cleanedBody)) {
      return true;
    }
    if (position === 'trailing' && NON_MONEY_BEFORE_TRAILING_NUM_RE.test(keterangan)) {
      return true;
    }
    if (position === 'leading' && NON_MONEY_AFTER_LEADING_NUM_RE.test(keterangan)) {
      return true;
    }
    // Pertanyaan (diakhiri tanda tanya) tanpa satuan uang jelas bukan catatan transaksi
    if (!financeMode && cleanedBody.endsWith('?')) {
      return true;
    }
  } else if (!financeMode && /^(?:split\s+bill|cek\s+link|bangunin|pasang\s+alarm|kirim\s+file|cari\s+)/i.test(cleanedBody)) {
    return true;
  }

  return false;
}

function parseSingleTransactionBlock(explicitTipe, bodyText, rawText, { financeMode = false } = {}) {
  const cleanedBody = bodyText.replace(/\s+/g, ' ').trim();
  if (!cleanedBody) {
    return {
      ok: false,
      tipe: explicitTipe || 'Keluar',
      reason: 'Nominal dan keterangan belum diisi.'
    };
  }

  // Jangan pernah anggap slash command (/status, /tidur, dll.) sebagai transaksi
  if (!explicitTipe && cleanedBody.startsWith('/')) {
    return { ok: false, tipe: 'Keluar', reason: 'Perintah slash bukan transaksi.' };
  }

  const leadingMatch = cleanedBody.match(LEADING_AMOUNT_RE);
  const trailingMatch = cleanedBody.match(TRAILING_AMOUNT_RE);

  const preferTrailing = Boolean(
    leadingMatch &&
    trailingMatch &&
    trailingMatch.index > 0 &&
    !leadingMatch[1] &&
    !leadingMatch[2] &&
    !leadingMatch[4] &&
    (trailingMatch[2] || trailingMatch[4] || Number(trailingMatch[3].replace(/[.,]/g, '')) >= 1000)
  );

  // 1. Nominal di awal: "11 beli kopi", "11k kopi", "+500rb gaji", "Rp 50.000 makan"
  if (leadingMatch && !preferTrailing) {
    const sign = leadingMatch[1];
    const hasCurrencyPrefix = Boolean(leadingMatch[2]);
    const hasUnit = Boolean(leadingMatch[4]);
    const nominal = parseNominal(leadingMatch[3], leadingMatch[4], { hasCurrencyPrefix });
    const keterangan = cleanedBody
      .slice(leadingMatch[0].length)
      .replace(/^[\s:,\-–—]+/, '')
      .trim();

    const hasExplicitCurrencyHint = Boolean(sign || hasCurrencyPrefix || hasUnit);
    const blocked = !explicitTipe && isLikelyNonFinanceText(cleanedBody, {
      hasExplicitCurrencyHint,
      position: 'leading',
      keterangan,
      financeMode,
      rawNumber: leadingMatch[3]
    });

    if (!blocked && nominal && (explicitTipe || keterangan.length > 0 || hasExplicitCurrencyHint)) {
      const finalKet = keterangan || '-';
      const tipe = explicitTipe || inferTransactionType(finalKet, sign);
      return {
        ok: true,
        transaction: {
          tipe,
          nominal,
          keterangan: finalKet,
          pesanAsli: rawText.trim()
        }
      };
    }
  }

  // 2. Nominal di akhir: "beli kopi 11", "beli kopi 25rb", "2 kopi 25rb", "gaji bulanan 5jt"
  if (trailingMatch) {
    const sign = trailingMatch[1];
    const hasCurrencyPrefix = Boolean(trailingMatch[2]);
    const hasUnit = Boolean(trailingMatch[4]);
    const nominal = parseNominal(trailingMatch[3], trailingMatch[4], { hasCurrencyPrefix });
    const keterangan = cleanedBody
      .slice(0, trailingMatch.index)
      .replace(/[\s:,\-–—]+$/, '')
      .trim();

    const hasExplicitCurrencyHint = Boolean(sign || hasCurrencyPrefix || hasUnit);
    const blocked = !explicitTipe && isLikelyNonFinanceText(cleanedBody, {
      hasExplicitCurrencyHint,
      position: 'trailing',
      keterangan,
      financeMode,
      rawNumber: trailingMatch[3]
    });

    if (!blocked && nominal && (explicitTipe || keterangan.length > 0)) {
      const finalKet = keterangan || '-';
      const tipe = explicitTipe || inferTransactionType(finalKet, sign);
      return {
        ok: true,
        transaction: {
          tipe,
          nominal,
          keterangan: finalKet,
          pesanAsli: rawText.trim()
        }
      };
    }
  }

  return {
    ok: false,
    tipe: explicitTipe || 'Keluar',
    reason: 'Nominal tidak ditemukan atau tidak valid.'
  };
}

function detectExplicitPrefix(line) {
  const trimmed = line.trim();
  if (KELUAR_PREFIX_RE.test(trimmed)) {
    return {
      tipe: 'Keluar',
      rest: trimmed.replace(KELUAR_PREFIX_RE, '')
    };
  }
  if (MASUK_PREFIX_RE.test(trimmed)) {
    return {
      tipe: 'Masuk',
      rest: trimmed.replace(MASUK_PREFIX_RE, '')
    };
  }
  return null;
}

export function isBotOwnReply(text) {
  return (
    text.startsWith('📊') ||
    text.startsWith('✅') ||
    text.startsWith('🗑️') ||
    text.startsWith('⚠️') ||
    text.startsWith('ℹ️') ||
    text.startsWith('🤖') ||
    text.startsWith('🛡️') ||
    text.startsWith('🧠') ||
    text.startsWith('🌅') ||
    text.startsWith('🌙') ||
    text.startsWith('📎') ||
    text.includes('dana nya segini bosku:') ||
    text.includes('📝 Keterangan :')
  );
}

/**
 * Mem-parse pesan WhatsApp menjadi aksi keuangan Fast-Path.
 * @param {string} text
 * @param {{ financeMode?: boolean }} [options]
 */
export function parseMessage(text, { financeMode = false } = {}) {
  if (typeof text !== 'string') {
    return { kind: 'ignore' };
  }

  const trimmed = text.trim();
  if (!trimmed || isBotOwnReply(trimmed)) {
    return { kind: 'ignore' };
  }

  if (SUMMARY_CMD_RE.test(trimmed)) {
    return { kind: 'summary' };
  }
  const undoMatch = trimmed.match(UNDO_CMD_RE);
  if (undoMatch) {
    const rawCount = Number(undoMatch[1] || undoMatch[2] || undoMatch[3] || 1);
    const count = Math.max(1, Math.min(20, Number.isFinite(rawCount) && rawCount > 0 ? rawCount : 1));
    return { kind: 'undo', count };
  }
  if (CLEAR_ALL_CMD_RE.test(trimmed)) {
    return { kind: 'clear_all' };
  }
  if (CLEAR_MONTH_CMD_RE.test(trimmed)) {
    return { kind: 'clear_month' };
  }
  if (CONFIRM_DELETE_CMD_RE.test(trimmed)) {
    return { kind: 'confirm_delete' };
  }
  if (HELP_CMD_RE.test(trimmed)) {
    return { kind: 'help' };
  }

  const lines = trimmed
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const hasExplicitPrefix = lines.some((l) => Boolean(detectExplicitPrefix(l)));

  if (hasExplicitPrefix) {
    const blocks = [];
    let currentBlock = null;

    for (const line of lines) {
      const trigger = detectExplicitPrefix(line);
      if (trigger) {
        if (currentBlock) blocks.push(currentBlock);
        currentBlock = {
          tipe: trigger.tipe,
          bodyParts: trigger.rest ? [trigger.rest] : [],
          rawLines: [line]
        };
      } else if (currentBlock) {
        currentBlock.bodyParts.push(line);
        currentBlock.rawLines.push(line);
      }
    }
    if (currentBlock) blocks.push(currentBlock);

    const items = [];
    const errors = [];
    for (const block of blocks) {
      const parsed = parseSingleTransactionBlock(
        block.tipe,
        block.bodyParts.join(' '),
        block.rawLines.join(' '),
        { financeMode }
      );
      if (parsed.ok) items.push(parsed.transaction);
      else errors.push(parsed);
    }

    if (items.length === 0) {
      return {
        kind: 'error',
        tipe: errors[0].tipe,
        reason: errors[0].reason
      };
    }

    return { kind: 'transactions', items, skippedErrors: errors };
  }

  const items = [];
  for (const line of lines) {
    const parsed = parseSingleTransactionBlock(null, line, line, { financeMode });
    if (parsed.ok) {
      items.push(parsed.transaction);
    }
  }

  if (items.length === 0 && lines.length >= 2) {
    const combined = lines.join(' ');
    const parsed = parseSingleTransactionBlock(null, combined, combined, { financeMode });
    if (parsed.ok) {
      items.push(parsed.transaction);
    }
  }

  if (items.length > 0) {
    return { kind: 'transactions', items, skippedErrors: [] };
  }

  return { kind: 'ignore' };
}
