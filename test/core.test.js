import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { loadConfig } from '../src/core/config.js';
import { LocalStore } from '../src/core/store.js';
import { ApprovalGate } from '../src/core/approvalGate.js';
import { MenuManager } from '../src/core/menuManager.js';
import { WatcherEngine } from '../src/core/watcherEngine.js';
import { analyzeLinkHeuristics } from '../src/core/geminiBrain.js';
import { SuperBotRouter } from '../src/core/router.js';
import { inspectIncomingMessage } from '../src/core/mediaIntake.js';

function makeTempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'wa-superbot-test-'));
}

test('LocalStore menyimpan & mencari Second Brain serta Audit Log dengan benar', () => {
  const dir = makeTempDir();
  try {
    const store = new LocalStore(dir);
    const m1 = store.addMemory({ text: 'Parkir motor di gedung B lantai 3', category: 'parkir', tags: ['kampus'] });
    store.addMemory({ text: 'Link dataset daun mangga kaggle.com/mango', category: 'kuliah', tags: ['ai', 'dataset'] });

    const hits = store.searchMemories('parkir lantai');
    assert.equal(hits.length, 1);
    assert.equal(hits[0].id, m1.id);

    const removed = store.deleteMemory(m1.id);
    assert.equal(removed.id, m1.id);
    assert.equal(store.getAllMemories().length, 1);

    store.appendAuditLog({ level: 'LEVEL_2', module: 'finance', action: 'clear_all', status: 'cancelled' });
    assert.equal(store.getAuditLogs(5).length, 1);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('ApprovalGate memblokir Level 3 (Hard-Block) dan menangani konfirmasi YA/BATAL Level 2', async () => {
  const dir = makeTempDir();
  try {
    const store = new LocalStore(dir);
    const gate = new ApprovalGate(store, { ttlMs: 60_000 });

    const blocked1 = gate.checkHardBlock('tolong bypass captcha web kampus ini', 'u1@s.whatsapp.net');
    assert.ok(blocked1?.blocked);
    assert.equal(blocked1.code, 'BYPASS_CAPTCHA');

    const blocked2 = gate.checkHardBlock('transfer uang otomatis via m-banking bca', 'u1@s.whatsapp.net');
    assert.ok(blocked2?.blocked);
    assert.equal(blocked2.code, 'BANKING_TRANSFER');

    let executed = false;
    const prompt = gate.requestApproval({
      chatJid: 'u1@s.whatsapp.net',
      module: 'finance',
      action: 'clear_month',
      preview: 'Hapus transaksi bulan ini.',
      execute: async () => {
        executed = true;
        return 'DONE';
      }
    });
    assert.ok(prompt.includes('Konfirmasi Aksi (Keamanan Level 2)'));
    assert.equal(gate.hasPending('u1@s.whatsapp.net'), true);

    const res = await gate.handleConfirmationReply('u1@s.whatsapp.net', 'ya');
    assert.equal(res, 'DONE');
    assert.equal(executed, true);
    assert.equal(gate.hasPending('u1@s.whatsapp.net'), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('analyzeLinkHeuristics mendeteksi phishing, domain palsu, dan file .apk', () => {
  const apk = analyzeLinkHeuristics('Undangan nikah https://undangan-resmi.xyz/undangan.apk');
  assert.equal(apk.verdict, 'BAHAYA_TINGGI');

  const fakeBank = analyzeLinkHeuristics('Klik segera https://bca-promo-hadiah.xyz/klaim');
  assert.equal(fakeBank.verdict, 'BAHAYA_TINGGI');

  const safe = analyzeLinkHeuristics('https://docs.google.com/spreadsheets/d/12345');
  assert.equal(safe.verdict, 'RELATIF_AMAN');
});

test('WatcherEngine mengecek Quiet Hours & Budget Guard tanpa duplikat', () => {
  const dir = makeTempDir();
  try {
    const store = new LocalStore(dir);
    const config = loadConfig({
      DATA_DIR: dir,
      TIMEZONE: 'Asia/Jakarta',
      QUIET_HOURS_START: '23',
      QUIET_HOURS_END: '6',
      MONTHLY_BUDGET_LIMIT: '1000000'
    });
    const watcher = new WatcherEngine({ config, store, sheets: null, sendToPrimary: async () => {} });

    // 23:30 WIB = 16:30 UTC -> quiet
    assert.equal(watcher.isQuietHours(new Date('2026-12-25T16:30:00Z')), true);
    // 10:00 WIB = 03:00 UTC -> not quiet
    assert.equal(watcher.isQuietHours(new Date('2026-12-25T03:00:00Z')), false);

    // Budget 85% -> alert pertama keluar, kedua deduplikasi (null)
    const now = new Date('2026-12-25T03:00:00Z');
    const alert80 = watcher.evaluateBudgetGuard({ keluarBulanIni: 850000 }, now);
    assert.ok(alert80?.includes('BUDGET GUARD'));
    assert.equal(watcher.evaluateBudgetGuard({ keluarBulanIni: 900000 }, now), null);

    // Budget 105% -> alert 100% keluar sekali
    const alert100 = watcher.evaluateBudgetGuard({ keluarBulanIni: 1050000 }, now);
    assert.ok(alert100?.includes('100%+'));
    assert.equal(watcher.evaluateBudgetGuard({ keluarBulanIni: 1100000 }, now), null);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('inspectIncomingMessage membaca berbagai tipe media & quoted reply', () => {
  const vn = inspectIncomingMessage({
    message: {
      audioMessage: { ptt: true, mimetype: 'audio/ogg; codecs=opus', seconds: 8, fileLength: 12000 }
    }
  });
  assert.equal(vn.kind, 'audio');
  assert.equal(vn.mimeType, 'audio/ogg');
  assert.equal(vn.isPtt, true);

  const replied = inspectIncomingMessage({
    message: {
      extendedTextMessage: {
        text: 'kirim nomor 2',
        contextInfo: {
          stanzaId: 'MSG-1',
          quotedMessage: { conversation: '1. File A\n2. File B' }
        }
      }
    }
  });
  assert.equal(replied.kind, 'text');
  assert.equal(replied.quoted.text, '1. File A\n2. File B');
});

test('SuperBotRouter: Finance Fast-Path 0 AI, Non-Finance ke Gemini, Menu 0-8, Drop-and-Tanya, & Approval YA', async () => {
  const dir = makeTempDir();
  try {
    const store = new LocalStore(dir);
    const config = loadConfig({ DATA_DIR: dir, MONTHLY_BUDGET_LIMIT: '0' });

    let sheetsAddCalls = 0;
    let sheetsClearAllCalls = 0;
    const mockSheets = {
      isConfigured: () => true,
      addTransactions: async (items) => {
        sheetsAddCalls++;
        return {
          recorded: items.map((i) => ({ ...i, tanggal: '2026-12-25', waktu: '10:00:00' })),
          summary: { saldo: 475000, masukBulanIni: 500000, keluarBulanIni: 25000, totalMasuk: 500000, totalKeluar: 25000, selisihBulanIni: 475000, jumlahMasuk: 1, jumlahKeluar: 1 }
        };
      },
      getSummary: async () => ({
        summary: { saldo: 475000, masukBulanIni: 500000, keluarBulanIni: 25000, totalMasuk: 500000, totalKeluar: 25000, selisihBulanIni: 475000, jumlahMasuk: 1, jumlahKeluar: 1 },
        recent: []
      }),
      clearAll: async () => {
        sheetsClearAllCalls++;
        return { scope: 'all', deletedCount: 2, summary: { saldo: 0 } };
      }
    };

    const brainCalls = [];
    const mockBrain = {
      model: 'gemini-helium',
      isConfigured: () => true,
      resetChat: () => {},
      searchWeb: async (q) => `Hasil web untuk ${q}`,
      chat: async (payload) => {
        brainCalls.push(payload);
        return `AI_REPLY:${payload.text}`;
      }
    };

    const approvalGate = new ApprovalGate(store);
    const menuManager = new MenuManager();
    const watcher = new WatcherEngine({ config, store, sheets: mockSheets, sendToPrimary: async () => {} });
    const router = new SuperBotRouter({
      config,
      store,
      sheets: mockSheets,
      brain: mockBrain,
      approvalGate,
      menuManager,
      watcher,
      getConnectionState: () => 'connected'
    });

    const chatJid = '6281200000001@s.whatsapp.net';

    // 1. Keuangan Fast-Path -> 0 panggilan AI!
    const rFin = await router.route({ chatJid, inspected: { kind: 'text', text: '25rb beli kopi', hasMedia: false } });
    assert.ok(rFin.includes('dana keluar bosku'));
    assert.equal(sheetsAddCalls, 1);
    assert.equal(brainCalls.length, 0);

    // 2. Non-keuangan dengan angka -> TIDAK ke keuangan, langsung ke Gemini AI!
    const rAi = await router.route({ chatJid, inspected: { kind: 'text', text: 'cek tugas ilmu 2', hasMedia: false } });
    assert.equal(rAi, 'AI_REPLY:cek tugas ilmu 2');
    assert.equal(sheetsAddCalls, 1);
    assert.equal(brainCalls.length, 1);

    // 3. Menu 0-8
    const rMenu = await router.route({ chatJid, inspected: { kind: 'text', text: 'menu', hasMedia: false } });
    assert.ok(rMenu.includes('SUPER-BOT MENU UTAMA'));
    const rMode1 = await router.route({ chatJid, inspected: { kind: 'text', text: '1', hasMedia: false } });
    assert.ok(rMode1.includes('Mode Keuangan aktif'));
    assert.equal(menuManager.getActiveMode(chatJid), 1);
    await router.route({ chatJid, inspected: { kind: 'text', text: '0', hasMedia: false } });
    assert.equal(menuManager.getActiveMode(chatJid), 0);

    // 4. Drop-and-Tanya (foto tanpa caption -> menu -> balas 1 -> AI + cleanup)
    let cleaned = false;
    const rDrop = await router.route({
      chatJid,
      inspected: { kind: 'image', text: '', hasMedia: true, mimeType: 'image/jpeg', fileName: 'struk.jpg' },
      downloadMedia: async () => ({
        ok: true,
        kind: 'image',
        mimeType: 'image/jpeg',
        fileName: 'struk.jpg',
        base64: 'AAAA',
        cleanup: () => { cleaned = true; }
      })
    });
    assert.ok(rDrop.includes('Foto diterima'));
    const rDropExec = await router.route({ chatJid, inspected: { kind: 'text', text: '1', hasMedia: false } });
    assert.ok(rDropExec.startsWith('AI_REPLY:'));
    assert.equal(cleaned, true);

    // 5. Level 2 Approval (hapus semua -> YA)
    const rDel = await router.route({ chatJid, inspected: { kind: 'text', text: 'hapus semua', hasMedia: false } });
    assert.ok(rDel.includes('Konfirmasi Aksi (Keamanan Level 2)'));
    const rDelOk = await router.route({ chatJid, inspected: { kind: 'text', text: 'ya', hasMedia: false } });
    assert.ok(rDelOk.includes('sudah dihapus'));
    assert.equal(sheetsClearAllCalls, 1);

    // 6. Control plane (/status, /stop, /resume, /budget)
    const rStatus = await router.route({ chatJid, inspected: { kind: 'text', text: '/status', hasMedia: false } });
    assert.ok(rStatus.includes('STATUS SUPER-BOT 24/7'));
    const rBudget = await router.route({ chatJid, inspected: { kind: 'text', text: '/budget 1,5jt', hasMedia: false } });
    assert.ok(rBudget.includes('Rp 1.500.000'));
    const rStop = await router.route({ chatJid, inspected: { kind: 'text', text: '/stop', hasMedia: false } });
    assert.ok(rStop.includes('TOMBOL DARURAT AKTIF'));
    assert.equal(watcher.getStatusSummary().emergencyStopped, true);
    await router.route({ chatJid, inspected: { kind: 'text', text: '/resume', hasMedia: false } });
    assert.equal(watcher.getStatusSummary().emergencyStopped, false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
