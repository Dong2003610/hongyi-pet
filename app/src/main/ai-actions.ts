// AI 聊天动作协议：约定 AI 在回复末尾输出特定标记，即可控制提醒、专注计时、表情动画与长期记忆。
// 主进程解析并执行动作，标记行不会展示给用户，也不会进入聊天历史。
import type { ReminderRepeat } from '../shared/contracts';

export const AI_ACTION_MARKER = '【设定提醒】';
export const AI_CANCEL_REMINDER_MARKER = '【取消提醒】';
export const AI_FOCUS_MARKER = '【专注】';
export const AI_EXPRESSION_MARKER = '【表情】';
export const AI_MEMORY_MARKER = '【记住】';

export const ALL_ACTION_MARKERS = [
  AI_ACTION_MARKER,
  AI_CANCEL_REMINDER_MARKER,
  AI_FOCUS_MARKER,
  AI_EXPRESSION_MARKER,
  AI_MEMORY_MARKER,
] as const;

const DUE_AT_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;
const MAX_ACTION_TEXT_LENGTH = 200;
const ALLOWED_EXPRESSION_STATES = new Set([
  'happy',
  'pet',
  'eat',
  'sleep',
  'walk-left',
  'walk-right',
  'peek',
  'notify',
]);

export interface AiReminderAction {
  text: string;
  dueAt: string;
  repeat: ReminderRepeat;
}

export interface AiCancelReminderAction {
  keyword: string;
}

export interface AiFocusAction {
  action: 'start' | 'stop';
  minutes?: number;
}

export interface AiExpressionAction {
  state: string;
}

export interface AiMemoryAction {
  fact: string;
}

export interface ParsedAiActions {
  reminder?: AiReminderAction;
  cancelReminder?: AiCancelReminderAction;
  focus?: AiFocusAction;
  expression?: AiExpressionAction;
  memory?: AiMemoryAction;
}

// 兼容旧接口的别名
export function aiReminderPromptLines(): string[] {
  return aiActionPromptLines(true);
}

// 写入 system prompt 的动作协议说明。
export function aiActionPromptLines(remindersEnabled = true): string[] {
  const lines = [
    '你可以在回复最后用独立一行输出动作标记（不要代码块包裹、不要解释标记），支持以下指令：',
    `1. 情绪/动作（可按语气可选附带 1 条）：${AI_EXPRESSION_MARKER}{"state":"happy"}，state 只能是 happy / pet / eat / sleep / walk-left / walk-right / peek / notify 之一。`,
    `2. 记住用户重要偏好、称呼或习惯时输出：${AI_MEMORY_MARKER}{"fact":"用户喜欢喝美式咖啡"}（简短一句事实）。`,
    `3. 用户明确要求开始或停止专注/番茄钟时输出：${AI_FOCUS_MARKER}{"action":"start","minutes":25} 或 {"action":"stop"}（不改时长可省略 minutes）。`,
  ];
  if (remindersEnabled) {
    lines.push(
      `4. 用户想让你"定时/提醒/别忘了他要做某事"时输出：${AI_ACTION_MARKER}{"text":"提醒内容","dueAt":"YYYY-MM-DDTHH:mm","repeat":"none"}（dueAt 用24小时制本地时间，repeat 只能是 none / daily / weekdays）。`,
      `5. 用户想取消/删除某条已有本机提醒时输出：${AI_CANCEL_REMINDER_MARKER}{"keyword":"提醒关键词"}。`,
    );
  }
  lines.push('没有触发对应意图时不要输出该动作标记。');
  return lines;
}

function rollForwardDueAt(dueAt: string, repeat: Exclude<ReminderRepeat, 'none'>, now: number): string {
  const due = new Date(dueAt);
  for (let guard = 0; guard < 4000; guard += 1) {
    due.setDate(due.getDate() + 1);
    if (due.getTime() <= now) continue;
    if (repeat === 'weekdays') {
      const day = due.getDay();
      if (day === 0 || day === 6) continue;
    }
    return due.toISOString();
  }
  return new Date(now + 60_000).toISOString();
}

