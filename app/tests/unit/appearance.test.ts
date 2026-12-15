import test from 'node:test';
import assert from 'node:assert/strict';
import { isValidSkinId, PET_SKIN_IDS } from '../../src/shared/appearance';
import { assertSettingsPatch } from '../../src/shared/contracts';
import { parseSettings } from '../../src/main/data-validation';

test('skin IDs support classic and custom character swap only', () => {
  assert.deepEqual([...PET_SKIN_IDS], ['classic', 'custom']);
  assert.equal(isValidSkinId('classic'), true);
  assert.equal(isValidSkinId('custom'), true);
  assert.equal(isValidSkinId('sakura'), false);
});

test('parseSettings preserves legacy shape and validates custom skin and companion flags', () => {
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

  const extended = {
    ...legacy,
    skinId: 'custom' as const,
    quickActions: true,
    greetingEnabled: false,
    waterReminder: true,
    globalHotkeys: false,
  };
  assert.deepEqual(parseSettings(extended), extended);

  assert.throws(() => parseSettings({ ...legacy, skinId: 'sakura' }), /skinId/);
  assert.throws(() => parseSettings({ ...legacy, petAccessory: 'crown' }), /Unknown settings field/);
  assert.throws(() => parseSettings({ ...legacy, waterReminder: 'yes' }), /waterReminder/);
  assert.throws(() => assertSettingsPatch({ skinId: 'bad' }), /skinId/);
  assert.throws(() => assertSettingsPatch({ petAccessory: 'crown' }), /Unknown settings field/);
});
