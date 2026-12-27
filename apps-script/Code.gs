const SECRET_TOKEN = 'bosku-keuangan-2026-x7k9m2p4';
const SHEET_TRANSAKSI = 'Transaksi';
const TIMEZONE = 'Asia/Jakarta';

function doGet() {
  return jsonResponse({
    ok: true,
    status: 'ready',
    version: 2,
    message: 'Webhook Pencatatan Keuangan WhatsApp aktif!'
  });
}

function doPost(e) {
  try {
    if (!e || !e.postData || !e.postData.contents) {
      return jsonResponse({ ok: false, error: 'Payload kosong' });
    }

    const payload = JSON.parse(e.postData.contents);
    if (payload.token !== SECRET_TOKEN) {
      return jsonResponse({ ok: false, error: 'Token tidak valid' });
    }

    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const sheet = ss.getSheetByName(SHEET_TRANSAKSI);
    if (!sheet) {
      return jsonResponse({ ok: false, error: 'Sheet "' + SHEET_TRANSAKSI + '" tidak ditemukan' });
    }

    const action = payload.action || 'add';

    if (action === 'ping') {
      return jsonResponse({
        ok: true,
        version: 2,
        message: 'Koneksi ke Google Sheet berhasil!',
        spreadsheetName: ss.getName(),
        summary: computeSummary(sheet)
      });
    }

    if (action === 'summary') {
      return jsonResponse({
        ok: true,
        summary: computeSummary(sheet),
        recent: getRecentTransactions(sheet, 5)
      });
    }

    if (action === 'undo') {
      const count = Math.max(1, Math.min(20, Number(payload.count) || 1));
      return jsonResponse(undoLastTransactions(sheet, count));
    }

    if (action === 'clear_all') {
      return jsonResponse(clearAllTransactions(sheet));
    }

    if (action === 'clear_month') {
      return jsonResponse(clearCurrentMonthTransactions(sheet));
    }

    if (action === 'add') {
      const items = Array.isArray(payload.items) && payload.items.length > 0
        ? payload.items
        : [payload];

      const recorded = [];
      const now = new Date();

      for (let i = 0; i < items.length; i++) {
        const item = items[i];
        const tipe = item.tipe === 'Masuk' ? 'Masuk' : 'Keluar';
        const nominal = Number(item.nominal);
        const keterangan = String(item.keterangan || '-').trim();
        const pesanAsli = String(item.pesanAsli || '').trim();

        if (!isFinite(nominal) || nominal <= 0) {
          continue;
        }

        const tanggalStr = Utilities.formatDate(now, TIMEZONE, 'yyyy-MM-dd');
        const waktuStr = Utilities.formatDate(now, TIMEZONE, 'HH:mm:ss');
        const idSuffix = items.length > 1 ? '-' + (i + 1) : '';
        const trxId = 'TRX-' + Utilities.formatDate(now, TIMEZONE, 'yyyyMMdd-HHmmss') + idSuffix;

        const dateOnly = new Date(
          Number(Utilities.formatDate(now, TIMEZONE, 'yyyy')),
          Number(Utilities.formatDate(now, TIMEZONE, 'MM')) - 1,
          Number(Utilities.formatDate(now, TIMEZONE, 'dd'))
        );

        sheet.appendRow([trxId, dateOnly, waktuStr, tipe, nominal, keterangan, pesanAsli]);
        const newRow = sheet.getLastRow();
        sheet.getRange(newRow, 2).setNumberFormat('yyyy-mm-dd');
        sheet.getRange(newRow, 5).setNumberFormat('"Rp "#,##0');

        recorded.push({
          id: trxId,
          tanggal: tanggalStr,
          waktu: waktuStr,
          tipe: tipe,
          nominal: nominal,
          keterangan: keterangan
        });
      }

      if (recorded.length === 0) {
        return jsonResponse({ ok: false, error: 'Tidak ada transaksi valid untuk disimpan' });
      }

      SpreadsheetApp.flush();

      return jsonResponse({
        ok: true,
        recorded: recorded,
        summary: computeSummary(sheet)
      });
    }

    return jsonResponse({ ok: false, error: 'Action tidak dikenal: ' + action });
  } catch (err) {
    return jsonResponse({
      ok: false,
      error: err && err.message ? err.message : String(err)
    });
  }
}

function undoLastTransactions(sheet, count) {
  const lastRow = sheet.getLastRow();
  if (lastRow <= 1) {
    return { ok: false, error: 'Belum ada transaksi untuk dihapus.' };
  }

  const available = lastRow - 1;
  const actualCount = Math.min(count, available);
  const startRow = lastRow - actualCount + 1;
  const rows = sheet.getRange(startRow, 1, actualCount, 7).getValues();
  const deletedItems = [];

  for (let i = rows.length - 1; i >= 0; i--) {
    deletedItems.push({
      id: String(rows[i][0] || ''),
      tanggal: formatCellDate(rows[i][1]),
      waktu: String(rows[i][2] || ''),
      tipe: String(rows[i][3] || ''),
      nominal: Number(rows[i][4]) || 0,
      keterangan: String(rows[i][5] || '')
    });
  }

  sheet.getRange(startRow, 1, actualCount, 7).clearContent();
  SpreadsheetApp.flush();

  return {
    ok: true,
    deleted: deletedItems[0],
    deletedItems: deletedItems,
    summary: computeSummary(sheet)
  };
}

