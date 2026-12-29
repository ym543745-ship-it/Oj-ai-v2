import fs from 'node:fs';
import zlib from 'node:zlib';
import path from 'node:path';

// Pure Node PNG generator so OJ AI ships crisp real PNG icons (180, 192, 512, maskable-512)
// with zero extra native image dependencies.

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function writeIconPng(filePath: string, size: number, maskable = false) {
  const pixels = Buffer.alloc(size * size * 4);
  const bg: [number, number, number, number] = [11, 17, 32, 255]; // #0B1120
  const card: [number, number, number, number] = [17, 24, 39, 255]; // #111827
  const accent: [number, number, number, number] = [79, 70, 229, 255]; // #4F46E5
  const white: [number, number, number, number] = [248, 250, 252, 255]; // #F8FAFC

  const scale = maskable ? 0.62 : 0.78;
  const cx = size / 2;
  const cy = size / 2;

  const setPx = (x: number, y: number, c: [number, number, number, number]) => {
    if (x < 0 || y < 0 || x >= size || y >= size) return;
    const idx = (y * size + x) * 4;
    pixels[idx] = c[0];
    pixels[idx + 1] = c[1];
    pixels[idx + 2] = c[2];
    pixels[idx + 3] = c[3];
  };

  const inRoundedRect = (x: number, y: number, x0: number, y0: number, w: number, h: number, r: number) => {
    const dx = Math.max(x0 + r - x, 0, x - (x0 + w - r));
    const dy = Math.max(y0 + r - y, 0, y - (y0 + h - r));
    return x >= x0 && x <= x0 + w && y >= y0 && y <= y0 + h && dx * dx + dy * dy <= r * r;
  };

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      setPx(x, y, bg);
      const pad = maskable ? size * 0.14 : size * 0.07;
      if (inRoundedRect(x, y, pad, pad, size - pad * 2, size - pad * 2, size * 0.16)) {
        setPx(x, y, card);
      }

      // Map into normalized logo coordinates [-1, 1]
      const nx = (x - cx) / ((size * scale) / 2);
      const ny = (y - cy) / ((size * scale) / 2);

      // Draw crisp geometric "O" on left
      const ox = (nx + 0.34) / 0.28;
      const oy = (ny + 0.06) / 0.36;
      const od = Math.sqrt(ox * ox + oy * oy);
      if (od >= 0.56 && od <= 1.0) {
        setPx(x, y, white);
      }

      // Draw crisp geometric "J" on right
      const inJStem = nx >= 0.32 && nx <= 0.48 && ny >= -0.42 && ny <= 0.14;
      const jx = (nx - 0.27) / 0.21;
      const jy = (ny - 0.12) / 0.20;
      const jd = Math.sqrt(jx * jx + jy * jy);
      const inJHook = ny >= 0.10 && jd >= 0.36 && jd <= 1.0;
      const inJTop = nx >= 0.20 && nx <= 0.54 && ny >= -0.42 && ny <= -0.28;
      if (inJStem || inJHook || inJTop) {
        setPx(x, y, white);
      }

      // Accent bar below OJ
      if (nx >= -0.44 && nx <= 0.44 && ny >= 0.48 && ny <= 0.60) {
        setPx(x, y, accent);
      }
    }
  }

  const raw = Buffer.alloc(size * (size * 4 + 1));
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0; // filter type None
    pixels.copy(raw, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4);
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const idat = zlib.deflateSync(raw);
  const png = Buffer.concat([
    signature,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', idat),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);

  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, png);
}

writeIconPng('public/pwa-192x192.png', 192, false);
writeIconPng('public/pwa-512x512.png', 512, false);
writeIconPng('public/pwa-maskable-512x512.png', 512, true);
writeIconPng('public/apple-touch-icon.png', 180, false);
console.log('Generated OJ AI PNG icons.');
