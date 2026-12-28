import test from 'node:test';
import assert from 'node:assert/strict';

import { parseMessage, parseNominal } from '../src/parser.js';
import { formatRecordedReply, formatRupiah, formatSummaryReply } from '../src/formatter.js';

test('parseNominal menangani berbagai format angka Indonesia termasuk angka singkat ribuan', () => {
  assert.equal(parseNominal('11'), 11000);
  assert.equal(parseNominal('11', 'k'), 11000);
  assert.equal(parseNominal('11', 'rb'), 11000);
  assert.equal(parseNominal('11,5'), 11500);
  assert.equal(parseNominal('11.5'), 11500);
  assert.equal(parseNominal('150'), 150000);
  assert.equal(parseNominal('500', undefined, { hasCurrencyPrefix: true }), 500);
  assert.equal(parseNominal('25000'), 25000);
  assert.equal(parseNominal('25.000'), 25000);
  assert.equal(parseNominal('1.500.000'), 1500000);
  assert.equal(parseNominal('25', 'rb'), 25000);
  assert.equal(parseNominal('25', 'k'), 25000);
  assert.equal(parseNominal('5', 'jt'), 5000000);
  assert.equal(parseNominal('1,5', 'jt'), 1500000);
  assert.equal(parseNominal('0'), null);
});

test('parseMessage mengenali 11, 11k, 11rb dan qty seperti "2 kopi 25rb"', () => {
  assert.equal(parseMessage('11 beli kopi').items[0].nominal, 11000);
  assert.equal(parseMessage('11k beli kopi').items[0].nominal, 11000);
  assert.equal(parseMessage('11rb beli kopi').items[0].nominal, 11000);
  assert.equal(parseMessage('beli kopi 11').items[0].nominal, 11000);
  assert.equal(parseMessage('11k').items[0].nominal, 11000);
  assert.equal(parseMessage('11rb').items[0].nominal, 11000);

  const qtyCase = parseMessage('2 kopi 25rb');
  assert.equal(qtyCase.items[0].nominal, 25000);
  assert.equal(qtyCase.items[0].keterangan, '2 kopi');
});

test('parseMessage langsung mengenali nominal + keterangan (keluar otomatis)', () => {
  const r1 = parseMessage('25rb beli kopi');
  assert.equal(r1.kind, 'transactions');
  assert.deepEqual(r1.items[0], {
    tipe: 'Keluar',
    nominal: 25000,
    keterangan: 'beli kopi',
    pesanAsli: '25rb beli kopi'
  });

  const r2 = parseMessage('makan siang nasi padang 35.000');
  assert.equal(r2.kind, 'transactions');
  assert.equal(r2.items[0].tipe, 'Keluar');
  assert.equal(r2.items[0].nominal, 35000);
  assert.equal(r2.items[0].keterangan, 'makan siang nasi padang');
});

test('parseMessage langsung mengenali nominal + keterangan (masuk otomatis dari kata kunci)', () => {
  const r1 = parseMessage('5jt gaji bulanan');
  assert.equal(r1.kind, 'transactions');
  assert.equal(r1.items[0].tipe, 'Masuk');
  assert.equal(r1.items[0].nominal, 5000000);
  assert.equal(r1.items[0].keterangan, 'gaji bulanan');

  const r2 = parseMessage('transfer dari klien 750rb');
  assert.equal(r2.kind, 'transactions');
  assert.equal(r2.items[0].tipe, 'Masuk');
  assert.equal(r2.items[0].nominal, 750000);

  const r3 = parseMessage('100rb hasil jualan');
  assert.equal(r3.kind, 'transactions');
  assert.equal(r3.items[0].tipe, 'Masuk');

  const r4 = parseMessage('50 sangu');
  assert.equal(r4.items[0].tipe, 'Masuk');
  assert.equal(r4.items[0].nominal, 50000);

  const r5 = parseMessage('ngojek 75');
  assert.equal(r5.items[0].tipe, 'Masuk');
  assert.equal(r5.items[0].nominal, 75000);
});

test('parseMessage menghormati konteks bayar gaji sebagai Keluar & tanda +/- eksplisit', () => {
  const r1 = parseMessage('2jt bayar gaji karyawan');
  assert.equal(r1.kind, 'transactions');
  assert.equal(r1.items[0].tipe, 'Keluar');

  const r2 = parseMessage('+150rb titipan teman');
  assert.equal(r2.kind, 'transactions');
  assert.equal(r2.items[0].tipe, 'Masuk');
  assert.equal(r2.items[0].nominal, 150000);

  const r3 = parseMessage('-50k beli bensin');
  assert.equal(r3.kind, 'transactions');
  assert.equal(r3.items[0].tipe, 'Keluar');
  assert.equal(r3.items[0].nominal, 50000);
});

test('parseMessage tetap mendukung prefix eksplisit lama dan baru', () => {
  const r1 = parseMessage('dana makin nipis boskuu 25000 beli kopi');
  assert.equal(r1.kind, 'transactions');
  assert.equal(r1.items[0].tipe, 'Keluar');

  const r2 = parseMessage('dana masuk bosku 5000000 gaji');
  assert.equal(r2.kind, 'transactions');
  assert.equal(r2.items[0].tipe, 'Masuk');

  const r3 = parseMessage('masuk 100rb modal');
  assert.equal(r3.kind, 'transactions');
  assert.equal(r3.items[0].tipe, 'Masuk');
});

