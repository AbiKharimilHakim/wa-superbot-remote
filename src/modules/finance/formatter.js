/**
 * Formatter tampilan Rupiah dan pesan balasan WhatsApp
 * sesuai gaya balasan yang diminta user:
 * - "dana masuk bosku"
 * - "dana keluar bosku"
 * - "dana nya segini bosku"
 */

export function formatRupiah(amount) {
  const num = Number(amount) || 0;
  const sign = num < 0 ? '-' : '';
  const abs = Math.abs(Math.round(num));
  return `${sign}Rp ${abs.toLocaleString('id-ID')}`;
}

export function formatRecordedReply(recorded, summary) {
  const lines = [];

  if (recorded.length === 1) {
    const item = recorded[0];
    if (item.tipe === 'Masuk') {
      lines.push('dana masuk bosku 🟢');
      lines.push('');
      lines.push(`• Nominal    : +${formatRupiah(item.nominal)}`);
    } else {
      lines.push('dana keluar bosku 🔴');
      lines.push('');
      lines.push(`• Nominal    : -${formatRupiah(item.nominal)}`);
    }
    lines.push(`📝 Keterangan : ${item.keterangan}`);
    lines.push(`📅 Tanggal    : ${item.tanggal} ${item.waktu}`);
  } else {
    const allMasuk = recorded.every((i) => i.tipe === 'Masuk');
    const allKeluar = recorded.every((i) => i.tipe === 'Keluar');
    if (allMasuk) {
      lines.push(`dana masuk bosku 🟢 (${recorded.length} transaksi tercatat)`);
    } else if (allKeluar) {
      lines.push(`dana keluar bosku 🔴 (${recorded.length} transaksi tercatat)`);
    } else {
      lines.push(`dana masuk & keluar bosku (${recorded.length} transaksi tercatat)`);
    }
    lines.push('');
    recorded.forEach((item, idx) => {
      const icon = item.tipe === 'Masuk' ? '🟢 +' : '🔴 -';
      lines.push(`${idx + 1}. ${icon}${formatRupiah(item.nominal)} — ${item.keterangan}`);
    });
  }

  if (summary) {
    lines.push('');
    lines.push(`dana nya segini bosku: *${formatRupiah(summary.saldo)}*`);
    lines.push(`📅 Bulan ini: +${formatRupiah(summary.masukBulanIni)} | -${formatRupiah(summary.keluarBulanIni)}`);
  }

  return lines.join('\n');
}

export function formatSummaryReply(summary, recent = []) {
  const lines = [
    `dana nya segini bosku: *${formatRupiah(summary.saldo)}* 💰`,
    '',
    `🟢 Total Masuk  : ${formatRupiah(summary.totalMasuk)} (${summary.jumlahMasuk}x)`,
    `🔴 Total Keluar : ${formatRupiah(summary.totalKeluar)} (${summary.jumlahKeluar}x)`,
    '',
    '📅 *Bulan Ini*',
    `• Masuk   : ${formatRupiah(summary.masukBulanIni)}`,
    `• Keluar  : ${formatRupiah(summary.keluarBulanIni)}`,
    `• Selisih : ${formatRupiah(summary.selisihBulanIni)}`
  ];

  if (recent.length > 0) {
    lines.push('', '🕒 *Transaksi Terakhir*');
    recent.forEach((item, idx) => {
      const icon = item.tipe === 'Masuk' ? '🟢 +' : '🔴 -';
      lines.push(`${idx + 1}. [${item.tanggal}] ${icon}${formatRupiah(item.nominal)} — ${item.keterangan}`);
    });
  }

  return lines.join('\n');
}

