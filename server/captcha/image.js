/**
 * Draws the slider puzzle on the server and encodes it as PNG.
 *
 * The browser receives two flattened pictures: the scene with a darkened
 * cut-out, and the piece that was lifted out of it. It never receives the
 * cut-out's horizontal position as a number, a vector path, or a seed it could
 * replay, because every value below comes from the operating system's random
 * source and is thrown away after drawing.
 *
 * No image library: pixels are written into a byte buffer and wrapped in a
 * minimal PNG container (node:zlib for the compressed stream).
 */
import crypto from "node:crypto";
import zlib from "node:zlib";

/** Logical canvas size. The browser scales this box; all answers use these units. */
export const CANVAS = Object.freeze({ width: 300, height: 160 });
/** Bounding box of the piece in logical units. */
export const PIECE = Object.freeze({ width: 54, height: 54 });
/** Pixels drawn per logical unit, so the puzzle stays sharp on dense screens. */
const SCALE = 2;

/** Where the cut-out may sit, so the whole puzzle stays inside the picture. */
export const TARGET_RANGE = Object.freeze({
  minX: 96, // clear of the piece's starting position at x = 0
  maxX: CANVAS.width - PIECE.width - 6,
  minY: 8,
  maxY: CANVAS.height - PIECE.height - 8,
});

function random() {
  return crypto.randomBytes(4).readUInt32BE(0) / 0x1_0000_0000;
}
const between = (low, high) => low + random() * (high - low);

/**
 * True when a point (logical units, relative to the piece box) is inside the
 * jigsaw outline: a square body with a tab on top, a tab on the right, and a
 * notch in the bottom edge.
 */
export function insidePiece(x, y) {
  const inCircle = (cx, cy, r) => (x - cx) ** 2 + (y - cy) ** 2 <= r * r;
  const body = x >= 0 && x < 40 && y >= 14 && y < 54;
  if (inCircle(20, 11, 9) || inCircle(43, 34, 9)) return true;
  return body && !inCircle(20, 55, 7);
}

function hslToRgb(h, s, l) {
  const k = (n) => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  return [Math.round(f(0) * 255), Math.round(f(8) * 255), Math.round(f(4) * 255)];
}

function randomShape(palette) {
  const color = palette[Math.floor(random() * palette.length)];
  const alpha = between(0.72, 0.95);
  const cx = between(-10, CANVAS.width + 10);
  const cy = between(-10, CANVAS.height + 10);
  const kind = Math.floor(random() * 4);
  if (kind === 0) {
    const r = between(12, 44);
    return { color, alpha, contains: (x, y) => (x - cx) ** 2 + (y - cy) ** 2 <= r * r };
  }
  if (kind === 1) {
    const outer = between(18, 46);
    const inner = outer - between(5, 11);
    return {
      color, alpha,
      contains: (x, y) => {
        const d = (x - cx) ** 2 + (y - cy) ** 2;
        return d <= outer * outer && d >= inner * inner;
      },
    };
  }
  const angle = between(0, Math.PI);
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  if (kind === 2) {
    const halfW = between(12, 60);
    const halfH = between(6, 26);
    return {
      color, alpha,
      contains: (x, y) => {
        const dx = x - cx;
        const dy = y - cy;
        return Math.abs(dx * cos + dy * sin) <= halfW && Math.abs(dy * cos - dx * sin) <= halfH;
      },
    };
  }
  const size = between(20, 52);
  return {
    color, alpha,
    contains: (x, y) => {
      const dx = x - cx;
      const dy = y - cy;
      const u = dx * cos + dy * sin;
      const v = dy * cos - dx * sin;
      return v <= size / 2 && v >= -size / 2 && Math.abs(u) <= (size / 2 - v) * 0.6;
    },
  };
}

