import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import sharp from 'sharp';

const CANVAS_SIZE = 512;
const BASELINE_Y = 485;
const CENTER_X = 256;
const STANDING_TARGET_H = 350;
const STANDING_MAX_W = 440;
const SLEEP_MAX_H = 240;
const SLEEP_MAX_W = 360;

const CELL_ROLES = [
  'idle',
  'blink',
  'happy',
  'pet',
  'eat',
  'notify',
  'peek',
  'walk',
  'sleep',
];

function colorDistance(r1, g1, b1, r2, g2, b2) {
  const dr = r1 - r2;
  const dg = g1 - g2;
  const db = b1 - b2;
  return Math.sqrt(dr * dr + dg * dg + db * db);
}

function isGreenDominant(r, g, b) {
  return g >= 120 && g - Math.max(r, b) >= 42;
}

function detectChromaGreenMode(r, g, b) {
  return g >= 140 && g - Math.max(r, b) >= 50;
}

function keyBackground(rgba, width, height) {
  const sampleCoords = [
    [1, 1],
    [width - 2, 1],
    [1, height - 2],
    [width - 2, height - 2],
  ];
  let sumR = 0;
  let sumG = 0;
  let sumB = 0;
  for (const [sx, sy] of sampleCoords) {
    const idx = (Math.max(0, sy) * width + Math.max(0, sx)) * 4;
    sumR += rgba[idx];
    sumG += rgba[idx + 1];
    sumB += rgba[idx + 2];
  }
  const bgR = Math.round(sumR / sampleCoords.length);
  const bgG = Math.round(sumG / sampleCoords.length);
  const bgB = Math.round(sumB / sampleCoords.length);
  const greenMode = detectChromaGreenMode(bgR, bgG, bgB);

  const visited = new Uint8Array(width * height);
  const queue = new Int32Array(width * height);
  let qHead = 0;
  let qTail = 0;

  const isBgPixel = (pixelIdx) => {
    const off = pixelIdx * 4;
    const r = rgba[off];
    const g = rgba[off + 1];
    const b = rgba[off + 2];
    const a = rgba[off + 3];
    if (a < 16) return true;
    const dist = colorDistance(r, g, b, bgR, bgG, bgB);
    if (greenMode) {
      return dist <= 115 || (isGreenDominant(r, g, b) && dist <= 165);
    }
    return dist <= 34;
  };

  const enqueue = (x, y) => {
    if (x < 0 || x >= width || y < 0 || y >= height) return;
    const pIdx = y * width + x;
    if (visited[pIdx]) return;
    if (!isBgPixel(pIdx)) return;
    visited[pIdx] = 1;
    queue[qTail++] = pIdx;
  };

  for (let x = 0; x < width; x++) {
    enqueue(x, 0);
    enqueue(x, height - 1);
  }
  for (let y = 1; y < height - 1; y++) {
    enqueue(0, y);
    enqueue(width - 1, y);
  }

  while (qHead < qTail) {
    const pIdx = queue[qHead++];
    const x = pIdx % width;
    const y = (pIdx - x) / width;
    enqueue(x - 1, y);
    enqueue(x + 1, y);
    enqueue(x, y - 1);
    enqueue(x, y + 1);
  }

  const out = Buffer.from(rgba);
  const removed = Uint8Array.from(visited);
  for (let i = 0; i < width * height; i++) {
    if (visited[i]) {
      out[i * 4 + 3] = 0;
      continue;
    }
    if (greenMode) {
      const off = i * 4;
      const r = rgba[off];
      const g = rgba[off + 1];
      const b = rgba[off + 2];
      // Also clear enclosed chroma-key green holes (e.g., OK finger loop / under-arm gaps).
      if (g >= 135 && g - Math.max(r, b) >= 52) {
        out[off + 3] = 0;
        removed[i] = 1;
      }
    }
  }

  // Soft edge feathering + green spill neutralization on boundary pixels.
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const i = y * width + x;
      const off = i * 4;
      if (out[off + 3] === 0) continue;
      let bgNeighbors = 0;
      if (removed[i - 1]) bgNeighbors++;
      if (removed[i + 1]) bgNeighbors++;
      if (removed[i - width]) bgNeighbors++;
      if (removed[i + width]) bgNeighbors++;
      if (bgNeighbors === 0) continue;

      const r = out[off];
      const g = out[off + 1];
      const b = out[off + 2];
      if (greenMode) {
        const cap = Math.max(r, b);
        if (g > cap) out[off + 1] = cap;
        if (isGreenDominant(r, g, b)) {
          out[off + 3] = Math.round(out[off + 3] * (bgNeighbors >= 2 ? 0.2 : 0.45));
        } else if (bgNeighbors >= 2) {
          out[off + 3] = Math.round(out[off + 3] * 0.72);
        }
      } else if (bgNeighbors >= 2 && colorDistance(r, g, b, bgR, bgG, bgB) <= 65) {
        out[off + 3] = Math.round(out[off + 3] * 0.65);
      }
    }
  }

  return out;
}

