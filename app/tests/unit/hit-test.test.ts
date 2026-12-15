import test from 'node:test';
import assert from 'node:assert/strict';
import { buildAlphaMaskFromRgba, isOpaqueAtNormalized } from '../../src/renderer/pet/hit-test';

test('Alpha hit-test distinguishes transparent background from opaque subject', () => {
  const rgba = new Uint8Array(4 * 4 * 4);
  const idx = (2 * 4 + 2) * 4;
  rgba[idx + 3] = 255;
  const mask = buildAlphaMaskFromRgba(rgba, 4, 4, 4);
  assert.equal(isOpaqueAtNormalized(mask, 4, 0.05, 0.05, 0, 16), false);
  assert.equal(isOpaqueAtNormalized(mask, 4, 0.6, 0.6, 0, 16), true);
  assert.equal(isOpaqueAtNormalized(mask, 4, 0.35, 0.35, 1, 16), true);
});