/** A colourful abstract scene as raw RGB bytes at SCALE pixels per logical unit. */
function renderScene() {
  const width = CANVAS.width * SCALE;
  const height = CANVAS.height * SCALE;
  const baseHue = between(0, 360);
  const palette = [0, 38, 150, 200, 285].map((offset) => hslToRgb(
    (baseHue + offset + between(-12, 12) + 360) % 360,
    between(0.58, 0.86),
    between(0.46, 0.68),
  ));
  const from = hslToRgb((baseHue + 180) % 360, 0.55, 0.78);
  const to = hslToRgb((baseHue + 240) % 360, 0.6, 0.6);
  const angle = between(0, Math.PI * 2);
  const gx = Math.cos(angle);
  const gy = Math.sin(angle);
  const shapes = Array.from({ length: 11 + Math.floor(random() * 4) }, () => randomShape(palette));

  const pixels = Buffer.alloc(width * height * 3);
  for (let py = 0; py < height; py += 1) {
    const y = (py + 0.5) / SCALE;
    for (let px = 0; px < width; px += 1) {
      const x = (px + 0.5) / SCALE;
      const t = Math.max(0, Math.min(1,
        0.5 + ((x - CANVAS.width / 2) * gx + (y - CANVAS.height / 2) * gy) / CANVAS.width));
      let r = from[0] + (to[0] - from[0]) * t;
      let g = from[1] + (to[1] - from[1]) * t;
      let b = from[2] + (to[2] - from[2]) * t;
      for (const shape of shapes) {
        if (!shape.contains(x, y)) continue;
        r += (shape.color[0] - r) * shape.alpha;
        g += (shape.color[1] - g) * shape.alpha;
        b += (shape.color[2] - b) * shape.alpha;
      }
      const at = (py * width + px) * 3;
      pixels[at] = r;
      pixels[at + 1] = g;
      pixels[at + 2] = b;
    }
  }
  return { pixels, width, height };
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buffer) {
  let crc = 0xffffffff;
  for (let i = 0; i < buffer.length; i += 1) crc = CRC_TABLE[(crc ^ buffer[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write(type, 4, "ascii");
  const tail = Buffer.alloc(4);
  tail.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])), 0);
  return Buffer.concat([head, data, tail]);
}

/** Minimal PNG writer: 8-bit RGB (3 channels) or RGBA (4 channels), "Up" row filter. */
export function encodePng({ pixels, width, height, channels }) {
  const stride = width * channels;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y += 1) {
    const out = y * (stride + 1);
    raw[out] = y === 0 ? 0 : 2;
    for (let x = 0; x < stride; x += 1) {
      const value = pixels[y * stride + x];
      raw[out + 1 + x] = y === 0 ? value : (value - pixels[(y - 1) * stride + x]) & 0xff;
    }
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = channels === 4 ? 6 : 2;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", zlib.deflateSync(raw, { level: 6 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

const dataUrl = (png) => `data:image/png;base64,${png.toString("base64")}`;

/**
 * Picks a random position and draws both pictures.
 * @returns {{ targetX: number, pieceY: number, background: string, piece: string }}
 *   targetX stays on the server; the two strings are PNG data URLs.
 */
export function createSliderPuzzle() {
  const targetX = crypto.randomInt(TARGET_RANGE.minX, TARGET_RANGE.maxX + 1);
  const pieceY = crypto.randomInt(TARGET_RANGE.minY, TARGET_RANGE.maxY + 1);
  const scene = renderScene();

  const pieceWidth = PIECE.width * SCALE;
  const pieceHeight = PIECE.height * SCALE;
  const piecePixels = Buffer.alloc(pieceWidth * pieceHeight * 4);
  const border = 1.25; // logical units

  for (let py = 0; py < pieceHeight; py += 1) {
    const y = (py + 0.5) / SCALE;
    for (let px = 0; px < pieceWidth; px += 1) {
      const x = (px + 0.5) / SCALE;
      if (!insidePiece(x, y)) continue;
      const onEdge = !insidePiece(x - border, y) || !insidePiece(x + border, y)
        || !insidePiece(x, y - border) || !insidePiece(x, y + border);
      const sceneAt = ((targetY(pieceY) + py) * scene.width + targetX * SCALE + px) * 3;
      const pieceAt = (py * pieceWidth + px) * 4;
      for (let c = 0; c < 3; c += 1) {
        const original = scene.pixels[sceneAt + c];
        // The piece keeps the picture, slightly lifted, inside a light rim.
        piecePixels[pieceAt + c] = onEdge ? 250 : Math.min(255, original * 1.06 + 8);
        // The gap it leaves is the same picture darkened, inside a pale rim.
        scene.pixels[sceneAt + c] = onEdge ? Math.min(255, original * 0.5 + 110) : original * 0.42;
      }
      piecePixels[pieceAt + 3] = 255;
    }
  }

  return {
    targetX,
    pieceY,
    background: dataUrl(encodePng({ ...scene, channels: 3 })),
    piece: dataUrl(encodePng({ pixels: piecePixels, width: pieceWidth, height: pieceHeight, channels: 4 })),
  };
}

function targetY(pieceY) {
  return pieceY * SCALE;
}
