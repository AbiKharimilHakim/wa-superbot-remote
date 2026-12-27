import 'dotenv/config';
import { loadConfig } from '../src/core/config.js';
import { GoogleHub } from '../src/modules/googleHub/googleHub.js';

const config = loadConfig(process.env);
const hub = new GoogleHub(config);

if (!hub.isConfigured()) {
  console.error('❌ GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET / GOOGLE_REFRESH_TOKEN belum diisi di .env.');
  process.exit(1);
}

try {
  console.log('🔍 Menguji koneksi Gmail, Drive, & Calendar...');
  const [emails, files, events] = await Promise.all([
    hub.listInbox({ maxResults: 3 }),
    hub.searchDriveFiles({ maxResults: 3 }),
    hub.listCalendarEvents({ days: 7, maxResults: 3 })
  ]);
  console.log('✅ Koneksi Google Ecosystem BERHASIL!');
  console.log(`   • Gmail    : ${emails.length} email terbaru terbaca`);
  console.log(`   • Drive    : ${files.length} file terbaru terbaca`);
  console.log(`   • Calendar : ${events.length} jadwal 7 hari ke depan terbaca`);
} catch (err) {
  console.error('❌ Tes Google Ecosystem GAGAL:', err.message);
  process.exit(1);
}