function clearAllTransactions(sheet) {
  const lastRow = sheet.getLastRow();
  if (lastRow <= 1) {
    return { ok: false, error: 'Belum ada transaksi untuk dihapus.' };
  }

  const deletedCount = lastRow - 1;
  sheet.getRange(2, 1, deletedCount, 7).clearContent();
  SpreadsheetApp.flush();

  return {
    ok: true,
    scope: 'all',
    deletedCount: deletedCount,
    summary: computeSummary(sheet)
  };
}

function clearCurrentMonthTransactions(sheet) {
  const lastRow = sheet.getLastRow();
  if (lastRow <= 1) {
    return { ok: false, error: 'Belum ada transaksi untuk dihapus.' };
  }

  const now = new Date();
  const currentYM = Utilities.formatDate(now, TIMEZONE, 'yyyy-MM');
  const monthLabel = Utilities.formatDate(now, TIMEZONE, 'yyyy-MM');
  const totalRows = lastRow - 1;
  const data = sheet.getRange(2, 1, totalRows, 7).getValues();

  const kept = [];
  let deletedCount = 0;

  for (let i = 0; i < data.length; i++) {
    const tanggal = formatCellDate(data[i][1]);
    if (tanggal.indexOf(currentYM) === 0) {
      deletedCount++;
    } else if (data[i][0] || data[i][4]) {
      kept.push(data[i]);
    }
  }

  if (deletedCount === 0) {
    return { ok: false, error: 'Tidak ada transaksi di bulan ini (' + monthLabel + ') untuk dihapus.' };
  }

  sheet.getRange(2, 1, totalRows, 7).clearContent();

  if (kept.length > 0) {
    sheet.getRange(2, 1, kept.length, 7).setValues(kept);
    sheet.getRange(2, 2, kept.length, 1).setNumberFormat('yyyy-mm-dd');
    sheet.getRange(2, 5, kept.length, 1).setNumberFormat('"Rp "#,##0');
  }

  SpreadsheetApp.flush();

  return {
    ok: true,
    scope: 'month',
    month: monthLabel,
    deletedCount: deletedCount,
    summary: computeSummary(sheet)
  };
}

function computeSummary(sheet) {
  const lastRow = sheet.getLastRow();
  let totalMasuk = 0;
  let totalKeluar = 0;
  let masukBulanIni = 0;
  let keluarBulanIni = 0;
  let jumlahMasuk = 0;
  let jumlahKeluar = 0;

  if (lastRow > 1) {
    const now = new Date();
    const currentYM = Utilities.formatDate(now, TIMEZONE, 'yyyy-MM');
    const data = sheet.getRange(2, 1, lastRow - 1, 6).getValues();

    for (let i = 0; i < data.length; i++) {
      const tanggal = formatCellDate(data[i][1]);
      const tipe = String(data[i][3] || '').trim();
      const nominal = Number(data[i][4]) || 0;
      const isThisMonth = tanggal.indexOf(currentYM) === 0;

      if (tipe === 'Masuk') {
        totalMasuk += nominal;
        jumlahMasuk++;
        if (isThisMonth) masukBulanIni += nominal;
      } else if (tipe === 'Keluar') {
        totalKeluar += nominal;
        jumlahKeluar++;
        if (isThisMonth) keluarBulanIni += nominal;
      }
    }
  }

  return {
    totalMasuk: totalMasuk,
    totalKeluar: totalKeluar,
    saldo: totalMasuk - totalKeluar,
    masukBulanIni: masukBulanIni,
    keluarBulanIni: keluarBulanIni,
    selisihBulanIni: masukBulanIni - keluarBulanIni,
    jumlahMasuk: jumlahMasuk,
    jumlahKeluar: jumlahKeluar
  };
}

function getRecentTransactions(sheet, limit) {
  const lastRow = sheet.getLastRow();
  if (lastRow <= 1) return [];

  const count = Math.min(limit, lastRow - 1);
  const startRow = lastRow - count + 1;
  const rows = sheet.getRange(startRow, 1, count, 6).getValues();
  const result = [];

  for (let i = rows.length - 1; i >= 0; i--) {
    result.push({
      id: String(rows[i][0] || ''),
      tanggal: formatCellDate(rows[i][1]),
      waktu: String(rows[i][2] || ''),
      tipe: String(rows[i][3] || ''),
      nominal: Number(rows[i][4]) || 0,
      keterangan: String(rows[i][5] || '')
    });
  }

  return result;
}

function formatCellDate(val) {
  if (val instanceof Date) {
    return Utilities.formatDate(val, TIMEZONE, 'yyyy-MM-dd');
  }
  return String(val || '').slice(0, 10);
}

function jsonResponse(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}