export function formatUndoReply(deletedOrItems, summary) {
  const items = Array.isArray(deletedOrItems)
    ? deletedOrItems
    : deletedOrItems
      ? [deletedOrItems]
      : [];

  const lines = [];
  if (items.length <= 1) {
    const deleted = items[0];
    const icon = deleted?.tipe === 'Masuk' ? '🟢' : '🔴';
    lines.push('🗑️ *Transaksi terakhir dihapus bosku!*');
    lines.push('');
    if (deleted) {
      lines.push(`${icon} ${deleted.tipe} ${formatRupiah(deleted.nominal)} — ${deleted.keterangan}`);
      lines.push(`• Tanggal: ${deleted.tanggal} ${deleted.waktu}`);
    }
  } else {
    lines.push(`🗑️ *${items.length} transaksi terakhir dihapus bosku!*`);
    lines.push('');
    items.forEach((item, idx) => {
      const icon = item.tipe === 'Masuk' ? '🟢' : '🔴';
      lines.push(`${idx + 1}. [${item.tanggal}] ${icon} ${item.tipe} ${formatRupiah(item.nominal)} — ${item.keterangan}`);
    });
  }

  if (summary) {
    lines.push('', `dana nya segini bosku: *${formatRupiah(summary.saldo)}*`);
  }

  return lines.join('\n');
}

export function formatConfirmDeleteReply(scope) {
  const label = scope === 'all' ? '*SEMUA transaksi*' : '*semua transaksi BULAN INI*';
  return [
    `⚠️ Yakin mau menghapus ${label} di Google Sheet bosku?`,
    '',
    'Balas `ya` (atau `ya hapus`) dalam 60 detik untuk lanjut, atau balas `batal` untuk membatalkan.'
  ].join('\n');
}

export function formatClearReply(res) {
  const label = res.scope === 'all'
    ? `*${res.deletedCount} transaksi (semua data)*`
    : `*${res.deletedCount} transaksi bulan ini (${res.month})*`;

  const lines = [
    `🗑️ Beres bosku! ${label} sudah dihapus dari Google Sheet.`
  ];

  if (res.summary) {
    lines.push('', `dana nya segini bosku: *${formatRupiah(res.summary.saldo)}*`);
  }

  return lines.join('\n');
}

export function formatErrorReply(tipe, reason) {
  const contoh = tipe === 'Masuk'
    ? '5000000 gaji bulanan'
    : '25000 beli kopi';

  return [
    `⚠️ Format belum lengkap bosku: ${reason}`,
    '',
    'Cukup ketik nominal & keterangannya saja, contoh:',
    `• \`${contoh}\``,
    '• `25rb beli kopi` (otomatis keluar)',
    '• `5jt gaji bulanan` (otomatis masuk)',
    '• `+100rb uang jajan` / `-50rb bensin`'
  ].join('\n');
}

export function formatHelpReply() {
  return [
    'ℹ️ *CARA CATAT KEUANGAN BOSKU*',
    '',
    'Cukup ketik *nominal + keterangan* langsung:',
    '• `11 beli kopi` / `11k kopi` / `11rb kopi` → Rp 11.000 (*dana keluar bosku*)',
    '• `50.000 makan siang` → otomatis *dana keluar bosku*',
    '• `5jt gaji bulanan` → otomatis *dana masuk bosku*',
    '• `200rb transfer dari klien` → otomatis *dana masuk bosku*',
    '',
    'Bisa juga pakai foto struk/QRIS atau Voice Note:',
    '• Kirim *foto struk / bukti QRIS* → pilih `1` Catat Keuangan atau `split bill 4 orang`',
    '• Kirim *Voice Note*: _"catat kopi 25rb dan bensin 35rb"_',
    '',
    '📌 *Perintah Lain:*',
    '• `dana` / `cek saldo` / `rekap` — cek sisa dana',
    '• `hapus terakhir` / `hapus 3 terakhir` — batal 1 atau beberapa transaksi terakhir',
    '• `hapus bulan ini` / `hapus semua` — bersihkan data bulan ini atau seluruh data',
    '• `/budget 1500000` — pasang batas pengeluaran bulanan (Budget Guard)',
    '• `menu` — kembali ke Menu Utama Super-Bot'
  ].join('\n');
}
