import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { PDFDocument } from 'pdf-lib';

import { loadConfig } from '../src/core/config.js';
import { LocalStore } from '../src/core/store.js';
import { ApprovalGate } from '../src/core/approvalGate.js';
import { MenuManager } from '../src/core/menuManager.js';
import { WatcherEngine } from '../src/core/watcherEngine.js';
import { SuperBotRouter } from '../src/core/router.js';
import { IosBridge } from '../src/modules/iosBridge/iosBridge.js';
import { WaComms, formatIndonesianPhoneToJid, isExclusiveBotMentionOrReply } from '../src/modules/waComms/waComms.js';
import {
  createZipBuffer,
  extractPdfPages,
  inspectPdf,
  inspectZipBuffer,
  mergePdfBuffers
} from '../src/modules/googleHub/fileProcessor.js';

function makeTempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'wa-superbot-p2-'));
}

test('IosBridge: antrean alarm, proteksi token 401, endpoint pending/report/webhook', async () => {
  const dir = makeTempDir();
  const store = new LocalStore(dir);
  const config = loadConfig({
    DATA_DIR: dir,
    IOS_BRIDGE_TOKEN: 'super-secret-ios-token-123456',
    IOS_ICLOUD_EMAIL: 'user@icloud.com'
  });

  const emailsSent = [];
  const waReports = [];
  const bridge = new IosBridge({
    config,
    store,
    sendTriggerEmail: async (mail) => emailsSent.push(mail),
    onReportToWa: async (text) => waReports.push(text),
    onWebhookCommand: async ({ text }) => `PROCESSED:${text}`
  });

  const enq = await bridge.enqueueCommand({
    action: 'set_alarm',
    params: { time: '05:30', label: 'Kuliah Pagi' },
    chatJid: 'user@s.whatsapp.net'
  });
  assert.equal(enq.ok, true);
  assert.equal(enq.delivery.emailPush, true);
  assert.equal(emailsSent.length, 1);
  assert.ok(emailsSent[0].subject.startsWith('[IOS-CMD] set_alarm'));

  // Tes HTTP endpoint asli pada port ephemeral lokal
  const server = http.createServer((req, res) => {
    bridge.handleHttpRequest(req, res);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;

  try {
    // 1. Token salah -> 401
    const unauth = await fetch(`${base}/api/ios/pending?token=salah`);
    assert.equal(unauth.status, 401);

    // 2. Token benar -> dapat perintah flat JSON
    const pendingRes = await fetch(`${base}/api/ios/pending?token=super-secret-ios-token-123456`);
    assert.equal(pendingRes.status, 200);
    const pendingJson = await pendingRes.json();
    assert.equal(pendingJson.hasCommand, true);
    assert.equal(pendingJson.action, 'set_alarm');
    assert.equal(pendingJson.time, '05:30');
    assert.equal(pendingJson.label, 'Kuliah Pagi');

    // 3. Antrean sekarang kosong
    const emptyRes = await fetch(`${base}/api/ios/pending?token=super-secret-ios-token-123456`);
    const emptyJson = await emptyRes.json();
    assert.equal(emptyJson.hasCommand, false);

    // 4. POST /api/ios/report -> teruskan ke WA
    const repRes = await fetch(`${base}/api/ios/report?token=super-secret-ios-token-123456`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'get_status', battery: 82, charging: true, wifi: 'WiFi-Kampus' })
    });
    assert.equal(repRes.status, 200);
    assert.equal(waReports.length, 1);
    assert.ok(waReports[0].includes('82%'));
    assert.ok(waReports[0].includes('WiFi-Kampus'));

    // 5. POST /api/ios/webhook -> eksekusi dari Siri/Back Tap
    const hookRes = await fetch(`${base}/api/ios/webhook?token=super-secret-ios-token-123456`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: 'cek saldo', source: 'siri' })
    });
    const hookJson = await hookRes.json();
    assert.equal(hookJson.reply, 'PROCESSED:cek saldo');
  } finally {
    server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('FileProcessor: inspeksi, pisah, gabung PDF & inspeksi/buat ZIP', async () => {
  const doc = await PDFDocument.create();
  doc.addPage([400, 600]);
  doc.addPage([400, 600]);
  doc.setTitle('Materi Kuliah');
  const pdfBuf = Buffer.from(await doc.save());

  const info = await inspectPdf(pdfBuf);
  assert.equal(info.pageCount, 2);
  assert.equal(info.title, 'Materi Kuliah');

  const page2Only = await extractPdfPages(pdfBuf, [2]);
  assert.equal((await inspectPdf(page2Only)).pageCount, 1);

  const merged = await mergePdfBuffers([pdfBuf, page2Only]);
  assert.equal((await inspectPdf(merged)).pageCount, 3);

  const zipBuf = createZipBuffer([
    { name: 'catatan.txt', buffer: 'Halo bosku' },
    { name: 'tugas.pdf', buffer: pdfBuf }
  ]);
  const entries = inspectZipBuffer(zipBuf);
  assert.equal(entries.length, 2);
  assert.equal(entries[0].name, 'catatan.txt');
});

test('WaComms: buffer grup, resolusi nomor Indonesia, rate-limit anti-ban, jadwal & auto-reply', async () => {
  const dir = makeTempDir();
  try {
    const store = new LocalStore(dir);
    const config = loadConfig({
      DATA_DIR: dir,
      WA_OUTBOUND_MIN_DELAY_MS: '5000',
      WA_OUTBOUND_MAX_PER_HOUR: '20'
    });

    const sent = [];
    const comms = new WaComms({
      config,
      store,
      sendRawMessage: async (jid, text) => sent.push({ jid, text }),
      sendRawDocument: async () => {}
    });

    assert.equal(formatIndonesianPhoneToJid('0812-3456-7890'), '6281234567890@s.whatsapp.net');

    comms.recordGroupMessage({
      groupJid: '12345@g.us',
      groupName: 'Statistika Regresi A',
      senderName: 'Budi',
      text: 'Deadline revisi besok jam 23.59 ya'
    });
    const groups = comms.listKnownGroups();
    assert.equal(groups.length, 1);
    assert.equal(comms.resolveTarget('statistika').jid, '12345@g.us');

    // Rate-limit: kirim ke-1 sukses, kirim ke-2 langsung (0ms) ditolak
    await comms.sendOutboundText({ targetJid: '6281234567890@s.whatsapp.net', text: 'Halo 1' });
    await assert.rejects(
      () => comms.sendOutboundText({ targetJid: '6281234567890@s.whatsapp.net', text: 'Halo 2' }),
      /Rate-limit anti-banned/
    );

    // Auto-reply terkendali: balas sekali, lalu cooldown 3 jam
    comms.setAutoReply({ enabled: true, message: 'Lagi kelas sebentar ya' });
    const ar1 = comms.getAutoReplyForSender('628999999999@s.whatsapp.net');
    assert.ok(ar1?.includes('Lagi kelas sebentar ya'));
    assert.equal(comms.getAutoReplyForSender('628999999999@s.whatsapp.net'), null);

    // Sinkronisasi daftar seluruh grup WA (groupFetchAllParticipating) + fuzzy match + verifikasi nomor
    let fetchCalled = 0;
    const syncedComms = new WaComms({
      config,
      store: new LocalStore(makeTempDir()),
      sendRawMessage: async () => {},
      sendRawDocument: async () => {},
      fetchGroupsFn: async () => {
        fetchCalled += 1;
        return {
          '120363000111@g.us': {
            id: '120363000111@g.us',
            subject: 'pohon biji satu',
            participants: [{ id: 'a@lid' }, { id: 'b@lid' }, { id: 'c@lid' }]
          }
        };
      },
      verifyPhoneFn: async (phone) => {
        if (phone === '6281200000002') {
          return { checked: true, exists: false, phone };
        }
        return { checked: true, exists: true, phone, jid: `${phone}@s.whatsapp.net`, lid: '999888@lid' };
      }
    });

    const resolvedGroup = await syncedComms.resolveTargetAsync('grup pohon biji satu di whatsapp');
    assert.equal(fetchCalled, 1);
    assert.equal(resolvedGroup?.jid, '120363000111@g.us');
    assert.equal(resolvedGroup?.label, 'Grup "pohon biji satu"');

    const badNum = await syncedComms.resolveTargetAsync('0812-0000-0002');
    assert.equal(badNum?.notRegistered, true);
    assert.ok(badNum?.error?.includes('tidak terdaftar di WhatsApp'));

    const goodNum = await syncedComms.resolveTargetAsync('0812-0000-0003');
    assert.equal(goodNum?.jid, '6281200000003@s.whatsapp.net');
    assert.equal(goodNum?.lid, '999888@lid');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('SuperBotRouter Tahap 2: /alarm, /autoreply, & Approval Level 2 untuk WA Outbound & Gmail Send', async () => {
  const dir = makeTempDir();
  try {
    const store = new LocalStore(dir);
    const config = loadConfig({ DATA_DIR: dir, IOS_BRIDGE_TOKEN: 'tok123', WA_OUTBOUND_MIN_DELAY_MS: '2000' });

    const sentWa = [];
    const sentMail = [];
    const iosBridge = new IosBridge({ config, store });
    const waComms = new WaComms({
      config,
      store,
      sendRawMessage: async (jid, text) => sentWa.push({ jid, text }),
      sendRawDocument: async () => {}
    });
    const uploadedDrive = [];
    const mockGoogleHub = {
      isConfigured: () => true,
      sendEmail: async (args) => {
        sentMail.push(args);
        return { ok: true, to: args.to, subject: args.subject };
      },
      uploadDriveFile: async (args) => {
        uploadedDrive.push(args);
        return { id: 'drv-1', name: args.fileName, webViewLink: 'https://drive.google.com/file/d/drv-1/view' };
      }
    };
    const mockSheets = { isConfigured: () => false };
    const mockBrain = { model: 'gemini-helium', audioModel: 'gemini-3.5-flash-lite', isConfigured: () => true, resetChat: () => {} };
    const approvalGate = new ApprovalGate(store);
    const menuManager = new MenuManager();
    const watcher = new WatcherEngine({ config, store, sheets: mockSheets, googleHub: mockGoogleHub, waComms, sendToPrimary: async () => {} });

    const router = new SuperBotRouter({
      config,
      store,
      sheets: mockSheets,
      brain: mockBrain,
      approvalGate,
      menuManager,
      watcher,
      iosBridge,
      googleHub: mockGoogleHub,
      waComms,
      getConnectionState: () => 'connected'
    });

    const chatJid = '6281200000001@s.whatsapp.net';

    // 1. /alarm 05:30 kuliah & /alarmoff
    const rAlarm = await router.route({ chatJid, inspected: { kind: 'text', text: '/alarm 05:30 kuliah', hasMedia: false } });
    assert.ok(rAlarm.includes('Alarm iPhone 05:30'));
    const rAlarmOff = await router.route({ chatJid, inspected: { kind: 'text', text: '/alarmoff', hasMedia: false } });
    assert.ok(rAlarmOff.includes('Matikan Semua Alarm'));
    assert.equal(iosBridge.getStatusSummary().pendingCount, 2);

    // 2. /autoreply on
    const rAuto = await router.route({ chatJid, inspected: { kind: 'text', text: '/autoreply on Sedang UTS', hasMedia: false } });
    assert.ok(rAuto.includes('Auto-Reply AKTIF'));

    // 3. WA Outbound tool: nomor baru/asing -> HARUS minta konfirmasi Level 2 dulu -> baru kirim saat user balas YA
    const waReq = await router.executeTool(chatJid, 'wa_request_send_message', {
      target: '081234567890',
      message: 'Halo tes'
    });
    assert.equal(waReq.awaitingConfirmation, true);
    assert.equal(sentWa.length, 0);
    const waConfirm = await router.route({ chatJid, inspected: { kind: 'text', text: 'ya', hasMedia: false } });
    assert.ok(waConfirm.includes('berhasil dikirim'));
    assert.equal(sentWa.length, 1);

    // 3b. Buku Kontak (/kontak tambah) & Grup -> LANGSUNG KIRIM tanpa tanya YA!
    const rAddContact = await router.route({
      chatJid,
      inspected: { kind: 'text', text: '/kontak tambah Naila 081200000003', hasMedia: false }
    });
    assert.ok(rAddContact.includes('Kontak tersimpan'));
    assert.ok(rAddContact.includes('6281200000003'));

    const rListContact = await router.route({
      chatJid,
      inspected: { kind: 'text', text: '/kontak', hasMedia: false }
    });
    assert.ok(rListContact.includes('Naila'));

    // Reset lastOutboundAt agar test langsung tanpa delay 2s
    waComms.lastOutboundAt = 0;
    const directContactReq = await router.executeTool(chatJid, 'wa_request_send_message', {
      target: 'Naila',
      message: 'Jangan lupa kirim tugas ya!'
    });
    assert.equal(directContactReq.sentDirectly, true);
    assert.equal(directContactReq.awaitingConfirmation, undefined);
    assert.equal(sentWa.length, 2);
    assert.equal(sentWa[1].jid, '6281200000003@s.whatsapp.net');

    waComms.syncParticipatingGroups({
      '120363999@g.us': { id: '120363999@g.us', subject: 'pohon biji satu', participants: [] }
    });
    waComms.lastOutboundAt = 0;
    const directGroupReq = await router.executeTool(
      chatJid,
      'wa_request_send_message',
      { target: 'grup pohon biji satu', message: 'Deadline besok ya!' },
      { userText: 'ingetin ke grup pohon biji satu' }
    );
    assert.equal(directGroupReq.sentDirectly, true);
    assert.equal(sentWa.length, 3);
    assert.equal(sentWa[2].jid, '120363999@g.us');

    // Guard anti-salah kirim: jika user bicara konteks "ilmu 2" / tidak menyebut nama grup, JANGAN auto-send ke grup!
    waComms.lastOutboundAt = 0;
    const accidentalGroupReq = await router.executeTool(
      chatJid,
      'wa_request_send_message',
      { target: 'pohon biji satu', message: 'Ralat nama file' },
      { userText: 'file buat ilmu 2' }
    );
    assert.equal(accidentalGroupReq.sentDirectly, undefined);
    assert.equal(accidentalGroupReq.awaitingConfirmation, true);
    assert.equal(sentWa.length, 3);
    // Bersihkan pending approval agar tidak mengganggu test berikutnya
    approvalGate.clearAll();

    // 3c. Auto-import kontak massal via file .vcf (iPhone/Google Contacts) & kartu kontak WA
    const sampleVcf = [
      'BEGIN:VCARD',
      'VERSION:3.0',
      'FN:Zena Kampus',
      'TEL;type=CELL;waid=6281200000002:+62 812-0000-0002',
      'END:VCARD',
      'BEGIN:VCARD',
      'VERSION:3.0',
      'FN:Budi Kampus',
      'TEL;type=CELL:0812-9988-7766',
      'END:VCARD'
    ].join('\r\n');
    const vcfReply = await router.route({
      chatJid,
      inspected: { kind: 'document', text: '', fileName: 'All Contacts.vcf', mimeType: 'text/vcard', hasMedia: true },
      downloadMedia: async () => ({
        ok: true,
        kind: 'document',
        fileName: 'All Contacts.vcf',
        mimeType: 'text/vcard',
        buffer: Buffer.from(sampleVcf, 'utf8'),
        cleanup: () => {}
      })
    });
    assert.ok(vcfReply.includes('SEMUA KONTAK BERHASIL DIIMPOR'));
    assert.ok(waComms.findContact('Zena'));
    assert.ok(waComms.findContact('Budi'));

    // Auto-import kartu kontak WA (Share Contact)
    const cardReply = await router.route({
      chatJid,
      inspected: {
        kind: 'contact',
        text: '',
        hasMedia: false,
        contacts: [{ displayName: 'Dosen Data', vcard: 'BEGIN:VCARD\nFN:Dosen Data\nTEL:+62 821-0000-1111\nEND:VCARD' }]
      }
    });
    assert.ok(cardReply.includes('otomatis tersimpan'));
    assert.equal(waComms.findContact('Dosen Data')?.phone, '6282100001111');

    // Auto-import CSV Google Contacts
    const csvSample = 'First Name,Last Name,Phone 1 - Value\nRina,Putri,+62 878-1111-2222\n';
    const csvRes = waComms.importContactsCsvText(csvSample);
    assert.equal(csvRes.importedCount, 1);
    assert.equal(waComms.findContact('Rina Putri')?.phone, '6287811112222');

    // 3d. Mode Bot Grup Publik Aman (@tag / reply) + toggle /grupai on/off
    let groupPromptSeen = '';
    let blockedPrivateTool = null;
    mockBrain.chatGroupPublic = async ({ text, executePublicTool }) => {
      groupPromptSeen = text;
      blockedPrivateTool = await executePublicTool('get_finance_summary', {});
      const linkCheck = await executePublicTool('check_link_safety', { textOrUrl: 'http://bca-hadiah.xyz/login' });
      return `Jawaban grup untuk "${text}" (verdict=${linkCheck.verdict})`;
    };

    const groupAns = await router.handleGroupMention({
      groupJid: '120363999@g.us',
      groupName: 'pohon biji satu',
      senderName: 'Zena',
      inspected: { kind: 'text', text: '@62899112233 jelasin normalisasi 3NF dong', hasMedia: false, quoted: null }
    });
    assert.equal(groupPromptSeen, 'jelasin normalisasi 3NF dong');
    assert.equal(blockedPrivateTool?.ok, false);
    assert.ok(groupAns.includes('Jawaban grup'));

    const rOff = await router.route({ chatJid, inspected: { kind: 'text', text: '/grupai off', hasMedia: false } });
    assert.ok(rOff.includes('DIMATIKAN'));
    const mutedAns = await router.handleGroupMention({
      groupJid: '120363999@g.us',
      groupName: 'pohon biji satu',
      senderName: 'Zena',
      inspected: { kind: 'text', text: '@62899112233 halo', hasMedia: false, quoted: null }
    });
    assert.equal(mutedAns, null);
    const rOn = await router.route({ chatJid, inspected: { kind: 'text', text: '/grupai on', hasMedia: false } });
    assert.ok(rOn.includes('AKTIF'));

    // 3e. Filter eksklusif: hanya balas jika bot di-tag SENDIRI, BUKAN kena tag-all / @everyone / tag rame-rame
    const botPhone = '62899112233:1@s.whatsapp.net';
    const botLid = '555666777@lid';
    assert.equal(
      isExclusiveBotMentionOrReply({
        botPhoneJid: botPhone,
        botLidJid: botLid,
        inspected: { text: '@62899112233 jelasin SQL', mentionedJids: ['62899112233@s.whatsapp.net'] }
      }),
      true
    );
    assert.equal(
      isExclusiveBotMentionOrReply({
        botPhoneJid: botPhone,
        botLidJid: botLid,
        inspected: {
          text: '@6281200000002 @6281200000003 @62899112233 ayo kumpul',
          mentionedJids: ['6281200000002@s.whatsapp.net', '6281200000003@s.whatsapp.net', '62899112233@s.whatsapp.net']
        }
      }),
      false
    );
    assert.equal(
      isExclusiveBotMentionOrReply({
        botPhoneJid: botPhone,
        botLidJid: botLid,
        inspected: {
          text: '@everyone jangan lupa rapat',
          mentionedJids: ['62899112233@s.whatsapp.net'],
          hasGroupBroadcastMention: true
        }
      }),
      false
    );
    assert.equal(
      isExclusiveBotMentionOrReply({
        botPhoneJid: botPhone,
        botLidJid: botLid,
        inspected: {
          text: '@all cek tugas',
          mentionedJids: ['555666777@lid']
        }
      }),
      false
    );

    // 4. Gmail Send tool -> HARUS minta konfirmasi Level 2 dulu -> baru kirim saat user balas YA
    const mailReq = await router.executeTool(chatJid, 'gmail_request_send_email', {
      to: 'dosen@kampus.ac.id',
      subject: 'Tugas',
      body: 'Terlampir'
    });
    assert.equal(mailReq.awaitingConfirmation, true);
    assert.equal(sentMail.length, 0);
    const mailConfirm = await router.route({ chatJid, inspected: { kind: 'text', text: 'ya', hasMedia: false } });
    assert.ok(mailConfirm.includes('Email berhasil dikirim'));
    assert.equal(sentMail.length, 1);

    // 5. Fast-Path "masukkan gdrive" mengunggah file hasil terakhir (bukan daftar semua link Drive!)
    router.rememberRecentMedia(chatJid, {
      buffer: Buffer.from('DOCX_BYTES'),
      fileName: 'LAPORAN_BASIS_DATA.docx',
      mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      kind: 'document'
    });
    const upReply = await router.route({
      chatJid,
      inspected: { kind: 'text', text: 'masukkan gdrive', hasMedia: false }
    });
    assert.equal(uploadedDrive.length, 1);
    assert.equal(uploadedDrive[0].fileName, 'LAPORAN_BASIS_DATA.docx');
    assert.ok(upReply.includes('Berhasil dimasukkan ke Google Drive'));
    assert.ok(upReply.includes('https://drive.google.com/file/d/drv-1/view'));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
