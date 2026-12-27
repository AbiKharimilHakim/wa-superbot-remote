import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import QRCode from 'qrcode-terminal/vendor/QRCode/index.js';
import QRErrorCorrectLevel from 'qrcode-terminal/vendor/QRCode/QRErrorCorrectLevel.js';

const CRC_TABLE = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) {
    c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  CRC_TABLE[n] = c >>> 0;
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcInput = Buffer.concat([typeBuf, data]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

/**
 * Menyimpan string QR code menjadi gambar PNG kontras tinggi (hitam di atas putih).
 */
export function saveQrPng(text, outputPaths, { scale = 8, margin = 4 } = {}) {
  const qr = new QRCode(-1, QRErrorCorrectLevel.L);
  qr.addData(text);
  qr.make();

  const modules = qr.getModuleCount();
  const size = (modules + margin * 2) * scale;

  // 1 byte filter (0) + size bytes (8-bit grayscale: 0x00 hitam, 0xFF putih) per baris
  const stride = 1 + size;
  const raw = Buffer.alloc(stride * size, 0xff);

  for (let y = 0; y < size; y++) {
    raw[y * stride] = 0; // filter type None
    const modY = Math.floor(y / scale) - margin;
    if (modY < 0 || modY >= modules) continue;

    for (let x = 0; x < size; x++) {
      const modX = Math.floor(x / scale) - margin;
      if (modX >= 0 && modX < modules && qr.isDark(modY, modX)) {
        raw[y * stride + 1 + x] = 0x00;
      }
    }
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 0; // grayscale
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const idat = zlib.deflateSync(raw);
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const png = Buffer.concat([
    signature,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', idat),
    pngChunk('IEND', Buffer.alloc(0))
  ]);

  const targets = Array.isArray(outputPaths) ? outputPaths : [outputPaths];
  for (const filePath of targets) {
    if (!filePath) continue;
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, png);
  }
}
