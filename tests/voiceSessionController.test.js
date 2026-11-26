import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { VoiceSessionController } from '../src/voice/voiceSessionController.js';

function createFakeVoiceDeps() {
  const joinCalls = [];
  const players = [];
  const resources = [];
  const connections = [];

  const deps = {
    EndBehaviorType: { AfterSilence: 'afterSilence' },
    StreamType: { Raw: 'raw' },
    AudioPlayerStatus: { Idle: 'idle', Playing: 'playing', Buffering: 'buffering' },
    VoiceConnectionStatus: { Ready: 'ready', Disconnected: 'disconnected', Destroyed: 'destroyed', Signalling: 'signalling', Connecting: 'connecting' },
    VoiceConnectionDisconnectReason: { WebSocketClose: 0 },
    NoSubscriberBehavior: { Pause: 'pause' },
    joinVoiceChannel: (opts) => {
      joinCalls.push(opts);
      const receiver = new EventEmitter();
      receiver.speaking = new EventEmitter();
      receiver.subscriptions = new Map();
      receiver.subscribe = (userId) => {
        const opusStream = new PassThrough();
        opusStream.destroy = (...args) => PassThrough.prototype.destroy.apply(opusStream, args);
        receiver.subscriptions.set(userId, opusStream);
        opusStream.once('close', () => receiver.subscriptions.delete(userId));
        return opusStream;
      };

      const conn = new EventEmitter();
      conn.joinConfig = opts;
      conn.receiver = receiver;
      conn.subscribe = () => ({ unsubscribe: () => {} });
      conn.destroy = () => conn.emit('destroyed');
      connections.push(conn);
      return conn;
    },
    entersState: async (target) => target,
    createAudioPlayer: (opts) => {
      const player = new EventEmitter();
      player.options = opts;
      player.state = { status: 'idle' };
      player.stopCalls = [];
      player.playedResources = [];
      player.play = (resource) => {
        player.playedResources.push(resource);
        player.state = { status: 'playing' };
        player.emit('stateChange', { status: 'idle' }, { status: 'playing' });
      };
      player.stop = (force) => {
        player.stopCalls.push(force);
        player.state = { status: 'idle' };
        player.emit('stateChange', { status: 'playing' }, { status: 'idle' });
      };
      players.push(player);
      return player;
    },
    createAudioResource: (stream, opts) => {
      const res = { stream, opts };
      resources.push(res);
      return res;
    },
    createDecoder: () => {
      // Pass-through decoder for tests: sends 48kHz stereo PCM bytes directly through
      return new PassThrough();
    },
  };

  return { deps, joinCalls, players, resources, connections };
}

function createFakeLiveManagerFactory() {
  const managers = [];
  const factory = (opts) => {
    const mgr = new EventEmitter();
    mgr.opts = opts;
    mgr.voiceName = opts.voiceName || 'Leda';
    mgr.sentAudio = [];
    mgr.streamEnds = 0;
    mgr.greetings = [];
    mgr.pendingTranscripts = [];
    mgr.disconnected = false;
    mgr.connect = async () => {};
    mgr.sendAudio16k = (buf) => mgr.sentAudio.push(buf);
    mgr.sendAudioStreamEnd = () => {
      mgr.streamEnds += 1;
    };
    mgr.sendGreetingPrompt = (txt) => mgr.greetings.push(txt || 'hi');
    mgr.switchVoice = async (v) => {
      mgr.voiceName = v;
    };
    mgr.consumeTranscripts = () => {
      const copy = mgr.pendingTranscripts.slice();
      mgr.pendingTranscripts = [];
      return copy;
    };
    mgr.disconnect = async () => {
      mgr.disconnected = true;
    };
    managers.push(mgr);
    return mgr;
  };
  return { factory, managers };
}

function makeStereoFrame48k(sampleVal = 2000, frames = 3) {
  const buf = Buffer.alloc(frames * 4);
  for (let i = 0; i < frames; i += 1) {
    buf.writeInt16LE(sampleVal, i * 4);
    buf.writeInt16LE(sampleVal, i * 4 + 2);
  }
  return buf;
}

