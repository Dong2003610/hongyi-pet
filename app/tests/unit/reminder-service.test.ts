import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { ReminderService } from '../../src/main/reminder-service';

test('ReminderService preserves repeat reminders after firing, snoozes safely, and removes by keyword', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'pet-reminder-svc-'));
  try {
    let dueCount = 0;
    const svc = new ReminderService(path.join(dir, 'reminders.json'), {
      onDue: () => { dueCount += 1; },
      onUpdated: () => {},
    });
    await svc.load();

    const soon = new Date(Date.now() + 260).toISOString();
    const repeatReminder = await svc.create({ text: '每日站立拉伸', dueAt: soon, repeat: 'daily' });
    const deadline = Date.now() + 1500;
    while (dueCount < 1 && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 20));
    }

    assert.equal(dueCount, 1);
    const listAfterFire = svc.list();
    assert.equal(listAfterFire.length, 1);
    assert.equal(listAfterFire[0]?.id, repeatReminder.id);
    assert.ok(Date.parse(listAfterFire[0]!.dueAt) > Date.now());

    const snoozed = await svc.snooze(repeatReminder.id, 5);
    assert.ok(snoozed);
    assert.equal(svc.list().length, 2);

    const removed = await svc.removeByKeyword('站立');
    assert.ok(removed);
    svc.clearAllTimers();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
