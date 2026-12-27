import 'dotenv/config';
import { GeminiBrain } from '../src/core/geminiBrain.js';

const brain = new GeminiBrain({
  apiKey: process.env.GEMINI_API_KEY,
  model: process.env.GEMINI_MODEL || 'gemini-helium'
});

try {
  console.log(`Menguji koneksi Gemini API (model: ${brain.model})...`);
  const res = await brain.ping();
  console.log('✅ Koneksi Gemini API BERHASIL!');
  console.log(`   Model  : ${res.model}`);
  console.log(`   Respon : ${res.text}`);
} catch (err) {
  console.error('❌ Koneksi Gemini API GAGAL:', err.message);
  process.exit(1);
}
