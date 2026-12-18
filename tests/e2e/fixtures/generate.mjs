// Generates valid RGBA PNGs for the E2E fixture folder and copies the
// committed HEIC fixtures into it (PT-23).
//
// The app is launched with this folder as a CLI argument (see wdio.conf.js)
// and the spec asserts on the rendered viewer. Generating the PNG fixtures at
// test time keeps binary assets out of the repo and makes the test fully
// reproducible. HEIC cannot be synthesized in pure Node — the tiny fixtures
// in fixtures/heic/ are committed binaries (see their README) and are copied
// on every run, because this script wipes the fixture folder. Run via the
// `pretest:e2e` npm hook.
//
// Pure Node (fs + zlib), no dependencies.

import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync, rmSync, readdirSync, copyFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { deflateSync } from "node:zlib";

const __dirname = dirname(fileURLToPath(import.meta.url));
const FIXTURE_DIR = join(__dirname, "..", ".fixtures", "photos");

// --- CRC-32 (ISO 3309, as used by PNG chunks) --------------------------
let CRC_TABLE = null;
function crc32(buf) {
  if (!CRC_TABLE) {
    CRC_TABLE = new Int32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      CRC_TABLE[n] = c;
    }
  }
  let crc = -1;
  for (let i = 0; i < buf.length; i++) {
    crc = (crc >>> 8) ^ CRC_TABLE[(crc ^ buf[i]) & 0xff];
  }
  return (crc ^ -1) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, "ascii");
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

/** Creates a `width` x `height` RGBA PNG with a solid color. */
function makePng(width, height, [r, g, b]) {
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // color type: RGBA
  ihdr[10] = 0; // compression
  ihdr[11] = 0; // filter
  ihdr[12] = 0; // interlace

  const stride = width * 4 + 1;
  const raw = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    const rowStart = y * stride;
    raw[rowStart] = 0; // filter: none
    for (let x = 0; x < width; x++) {
      const off = rowStart + 1 + x * 4;
      raw[off] = r;
      raw[off + 1] = g;
      raw[off + 2] = b;
      raw[off + 3] = 255;
    }
  }

  return Buffer.concat([
    signature,
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

// --- Fixture -------------------------------------------------------------
// Bigger than the 1280x800 window — at fit the image exactly fills the
// height, so a single zoom step overflows and the grab hand (move mode) is
// exercised. Tiny fixtures can never overflow even at max zoom (10x).
const FIXTURES = [
  { name: "photo1.png", rgb: [210, 70, 70], width: 2000, height: 1500 },
  { name: "photo2.png", rgb: [70, 160, 70], width: 2000, height: 1500 },
  { name: "photo3.png", rgb: [70, 100, 210], width: 2000, height: 1500 },
];

rmSync(FIXTURE_DIR, { recursive: true, force: true });
mkdirSync(FIXTURE_DIR, { recursive: true });
for (const { name, rgb, width, height } of FIXTURES) {
  const file = join(FIXTURE_DIR, name);
  writeFileSync(file, makePng(width, height, rgb));
}

// HEIC fixtures (PT-23): committed binaries in fixtures/heic/ — pure Node
// cannot synthesize HEIC. Copied on every run because the folder was wiped.
const HEIC_DIR = join(__dirname, "heic");
const heicFiles = readdirSync(HEIC_DIR).filter((f) => f.endsWith(".heic"));
for (const name of heicFiles) {
  copyFileSync(join(HEIC_DIR, name), join(FIXTURE_DIR, name));
}

const digest = createHash("sha256");
for (const { name } of FIXTURES) {
  digest.update(name);
}

console.log(
  `Fixture created at ${FIXTURE_DIR} (${FIXTURES.length + heicFiles.length} images: ${FIXTURES.length} PNG + ${heicFiles.length} HEIC, sha256:${digest.digest("hex").slice(0, 12)})`,
);