test('join sets selfDeaf false + daveEncryption true, greets, and blocks non-owner join on busy VC', async () => {
  const { deps, joinCalls } = createFakeVoiceDeps();
  const { factory, managers } = createFakeLiveManagerFactory();
  const memoryStore = {
    load: async () => ({ facts: [], lastSummary: '', updatedAt: null }),
    saveSoloSession: async () => ({ facts: [], lastSummary: '', updatedAt: null }),
  };

  const controller = new VoiceSessionController({
    config: { ownerDiscordId: 'owner-1', defaultVoice: 'Leda', liveModel: 'gemini-3.8-live', geminiApiKey: 'k', personaPath: 'persona.md' },
    memoryStore,
    createLiveManager: factory,
    voiceDeps: deps,
    readPersona: async () => 'Halo aku Unya',
  });

  const res1 = await controller.join({ guildId: 'g1', channelId: 'vc1', adapterCreator: () => ({}), callerId: 'owner-1' });
  assert.equal(res1.ok, true);
  assert.equal(joinCalls[0].selfDeaf, false);
  assert.equal(joinCalls[0].daveEncryption, true);
  assert.equal(managers[0].greetings.length, 1);

  const resGuest = await controller.join({ guildId: 'g1', channelId: 'vc2', adapterCreator: () => ({}), callerId: 'guest-2' });
  assert.equal(resGuest.ok, false);
  assert.match(resGuest.message, /sibuk|dipakai/i);

  await controller.leave('done');
});

test('solo mode ignores other users while rame mode enforces turn-gating with trailing silence', async () => {
  const { deps, connections } = createFakeVoiceDeps();
  const { factory, managers } = createFakeLiveManagerFactory();
  const controller = new VoiceSessionController({
    config: { ownerDiscordId: 'owner-1', defaultVoice: 'Leda', liveModel: 'gemini-3.8-live', geminiApiKey: 'k', personaPath: 'persona.md' },
    memoryStore: {
      load: async () => ({ facts: [], lastSummary: '', updatedAt: null }),
      saveSoloSession: async () => {},
    },
    createLiveManager: factory,
    voiceDeps: deps,
    readPersona: async () => 'Unya',
  });

  await controller.join({ guildId: 'g1', channelId: 'vc1', adapterCreator: () => ({}), callerId: 'owner-1' });
  const conn = connections[0];
  const mgr = managers[0];

  // Solo: guest-2 ignored
  conn.receiver.speaking.emit('start', 'guest-2');
  assert.equal(conn.receiver.subscriptions.has('guest-2'), false);

  // Switch to rame: guest-2 grabs speaker lock, guest-3 blocked until guest-2 stream ends
  controller.setMode('rame');
  conn.receiver.speaking.emit('start', 'guest-2');
  const stream2 = conn.receiver.subscriptions.get('guest-2');
  assert.ok(stream2);

  conn.receiver.speaking.emit('start', 'guest-3');
  assert.equal(conn.receiver.subscriptions.has('guest-3'), false);

  stream2.write(makeStereoFrame48k(2500, 6));
  await new Promise((r) => setTimeout(r, 15));
  assert.ok(mgr.sentAudio.length >= 1);

  const countBeforeEnd = mgr.sentAudio.length;
  stream2.end();
  await new Promise((r) => setTimeout(r, 15));
  assert.equal(mgr.sentAudio.length, countBeforeEnd + 1);
  assert.equal(mgr.sentAudio[mgr.sentAudio.length - 1].length, 6400); // 200ms trailing silence
  assert.equal(mgr.streamEnds, 1);

  // Now guest-3 can speak
  conn.receiver.speaking.emit('start', 'guest-3');
  assert.equal(conn.receiver.subscriptions.has('guest-3'), true);

  await controller.leave('done');
});

test('interrupted stops AudioPlayer immediately and leave saves only solo transcripts', async () => {
  const { deps, players } = createFakeVoiceDeps();
  const { factory, managers } = createFakeLiveManagerFactory();
  const savedCalls = [];
  const controller = new VoiceSessionController({
    config: { ownerDiscordId: 'owner-1', defaultVoice: 'Leda', liveModel: 'gemini-3.8-live', geminiApiKey: 'k', personaPath: 'persona.md' },
    memoryStore: {
      load: async () => ({ facts: [], lastSummary: '', updatedAt: null }),
      saveSoloSession: async (entries) => {
        savedCalls.push(entries);
      },
    },
    createLiveManager: factory,
    voiceDeps: deps,
    readPersona: async () => 'Unya',
  });

  await controller.join({ guildId: 'g1', channelId: 'vc1', adapterCreator: () => ({}), callerId: 'owner-1' });
  const mgr = managers[0];
  const player = players[0];

  mgr.emit('audio', Buffer.from([10, 0, 20, 0]));
  assert.equal(player.playedResources.length, 1);

  mgr.emit('interrupted');
  assert.deepEqual(player.stopCalls, [true]);

  // Solo turn -> switch to rame (keeps solo turn) -> rame turn (discarded) -> leave
  mgr.pendingTranscripts.push({ role: 'user', text: 'Aku lagi capek' });
  controller.setMode('rame');
  mgr.pendingTranscripts.push({ role: 'user', text: 'Fakta teman rame' });
  controller.setMode('solo');
  mgr.pendingTranscripts.push({ role: 'user', text: 'Aku suka teh hangat' });

  await controller.leave('user-left');
  assert.equal(savedCalls.length, 1);
  assert.deepEqual(savedCalls[0], [
    { role: 'user', text: 'Aku lagi capek' },
    { role: 'user', text: 'Aku suka teh hangat' },
  ]);
});

