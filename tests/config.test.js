import test from 'node:test';
import assert from 'node:assert/strict';
import { loadConfig, buildSystemInstruction } from '../src/config.js';

test('loadConfig sets safe defaults and validates required tokens', () => {
  assert.throws(() => loadConfig({}), /DISCORD_BOT_TOKEN/);
  assert.throws(() => loadConfig({ DISCORD_BOT_TOKEN: 't1' }), /DISCORD_CLIENT_ID/);
  assert.throws(
    () => loadConfig({ DISCORD_BOT_TOKEN: 't1', DISCORD_CLIENT_ID: 'c1' }),
    /GEMINI_API_KEY/
  );

  const cfg = loadConfig({
    DISCORD_BOT_TOKEN: 't1',
    DISCORD_CLIENT_ID: 'c1',
    GEMINI_API_KEY: 'g1',
  });

  assert.equal(cfg.discordToken, 't1');
  assert.equal(cfg.discordClientId, 'c1');
  assert.equal(cfg.geminiApiKey, 'g1');
  assert.equal(cfg.liveModel, 'gemini-3.8-live');
  assert.equal(cfg.summaryModel, 'gemini-2.5-flash');
  assert.equal(cfg.defaultVoice, 'Leda');
  assert.equal(cfg.ownerDiscordId, '');
  assert.match(cfg.personaPath, /persona\.md$/);
  assert.match(cfg.memoryPath, /data[\\/]memory\.json$/);
});

test('buildSystemInstruction embeds persona, memory prompt, and rame mode guidance', () => {
  const prompt = buildSystemInstruction({
    personaText: 'Kamu adalah Unya.',
    memoryData: {
      facts: ['Suka kopi susu'],
      lastSummary: 'Kemarin main game.',
      updatedAt: '2026-11-26T00:00:00.000Z',
    },
    mode: 'rame',
  });

  assert.match(prompt, /Kamu adalah Unya/);
  assert.match(prompt, /Suka kopi susu/);
  assert.match(prompt, /Kemarin main game/);
  assert.match(prompt, /rame/i);
});
