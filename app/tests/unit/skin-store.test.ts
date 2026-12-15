import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { SkinStore } from '../../src/main/skin-store';

const MINI_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

test('SkinStore imports single image, folder pack, validates files, and clears cleanly', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'pet-skin-store-'));
  const srcDir = path.join(dir, 'src');
  const userDataDir = path.join(dir, 'userData');
  await mkdir(srcDir, { recursive: true });
  await mkdir(userDataDir, { recursive: true });
  try {
    const store = new SkinStore(userDataDir);
    assert.equal((await store.getInfo()).hasCustom, false);

    // Reject unsupported extension
    const badFile = path.join(srcDir, 'bad.txt');
    await writeFile(badFile, 'not an image', 'utf8');
    await assert.rejects(() => store.importImage(badFile), /PNG|WebP/);

    // Reject oversized > 5MB
    const bigPng = path.join(srcDir, 'huge.png');
    await writeFile(bigPng, Buffer.alloc(5 * 1024 * 1024 + 10));
    await assert.rejects(() => store.importImage(bigPng), /5MB/);

    // Single image import
    const singlePng = path.join(srcDir, 'my-avatar.png');
    await writeFile(singlePng, MINI_PNG);
    const singleInfo = await store.importImage(singlePng);
    assert.equal(singleInfo.hasCustom, true);
    assert.equal(singleInfo.mode, 'single');
    assert.equal(singleInfo.label, 'my-avatar.png');

    const singleAssets = await store.loadAssets();
    assert.equal(singleAssets.hasCustom, true);
    assert.match(singleAssets.fallbackDataUrl ?? '', /^data:image\/png;base64,/);

    // Folder pack import
    const packDir = path.join(srcDir, 'pack');
    await mkdir(path.join(packDir, 'core-ip'), { recursive: true });
    await writeFile(path.join(packDir, 'idle-01.png'), MINI_PNG);
    await writeFile(path.join(packDir, 'happy-01.webp'), MINI_PNG);
    await writeFile(path.join(packDir, 'core-ip', 'core-ip.png'), MINI_PNG);

    const packInfo = await store.importFolder(packDir, ['idle-01.png', 'happy-01.png', 'core-ip/core-ip.png', 'sleep-01.png']);
    assert.equal(packInfo.hasCustom, true);
    assert.equal(packInfo.mode, 'pack');
    assert.equal(packInfo.frameCount, 3);

    const packAssets = await store.loadAssets();
    assert.equal(packAssets.hasCustom, true);
    assert.ok(packAssets.frames['idle-01.png']?.startsWith('data:image/png;base64,'));
    assert.ok(packAssets.frames['happy-01.png']?.startsWith('data:image/webp;base64,'));
    assert.ok(packAssets.frames['core-ip/core-ip.png']?.startsWith('data:image/png;base64,'));

    // Clear
    const cleared = await store.clear();
    assert.equal(cleared.hasCustom, false);
    assert.equal((await store.loadAssets()).hasCustom, false);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