test('auto-leaves after emptyTimeoutMs when humans leave VC and catches DAVE decryption errors safely', async () => {
  const { deps, connections } = createFakeVoiceDeps();
  const { factory, managers } = createFakeLiveManagerFactory();
  const notices = [];
  const controller = new VoiceSessionController({
    config: { ownerDiscordId: 'owner-1', defaultVoice: 'Leda', liveModel: 'gemini-3.8-live', geminiApiKey: 'k', personaPath: 'persona.md' },
    memoryStore: {
      load: async () => ({ facts: [], lastSummary: '', updatedAt: null }),
      saveSoloSession: async () => {},
    },
    createLiveManager: factory,
    voiceDeps: deps,
    readPersona: async () => 'Unya',
    emptyTimeoutMs: 40,
  });

  await controller.join({
    guildId: 'g1',
    channelId: 'vc1',
    adapterCreator: () => ({}),
    callerId: 'owner-1',
    textNotify: async (msg) => notices.push(msg),
  });

  const conn = connections[0];
  const mgr = managers[0];

  // Review Focus #4: DAVE E2EE decryption error on opusStream must not crash and next start still works
  conn.receiver.speaking.emit('start', 'owner-1');
  const firstOpus = conn.receiver.subscriptions.get('owner-1');
  firstOpus.emit('error', new Error('Failed to decrypt: DecryptionFailed(UnencryptedWhenPassthroughDisabled)'));
  conn.receiver.emit('error', new Error('DecryptionFailed(UnencryptedWhenPassthroughDisabled)'));

  conn.receiver.speaking.emit('start', 'owner-1');
  const secondOpus = conn.receiver.subscriptions.get('owner-1');
  assert.ok(secondOpus);
  assert.notEqual(secondOpus, firstOpus);
  secondOpus.write(makeStereoFrame48k(2000, 6));
  await new Promise((r) => setTimeout(r, 15));
  assert.ok(mgr.sentAudio.length >= 1);

  // Trigger empty VC (only 1 bot remaining in channel)
  const emptyMembers = new Map([['bot-1', { user: { bot: true } }]]);
  controller.handleVoiceStateUpdate(
    { guild: { id: 'g1' }, channelId: 'vc1', channel: { members: emptyMembers } },
    { guild: { id: 'g1' }, channelId: null }
  );

  await new Promise((r) => setTimeout(r, 80));
  assert.equal(controller.getActiveSession(), null);
  assert.equal(mgr.disconnected, true);
  assert.ok(notices.some((n) => /sendirian|keluar/i.test(n)));
});

test('handles external bot disconnect (4014) without soft-locking session', async () => {
  const { deps, connections } = createFakeVoiceDeps();
  const { factory, managers } = createFakeLiveManagerFactory();
  const controller = new VoiceSessionController({
    config: { ownerDiscordId: 'owner-1', defaultVoice: 'Leda', liveModel: 'gemini-3.8-live', geminiApiKey: 'k', personaPath: 'persona.md' },
    memoryStore: { load: async () => ({ facts: [], lastSummary: '', updatedAt: null }), saveSoloSession: async () => {} },
    createLiveManager: factory,
    voiceDeps: deps,
    readPersona: async () => 'Unya',
  });

  await controller.join({ guildId: 'g1', channelId: 'vc1', adapterCreator: () => ({}), callerId: 'owner-1' });
  connections[0].emit('stateChange', { status: 'ready' }, { status: 'disconnected', reason: 0, closeCode: 4014 });
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(controller.getActiveSession(), null);
  assert.equal(managers[0].disconnected, true);
});

