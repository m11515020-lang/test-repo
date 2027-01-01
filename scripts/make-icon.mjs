#!/usr/bin/env node
/**
 * Build the Windows icon (.ico) and the PNG sizes Electron/NSIS need from one
 * master image (build-assets/app-icon.png).
 *
 * The .ico holds PNG-compressed entries (supported by Windows Vista and later),
 * at the six sizes Windows actually asks for, so the shell picks a crisp variant
 * for the taskbar, Explorer and Alt-Tab.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const source = path.join(root, 'build-assets', 'app-icon.png');
const outDir = path.join(root, 'build-assets');
const SIZES = [256, 128, 64, 48, 32, 16];

if (!fs.existsSync(source)) {
  console.error(`[icon] master image missing: ${source}`);
  process.exit(1);
}

async function pngBuffers() {
  const buffers = [];
  for (const size of SIZES) {
    buffers.push({ size, data: await sharp(source).resize(size, size, { fit: 'cover' }).png().toBuffer() });
  }
  return buffers;
}

/** Assemble an ICO container from PNG payloads. */
function buildIco(entries) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0); // reserved
  header.writeUInt16LE(1, 2); // type: icon
  header.writeUInt16LE(entries.length, 4);

  const directory = Buffer.alloc(16 * entries.length);
  let offset = 6 + directory.length;
  entries.forEach((entry, index) => {
    const base = index * 16;
    directory.writeUInt8(entry.size >= 256 ? 0 : entry.size, base + 0); // width (0 = 256)
    directory.writeUInt8(entry.size >= 256 ? 0 : entry.size, base + 1); // height
    directory.writeUInt8(0, base + 2); // palette
    directory.writeUInt8(0, base + 3); // reserved
    directory.writeUInt16LE(1, base + 4); // color planes
    directory.writeUInt16LE(32, base + 6); // bits per pixel
    directory.writeUInt32LE(entry.data.length, base + 8);
    directory.writeUInt32LE(offset, base + 12);
    offset += entry.data.length;
  });

  return Buffer.concat([header, directory, ...entries.map((e) => e.data)]);
}

async function main() {
  const entries = await pngBuffers();
  const ico = buildIco(entries);
  fs.writeFileSync(path.join(outDir, 'icon.ico'), ico);
  fs.writeFileSync(path.join(outDir, 'icon.png'), entries[0].data); // 256×256 for Linux
  fs.writeFileSync(path.join(outDir, 'icon-512.png'), await sharp(source).resize(512, 512).png().toBuffer());
  console.log(`[icon] wrote icon.ico (${SIZES.join(', ')}) + icon.png + icon-512.png`);
}

main().catch((err) => {
  console.error('[icon] failed:', err.message);
  process.exit(1);
});
