import { localDateKey } from './data-validation';

export type GreetingSlot = 'morning' | 'noon' | 'afternoon' | 'evening' | 'late-night';

export interface ProactiveGreeting {
  slot: GreetingSlot;
  stateId: 'happy' | 'notify' | 'sleep';
  feedback: string;
}

export interface ProactiveHealthReminder {
  kind: 'sedentary' | 'water';
  feedback: string;
  walk: boolean;
}

export interface ProactiveCompanionOptions {
  now?: () => Date;
  sedentaryIntervalMs?: number;
  waterIntervalMs?: number;
  minGapBetweenRemindersMs?: number;
}

const DEFAULT_SEDENTARY_MS = 45 * 60_000;
const DEFAULT_WATER_MS = 60 * 60_000;
const DEFAULT_MIN_GAP_MS = 10 * 60_000;

export function greetingSlotForHour(hour: number): GreetingSlot {
  if (hour >= 6 && hour <= 10) return 'morning';
  if (hour >= 11 && hour <= 13) return 'noon';
  if (hour >= 14 && hour <= 17) return 'afternoon';
  if (hour >= 18 && hour <= 22) return 'evening';
  return 'late-night';
}

function greetingCopy(slot: GreetingSlot, displayName: string): Omit<ProactiveGreeting, 'slot'> {
  switch (slot) {
    case 'morning':
      return { stateId: 'happy', feedback: `早安呀～我是${displayName}，今天也要元气满满！` };
    case 'noon':
      return { stateId: 'notify', feedback: '中午啦，记得好好吃饭、眯一会补充能量～' };
    case 'afternoon':
      return { stateId: 'notify', feedback: '下午好！伸个懒腰，继续陪你搞定今天的小目标～' };
    case 'evening':
      return { stateId: 'happy', feedback: '晚上好呀，忙碌一天辛苦了，今晚想聊点什么？' };
    case 'late-night':
      return { stateId: 'sleep', feedback: '夜深啦，早点休息不要熬夜，我会一直守着你～' };
  }
}

export class ProactiveCompanion {
  private readonly now: () => Date;
  private readonly sedentaryIntervalMs: number;
  private readonly waterIntervalMs: number;
  private readonly minGapBetweenRemindersMs: number;
  private readonly greetedKeys = new Set<string>();
  private sedentaryPresenceMs = 0;
  private waterPresenceMs = 0;
  private lastSedentaryAt = 0;
  private lastWaterAt = 0;
  private lastAnyReminderAt = 0;

  constructor(options: ProactiveCompanionOptions = {}) {
    this.now = options.now ?? (() => new Date());
    this.sedentaryIntervalMs = options.sedentaryIntervalMs ?? DEFAULT_SEDENTARY_MS;
    this.waterIntervalMs = options.waterIntervalMs ?? DEFAULT_WATER_MS;
    this.minGapBetweenRemindersMs = options.minGapBetweenRemindersMs ?? DEFAULT_MIN_GAP_MS;
  }

  checkGreeting(enabled: boolean, displayName: string): ProactiveGreeting | undefined {
    if (!enabled) return undefined;
    const current = this.now();
    const slot = greetingSlotForHour(current.getHours());
    const key = `${localDateKey(current)}:${slot}`;
    if (this.greetedKeys.has(key)) return undefined;
    this.greetedKeys.add(key);
    const copy = greetingCopy(slot, displayName || '小红');
    return { slot, ...copy };
  }

  recordPresence(
    deltaMs: number,
    options: { sedentaryEnabled: boolean; waterEnabled: boolean; busy: boolean; quiet: boolean },
  ): ProactiveHealthReminder | undefined {
    if (deltaMs <= 0) return undefined;
    const nowMs = this.now().getTime();
    if (options.sedentaryEnabled) this.sedentaryPresenceMs += deltaMs;
    if (options.waterEnabled) this.waterPresenceMs += deltaMs;
    if (options.busy || options.quiet) return undefined;
    if (this.lastAnyReminderAt > 0 && nowMs - this.lastAnyReminderAt < this.minGapBetweenRemindersMs) {
      return undefined;
    }

    if (
      options.sedentaryEnabled
      && this.sedentaryPresenceMs >= this.sedentaryIntervalMs
      && (this.lastSedentaryAt === 0 || nowMs - this.lastSedentaryAt >= this.sedentaryIntervalMs - 5 * 60_000)
    ) {
      this.sedentaryPresenceMs = 0;
      this.lastSedentaryAt = nowMs;
      this.lastAnyReminderAt = nowMs;
      return { kind: 'sedentary', feedback: '坐太久啦，起来走走～', walk: true };
    }

    if (
      options.waterEnabled
      && this.waterPresenceMs >= this.waterIntervalMs
      && (this.lastWaterAt === 0 || nowMs - this.lastWaterAt >= this.waterIntervalMs - 5 * 60_000)
    ) {
      this.waterPresenceMs = 0;
      this.lastWaterAt = nowMs;
      this.lastAnyReminderAt = nowMs;
      return { kind: 'water', feedback: '补充一口温水吧，润润嗓子继续加油～', walk: false };
    }

    return undefined;
  }

  resetPresence(): void {
    this.sedentaryPresenceMs = 0;
    this.waterPresenceMs = 0;
  }
}
