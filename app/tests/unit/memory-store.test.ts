import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { MemoryStore } from '../../src/main/memory-store';

test('MemoryStore deduplicates, caps items, and persists across reload', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'pet-memory-svc-'));
  try {
    const file = path.join(dir, 'user-memory.json');
    const store = new MemoryStore(file);
    await store.load();
    await store.add('喜欢喝拿铁');
    await store.add('喜欢喝拿铁');
    assert.equal(store.list().length, 1);

    for (let i = 0; i < 25; i += 1) {
      await store.add(`记忆条目 ${i}`);
    }
    assert.equal(store.list().length, 20);

    const reloaded = new MemoryStore(file);
    await reloaded.load();
    assert.equal(reloaded.list().length, 20);
    assert.ok(reloaded.promptLines()[0]?.includes('记忆条目 24'));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
