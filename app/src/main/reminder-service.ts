import { randomUUID } from 'node:crypto';
import { assertReminderInput, type Reminder, type ReminderRepeat } from '../shared/contracts';
import { nextReminderDelay, nextRepeatDueAt, parseReminders } from './data-validation';
import { atomicWriteJson, readValidatedJson } from './persistence';

export interface ReminderServiceCallbacks {
  isQuiet?: () => boolean;
  onDue: (reminder: Reminder) => void;
  onUpdated: () => void;
}

export class ReminderService {
  private items: Reminder[] = [];
  private readonly timers = new Map<string, ReturnType<typeof setTimeout>>();
  private lastDue: Reminder | undefined;

  constructor(
    private readonly filePath: string,
    private readonly callbacks: ReminderServiceCallbacks,
  ) {}

  async load(): Promise<void> {
    this.items = await readValidatedJson(this.filePath, [] as Reminder[], parseReminders);
    this.rescheduleAll();
  }

  list(): Reminder[] {
    return this.items;
  }

  private clearTimer(id: string): void {
    const timer = this.timers.get(id);
    if (timer) clearTimeout(timer);
    this.timers.delete(id);
  }

  clearAllTimers(): void {
    for (const timer of this.timers.values()) clearTimeout(timer);
    this.timers.clear();
  }

  rescheduleAll(): void {
    for (const reminder of this.items) {
      this.schedule(reminder);
    }
  }

  private async persist(): Promise<void> {
    await atomicWriteJson(this.filePath, this.items);
  }

  private schedule(reminder: Reminder): void {
    this.clearTimer(reminder.id);
    const delay = nextReminderDelay(reminder.dueAt);
    this.timers.set(reminder.id, setTimeout(() => {
      this.timers.delete(reminder.id);
      if (Date.parse(reminder.dueAt) > Date.now()) {
        this.schedule(reminder);
        return;
      }
      if (this.callbacks.isQuiet?.()) {
        this.timers.set(reminder.id, setTimeout(() => this.schedule(reminder), 30_000));
        return;
      }
      this.lastDue = { ...reminder };
      this.callbacks.onDue(reminder);
      if (reminder.repeat && reminder.repeat !== 'none') {
        reminder.dueAt = nextRepeatDueAt(reminder.dueAt, reminder.repeat);
        void this.persist();
        this.schedule(reminder);
      } else {
        this.items = this.items.filter((item) => item.id !== reminder.id);
        void this.persist();
      }
      this.callbacks.onUpdated();
    }, delay));
  }

  async create(input: { text: string; dueAt: string; repeat?: ReminderRepeat }): Promise<Reminder> {
    assertReminderInput(input);
    if (!input.text.trim() || Date.parse(input.dueAt) <= Date.now()) {
      throw new Error('提醒内容不能为空，时间需要晚于现在。');
    }
    const reminder: Reminder = {
      id: randomUUID(),
      text: input.text.trim(),
      dueAt: new Date(input.dueAt).toISOString(),
      createdAt: new Date().toISOString(),
      repeat: input.repeat ?? 'none',
    };
    const next = [...this.items, reminder];
    await atomicWriteJson(this.filePath, next);
    this.items = next;
    this.schedule(reminder);
    this.callbacks.onUpdated();
    return reminder;
  }

  async remove(id: string): Promise<boolean> {
    const oldLength = this.items.length;
    const next = this.items.filter((item) => item.id !== id);
    await atomicWriteJson(this.filePath, next);
    this.items = next;
    this.clearTimer(id);
    if (oldLength !== this.items.length) {
      this.callbacks.onUpdated();
      return true;
    }
    return false;
  }

  async removeByKeyword(keyword: string): Promise<Reminder | undefined> {
    const needle = keyword.trim().toLowerCase();
    if (!needle) return undefined;
    const matched = this.items.find((item) => item.text.toLowerCase().includes(needle));
    if (!matched) return undefined;
    await this.remove(matched.id);
    return matched;
  }

  async snooze(id: string, minutes: number): Promise<Reminder | undefined> {
    const dueAt = new Date(Date.now() + minutes * 60_000).toISOString();
    let reminder = this.items.find((item) => item.id === id);
    if (!reminder) {
      reminder = {
        id,
        text: this.lastDue?.id === id ? this.lastDue.text : '稍后提醒',
        dueAt,
        createdAt: new Date().toISOString(),
        repeat: 'none',
      };
      this.items.push(reminder);
    } else if (reminder.repeat && reminder.repeat !== 'none') {
      const snoozed: Reminder = {
        id: randomUUID(),
        text: reminder.text,
        dueAt,
        createdAt: new Date().toISOString(),
        repeat: 'none',
      };
      this.items.push(snoozed);
      reminder = snoozed;
    } else {
      reminder.dueAt = dueAt;
    }
    await this.persist();
    this.schedule(reminder);
    this.callbacks.onUpdated();
    return reminder;
  }
}