function opaqueBoundingBox(rgba, width, height) {
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const a = rgba[(y * width + x) * 4 + 3];
      if (a >= 24) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < minX || maxY < minY) return null;
  return { left: minX, top: minY, width: maxX - minX + 1, height: maxY - minY + 1 };
}

async function normalizeCellToCanvas(rgba, width, height, role, offsetY = 0, flipHorizontal = false) {
  const box = opaqueBoundingBox(rgba, width, height);
  if (!box) {
    throw new Error(`Cell "${role}" appears completely empty after background keying.`);
  }
  const maxH = role === 'sleep' ? SLEEP_MAX_H : STANDING_TARGET_H;
  const maxW = role === 'sleep' ? SLEEP_MAX_W : STANDING_MAX_W;
  const scale = Math.min(maxW / box.width, maxH / box.height);
  const scaledW = Math.max(1, Math.round(box.width * scale));
  const scaledH = Math.max(1, Math.round(box.height * scale));

  let sprite = sharp(rgba, { raw: { width, height, channels: 4 } })
    .extract(box)
    .resize(scaledW, scaledH, { kernel: 'lanczos3' });
  if (flipHorizontal) sprite = sprite.flop();
  const spritePng = await sprite.png().toBuffer();

  const left = Math.max(0, Math.min(CANVAS_SIZE - scaledW, Math.round(CENTER_X - scaledW / 2)));
  const top = Math.max(0, Math.min(CANVAS_SIZE - scaledH, Math.round(BASELINE_Y - scaledH + offsetY)));

  return sharp({
    create: {
      width: CANVAS_SIZE,
      height: CANVAS_SIZE,
      channels: 4,
      background: { r: 0, g: 0, b: 0, alpha: 0 },
    },
  })
    .composite([{ input: spritePng, left, top }])
    .png()
    .toBuffer();
}

async function renderContactPreview(poseBuffers, previewPath) {
  const thumbSize = 240;
  const composites = await Promise.all(
    CELL_ROLES.map(async (role, idx) => {
      const col = idx % 3;
      const row = Math.floor(idx / 3);
      const resized = await sharp(poseBuffers[role]).resize(thumbSize, thumbSize).png().toBuffer();
      return { input: resized, left: col * thumbSize, top: row * thumbSize };
    }),
  );
  await sharp({
    create: {
      width: thumbSize * 3,
      height: thumbSize * 3,
      channels: 4,
      background: { r: 244, g: 246, b: 250, alpha: 255 },
    },
  })
    .composite(composites)
    .png()
    .toFile(previewPath);
}

