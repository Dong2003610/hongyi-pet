import path from 'node:path';

export interface FilePocketInfo {
  path: string;
  defaultPath: string;
  isCustom: boolean;
}

function normalizeForCompare(target: string): string {
  const resolved = path.resolve(target);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

export function defaultFilePocketPath(documentsDir: string, appName: string): string {
  return path.join(documentsDir, `${appName}-文件口袋`);
}

export function validateFilePocketDir(candidate: string, forbiddenDirs: readonly string[]): string {
  const trimmed = candidate.trim();
  if (!trimmed || trimmed.length > 500 || !path.isAbsolute(trimmed)) {
    throw new Error('请选择有效的绝对路径文件夹。');
  }
  const resolved = path.resolve(trimmed);
  if (path.parse(resolved).root === resolved) {
    throw new Error('不能直接把磁盘根目录作为文件口袋，请选择或新建子文件夹。');
  }
  const normalized = normalizeForCompare(resolved);
  for (const forbidden of forbiddenDirs) {
    if (!forbidden) continue;
    if (normalizeForCompare(forbidden) === normalized) {
      throw new Error('不能使用程序所在目录、用户配置目录或桌面/文档根目录，请选择专用子文件夹。');
    }
  }
  return resolved;
}

export function resolveFilePocketPath(
  settingsDir: string | undefined,
  documentsDir: string,
  appName: string,
  forbiddenDirs: readonly string[],
): FilePocketInfo {
  const defaultPath = path.resolve(defaultFilePocketPath(documentsDir, appName));
  if (settingsDir) {
    try {
      const validPath = validateFilePocketDir(settingsDir, forbiddenDirs);
      const isCustom = normalizeForCompare(validPath) !== normalizeForCompare(defaultPath);
      return { path: validPath, defaultPath, isCustom };
    } catch {
      // Fall back safely when persisted folder becomes invalid or forbidden.
    }
  }
  return { path: defaultPath, defaultPath, isCustom: false };
}
