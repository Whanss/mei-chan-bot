import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MemoryStore } from '../src/memory/memoryStore.js';

test('MemoryStore loads empty defaults, saves solo summary atomically, and resets', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'unya-mem-'));
  try {
    const filePath = join(dir, 'memory.json');
    const store = new MemoryStore({
      filePath,
      summarizer: async () => ({
        facts: ['Punya suara deep', 'Tinggal di Jakarta'],
        summary: 'Ngobrol santai soal musik.',
      }),
    });

    const initial = await store.load();
    assert.deepEqual(initial, { facts: [], lastSummary: '', updatedAt: null });
    assert.equal(store.formatForPrompt(initial), '');

    const saved = await store.saveSoloSession([{ role: 'user', text: 'Halo Unya' }]);
    assert.deepEqual(saved.facts, ['Punya suara deep', 'Tinggal di Jakarta']);
    assert.equal(saved.lastSummary, 'Ngobrol santai soal musik.');
    assert.ok(saved.updatedAt);

    const promptText = store.formatForPrompt(saved);
    assert.match(promptText, /Punya suara deep/);
    assert.match(promptText, /Ngobrol santai soal musik/);

    await store.reset();
    const afterReset = await store.load();
    assert.deepEqual(afterReset, { facts: [], lastSummary: '', updatedAt: null });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('MemoryStore skips empty transcripts without calling summarizer', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'unya-mem-empty-'));
  try {
    const filePath = join(dir, 'memory.json');
    let calls = 0;
    const store = new MemoryStore({
      filePath,
      summarizer: async () => {
        calls += 1;
        return { facts: ['X'], summary: 'Y' };
      },
    });
    const res = await store.saveSoloSession([]);
    assert.equal(calls, 0);
    assert.deepEqual(res, { facts: [], lastSummary: '', updatedAt: null });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('MemoryStore preserves existing memory.json when summarizer fails with 429 quota error', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'unya-mem-429-'));
  try {
    const filePath = join(dir, 'memory.json');
    let shouldFail = false;
    const store = new MemoryStore({
      filePath,
      summarizer: async () => {
        if (shouldFail) {
          const err = new Error('429 RESOURCE_EXHAUSTED');
          err.status = 429;
          throw err;
        }
        return { facts: ['Fakta lama'], summary: 'Ringkasan lama' };
      },
    });

    await store.saveSoloSession([{ role: 'user', text: 'Halo' }]);
    shouldFail = true;

    const preserved = await store.saveSoloSession([{ role: 'user', text: 'Obrolan baru' }]);
    assert.deepEqual(preserved.facts, ['Fakta lama']);
    assert.equal(preserved.lastSummary, 'Ringkasan lama');

    const raw = JSON.parse(await readFile(filePath, 'utf8'));
    assert.equal(raw.lastSummary, 'Ringkasan lama');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
