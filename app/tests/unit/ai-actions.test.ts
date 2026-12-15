import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AI_ACTION_MARKER,
  AI_CANCEL_REMINDER_MARKER,
  AI_EXPRESSION_MARKER,
  AI_FOCUS_MARKER,
  AI_MEMORY_MARKER,
  parseAiActions,
  parseAiReminderAction,
  stripAllAiActions,
} from '../../src/main/ai-actions';

test('parseAiActions extracts multiple actions and strips all markers cleanly', () => {
  const futureYear = new Date().getFullYear() + 1;
  const reply = [
    '好哒，明天早上记得喝水，我顺便开启专注啦！',
    `${AI_EXPRESSION_MARKER}{"state":"happy"}`,
    `${AI_ACTION_MARKER}{"text":"喝水","dueAt":"${futureYear}-05-01T09:00","repeat":"none"}`,
    `${AI_FOCUS_MARKER}{"action":"start","minutes":30}`,
    `${AI_MEMORY_MARKER}{"fact":"用户喜欢早上喝温水"}`,
  ].join('\n');

  const actions = parseAiActions(reply);
  assert.equal(actions.expression?.state, 'happy');
  assert.deepEqual(actions.reminder, {
    text: '喝水',
    dueAt: `${futureYear}-05-01T09:00`,
    repeat: 'none',
  });
  assert.deepEqual(actions.focus, { action: 'start', minutes: 30 });
  assert.equal(actions.memory?.fact, '用户喜欢早上喝温水');
  assert.equal(stripAllAiActions(reply), '好哒，明天早上记得喝水，我顺便开启专注啦！');
});

test('parseAiActions extracts cancel reminder and rejects invalid expressions or past one-off reminders', () => {
  const pastReply = [
    '已经帮你处理啦',
    `${AI_EXPRESSION_MARKER}{"state":"invalid-state"}`,
    `${AI_ACTION_MARKER}{"text":"过期提醒","dueAt":"2020-01-01T08:00","repeat":"none"}`,
    `${AI_CANCEL_REMINDER_MARKER}{"keyword":"开会"}`,
  ].join('\n');

  const actions = parseAiActions(pastReply);
  assert.equal(actions.expression, undefined);
  assert.equal(actions.reminder, undefined);
  assert.equal(actions.cancelReminder?.keyword, '开会');
  assert.equal(stripAllAiActions(pastReply), '已经帮你处理啦');
});

test('parseAiReminderAction rolls past repeating reminders forward to the future', () => {
  const reply = `记下每天提醒啦！\n${AI_ACTION_MARKER}{"text":"早睡","dueAt":"2020-01-01T23:00","repeat":"daily"}`;
  const parsed = parseAiReminderAction(reply);
  assert.ok(parsed);
  assert.equal(parsed.repeat, 'daily');
  assert.ok(Date.parse(parsed.dueAt) > Date.now());
});
