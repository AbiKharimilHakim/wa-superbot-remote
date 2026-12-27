/**
 * Script 1x setup OAuth2 Google Cloud untuk Gmail, Drive, Docs, & Calendar.
 * Cara pakai:
 * 1. Isi GOOGLE_CLIENT_ID & GOOGLE_CLIENT_SECRET di .env
 * 2. Jalankan: npm run setup:google
 * 3. Buka URL login di browser, setujui izin, lalu GOOGLE_REFRESH_TOKEN tercetak otomatis!
 */

import 'dotenv/config';
import http from 'node:http';
import { google } from 'googleapis';
import { GOOGLE_SCOPES } from '../src/modules/googleHub/googleHub.js';

const clientId = (process.env.GOOGLE_CLIENT_ID || '').trim();
const clientSecret = (process.env.GOOGLE_CLIENT_SECRET || '').trim();
const PORT = 3456;
const REDIRECT_URI = `http://localhost:${PORT}/oauth2callback`;

if (!clientId || !clientSecret) {
  console.error('❌ Isi dulu GOOGLE_CLIENT_ID dan GOOGLE_CLIENT_SECRET di file .env!');
  console.error('   Buat di: https://console.cloud.google.com/apis/credentials (OAuth 2.0 Client ID -> Desktop/Web App)');
  console.error(`   Tambahkan Authorized Redirect URI: ${REDIRECT_URI}`);
  process.exit(1);
}

const oauth2Client = new google.auth.OAuth2(clientId, clientSecret, REDIRECT_URI);
const authUrl = oauth2Client.generateAuthUrl({
  access_type: 'offline',
  prompt: 'consent',
  scope: GOOGLE_SCOPES
});

console.log('\n=======================================================');
console.log('  SETUP 1x GOOGLE OAUTH2 (Gmail, Drive, Docs, Calendar)');
console.log('=======================================================');
console.log('1. Buka link ini di browser Anda:\n');
console.log(authUrl);
console.log('\n2. Login akun Google Anda & klik Izinkan (Allow).');
console.log(`3. Menunggu callback di ${REDIRECT_URI}...\n`);

const server = http.createServer(async (req, res) => {
  try {
    const urlObj = new URL(req.url || '/', `http://localhost:${PORT}`);
    if (urlObj.pathname !== '/oauth2callback') {
      res.writeHead(404);
      res.end('Not Found');
      return;
    }

    const code = urlObj.searchParams.get('code');
    if (!code) {
      res.writeHead(400);
      res.end('Kode otorisasi tidak ditemukan.');
      return;
    }

    const { tokens } = await oauth2Client.getToken(code);
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end('<h2>✅ Berhasil! Anda boleh menutup tab ini dan kembali ke terminal.</h2>');

    console.log('\n✅ OAuth2 BERHASIL! Salin baris berikut ke file .env dan Variables Railway:\n');
    console.log(`GOOGLE_REFRESH_TOKEN=${tokens.refresh_token || '(kosong — ulangi dengan prompt=consent)'}\n`);
    server.close();
  } catch (err) {
    console.error('❌ Gagal menukar token:', err.message);
    res.writeHead(500);
    res.end('Gagal menukar token OAuth.');
    server.close();
  }
});

server.listen(PORT, '127.0.0.1');
