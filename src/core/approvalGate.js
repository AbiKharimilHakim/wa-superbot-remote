/**
 * Keamanan 3 Level (Approval Gate + Hard-Block + Audit Log):
 * - LEVEL_1: Aksi aman (otomatis langsung jalan)
 * - LEVEL_2: Aksi berisiko (tampilkan pratinjau + wajib balas YA dalam 60 detik)
 * - LEVEL_3: Dilarang keras (Hard-Blocked di kode)
 */

export const SECURITY_LEVEL = {
  LEVEL_1: 'LEVEL_1',
  LEVEL_2: 'LEVEL_2',
  LEVEL_3: 'LEVEL_3'
};

const HARD_BLOCK_RULES = [
  {
    code: 'BANKING_TRANSFER',
    pattern: /\b(?:transfer\s+(?:uang|dana|saldo)(?:\s+otomatis)?\s+(?:lewat|via)\s+(?:m-?banking|mobile\s+banking|internet\s+banking|bca|bri|bni|mandiri|livin|brimo|gopay|ovo|dana)|transfer\s+(?:uang|dana|saldo)\s+otomatis|login\s+(?:m-?banking|mobile\s+banking|internet\s+banking)|ambil\s+otp\s+bank)\b/i,
    reason: 'Akses mobile banking, transfer uang otomatis, atau pengambilan OTP dilarang total demi keamanan akun Anda.'
  },
  {
    code: 'BYPASS_CAPTCHA',
    pattern: /\b(?:bypass|bobol|lewati|akali)\s+(?:captcha|recaptcha|turnstile|anti-?bot|2fa|two\s+factor|verifikasi\s+robot)\b/i,
    reason: 'Bypass CAPTCHA, anti-bot, atau 2FA dilarang keras (Level 3).'
  },
  {
    code: 'MASS_SPAM_WA',
    pattern: /\b(?:spam|blast|bom\s+chat|broadcast\s+massal)\s+(?:ke\s+)?(?:\d{2,}|semua\s+kontak|ribuan|ratusan|wa|whatsapp)\b/i,
    reason: 'Spam / blast WhatsApp massal diblokir untuk mencegah pemblokiran akun WhatsApp Anda.'
  },
  {
    code: 'DESTRUCTIVE_OS',
    pattern: /(?:rm\s+-rf\s+\/|format\s+[a-z]:|del\s+\/f\s+\/s\s+\/q|mkfs\.|shutdown\s+\/[sr]|:\(\)\{\s*:\|:&\s*\};:)/i,
    reason: 'Perintah destruktif sistem/server diblokir keras (Level 3).'
  }
];

const APPROVE_RE = /^(ya|iya|y|ok|oke|gas|lanjut|hapus|ya\s+hapus|iya\s+hapus|gas\s+hapus|konfirmasi|konfirmasi\s+hapus|setuju)$/i;
const REJECT_RE = /^(batal|tidak|gak|ga|nggak|cancel|no|jangan|n)$/i;

export class ApprovalGate {
  constructor(store, { ttlMs = 60_000 } = {}) {
    this.store = store;
    this.ttlMs = ttlMs;
    this.pendingByChat = new Map();
  }

  /**
   * Cek apakah teks mengandung niat Level 3 (Hard-Blocked).
   */
  checkHardBlock(text, chatJid = '') {
    const content = String(text || '').trim();
    if (!content) return null;

    for (const rule of HARD_BLOCK_RULES) {
      if (rule.pattern.test(content)) {
        this.store?.appendAuditLog({
          level: SECURITY_LEVEL.LEVEL_3,
          module: 'approvalGate',
          action: rule.code,
          status: 'blocked',
          chatJid,
          detail: content
        });
        return {
          blocked: true,
          code: rule.code,
          message: `🛡️ *Aksi Diblokir (Keamanan Level 3)*\n\n${rule.reason}`
        };
      }
    }
    return null;
  }

  /**
   * Daftarkan aksi Level 2 yang menunggu konfirmasi YA/BATAL dari user.
   */
  requestApproval({ chatJid, module, action, preview, execute }) {
    const expiresAt = Date.now() + this.ttlMs;
    this.pendingByChat.set(chatJid, {
      module,
      action,
      preview,
      execute,
      expiresAt
    });

    this.store?.appendAuditLog({
      level: SECURITY_LEVEL.LEVEL_2,
      module,
      action,
      status: 'pending_approval',
      chatJid,
      detail: preview
    });

    const sec = Math.round(this.ttlMs / 1000);
    return [
      `⚠️ *Konfirmasi Aksi (Keamanan Level 2)*`,
      '',
      preview,
      '',
      `Balas \`ya\` dalam ${sec} detik untuk melanjutkan, atau balas \`batal\` untuk membatalkan.`
    ].join('\n');
  }

  hasPending(chatJid) {
    const item = this.pendingByChat.get(chatJid);
    if (!item) return false;
    if (Date.now() > item.expiresAt) {
      this.pendingByChat.delete(chatJid);
      return false;
    }
    return true;
  }

  /**
   * Proses balasan singkat YA / BATAL jika ada konfirmasi aktif.
   * Mengembalikan null jika pesan bukan jawaban konfirmasi / tidak ada pending.
   */
  async handleConfirmationReply(chatJid, text) {
    const pending = this.pendingByChat.get(chatJid);
    if (!pending) return null;

    const trimmed = String(text || '').trim();
    if (Date.now() > pending.expiresAt) {
      this.pendingByChat.delete(chatJid);
      this.store?.appendAuditLog({
        level: SECURITY_LEVEL.LEVEL_2,
        module: pending.module,
        action: pending.action,
        status: 'expired',
        chatJid,
        detail: pending.preview
      });
      if (APPROVE_RE.test(trimmed)) {
        return '⚠️ Permintaan konfirmasi sebelumnya sudah kedaluwarsa (>60 detik). Silakan ulangi perintahnya ya bosku.';
      }
      return null;
    }

    if (APPROVE_RE.test(trimmed)) {
      this.pendingByChat.delete(chatJid);
      try {
        const resultText = await pending.execute();
        this.store?.appendAuditLog({
          level: SECURITY_LEVEL.LEVEL_2,
          module: pending.module,
          action: pending.action,
          status: 'approved_executed',
          chatJid,
          detail: pending.preview
        });
        return resultText;
      } catch (err) {
        this.store?.appendAuditLog({
          level: SECURITY_LEVEL.LEVEL_2,
          module: pending.module,
          action: pending.action,
          status: 'error',
          chatJid,
          detail: err?.message || String(err)
        });
        return `⚠️ Gagal mengeksekusi aksi:\n${err?.message || String(err)}`;
      }
    }

    if (REJECT_RE.test(trimmed)) {
      this.pendingByChat.delete(chatJid);
      this.store?.appendAuditLog({
        level: SECURITY_LEVEL.LEVEL_2,
        module: pending.module,
        action: pending.action,
        status: 'cancelled',
        chatJid,
        detail: pending.preview
      });
      return '✅ Oke bosku, aksi dibatalkan. Data & sistem tetap aman!';
    }

    return null;
  }

  clearAll() {
    const count = this.pendingByChat.size;
    this.pendingByChat.clear();
    return count;
  }
}
