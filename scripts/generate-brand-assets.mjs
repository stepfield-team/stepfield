import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { deflateSync } from "node:zlib";

const ROOT = resolve(import.meta.dirname, "..");
const BRAND_DIR = resolve(ROOT, "public/brand");
const WEB_APP_DIR = resolve(ROOT, "apps/web/src/app");
const CONSOLE_PUB_DIR = resolve(ROOT, "apps/app/public");

// Exact CRC32 for PNG chunks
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
  const typeBuf = Buffer.from(type, "ascii");
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crc]);
}

function encodePng(width, height, rgba) {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0; // compression
  ihdr[11] = 0; // filter
  ihdr[12] = 0; // interlace

  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0; // filter none
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  const idat = deflateSync(raw, { level: 9 });
  return Buffer.concat([
    signature,
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", idat),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

/**
 * Exact Stepfield negative-space staircase mark test in normalized [0..36] coords.
 * path1: M0 0H36V12H22V16H10V20H0V0Z
 * path2: M36 36H0V24H14V20H26V16H36V36Z
 */
function insideStepfieldMark(mx, my) {
  if (mx < 0 || my < 0 || mx > 36 || my > 36) return false;
  // Upper staircase half
  if (my <= 12) return true;
  if (my <= 16 && mx <= 22) return true;
  if (my <= 20 && mx <= 10) return true;
  // Lower staircase half
  if (my >= 24) return true;
  if (my >= 20 && mx >= 14) return true;
  if (my >= 16 && mx >= 26) return true;
  return false;
}

/** Signed distance check for rounded rect [0..size] with corner radius r. */
function insideRoundedRect(x, y, size, r) {
  if (r <= 0) return x >= 0 && y >= 0 && x <= size && y <= size;
  const cx = x < r ? r : x > size - r ? size - r : x;
  const cy = y < r ? r : y > size - r ? size - r : y;
  const dx = x - cx;
  const dy = y - cy;
  return dx * dx + dy * dy <= r * r;
}

function hexToRgb(hex) {
  const clean = hex.replace("#", "");
  return [
    parseInt(clean.slice(0, 2), 16),
    parseInt(clean.slice(2, 4), 16),
    parseInt(clean.slice(4, 6), 16),
  ];
}

/**
 * Renders a crisp supersampled RGBA icon PNG matching apps/web/src/app/icon.svg.
 * Uses 4x4 supersampling for smooth rounded corners and crisp mark edges.
 */
function renderIconRgba({ size, bgHex, fgHex, tileRadiusRatio = 0, markScale = 1 }) {
  const samples = size >= 512 ? 2 : 4;
  const invTotal = 1 / (samples * samples);
  const bg = bgHex ? hexToRgb(bgHex) : null;
  const fg = hexToRgb(fgHex);
  const radius = size * tileRadiusRatio;
  const markSize = size * markScale;
  const offset = (size - markSize) / 2;

  const rgba = Buffer.alloc(size * size * 4);

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let rAcc = 0;
      let gAcc = 0;
      let bAcc = 0;
      let aAcc = 0;

      for (let sy = 0; sy < samples; sy++) {
        for (let sx = 0; sx < samples; sx++) {
          const px = x + (sx + 0.5) / samples;
          const py = y + (sy + 0.5) / samples;

          const inTile = bg ? insideRoundedRect(px, py, size, radius) : true;
          if (!inTile) continue;

          const mx = ((px - offset) / markSize) * 36;
          const my = ((py - offset) / markSize) * 36;
          const inMark = insideStepfieldMark(mx, my);

          if (inMark) {
            rAcc += fg[0];
            gAcc += fg[1];
            bAcc += fg[2];
            aAcc += 255;
          } else if (bg) {
            rAcc += bg[0];
            gAcc += bg[1];
            bAcc += bg[2];
            aAcc += 255;
          }
        }
      }

      const idx = (y * size + x) * 4;
      const a = aAcc * invTotal;
      if (a > 0) {
        // Un-premultiply RGB for clean PNG alpha
        const scale = 255 / aAcc;
        rgba[idx] = Math.round(rAcc * scale);
        rgba[idx + 1] = Math.round(gAcc * scale);
        rgba[idx + 2] = Math.round(bAcc * scale);
        rgba[idx + 3] = Math.round(a);
      }
    }
  }
  return rgba;
}

/** Encodes PNG buffers into a valid multi-size Windows/browser .ico file. */
function encodeIco(entries) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0); // reserved
  header.writeUInt16LE(1, 2); // type: ICO
  header.writeUInt16LE(entries.length, 4);

  const dirEntries = [];
  let offset = 6 + entries.length * 16;
  for (const { size, png } of entries) {
    const dir = Buffer.alloc(16);
    dir[0] = size >= 256 ? 0 : size; // 0 represents 256px
    dir[1] = size >= 256 ? 0 : size;
    dir[2] = 0; // palette count
    dir[3] = 0; // reserved
    dir.writeUInt16LE(1, 4); // planes
    dir.writeUInt16LE(32, 6); // bpp
    dir.writeUInt32LE(png.length, 8);
    dir.writeUInt32LE(offset, 12);
    dirEntries.push(dir);
    offset += png.length;
  }
  return Buffer.concat([header, ...dirEntries, ...entries.map((e) => e.png)]);
}

