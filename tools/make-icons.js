// Generates the app icons as PNGs with no dependencies: node tools/make-icons.js
// Draws a pickleball (yellow-green with holes) on a deep green square.
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

const CRC_TABLE = new Uint32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
function png(size, pixel) {
  const raw = Buffer.alloc(size * (size * 4 + 1));
  const SS = 4; // 4x4 supersampling for smooth edges
  for (let y = 0; y < size; y++) {
    const row = y * (size * 4 + 1);
    raw[row] = 0;
    for (let x = 0; x < size; x++) {
      let r = 0, g = 0, b = 0;
      for (let sy = 0; sy < SS; sy++)
        for (let sx = 0; sx < SS; sx++) {
          const c = pixel((x + (sx + 0.5) / SS) / size, (y + (sy + 0.5) / SS) / size);
          r += c[0]; g += c[1]; b += c[2];
        }
      const i = row + 1 + x * 4;
      raw[i] = r / (SS * SS); raw[i + 1] = g / (SS * SS); raw[i + 2] = b / (SS * SS); raw[i + 3] = 255;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; ihdr[9] = 6; // 8-bit RGBA
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

const BG = [20, 83, 45];
const BALL = [212, 242, 74];
const SHADE = [176, 210, 52];
const HOLE = [20, 83, 45];

function ball(radius) {
  const holes = [[0, 0]];
  for (let k = 0; k < 6; k++) {
    const a = (k * Math.PI) / 3 + Math.PI / 6;
    holes.push([Math.cos(a) * 0.56, Math.sin(a) * 0.56]);
  }
  return (u, v) => {
    const dx = (u - 0.5) / radius, dy = (v - 0.5) / radius;
    const d = Math.hypot(dx, dy);
    if (d > 1) return BG;
    for (const [hx, hy] of holes) if (Math.hypot(dx - hx, dy - hy) < 0.13) return HOLE;
    return d > 0.86 && dx + dy > 0.2 ? SHADE : BALL; // subtle rim shading lower-right
  };
}

const out = path.join(__dirname, '..', 'icons');
fs.mkdirSync(out, { recursive: true });
fs.writeFileSync(path.join(out, 'icon-192.png'), png(192, ball(0.38)));
fs.writeFileSync(path.join(out, 'icon-512.png'), png(512, ball(0.38)));
// Maskable: keep the ball inside the 80% safe zone so launchers can crop to any shape.
fs.writeFileSync(path.join(out, 'icon-maskable-512.png'), png(512, ball(0.3)));
fs.writeFileSync(path.join(out, 'apple-touch-icon.png'), png(180, ball(0.36)));
console.log('Icons written to', out);
