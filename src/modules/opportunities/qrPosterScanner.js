/**
 * Pemindai Multi-QR Code pada Foto Poster Lomba / Beasiswa / Magang (Pure JS: Jimp + jsQR):
 * - Memindai gambar penuh + beberapa region/grid tumpang-tindih (termasuk kiri bawah, tengah bawah, kanan bawah)
 *   agar bisa membaca 2–3 QR Code sekaligus dalam 1 poster (mis. QR Registration + QR Guidebook)!
 * - Mengembalikan daftar link/teks unik beserta posisi & kategori perkiraan (registration / guidebook / link_hub / other).
 */

import { Jimp } from 'jimp';
import jsQR from 'jsqr';

const LINK_HUB_RE =
  /(?:linktr\.ee|heylink\.me|bio\.site|beacons\.ai|lynk\.id|taplink\.cc|campsite\.bio|carrd\.co|msha\.ke|instabio\.cc|bento\.me|solo\.to)/i;

const DIRECT_FORM_RE =
  /(?:forms\.gle|docs\.google\.com\/forms|tally\.so|typeform\.com|airtable\.com|form\.jotform\.com|daftar|registrasi|register|pendaftaran|apply)/i;

const GUIDEBOOK_RE =
  /(?:guidebook|guide[\s_-]?book|panduan|juknis|booklet|rulebook|silabus|\btor\b|drive\.google\.com\/(?:file|drive)|\.pdf(?:\?|$))/i;

