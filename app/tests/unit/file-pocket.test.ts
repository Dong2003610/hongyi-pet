import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { defaultFilePocketPath, resolveFilePocketPath, validateFilePocketDir } from '../../src/main/file-pocket';
import { parseSettings } from '../../src/main/data-validation';
import { assertSettingsPatch } from '../../src/shared/contracts';

test('defaultFilePocketPath isolates pocket from Documents\\小红桌宠 app directory', () => {
  const docs = path.join('C:', 'Users', 'Demo', 'Documents');
  assert.equal(defaultFilePocketPath(docs, '小红桌宠'), path.join(docs, '小红桌宠-文件口袋'));
});

test('validateFilePocketDir enforces absolute subfolder paths and rejects forbidden roots', () => {
  const docs = path.join('C:', 'Users', 'Demo', 'Documents');
  const appDir = path.join('D:', 'Desktop', '小红桌宠-1.1.11');
  const forbidden = [docs, appDir];

  assert.throws(() => validateFilePocketDir('', forbidden), /绝对路径/);
  assert.throws(() => validateFilePocketDir('relative/folder', forbidden), /绝对路径/);
  assert.throws(() => validateFilePocketDir(path.parse(docs).root, forbidden), /根目录/);
  assert.throws(() => validateFilePocketDir(docs, forbidden), /专用子文件夹/);
  assert.throws(() => validateFilePocketDir(appDir, forbidden), /专用子文件夹/);

  const customSub = path.join(docs, '我的文件口袋');
  assert.equal(validateFilePocketDir(customSub, forbidden), path.resolve(customSub));
});

test('resolveFilePocketPath falls back safely and parseSettings preserves legacy defaults', () => {
  const docs = path.join('C:', 'Users', 'Demo', 'Documents');
  const customSub = path.join('D:', 'PetPocket');
  const resolvedDefault = resolveFilePocketPath(undefined, docs, '小红桌宠', [docs]);
  assert.equal(resolvedDefault.isCustom, false);
  assert.equal(resolvedDefault.path, path.resolve(path.join(docs, '小红桌宠-文件口袋')));

  const resolvedCustom = resolveFilePocketPath(customSub, docs, '小红桌宠', [docs]);
  assert.equal(resolvedCustom.isCustom, true);
  assert.equal(resolvedCustom.path, path.resolve(customSub));

  const resolvedInvalid = resolveFilePocketPath(docs, docs, '小红桌宠', [docs]);
  assert.equal(resolvedInvalid.isCustom, false);
  assert.equal(resolvedInvalid.path, resolvedDefault.path);

  const legacy = {
    edgeSnap: true,
    alwaysOnTop: true,
    typingReaction: false,
    clickThrough: false,
    petScale: 0.8,
    openAtLogin: false,
    soundEnabled: true,
    sedentaryReminder: true,
  };
  assert.deepEqual(parseSettings(legacy), legacy);
  assert.equal(parseSettings({ ...legacy, filePocketDir: customSub }).filePocketDir, customSub);
  assertSettingsPatch({ filePocketDir: customSub });
});
