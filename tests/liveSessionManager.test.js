import test from 'node:test';
import assert from 'node:assert/strict';
import { LiveSessionManager, VALID_VOICES, resolveVoiceName } from '../src/gemini/liveSessionManager.js';

function createMockClientFactory(connectImpl) {
  const calls = [];
  const factory = (opts) => ({
    live: {
      connect: async (params) => {
        calls.push({ opts, params });
        return connectImpl(params, calls.length);
      },
    },
  });
  return { factory, calls };
}

test('resolveVoiceName matches valid voices case-insensitively and defaults to Leda', () => {
  assert.deepEqual(VALID_VOICES, ['Leda', 'Zephyr', 'Aoede', 'Laomedeia']);
  assert.equal(resolveVoiceName('zephyr'), 'Zephyr');
  assert.equal(resolveVoiceName('AOEDE'), 'Aoede');
  assert.equal(resolveVoiceName('unknown'), 'Leda');
  assert.equal(resolveVoiceName(), 'Leda');
});

test('connects with Leda, slidingWindow compression, emits audio/interrupted, and resumes on goAway', async () => {
  const sessions = [];
  const { factory, calls } = createMockClientFactory((params) => {
    const sent = [];
    const sess = {
      params,
      sent,
      sendRealtimeInput: (p) => sent.push(p),
      sendClientContent: (p) => sent.push(p),
      close: () => {},
    };
    sessions.push(sess);
    queueMicrotask(() => params.callbacks.onopen?.());
    return sess;
  });

  const mgr = new LiveSessionManager({
    apiKey: 'k',
    model: 'gemini-3.8-live',
    voiceName: 'Leda',
    getSystemInstruction: () => 'Persona Unya',
    clientFactory: factory,
  });

  const audios = [];
  let interrupted = 0;
  mgr.on('audio', (buf) => audios.push(buf));
  mgr.on('interrupted', () => {
    interrupted += 1;
  });

  await mgr.connect();
  assert.equal(calls[0].params.config.speechConfig.voiceConfig.prebuiltVoiceConfig.voiceName, 'Leda');
  assert.ok(calls[0].params.config.contextWindowCompression.slidingWindow);

  const sampleIn = Buffer.from([10, 20, 30, 40]);
  mgr.sendAudio16k(sampleIn);
  assert.equal(sessions[0].sent[0].audio.mimeType, 'audio/pcm;rate=16000');
  assert.equal(sessions[0].sent[0].audio.data, sampleIn.toString('base64'));

  mgr.sendGreetingPrompt('Sapa halo');
  assert.equal(sessions[0].sent[1].turns[0].parts[0].text, 'Sapa halo');

  const pcmOut = Buffer.from([1, 2, 3, 4]);
  calls[0].params.callbacks.onmessage({
    serverContent: {
      interrupted: true,
      inputTranscription: { text: 'Halo Unya' },
      outputTranscription: { text: 'Hai juga!' },
      turnComplete: true,
      modelTurn: { parts: [{ inlineData: { data: pcmOut.toString('base64') } }] },
    },
    sessionResumptionUpdate: { resumable: true, newHandle: 'handle-abc' },
  });
  assert.equal(interrupted, 1);
  assert.deepEqual(audios[0], pcmOut);
  assert.deepEqual(mgr.consumeTranscripts(), [
    { role: 'user', text: 'Halo Unya' },
    { role: 'model', text: 'Hai juga!' },
  ]);
  assert.deepEqual(mgr.consumeTranscripts(), []);

  calls[0].params.callbacks.onmessage({ goAway: { timeLeft: '5s' } });
  await new Promise((r) => setTimeout(r, 25));
  assert.equal(calls.length, 2);
  assert.equal(calls[1].params.config.sessionResumption.handle, 'handle-abc');
  await mgr.disconnect();
});

test('retries without experimental flags on 1007 unknown field and emits quotaExceeded on 429', async () => {
  const { factory, calls } = createMockClientFactory((params, attempt) => {
    if (attempt === 1) {
      const err = new Error('1007 Invalid JSON payload: Unknown name "enableAffectiveDialog"');
      err.code = 1007;
      throw err;
    }
    if (attempt === 3) {
      const err = new Error('429 RESOURCE_EXHAUSTED');
      err.status = 429;
      throw err;
    }
    queueMicrotask(() => params.callbacks.onopen?.());
    return { sendRealtimeInput: () => {}, sendClientContent: () => {}, close: () => {} };
  });

  const mgr = new LiveSessionManager({
    apiKey: 'k',
    model: 'gemini-2.5-flash-native-audio-preview-12-2025',
    voiceName: 'Zephyr',
    getSystemInstruction: () => 'Persona',
    clientFactory: factory,
  });

  await mgr.connect();
  assert.equal(calls.length, 2);
  assert.equal(calls[0].opts.httpOptions.apiVersion, 'v1alpha');
  assert.equal(calls[0].params.config.enableAffectiveDialog, true);
  assert.equal(calls[1].params.config.enableAffectiveDialog, undefined);

  let quotaHits = 0;
  mgr.on('quotaExceeded', () => {
    quotaHits += 1;
  });
  await assert.rejects(() => mgr.switchVoice('Aoede'), /429/);
  assert.equal(quotaHits, 1);
  await mgr.disconnect();
});

test('does not spawn duplicate reconnect loop when SDK fires onopen + onclose(1007) or rejects on 429 before setupComplete', async () => {
  const { factory, calls } = createMockClientFactory((params, attempt) => {
    if (attempt === 1) {
      params.callbacks.onopen?.();
      params.callbacks.onclose?.({ code: 1007, reason: 'Unknown name "enableAffectiveDialog"' });
      const err = new Error('Live connection closed before setup completed (code 1007)');
      err.code = 1007;
      return Promise.reject(err);
    }
    queueMicrotask(() => params.callbacks.onopen?.());
    return Promise.resolve({ sendRealtimeInput: () => {}, sendClientContent: () => {}, close: () => {} });
  });

  const mgr = new LiveSessionManager({
    apiKey: 'k',
    model: 'gemini-2.5-flash-native-audio-preview-12-2025',
    voiceName: 'Leda',
    getSystemInstruction: () => 'Persona',
    clientFactory: factory,
  });

  await mgr.connect();
  await new Promise((r) => setTimeout(r, 35));
  assert.equal(calls.length, 2);
  await mgr.disconnect();

  const failFactory = createMockClientFactory((params) => {
    params.callbacks.onerror?.({ message: '429 RESOURCE_EXHAUSTED' });
    params.callbacks.onclose?.({ code: 1006, reason: '' });
    return Promise.reject(new Error('429 RESOURCE_EXHAUSTED'));
  });
  const failMgr = new LiveSessionManager({
    apiKey: 'k',
    model: 'gemini-3.8-live',
    voiceName: 'Leda',
    getSystemInstruction: () => 'Persona',
    clientFactory: failFactory.factory,
  });
  let quotaCount = 0;
  failMgr.on('quotaExceeded', () => {
    quotaCount += 1;
  });
  await assert.rejects(() => failMgr.connect(), /429/);
  await new Promise((r) => setTimeout(r, 35));
  assert.equal(failFactory.calls.length, 1);
  assert.equal(quotaCount, 1);
  await failMgr.disconnect();
});
