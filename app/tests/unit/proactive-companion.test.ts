import test from 'node:test';
import assert from 'node:assert/strict';
import { greetingSlotForHour, ProactiveCompanion } from '../../src/main/proactive-companion';

test('ProactiveCompanion delivers one greeting per local time slot per day', () => {
  let current = new Date(2026, 11, 14, 8, 30, 0);
  const companion = new ProactiveCompanion({ now: () => current });

  assert.equal(greetingSlotForHour(7), 'morning');
  assert.equal(greetingSlotForHour(12), 'noon');
  assert.equal(greetingSlotForHour(15), 'afternoon');
  assert.equal(greetingSlotForHour(20), 'evening');
  assert.equal(greetingSlotForHour(1), 'late-night');

  assert.equal(companion.checkGreeting(false, '小红'), undefined);
  const g1 = companion.checkGreeting(true, '小红');
  assert.equal(g1?.slot, 'morning');
  assert.match(g1?.feedback ?? '', /早安/);
  assert.equal(companion.checkGreeting(true, '小红'), undefined);

  current = new Date(2026, 11, 14, 15, 0, 0);
  const g2 = companion.checkGreeting(true, '小红');
  assert.equal(g2?.slot, 'afternoon');

  current = new Date(2026, 11, 15, 8, 30, 0);
  assert.equal(companion.checkGreeting(true, '小红')?.slot, 'morning');
});

test('ProactiveCompanion staggers sedentary and water reminders and respects quiet/busy/idle', () => {
  let nowMs = Date.parse('2026-12-14T02:00:00.000Z');
  const companion = new ProactiveCompanion({
    now: () => new Date(nowMs),
    sedentaryIntervalMs: 45 * 60_000,
    waterIntervalMs: 60 * 60_000,
    minGapBetweenRemindersMs: 10 * 60_000,
  });

  // Busy suppresses delivery until available
  nowMs += 46 * 60_000;
  assert.equal(companion.recordPresence(46 * 60_000, { sedentaryEnabled: true, waterEnabled: true, busy: true, quiet: false }), undefined);

  // Free -> fires sedentary first
  nowMs += 1_000;
  const first = companion.recordPresence(1_000, { sedentaryEnabled: true, waterEnabled: true, busy: false, quiet: false });
  assert.equal(first?.kind, 'sedentary');
  assert.equal(first?.walk, true);

  // Water crosses 60m within the 10m stagger gap -> deferred
  nowMs += 15 * 60_000;
  // Wait: water already accumulated 46m + 1s + 15m = 61m, and gap is 15m > 10m -> fires water now
  const second = companion.recordPresence(15 * 60_000, { sedentaryEnabled: true, waterEnabled: true, busy: false, quiet: false });
  assert.equal(second?.kind, 'water');
  assert.equal(second?.walk, false);

  // Immediately hitting thresholds within 10m gap is blocked
  nowMs += 60_000;
  assert.equal(companion.recordPresence(50 * 60_000, { sedentaryEnabled: true, waterEnabled: true, busy: false, quiet: false }), undefined);

  // Reset clears counters
  companion.resetPresence();
  nowMs += 20 * 60_000;
  assert.equal(companion.recordPresence(10 * 60_000, { sedentaryEnabled: true, waterEnabled: true, busy: false, quiet: false }), undefined);
});
