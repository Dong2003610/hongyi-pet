import { copyFile, mkdir, readdir, readFile, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import type { CustomSkinAssets, CustomSkinInfo } from '../shared/contracts';
import { atomicWriteJson } from './persistence';

const MAX_SKIN_FILE_BYTES = 5 * 1024 * 1024;
const ALLOWED_EXTS = new Set(['.png', '.webp']);

interface SkinMeta {
  mode: 'single' | 'pack';
  label: string;
  updatedAt: string;
  fallbackFile?: string;
  frameFiles: Record<string, string>;
}

function mimeForFile(filePath: string): string {
  return path.extname(filePath).toLowerCase() === '.webp' ? 'image/webp' : 'image/png';
}

function sanitizeExt(filePath: string): string | undefined {
  const ext = path.extname(filePath).toLowerCase();
  return ALLOWED_EXTS.has(ext) ? ext : undefined;
}

async function assertValidImageFile(sourcePath: string): Promise<string> {
  const ext = sanitizeExt(sourcePath);
  if (!ext) {
    throw new Error('仅支持 PNG 或 WebP 格式的图片文件。');
  }
  const info = await stat(sourcePath);
  if (!info.isFile()) {
    throw new Error('请选择有效的图片文件。');
  }
  if (info.size <= 0 || info.size > MAX_SKIN_FILE_BYTES) {
    throw new Error('单张图片大小需控制在 5MB 以内。');
  }
  return ext;
}

async function toDataUrl(filePath: string): Promise<string | undefined> {
  try {
    const info = await stat(filePath);
    if (!info.isFile() || info.size > MAX_SKIN_FILE_BYTES) return undefined;
    const buffer = await readFile(filePath);
    return `data:${mimeForFile(filePath)};base64,${buffer.toString('base64')}`;
  } catch {
    return undefined;
  }
}

export class SkinStore {
  private readonly baseDir: string;
  private readonly customDir: string;
  private readonly metaPath: string;

  constructor(userDataDir: string) {
    this.baseDir = path.join(userDataDir, 'skins');
    this.customDir = path.join(this.baseDir, 'custom');
    this.metaPath = path.join(this.customDir, 'meta.json');
  }

  private async readMeta(): Promise<SkinMeta | undefined> {
    try {
      const raw = await readFile(this.metaPath, 'utf8');
      const parsed = JSON.parse(raw) as Partial<SkinMeta>;
      if (parsed.mode !== 'single' && parsed.mode !== 'pack') return undefined;
      if (typeof parsed.label !== 'string') return undefined;
      return {
        mode: parsed.mode,
        label: parsed.label,
        updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : new Date().toISOString(),
        fallbackFile: typeof parsed.fallbackFile === 'string' ? parsed.fallbackFile : undefined,
        frameFiles: parsed.frameFiles && typeof parsed.frameFiles === 'object' ? parsed.frameFiles : {},
      };
    } catch {
      return undefined;
    }
  }

  async getInfo(): Promise<CustomSkinInfo> {
    const meta = await this.readMeta();
    if (!meta) return { hasCustom: false, frameCount: 0 };
    const frameCount = Object.keys(meta.frameFiles).length;
    if (meta.mode === 'single' && !meta.fallbackFile) {
      return { hasCustom: false, frameCount: 0 };
    }
    return {
      hasCustom: true,
      mode: meta.mode,
      label: meta.label,
      frameCount: frameCount > 0 ? frameCount : (meta.fallbackFile ? 1 : 0),
      updatedAt: meta.updatedAt,
    };
  }

  async importImage(sourcePath: string): Promise<CustomSkinInfo> {
    const ext = await assertValidImageFile(sourcePath);
    await rm(this.customDir, { recursive: true, force: true });
    await mkdir(this.customDir, { recursive: true });
    const filename = `avatar${ext}`;
    await copyFile(sourcePath, path.join(this.customDir, filename));
    const meta: SkinMeta = {
      mode: 'single',
      label: path.basename(sourcePath),
      updatedAt: new Date().toISOString(),
      fallbackFile: filename,
      frameFiles: {},
    };
    await atomicWriteJson(this.metaPath, meta);
    return this.getInfo();
  }

  async importFolder(folderPath: string, expectedFrameNames: readonly string[]): Promise<CustomSkinInfo> {
    const folderStat = await stat(folderPath).catch(() => undefined);
    if (!folderStat || !folderStat.isDirectory()) {
      throw new Error('请选择有效的皮肤文件夹。');
    }

    const candidates = new Map<string, string>();
    const scanDir = async (dir: string, prefix = '', depth = 0): Promise<void> => {
      const entries = await readdir(dir, { withFileTypes: true });
      for (const entry of entries) {
        const full = path.join(dir, entry.name);
        const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
        if (entry.isDirectory() && depth === 0) {
          await scanDir(full, rel, depth + 1);
        } else if (entry.isFile()) {
          const ext = sanitizeExt(entry.name);
          if (!ext) continue;
          const fileInfo = await stat(full);
          if (fileInfo.size <= 0 || fileInfo.size > MAX_SKIN_FILE_BYTES) continue;
          const lowerRel = rel.replaceAll('\\', '/').toLowerCase();
          const stemRel = lowerRel.replace(/\.(png|webp)$/i, '');
          const baseStem = path.basename(lowerRel).replace(/\.(png|webp)$/i, '');
          candidates.set(lowerRel, full);
          if (!candidates.has(stemRel)) candidates.set(stemRel, full);
          if (!candidates.has(baseStem)) candidates.set(baseStem, full);
        }
      }
    };
    await scanDir(folderPath);

    const matched: Array<{ frameName: string; sourcePath: string; targetRel: string }> = [];
    for (const frameName of expectedFrameNames) {
      const normalized = frameName.replaceAll('\\', '/').toLowerCase();
      const stem = normalized.replace(/\.(png|webp)$/i, '');
      const baseStem = path.basename(stem);
      const sourcePath = candidates.get(normalized) ?? candidates.get(stem) ?? candidates.get(baseStem);
      if (!sourcePath) continue;
      const ext = sanitizeExt(sourcePath) ?? '.png';
      const targetRel = path.posix.join('frames', `${stem}${ext}`);
      matched.push({ frameName, sourcePath, targetRel });
    }

    if (matched.length === 0) {
      throw new Error('未找到与 idle-01、happy-01、walk-right-01 等同名的 PNG/WebP 动作图。');
    }

    await rm(this.customDir, { recursive: true, force: true });
    await mkdir(path.join(this.customDir, 'frames'), { recursive: true });
    const frameFiles: Record<string, string> = {};
    for (const item of matched) {
      const dest = path.join(this.customDir, item.targetRel);
      await mkdir(path.dirname(dest), { recursive: true });
      await copyFile(item.sourcePath, dest);
      frameFiles[item.frameName] = item.targetRel;
    }

    const preferredFallback = frameFiles['idle-01.png']
      ?? frameFiles['core-ip/core-ip.png']
      ?? frameFiles[matched[0]!.frameName];
    const meta: SkinMeta = {
      mode: 'pack',
      label: path.basename(folderPath),
      updatedAt: new Date().toISOString(),
      fallbackFile: preferredFallback,
      frameFiles,
    };
    await atomicWriteJson(this.metaPath, meta);
    return this.getInfo();
  }

  async clear(): Promise<CustomSkinInfo> {
    await rm(this.customDir, { recursive: true, force: true });
    return { hasCustom: false, frameCount: 0 };
  }

  async loadAssets(): Promise<CustomSkinAssets> {
    const meta = await this.readMeta();
    if (!meta) return { hasCustom: false, frames: {} };
    const frames: Record<string, string> = {};
    for (const [frameName, relPath] of Object.entries(meta.frameFiles)) {
      const resolved = path.resolve(this.customDir, relPath);
      if (!resolved.startsWith(this.customDir)) continue;
      const dataUrl = await toDataUrl(resolved);
      if (dataUrl) frames[frameName] = dataUrl;
    }
    let fallbackDataUrl: string | undefined;
    if (meta.fallbackFile) {
      const resolved = path.resolve(this.customDir, meta.fallbackFile);
      if (resolved.startsWith(this.customDir)) {
        fallbackDataUrl = await toDataUrl(resolved);
      }
    }
    if (!fallbackDataUrl && Object.keys(frames).length === 0) {
      return { hasCustom: false, frames: {} };
    }
    return { hasCustom: true, frames, fallbackDataUrl };
  }
}