test('parseMessage mendukung banyak baris sekaligus dan 1 transaksi terpisah baris', () => {
  const multi = parseMessage('25rb kopi\n35rb makan siang\n500rb proyek web');
  assert.equal(multi.kind, 'transactions');
  assert.equal(multi.items.length, 3);
  assert.equal(multi.items[0].tipe, 'Keluar');
  assert.equal(multi.items[1].tipe, 'Keluar');
  assert.equal(multi.items[2].tipe, 'Masuk');

  const split = parseMessage('75000\nbeli kuota internet');
  assert.equal(split.kind, 'transactions');
  assert.equal(split.items.length, 1);
  assert.equal(split.items[0].nominal, 75000);
});

test('parseMessage mengabaikan chat biasa dan balasan bot sendiri', () => {
  assert.equal(parseMessage('halo bosku').kind, 'ignore');
  assert.equal(parseMessage('ok siap makasih').kind, 'ignore');
  assert.equal(parseMessage('1').kind, 'ignore');
  assert.equal(parseMessage('dana').kind, 'summary');
  assert.equal(parseMessage('Dana?').kind, 'summary');
  assert.equal(parseMessage('sisa dana').kind, 'summary');
  assert.deepEqual(parseMessage('hapus terakhir'), { kind: 'undo', count: 1 });
  assert.deepEqual(parseMessage('hapus 3 terakhir'), { kind: 'undo', count: 3 });
  assert.deepEqual(parseMessage('batal 5 terakhir'), { kind: 'undo', count: 5 });
  assert.deepEqual(parseMessage('undo 2'), { kind: 'undo', count: 2 });
  assert.equal(parseMessage('hapus semua').kind, 'clear_all');
  assert.equal(parseMessage('hapus bulan ini').kind, 'clear_month');
  assert.equal(parseMessage('ya hapus').kind, 'confirm_delete');
  assert.equal(
    parseMessage('dana masuk bosku 🟢\n\n• Nominal : +Rp 100.000\n📝 Keterangan : tes\n\ndana nya segini bosku: *Rp 100.000*').kind,
    'ignore'
  );
});

test('formatter membalas dengan "dana masuk bosku", "dana keluar bosku", dan "dana nya segini bosku"', () => {
  const summary = {
    totalMasuk: 500000,
    totalKeluar: 25000,
    saldo: 475000,
    masukBulanIni: 500000,
    keluarBulanIni: 25000,
    selisihBulanIni: 475000,
    jumlahMasuk: 1,
    jumlahKeluar: 1
  };

  const replyMasuk = formatRecordedReply(
    [{ tipe: 'Masuk', nominal: 500000, keterangan: 'gaji', tanggal: '2026-12-20', waktu: '21:15:00' }],
    summary
  );
  assert.ok(replyMasuk.startsWith('dana masuk bosku'));
  assert.ok(replyMasuk.includes('dana nya segini bosku: *Rp 475.000*'));

  const replyKeluar = formatRecordedReply(
    [{ tipe: 'Keluar', nominal: 25000, keterangan: 'beli kopi', tanggal: '2026-12-20', waktu: '21:16:00' }],
    summary
  );
  assert.ok(replyKeluar.startsWith('dana keluar bosku'));
  assert.ok(replyKeluar.includes('dana nya segini bosku: *Rp 475.000*'));

  const replySummary = formatSummaryReply(summary, []);
  assert.ok(replySummary.startsWith('dana nya segini bosku: *Rp 475.000*'));
  assert.equal(formatRupiah(-15000), '-Rp 15.000');
});

test('anti-bentrok: parser keuangan tidak salah tangkap perintah multitasking non-keuangan', () => {
  const nonFinanceSamples = [
    'cek tugas ilmu 2',
    'bangunin aku jam 5',
    'pasang alarm jam 05:30',
    'pasang timer 25 menit',
    'cari 5 lomba hackathon',
    'ringkas materi pertemuan 7',
    'balas email nomor 2',
    'kirim nomor 1 ke grup',
    'split bill 4 orang',
    'iphone ios 27',
    'https://instagram.com/p/12345',
    '/budget 1500000',
    'menu',
    'bantuan',
    '20',
    'volume nya 20',
    'volume yt jadikan 100',
    'suara 50%',
    'kecilkan suara 15',
    'youtube episode 12',
    'eh nama file nya ganti semua 25000000001_Kelompok 02',
    'file buat ilmu 2',
    'kirim dulu itu ke ilmu 2',
    'laporan_kelompok 05',
    'tugas bab 03'
  ];

  for (const sample of nonFinanceSamples) {
    assert.equal(
      parseMessage(sample).kind,
      'ignore',
      `Seharusnya tidak dianggap transaksi keuangan: "${sample}"`
    );
  }

  // menu keuangan tetap mengembalikan help keuangan
  assert.equal(parseMessage('menu keuangan').kind, 'help');
});
