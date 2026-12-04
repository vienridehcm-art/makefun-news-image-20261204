// main.ts — news-image-20261204 entrypoint (Node 22, stdlib only, no network).
//
// Validates entry.png (PNG signature, size <= 1 MiB, dimensions <= 1024x1024,
// every chunk CRC32-verified, file ends exactly at IEND) and copies it to
// $MAKEFUN_OUTPUT_DIR/entry.png. Running it twice writes identical bytes.

import { createHash } from 'node:crypto';
import { copyFileSync, mkdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const MAX_BYTES = 1024 * 1024; // 1 MiB
const MAX_DIM = 1024;
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

// CRC-32 (IEEE 802.3, polynomial 0xEDB88320), table generated at startup.
const CRC_TABLE: Uint32Array = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function fail(message: string): never {
  throw new Error(`entry.png validation failed: ${message}`);
}

function main(): void {
  const outDir = process.env.MAKEFUN_OUTPUT_DIR;
  if (!outDir) {
    throw new Error('MAKEFUN_OUTPUT_DIR is not set');
  }

  const here = dirname(fileURLToPath(import.meta.url));
  const src = join(here, 'entry.png');
  const stat = statSync(src);
  if (stat.size > MAX_BYTES) {
    fail(`size ${stat.size} bytes exceeds ${MAX_BYTES} bytes`);
  }

  const png = readFileSync(src);
  if (png.length < 8 || !png.subarray(0, 8).equals(PNG_SIGNATURE)) {
    fail('bad PNG signature');
  }

  // Walk the chunk stream: length (4 BE) + type (4) + data + CRC (4).
  let offset = 8;
  let chunkCount = 0;
  let width = 0;
  let height = 0;
  let sawIEND = false;
  while (offset < png.length) {
    if (offset + 8 > png.length) {
      fail(`truncated chunk header at offset ${offset}`);
    }
    const length = png.readUInt32BE(offset);
    const type = png.subarray(offset + 4, offset + 8).toString('latin1');
    const dataStart = offset + 8;
    const dataEnd = dataStart + length;
    if (dataEnd + 4 > png.length) {
      fail(`truncated ${type} chunk at offset ${offset}`);
    }
    const storedCrc = png.readUInt32BE(dataEnd);
    const actualCrc = crc32(Buffer.concat([png.subarray(offset + 4, offset + 8), png.subarray(dataStart, dataEnd)]));
    if (storedCrc !== actualCrc) {
      fail(`${type} chunk CRC mismatch at offset ${offset}`);
    }
    if (chunkCount === 0) {
      if (type !== 'IHDR') {
        fail(`first chunk is ${type}, expected IHDR`);
      }
      if (length !== 13) {
        fail(`IHDR length ${length}, expected 13`);
      }
      width = png.readUInt32BE(dataStart);
      height = png.readUInt32BE(dataStart + 4);
      if (width > MAX_DIM || height > MAX_DIM) {
        fail(`dimensions ${width}x${height} exceed ${MAX_DIM}x${MAX_DIM}`);
      }
    }
    chunkCount++;
    offset = dataEnd + 4;
    if (type === 'IEND') {
      if (length !== 0) {
        fail(`IEND length ${length}, expected 0`);
      }
      sawIEND = true;
      break;
    }
  }
  if (!sawIEND) {
    fail('no IEND chunk found');
  }
  if (offset !== png.length) {
    fail(`${png.length - offset} trailing byte(s) after IEND`);
  }

  const dest = join(outDir, 'entry.png');
  mkdirSync(outDir, { recursive: true });
  copyFileSync(src, dest);
  const sha256 = createHash('sha256').update(png).digest('hex');
  console.log(`entry.png OK: ${width}x${height}, ${stat.size} bytes, ${chunkCount} chunks CRC-verified, sha256 ${sha256}, copied to ${dest}`);
}

main();
