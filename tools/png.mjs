// A minimal PNG encoder over node:zlib.
//
// Why not sharp / node-canvas / jimp: we need exactly one thing — write an
// RGBA buffer out as an opaque 8-bit PNG. sharp is a native build step inside
// the Docker build stage; jimp is ~40 transitive packages. This is 90 lines
// against a format that has not changed since 1996.
//
// Colour type 6 (RGBA), bit depth 8, no interlacing, filter type 0 (None) on
// every scanline. Our images are flat colour and large solid areas, which zlib
// already handles well; adaptive filtering would buy a few percent on files
// that are a few kB to begin with.

import { deflateSync } from 'node:zlib';

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

const CRC_TABLE = (() => {
  const table = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c;
  }
  return table;
})();

function crc32(buf) {
  let c = -1;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ -1) >>> 0;
}

function chunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);

  const typeBytes = Buffer.from(type, 'ascii');
  const body = Buffer.concat([typeBytes, data]);

  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body), 0);

  return Buffer.concat([length, body, crc]);
}

/**
 * Encode an RGBA pixel buffer as a PNG.
 *
 * @param {number} width
 * @param {number} height
 * @param {Uint8ClampedArray|Uint8Array|Buffer} rgba  width*height*4 bytes
 * @returns {Buffer}
 */
export function encodePng(width, height, rgba) {
  if (!Number.isInteger(width) || width <= 0) {
    throw new Error(`encodePng: bad width ${width}`);
  }
  if (!Number.isInteger(height) || height <= 0) {
    throw new Error(`encodePng: bad height ${height}`);
  }
  const expected = width * height * 4;
  if (rgba.length !== expected) {
    throw new Error(
      `encodePng: expected ${expected} bytes for ${width}x${height}, got ${rgba.length}`,
    );
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // colour type: RGBA
  ihdr[10] = 0; // compression: deflate
  ihdr[11] = 0; // filter method: adaptive
  ihdr[12] = 0; // interlace: none

  // Prefix each scanline with its filter byte (0 = None).
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  const src = Buffer.from(rgba.buffer ?? rgba, rgba.byteOffset ?? 0, rgba.length);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0;
    src.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }

  return Buffer.concat([
    SIGNATURE,
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/**
 * Read back an encoded PNG's header. Used by the tests and by verify-dist to
 * confirm the emitted icons are the dimensions the manifest claims — a
 * mismatch there makes iOS silently fall back to a screenshot-derived icon.
 *
 * @param {Buffer} buf
 * @returns {{width:number, height:number, bitDepth:number, colorType:number}}
 */
export function readPngHeader(buf) {
  if (buf.length < 33 || !buf.subarray(0, 8).equals(SIGNATURE)) {
    throw new Error('readPngHeader: not a PNG');
  }
  if (buf.subarray(12, 16).toString('ascii') !== 'IHDR') {
    throw new Error('readPngHeader: first chunk is not IHDR');
  }
  return {
    width: buf.readUInt32BE(16),
    height: buf.readUInt32BE(20),
    bitDepth: buf[24],
    colorType: buf[25],
  };
}
