import { randomUUID } from 'node:crypto';
import type { UserMemoryItem } from '../shared/contracts';
import { atomicWriteJson, readValidatedJson } from './persistence';

const MAX_ITEMS = 20;
const MAX_TEXT_LENGTH = 120;

function parseMemoryItems(value: unknown): UserMemoryItem[] {
  if (!Array.isArray(value)) throw new TypeError('Invalid memory items');
  return value.slice(-MAX_ITEMS).map((item) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) throw new TypeError('Invalid memory item');
    const obj = item as Record<string, unknown>;
    if (typeof obj.id !== 'string' || !obj.id) throw new TypeError('Invalid memory id');
    if (typeof obj.text !== 'string' || !obj.text.trim()) throw new TypeError('Invalid memory text');
    if (typeof obj.createdAt !== 'string') throw new TypeError('Invalid memory createdAt');
    return {
      id: obj.id,
      text: obj.text.trim().slice(0, MAX_TEXT_LENGTH),
      createdAt: obj.createdAt,
    };
  });
}

export class MemoryStore {
  private items: UserMemoryItem[] = [];

  constructor(private readonly filePath: string) {}

  async load(): Promise<void> {
    this.items = await readValidatedJson(this.filePath, [] as UserMemoryItem[], parseMemoryItems);
  }

  list(): UserMemoryItem[] {
    return this.items;
  }

  async add(rawText: string): Promise<UserMemoryItem[]> {
    const text = rawText.trim().slice(0, MAX_TEXT_LENGTH);
    if (!text) return this.items;
    const normalized = text.toLowerCase();
    this.items = this.items.filter((item) => item.text.toLowerCase() !== normalized);
    this.items.push({
      id: randomUUID(),
      text,
      createdAt: new Date().toISOString(),
    });
    if (this.items.length > MAX_ITEMS) {
      this.items = this.items.slice(-MAX_ITEMS);
    }
    await atomicWriteJson(this.filePath, this.items);
    return this.items;
  }

  async remove(id: string): Promise<UserMemoryItem[]> {
    const before = this.items.length;
    this.items = this.items.filter((item) => item.id !== id);
    if (this.items.length !== before) {
      await atomicWriteJson(this.filePath, this.items);
    }
    return this.items;
  }

  promptLines(): string[] {
    if (!this.items.length) return [];
    const facts = this.items.map((item) => `- ${item.text}`).join('\n');
    return [`关于用户的长期记忆（聊天时自然记住并运用）：\n${facts}`];
  }
}