test('blocks non-owner join when OWNER_DISCORD_ID is set even if idle, and serializes concurrent joins', async () => {
  const { deps, joinCalls } = createFakeVoiceDeps();
  const delayedFactory = () => {
    const mgr = createFakeLiveManagerFactory().factory({ voiceName: 'Leda' });
    mgr.connect = () => new Promise((r) => setTimeout(r, 25));
    return mgr;
  };
  const controller = new VoiceSessionController({
    config: { ownerDiscordId: 'owner-1', defaultVoice: 'Leda', liveModel: 'gemini-3.8-live', geminiApiKey: 'k', personaPath: 'persona.md' },
    memoryStore: { load: async () => ({ facts: [], lastSummary: '', updatedAt: null }), saveSoloSession: async () => {} },
    createLiveManager: delayedFactory,
    voiceDeps: deps,
    readPersona: async () => 'Unya',
  });

  const guestRes = await controller.join({ guildId: 'g1', channelId: 'vc1', adapterCreator: () => ({}), callerId: 'guest-1' });
  assert.equal(guestRes.ok, false);
  assert.equal(joinCalls.length, 0);

  const [r1, r2] = await Promise.all([
    controller.join({ guildId: 'g1', channelId: 'vc1', adapterCreator: () => ({}), callerId: 'owner-1' }),
    controller.join({ guildId: 'g1', channelId: 'vc1', adapterCreator: () => ({}), callerId: 'owner-1' }),
  ]);
  assert.equal(r1.ok, true);
  assert.equal(r2.ok, false);
  assert.equal(joinCalls.length, 1);
  await controller.leave('done');
});

test('switching rame to solo immediately stops active guest audio streams', async () => {
  const { deps, connections } = createFakeVoiceDeps();
  const { factory, managers } = createFakeLiveManagerFactory();
  const controller = new VoiceSessionController({
    config: { ownerDiscordId: 'owner-1', defaultVoice: 'Leda', liveModel: 'gemini-3.8-live', geminiApiKey: 'k', personaPath: 'persona.md' },
    memoryStore: { load: async () => ({ facts: [], lastSummary: '', updatedAt: null }), saveSoloSession: async () => {} },
    createLiveManager: factory,
    voiceDeps: deps,
    readPersona: async () => 'Unya',
  });

  await controller.join({ guildId: 'g1', channelId: 'vc1', adapterCreator: () => ({}), callerId: 'owner-1' });
  controller.setMode('rame');
  connections[0].receiver.speaking.emit('start', 'guest-2');
  const guestStream = connections[0].receiver.subscriptions.get('guest-2');
  guestStream.write(makeStereoFrame48k(2000, 6));
  await new Promise((r) => setTimeout(r, 15));
  const sentBeforeSwitch = managers[0].sentAudio.length;

  controller.setMode('solo');
  assert.equal(guestStream.destroyed, true);
  if (!guestStream.destroyed) guestStream.write(makeStereoFrame48k(2000, 6));
  await new Promise((r) => setTimeout(r, 15));
  assert.equal(managers[0].sentAudio.length, sentBeforeSwitch);
  await controller.leave('done');
});

test('AudioPlayer uses generous jitter tolerance and preserves odd-byte upsampler remainder across Idle', async () => {
  const { deps, players, resources } = createFakeVoiceDeps();
  const { factory, managers } = createFakeLiveManagerFactory();
  const controller = new VoiceSessionController({
    config: { ownerDiscordId: 'owner-1', defaultVoice: 'Leda', liveModel: 'gemini-3.8-live', geminiApiKey: 'k', personaPath: 'persona.md' },
    memoryStore: { load: async () => ({ facts: [], lastSummary: '', updatedAt: null }), saveSoloSession: async () => {} },
    createLiveManager: factory,
    voiceDeps: deps,
    readPersona: async () => 'Unya',
  });

  await controller.join({ guildId: 'g1', channelId: 'vc1', adapterCreator: () => ({}), callerId: 'owner-1' });
  assert.ok(players[0].options?.behaviors?.maxMissedFrames >= 25);

  const written = [];
  managers[0].emit('audio', Buffer.from([10, 0, 20])); // 1 sample + 1 odd byte
  const stream1 = resources[0].stream;
  stream1.on('data', (c) => written.push(c));

  players[0].emit('stateChange', { status: 'playing' }, { status: 'idle' });
  players[0].state.status = 'idle';

  managers[0].emit('audio', Buffer.from([0])); // completes 2nd sample [20, 0]
  assert.equal(resources.length, 2);
  const chunks2 = [];
  resources[1].stream.on('data', (c) => chunks2.push(c));
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(Buffer.concat(chunks2).length, 8);
  await controller.leave('done');
});