function makePng(opts) {
  return encodePng(opts.size, opts.size, renderIconRgba(opts));
}

mkdirSync(BRAND_DIR, { recursive: true });
mkdirSync(WEB_APP_DIR, { recursive: true });
mkdirSync(CONSOLE_PUB_DIR, { recursive: true });

// Exact tile ratio from apps/web/src/app/icon.svg (rx=10/64, mark=36/64)
const TILE_RADIUS = 10 / 64;
const TILE_MARK_SCALE = 36 / 64;
const DARK_HEX = "#0B0B0A";
const LIGHT_HEX = "#F5F2EC";

// 1. Dark tile PNGs (default brand icon for OAuth apps, GitHub, Vercel, Google, etc.)
const darkSizes = [1024, 512, 256, 192, 180, 64, 48, 32, 16];
const darkPngBySize = new Map();
for (const size of darkSizes) {
  const png = makePng({
    size,
    bgHex: DARK_HEX,
    fgHex: LIGHT_HEX,
    tileRadiusRatio: TILE_RADIUS,
    markScale: TILE_MARK_SCALE,
  });
  darkPngBySize.set(size, png);
  if ([1024, 512, 256, 192, 180].includes(size)) {
    writeFileSync(resolve(BRAND_DIR, `stepfield-icon-dark-${size}.png`), png);
  }
}

// 2. Light tile PNG (for dark-only upload slots or light documents)
writeFileSync(
  resolve(BRAND_DIR, "stepfield-icon-light-1024.png"),
  makePng({
    size: 1024,
    bgHex: LIGHT_HEX,
    fgHex: DARK_HEX,
    tileRadiusRatio: TILE_RADIUS,
    markScale: TILE_MARK_SCALE,
  }),
);

// 3. Transparent standalone marks (HD 1024px)
writeFileSync(
  resolve(BRAND_DIR, "stepfield-mark-white-1024.png"),
  makePng({ size: 1024, bgHex: null, fgHex: LIGHT_HEX, markScale: 1 }),
);
writeFileSync(
  resolve(BRAND_DIR, "stepfield-mark-dark-1024.png"),
  makePng({ size: 1024, bgHex: null, fgHex: DARK_HEX, markScale: 1 }),
);

// 4. Multi-size favicon.ico (16, 32, 48, 256)
const ico = encodeIco(
  [16, 32, 48, 256].map((size) => ({ size, png: darkPngBySize.get(size) })),
);
writeFileSync(resolve(BRAND_DIR, "favicon.ico"), ico);
writeFileSync(resolve(WEB_APP_DIR, "favicon.ico"), ico);
writeFileSync(resolve(CONSOLE_PUB_DIR, "favicon.ico"), ico);

// 5. Apple Touch Icons (180x180)
const appleIcon = darkPngBySize.get(180);
writeFileSync(resolve(WEB_APP_DIR, "apple-icon.png"), appleIcon);
writeFileSync(resolve(CONSOLE_PUB_DIR, "apple-touch-icon.png"), appleIcon);

// 6. Clean vector SVGs alongside PNGs
writeFileSync(
  resolve(BRAND_DIR, "stepfield-icon-dark.svg"),
  `<svg width="512" height="512" viewBox="0 0 64 64" fill="none" xmlns="http://www.w3.org/2000/svg" shape-rendering="crispEdges">
  <rect width="64" height="64" rx="10" fill="${DARK_HEX}"/>
  <g transform="translate(14 14)">
    <path d="M0 0H36V12H22V16H10V20H0V0Z" fill="${LIGHT_HEX}"/>
    <path d="M36 36H0V24H14V20H26V16H36V36Z" fill="${LIGHT_HEX}"/>
  </g>
</svg>
`,
);
writeFileSync(
  resolve(BRAND_DIR, "stepfield-mark-white.svg"),
  `<svg width="512" height="512" viewBox="0 0 36 36" fill="none" xmlns="http://www.w3.org/2000/svg" shape-rendering="crispEdges">
  <path d="M0 0H36V12H22V16H10V20H0V0Z" fill="${LIGHT_HEX}"/>
  <path d="M36 36H0V24H14V20H26V16H36V36Z" fill="${LIGHT_HEX}"/>
</svg>
`,
);
writeFileSync(
  resolve(BRAND_DIR, "stepfield-mark-dark.svg"),
  `<svg width="512" height="512" viewBox="0 0 36 36" fill="none" xmlns="http://www.w3.org/2000/svg" shape-rendering="crispEdges">
  <path d="M0 0H36V12H22V16H10V20H0V0Z" fill="${DARK_HEX}"/>
  <path d="M36 36H0V24H14V20H26V16H36V36Z" fill="${DARK_HEX}"/>
</svg>
`,
);

console.log("[brand] Generated HD PNGs, ICOs, Apple touch icons, and SVGs.");
