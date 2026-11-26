import test from 'node:test';
import assert from 'node:assert/strict';
import { MessageFlags, PermissionsBitField } from 'discord.js';
import { createCommandDefinitions, handleCommandInteraction } from '../src/discord/commands.js';

function makeInteraction({
  commandName,
  userId = 'u1',
  voiceChannelId = 'vc1',
  guildId = 'g1',
  options = {},
  hasManageGuild = false,
}) {
  const replies = [];
  return {
    replies,
    commandName,
    guildId,
    guild: { ownerId: 'owner-server', voiceAdapterCreator: () => ({}) },
    user: { id: userId },
    member: {
      voice: { channelId: voiceChannelId, channel: voiceChannelId ? { id: voiceChannelId } : null },
      permissions: { has: (flag) => hasManageGuild && flag === PermissionsBitField.Flags.ManageGuild },
    },
    channel: { send: async () => {} },
    options: {
      getString: (k) => options[k] ?? null,
    },
    deferred: false,
    replied: false,
    deferReply: async function () {
      this.deferred = true;
    },
    editReply: async function (msg) {
      replies.push(msg);
    },
    reply: async function (msg) {
      this.replied = true;
      replies.push(msg);
    },
  };
}

test('createCommandDefinitions exposes the 5 slash commands', () => {
  const defs = createCommandDefinitions();
  const names = defs.map((c) => c.name);
  assert.deepEqual(names, ['join', 'leave', 'mode', 'suara', 'reset-memori']);
});

test('join requires caller in VC and handles authorized mode, suara, and leave', async () => {
  const actions = [];
  const controller = {
    getActiveSession: () => ({ guildId: 'g1', channelId: 'vc1', ownerId: 'u1', mode: 'solo', voiceName: 'Leda' }),
    canControlSession: (uid) => uid === 'u1',
    canResetMemory: () => true,
    join: async (args) => {
      actions.push({ type: 'join', args });
      return { ok: true, message: 'Masuk VC!' };
    },
    setMode: (mode) => actions.push({ type: 'mode', mode }),
    setVoice: async (voice) => actions.push({ type: 'suara', voice }),
    leave: async (reason) => actions.push({ type: 'leave', reason }),
  };
  const memoryStore = { reset: async () => actions.push({ type: 'reset' }) };

  const noVc = makeInteraction({ commandName: 'join', voiceChannelId: null });
  await handleCommandInteraction(noVc, { controller, memoryStore });
  assert.equal(noVc.replies[0].flags, MessageFlags.Ephemeral);
  assert.match(noVc.replies[0].content, /voice channel/i);

  const validMode = makeInteraction({ commandName: 'mode', options: { pilihan: 'rame' } });
  await handleCommandInteraction(validMode, { controller, memoryStore });
  assert.deepEqual(actions[0], { type: 'mode', mode: 'rame' });

  const validVoice = makeInteraction({ commandName: 'suara', options: { nama: 'zephyr' } });
  await handleCommandInteraction(validVoice, { controller, memoryStore });
  assert.deepEqual(actions[1], { type: 'suara', voice: 'zephyr' });

  const validLeave = makeInteraction({ commandName: 'leave' });
  await handleCommandInteraction(validLeave, { controller, memoryStore });
  assert.deepEqual(actions[2], { type: 'leave', reason: 'manual' });
});

test('blocks non-owner without ManageGuild from /reset-memori and blocks /join to a different VC while busy', async () => {
  let resetCalled = 0;
  const controller = {
    getActiveSession: () => ({ guildId: 'g1', channelId: 'vc1', ownerId: 'u1', mode: 'solo', voiceName: 'Leda' }),
    canControlSession: (uid) => uid === 'u1',
    canResetMemory: (uid, hasManage) => uid === 'u1' && hasManage,
    join: async () => ({ ok: false, message: 'Lagi sibuk di channel lain sama pemilik.' }),
  };
  const memoryStore = {
    reset: async () => {
      resetCalled += 1;
    },
  };

  const guestReset = makeInteraction({ commandName: 'reset-memori', userId: 'guest', hasManageGuild: false });
  await handleCommandInteraction(guestReset, { controller, memoryStore });
  assert.equal(resetCalled, 0);
  assert.match(JSON.stringify(guestReset.replies[0]), /izin|pemilik/i);

  const guestJoinOtherVc = makeInteraction({ commandName: 'join', userId: 'guest', voiceChannelId: 'vc2' });
  await handleCommandInteraction(guestJoinOtherVc, { controller, memoryStore });
  assert.match(JSON.stringify(guestJoinOtherVc.replies[0]), /sibuk/i);
});
