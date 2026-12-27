import 'dotenv/config';
import { SheetsClient } from '../src/sheetsClient.js';
import { formatRupiah } from '../src/formatter.js';

const client = new SheetsClient({
  url: process.env.APPS_SCRIPT_URL,
  token: process.env.APPS_SCRIPT_TOKEN
});

console.log('🔍 Menguji koneksi ke Google Apps Script Web App...');

try {
  const res = await client.ping();
  console.log('✅ Koneksi BERHASIL!');
  console.log(`   Spreadsheet : ${res.spreadsheetName}`);
  if (res.summary) {
    console.log(`   Total Masuk : ${formatRupiah(res.summary.totalMasuk)}`);
    console.log(`   Total Keluar: ${formatRupiah(res.summary.totalKeluar)}`);
    console.log(`   Sisa Saldo  : ${formatRupiah(res.summary.saldo)}`);
  }
} catch (err) {
  console.error('❌ Koneksi GAGAL:', err.message);
  process.exit(1);
}
