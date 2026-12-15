export const ALPHA_MASK_SIZE = 128;

export function buildAlphaMaskFromRgba(
  rgba: Uint8ClampedArray | Uint8Array,
  srcWidth: number,
  srcHeight: number,
  maskSize = ALPHA_MASK_SIZE,
): Uint8Array {
  const mask = new Uint8Array(maskSize * maskSize);
  for (let my = 0; my < maskSize; my += 1) {
    const sy = Math.min(srcHeight - 1, Math.floor(((my + 0.5) * srcHeight) / maskSize));
    for (let mx = 0; mx < maskSize; mx += 1) {
      const sx = Math.min(srcWidth - 1, Math.floor(((mx + 0.5) * srcWidth) / maskSize));
      mask[my * maskSize + mx] = rgba[(sy * srcWidth + sx) * 4 + 3] ?? 0;
    }
  }
  return mask;
}

export function isOpaqueAtNormalized(
  mask: Uint8Array,
  maskSize: number,
  nx: number,
  ny: number,
  radiusPx = 2,
  threshold = 16,
): boolean {
  if (!Number.isFinite(nx) || !Number.isFinite(ny)) return false;
  if (nx < 0 || nx > 1 || ny < 0 || ny > 1) return false;
  const cx = Math.min(maskSize - 1, Math.max(0, Math.floor(nx * maskSize)));
  const cy = Math.min(maskSize - 1, Math.max(0, Math.floor(ny * maskSize)));
  const y0 = Math.max(0, cy - radiusPx);
  const y1 = Math.min(maskSize - 1, cy + radiusPx);
  const x0 = Math.max(0, cx - radiusPx);
  const x1 = Math.min(maskSize - 1, cx + radiusPx);
  for (let y = y0; y <= y1; y += 1) {
    for (let x = x0; x <= x1; x += 1) {
      if ((mask[y * maskSize + x] ?? 0) >= threshold) return true;
    }
  }
  return false;
}