async function main() {
  const inputPath = process.argv[2];
  const outputDir = process.argv[3];
  if (!inputPath || !outputDir) {
    console.error('Usage: node tools/slice-skin-sheet.mjs <input-sheet-image> <output-dir>');
    process.exit(1);
  }

  const resolvedInput = path.resolve(inputPath);
  const resolvedOut = path.resolve(outputDir);
  const meta = await sharp(resolvedInput).metadata();
  if (!meta.width || !meta.height) throw new Error('Unable to read sheet dimensions.');

  const cellW = Math.floor(meta.width / 3);
  const cellH = Math.floor(meta.height / 3);
  const trimX = Math.max(2, Math.floor(cellW * 0.02));
  const trimY = Math.max(2, Math.floor(cellH * 0.02));
  const cropW = cellW - trimX * 2;
  const cropH = cellH - trimY * 2;

  const keyedCells = {};
  for (let idx = 0; idx < CELL_ROLES.length; idx++) {
    const role = CELL_ROLES[idx];
    const col = idx % 3;
    const row = Math.floor(idx / 3);
    const left = col * cellW + trimX;
    const top = row * cellH + trimY;
    const { data, info } = await sharp(resolvedInput)
      .extract({ left, top, width: cropW, height: cropH })
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    keyedCells[role] = { rgba: keyBackground(data, info.width, info.height), width: info.width, height: info.height };
  }

  await mkdir(path.join(resolvedOut, 'core-ip'), { recursive: true });
  const writeFrame = async (rel, buf) => {
    const target = path.join(resolvedOut, rel);
    await writeFile(target, buf);
  };

  const renderPose = (role, offsetY = 0, flip = false) => {
    const cell = keyedCells[role];
    return normalizeCellToCanvas(cell.rgba, cell.width, cell.height, role, offsetY, flip);
  };

  const basePoses = {};
  for (const role of CELL_ROLES) {
    basePoses[role] = await renderPose(role, 0, false);
  }

  await writeFrame('core-ip/core-ip.png', basePoses.idle);

  for (const [i, dy] of [0, -1, 0, 1].entries()) {
    await writeFrame(`idle-0${i + 1}.png`, dy === 0 ? basePoses.idle : await renderPose('idle', dy));
  }

  await writeFrame('blink-01.png', basePoses.idle);
  await writeFrame('blink-02.png', basePoses.blink);
  await writeFrame('blink-03.png', basePoses.blink);
  await writeFrame('blink-04.png', basePoses.blink);
  await writeFrame('blink-05.png', basePoses.idle);

  for (const [i, dy] of [0, -6, -12, -6, 0].entries()) {
    await writeFrame(`happy-0${i + 1}.png`, dy === 0 ? basePoses.happy : await renderPose('happy', dy));
  }
  for (const [i, dy] of [0, -3, -5, -3, 0].entries()) {
    await writeFrame(`pet-0${i + 1}.png`, dy === 0 ? basePoses.pet : await renderPose('pet', dy));
  }
  for (const [i, dy] of [0, -3, 0, -3, 0].entries()) {
    await writeFrame(`eat-0${i + 1}.png`, dy === 0 ? basePoses.eat : await renderPose('eat', dy));
  }
  for (const [i, dy] of [0, -4, -6, -3, 0].entries()) {
    await writeFrame(`notify-0${i + 1}.png`, dy === 0 ? basePoses.notify : await renderPose('notify', dy));
  }
  for (const [i, dy] of [0, -2, -4, -2, 0].entries()) {
    await writeFrame(`peek-0${i + 1}.png`, dy === 0 ? basePoses.peek : await renderPose('peek', dy));
  }
  for (const [i, dy] of [0, -6, -3, 0, -6, -3].entries()) {
    await writeFrame(`walk-right-0${i + 1}.png`, dy === 0 ? basePoses.walk : await renderPose('walk', dy, false));
    await writeFrame(`walk-left-0${i + 1}.png`, await renderPose('walk', dy, true));
  }
  for (const [i, dy] of [0, 0, -1, -1, 0, 0].entries()) {
    await writeFrame(`sleep-0${i + 1}.png`, dy === 0 ? basePoses.sleep : await renderPose('sleep', dy));
  }

  const baseName = path.basename(resolvedOut);
  const parentDir = path.dirname(resolvedOut);
  const singlePath = path.join(parentDir, `${baseName}-single.png`);
  const previewPath = path.join(parentDir, `${baseName}-preview.png`);
  await writeFile(singlePath, basePoses.idle);
  await renderContactPreview(basePoses, previewPath);

  console.log(JSON.stringify({
    ok: true,
    outputDir: resolvedOut,
    singleImage: singlePath,
    previewImage: previewPath,
    framesWritten: 50,
  }, null, 2));
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