function extractMarkerJson(reply: string, marker: string): Record<string, unknown> | undefined {
  const index = reply.lastIndexOf(marker);
  if (index < 0) return undefined;
  const lineEnd = reply.indexOf('\n', index);
  const tail = lineEnd >= 0 ? reply.slice(index + marker.length, lineEnd) : reply.slice(index + marker.length);
  const match = /(\{[^}]*\})/.exec(tail);
  if (!match?.[1]) return undefined;
  try {
    const parsed = JSON.parse(match[1]) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return undefined;
    return parsed as Record<string, unknown>;
  } catch {
    return undefined;
  }
}

export function parseAiReminderAction(reply: string): AiReminderAction | undefined {
  const obj = extractMarkerJson(reply, AI_ACTION_MARKER);
  if (!obj) return undefined;
  if (typeof obj.text !== 'string' || !obj.text.trim()) return undefined;
  const text = obj.text.trim().slice(0, MAX_ACTION_TEXT_LENGTH);
  if (typeof obj.dueAt !== 'string' || !DUE_AT_PATTERN.test(obj.dueAt)) return undefined;
  const due = new Date(obj.dueAt);
  if (!Number.isFinite(due.getTime())) return undefined;
  const repeat: ReminderRepeat = obj.repeat === 'daily' || obj.repeat === 'weekdays' || obj.repeat === 'none' ? obj.repeat : 'none';
  const now = Date.now();
  let dueAt = obj.dueAt;
  if (due.getTime() <= now) {
    if (repeat === 'none') return undefined;
    dueAt = rollForwardDueAt(dueAt, repeat, now);
  }
  return { text, dueAt, repeat };
}

export function parseAiActions(reply: string): ParsedAiActions {
  const actions: ParsedAiActions = {};
  const reminder = parseAiReminderAction(reply);
  if (reminder) actions.reminder = reminder;

  const cancelObj = extractMarkerJson(reply, AI_CANCEL_REMINDER_MARKER);
  if (cancelObj && typeof cancelObj.keyword === 'string' && cancelObj.keyword.trim()) {
    actions.cancelReminder = { keyword: cancelObj.keyword.trim().slice(0, 80) };
  }

  const focusObj = extractMarkerJson(reply, AI_FOCUS_MARKER);
  if (focusObj && (focusObj.action === 'start' || focusObj.action === 'stop')) {
    const item: AiFocusAction = { action: focusObj.action };
    if (typeof focusObj.minutes === 'number' && Number.isInteger(focusObj.minutes) && focusObj.minutes >= 5 && focusObj.minutes <= 180) {
      item.minutes = focusObj.minutes;
    }
    actions.focus = item;
  }

  const exprObj = extractMarkerJson(reply, AI_EXPRESSION_MARKER);
  if (exprObj && typeof exprObj.state === 'string' && ALLOWED_EXPRESSION_STATES.has(exprObj.state.trim())) {
    actions.expression = { state: exprObj.state.trim() };
  }

  const memObj = extractMarkerJson(reply, AI_MEMORY_MARKER);
  if (memObj && typeof memObj.fact === 'string' && memObj.fact.trim()) {
    actions.memory = { fact: memObj.fact.trim().slice(0, 120) };
  }

  return actions;
}

export function stripAiReminderAction(reply: string): string {
  return stripAllAiActions(reply);
}

export function stripAllAiActions(reply: string): string {
  const lines = reply.split(/\r?\n/);
  const kept: string[] = [];
  for (const line of lines) {
    let cleaned = line;
    for (const marker of ALL_ACTION_MARKERS) {
      const idx = cleaned.indexOf(marker);
      if (idx >= 0) {
        cleaned = cleaned.slice(0, idx);
      }
    }
    cleaned = cleaned.replace(/\s+$/, '');
    if (cleaned.trim().length > 0) {
      kept.push(cleaned);
    }
  }
  return kept.join('\n').trim();
}