export function classifyQrPayload(raw = '') {
  const val = String(raw || '').trim();
  if (!val) return 'other';
  if (LINK_HUB_RE.test(val)) return 'link_hub';
  if (GUIDEBOOK_RE.test(val)) return 'guidebook';
  if (DIRECT_FORM_RE.test(val)) return 'registration';
  if (/^https?:\/\//i.test(val)) return 'url';
  return 'text';
}

function decodeBitmap(img) {
  const { data, width, height } = img.bitmap;
  if (!data || width < 24 || height < 24) return null;
  const rgba = new Uint8ClampedArray(data.buffer, data.byteOffset, data.byteLength);
  return jsQR(rgba, width, height, { inversionAttempts: 'attemptBoth' });
}

function maskQrBoxInBitmap(img, location) {
  if (!location || !img?.bitmap?.data) return;
  const xs = [
    location.topLeftCorner.x,
    location.topRightCorner.x,
    location.bottomLeftCorner.x,
    location.bottomRightCorner.x
  ];
  const ys = [
    location.topLeftCorner.y,
    location.topRightCorner.y,
    location.bottomLeftCorner.y,
    location.bottomRightCorner.y
  ];
  const pad = 6;
  const minX = Math.max(0, Math.floor(Math.min(...xs)) - pad);
  const maxX = Math.min(img.bitmap.width - 1, Math.ceil(Math.max(...xs)) + pad);
  const minY = Math.max(0, Math.floor(Math.min(...ys)) - pad);
  const maxY = Math.min(img.bitmap.height - 1, Math.ceil(Math.max(...ys)) + pad);
  const data = img.bitmap.data;
  const width = img.bitmap.width;
  for (let py = minY; py <= maxY; py++) {
    for (let px = minX; px <= maxX; px++) {
      const idx = (py * width + px) * 4;
      data[idx] = 255;
      data[idx + 1] = 255;
      data[idx + 2] = 255;
      data[idx + 3] = 255;
    }
  }
}

function scanAllInTile(tile, offsetX, offsetY, onHit) {
  // Putaran multi-pass (maks 4 QR dalam 1 tile): tiap ketemu 1 QR, tutup kotaknya dengan putih lalu scan ulang!
  const work = tile.clone();
  for (let pass = 0; pass < 4; pass++) {
    let hit = decodeBitmap(work);
    let scale = 1;
    if (!hit) {
      const enhanced = work.clone().greyscale().contrast(0.4);
      if (enhanced.bitmap.width < 500) {
        scale = 1.6;
        enhanced.resize({ w: Math.round(enhanced.bitmap.width * scale) });
      }
      hit = decodeBitmap(enhanced);
    }
    if (!hit) break;

    const scaledLoc =
      scale === 1
        ? hit.location
        : {
            topLeftCorner: { x: hit.location.topLeftCorner.x / scale, y: hit.location.topLeftCorner.y / scale },
            topRightCorner: { x: hit.location.topRightCorner.x / scale, y: hit.location.topRightCorner.y / scale },
            bottomLeftCorner: { x: hit.location.bottomLeftCorner.x / scale, y: hit.location.bottomLeftCorner.y / scale },
            bottomRightCorner: { x: hit.location.bottomRightCorner.x / scale, y: hit.location.bottomRightCorner.y / scale }
          };

    onHit({ data: hit.data, location: scaledLoc }, offsetX, offsetY);
    maskQrBoxInBitmap(work, scaledLoc);
  }
}

function describePosition(cx, cy, totalW, totalH) {
  const horiz = cx < totalW * 0.38 ? 'kiri' : cx > totalW * 0.62 ? 'kanan' : 'tengah';
  const vert = cy < totalH * 0.35 ? 'atas' : cy > totalH * 0.6 ? 'bawah' : 'tengah';
  return `${horiz} ${vert}`;
}

/**
 * Pindai seluruh QR Code yang ada di dalam buffer gambar poster (PNG/JPEG/BMP).
 * @param {Buffer} imageBuffer
 * @returns {Promise<Array<{ data: string, kind: string, position: string }>>}
 */
export async function scanPosterQrCodes(imageBuffer) {
  if (!imageBuffer || !Buffer.isBuffer(imageBuffer) || imageBuffer.length === 0) {
    return [];
  }

  let baseImg;
  try {
    baseImg = await Jimp.read(imageBuffer);
  } catch {
    return [];
  }

  // Batasi dimensi maks 1600px agar pemindaian cepat & hemat RAM di server
  const maxDim = 1600;
  if (baseImg.bitmap.width > maxDim || baseImg.bitmap.height > maxDim) {
    if (baseImg.bitmap.width >= baseImg.bitmap.height) {
      baseImg.resize({ w: maxDim });
    } else {
      baseImg.resize({ h: maxDim });
    }
  }

  const W = baseImg.bitmap.width;
  const H = baseImg.bitmap.height;
  const foundMap = new Map(); // normalized data -> { data, kind, position }

  const recordHit = (hit, offsetX, offsetY) => {
    const val = String(hit?.data || '').trim();
    if (!val) return;
    const key = val.toLowerCase();
    if (foundMap.has(key)) return;
    const loc = hit.location;
    const cx = loc
      ? offsetX + (loc.topLeftCorner.x + loc.bottomRightCorner.x) / 2
      : offsetX + W / 2;
    const cy = loc
      ? offsetY + (loc.topLeftCorner.y + loc.bottomRightCorner.y) / 2
      : offsetY + H / 2;
    foundMap.set(key, {
      data: val,
      kind: classifyQrPayload(val),
      position: describePosition(cx, cy, W, H)
    });
  };

  // Daftar area pindai: gambar penuh + region poster umum + grid tumpang-tindih (untuk tangkap 2-3 QR kecil sekaligus!)
  const regions = [
    { x: 0, y: 0, w: W, h: H },
    // Separuh bawah & 3 kolom bawah (lokasi paling umum QR Registration + Guidebook!)
    { x: 0, y: Math.floor(H * 0.45), w: W, h: Math.floor(H * 0.55) },
    { x: 0, y: Math.floor(H * 0.5), w: Math.floor(W * 0.45), h: Math.floor(H * 0.5) },
    { x: Math.floor(W * 0.25), y: Math.floor(H * 0.5), w: Math.floor(W * 0.45), h: Math.floor(H * 0.5) },
    { x: Math.floor(W * 0.55), y: Math.floor(H * 0.5), w: Math.floor(W * 0.45), h: Math.floor(H * 0.5) },
    // Area khusus poster di dalam screenshot desktop (tengah-kiri bawah)
    { x: Math.floor(W * 0.15), y: Math.floor(H * 0.65), w: Math.floor(W * 0.25), h: Math.floor(H * 0.35) },
    { x: Math.floor(W * 0.28), y: Math.floor(H * 0.65), w: Math.floor(W * 0.25), h: Math.floor(H * 0.35) },
    // Area pojok atas & tengah
    { x: 0, y: 0, w: Math.floor(W * 0.5), h: Math.floor(H * 0.5) },
    { x: Math.floor(W * 0.5), y: 0, w: Math.floor(W * 0.5), h: Math.floor(H * 0.5) },
    { x: Math.floor(W * 0.2), y: Math.floor(H * 0.25), w: Math.floor(W * 0.6), h: Math.floor(H * 0.5) }
  ];

  for (const r of regions) {
    const x = Math.max(0, Math.min(W - 1, r.x));
    const y = Math.max(0, Math.min(H - 1, r.y));
    const w = Math.max(1, Math.min(W - x, r.w));
    const h = Math.max(1, Math.min(H - y, r.h));
    if (w < 40 || h < 40) continue;

    try {
      const tile = x === 0 && y === 0 && w === W && h === H
        ? baseImg.clone()
        : baseImg.clone().crop({ x, y, w, h });
      scanAllInTile(tile, x, y, recordHit);
    } catch {
      // Lanjut ke region berikutnya
    }
  }

  return [...foundMap.values()];
}
