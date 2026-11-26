import { readFile } from 'node:fs/promises';
import { PassThrough } from 'node:stream';
import {
  AudioPlayerStatus,
  EndBehaviorType,
  NoSubscriberBehavior,
  StreamType,
  VoiceConnectionDisconnectReason,
  VoiceConnectionStatus,
  createAudioPlayer,
  createAudioResource,
  entersState,
  joinVoiceChannel,
} from '@discordjs/voice';
import prism from 'prism-media';
import sodium from 'libsodium-wrappers';
import {
  Pcm24kMonoTo48kStereo,
  Pcm48kStereoTo16kMono,
  computeRmsInt16LE,
  createSilence16kMono,
} from '../audio/pcmBridge.js';
import { buildSystemInstruction } from '../config.js';
import { resolveVoiceName } from '../gemini/liveSessionManager.js';

const BARGE_IN_RMS_THRESHOLD = 180;
const BARGE_IN_CONSECUTIVE_FRAMES = 2;

const DEFAULT_VOICE_DEPS = {
  joinVoiceChannel,
  createAudioPlayer,
  createAudioResource,
  entersState,
  StreamType,
  AudioPlayerStatus,
  EndBehaviorType,
  VoiceConnectionStatus,
  VoiceConnectionDisconnectReason,
  NoSubscriberBehavior,
  createDecoder: () => new prism.opus.Decoder({ rate: 48000, channels: 2, frameSize: 960 }),
  ensureReady: () => sodium.ready,
};

/**
 * Mengelola satu sesi aktif Discord Voice Channel yang terhubung ke Gemini Live API.
 */
export class VoiceSessionController {
  /**
   * @param {{
   *   config: any,
   *   memoryStore: any,
   *   createLiveManager: (opts: any) => any,
   *   voiceDeps?: typeof DEFAULT_VOICE_DEPS,
   *   readPersona?: (path: string) => Promise<string>,
   *   emptyTimeoutMs?: number
   * }} options
   */
  constructor({ config, memoryStore, createLiveManager, voiceDeps, readPersona, emptyTimeoutMs = 30000 }) {
    this.config = config;
    this.memoryStore = memoryStore;
    this.createLiveManager = createLiveManager;
    this.voiceDeps = { ...DEFAULT_VOICE_DEPS, ...voiceDeps };
    this.readPersona = readPersona || ((path) => readFile(path, 'utf8'));
    this.emptyTimeoutMs = emptyTimeoutMs;
    this.session = null;
    this.joining = false;
  }

  getActiveSession() {
    if (!this.session) return null;
    return {
      guildId: this.session.guildId,
      channelId: this.session.channelId,
      ownerId: this.session.ownerId,
      mode: this.session.mode,
      voiceName: this.session.voiceName,
    };
  }

  canControlSession(userId, isServerOwner = false) {
    if (this.config.ownerDiscordId) {
      return userId === this.config.ownerDiscordId;
    }
    if (this.session) {
      return userId === this.session.ownerId || Boolean(isServerOwner);
    }
    return true;
  }

  canResetMemory(userId, hasManageGuild = false) {
    if (this.config.ownerDiscordId) {
      return userId === this.config.ownerDiscordId;
    }
    return Boolean(hasManageGuild);
  }

  async join({ guildId, channelId, adapterCreator, callerId, isServerOwner = false, textNotify }) {
    if (this.joining) {
      return { ok: false, message: 'Sebentar ya, aku lagi proses masuk ke voice channel~' };
    }
    if (this.session) {
      if (!this.canControlSession(callerId, isServerOwner)) {
        return { ok: false, message: 'Maaf ya, bot lagi dipakai ngobrol di voice channel lain sama pemiliknya.' };
      }
      if (this.session.guildId === guildId && this.session.channelId === channelId) {
        return { ok: true, message: 'Aku sudah ada di voice channel ini kok, tinggal ngomong aja~' };
      }
    } else if (!this.canControlSession(callerId, isServerOwner)) {
      return { ok: false, message: 'Maaf ya, bot ini dikunci khusus untuk pemiliknya.' };
    }

    this.joining = true;
    let liveManager = null;
    let connection = null;
    try {
      if (this.session) {
        await this.leave('moved');
      }

      await this.voiceDeps.ensureReady?.();

      const memoryData = await this.memoryStore.load();
      const personaText = await this.readPersona(this.config.personaPath).catch(
        () => 'Kamu adalah Mei-chan, teman ngobrol Discord yang ceria, imut, dan akrab.'
      );

      const session = {
        guildId,
        channelId,
        ownerId: this.config.ownerDiscordId || callerId,
        mode: 'solo',
        voiceName: resolveVoiceName(this.config.defaultVoice),
        textNotify,
        soloTranscripts: [],
        activeSpeakerId: null,
        activeStreams: new Map(),
        upsampler: new Pcm24kMonoTo48kStereo(),
        outputStream: null,
        emptyTimer: null,
        leaving: false,
        connection: null,
        player: null,
        liveManager: null,
      };

      liveManager = this.createLiveManager({
        apiKey: this.config.geminiApiKey,
        model: this.config.liveModel,
        voiceName: session.voiceName,
        getSystemInstruction: () =>
          buildSystemInstruction({
            personaText,
            memoryData,
            mode: session.mode,
          }),
      });
      session.liveManager = liveManager;

      await liveManager.connect();

      connection = this.voiceDeps.joinVoiceChannel({
        channelId,
        guildId,
        adapterCreator,
        selfDeaf: false,
        selfMute: false,
        daveEncryption: true,
        decryptionFailureTolerance: 36,
      });
      session.connection = connection;

      const player = this.voiceDeps.createAudioPlayer({
        behaviors: {
          noSubscriber: this.voiceDeps.NoSubscriberBehavior.Pause,
          maxMissedFrames: 25,
        },
      });
      session.player = player;
      this.session = session;

      this.#bindSessionEvents(session);

      await this.voiceDeps.entersState(connection, this.voiceDeps.VoiceConnectionStatus.Ready, 15000);
      connection.subscribe(player);
      liveManager.sendGreetingPrompt();
      return {
        ok: true,
        message: `Siap! Aku sudah masuk ke voice channel pakai suara **${session.voiceName}** (mode **solo**). Ayo ngobrol!`,
      };
    } catch (err) {
      if (this.session?.liveManager === liveManager) {
        await this.leave('join-failed');
      } else {
        await liveManager?.disconnect?.().catch(() => {});
        try {
          connection?.destroy?.();
        } catch {
          // ignore
        }
      }
      throw err;
    } finally {
      this.joining = false;
    }
  }

  #bindSessionEvents(session) {
    const { connection, player, liveManager } = session;

    connection.on('error', (err) => {
      console.warn('[VoiceConnection] Error:', err?.message || err);
    });

    connection.on('stateChange', async (_oldState, newState) => {
      if (this.session !== session || session.leaving) return;
      if (newState.status === this.voiceDeps.VoiceConnectionStatus.Destroyed) {
        await this.leave('external-disconnect');
        return;
      }
      if (newState.status === this.voiceDeps.VoiceConnectionStatus.Disconnected) {
        const wsClose = this.voiceDeps.VoiceConnectionDisconnectReason?.WebSocketClose ?? 0;
        if (newState.reason === wsClose && newState.closeCode === 4014) {
          await this.leave('external-disconnect');
          return;
        }
        try {
          await Promise.race([
            this.voiceDeps.entersState(connection, this.voiceDeps.VoiceConnectionStatus.Signalling, 5000),
            this.voiceDeps.entersState(connection, this.voiceDeps.VoiceConnectionStatus.Connecting, 5000),
          ]);
        } catch {
          if (this.session === session && !session.leaving) {
            await this.leave('external-disconnect');
          }
        }
      }
    });

    if (typeof connection.receiver?.on === 'function') {
      connection.receiver.on('error', (err) => {
        console.warn('[VoiceReceiver] Error dekripsi/DAVE tertangani:', err?.message || err);
      });
    }

    player.on('error', (err) => {
      console.warn('[AudioPlayer] Error:', err?.message || err);
      this.#resetOutputPlayback(session);
    });

    player.on('stateChange', (_oldState, newState) => {
      if (newState.status === this.voiceDeps.AudioPlayerStatus.Idle) {
        this.#closeOutputStreamOnly(session);
      }
    });

    liveManager.on('audio', (pcm24k) => {
      if (this.session !== session || session.leaving) return;
      this.#enqueueOutputPcm(session, pcm24k);
    });

    liveManager.on('interrupted', () => {
      if (this.session !== session || session.leaving) return;
      this.#resetOutputPlayback(session);
    });

    liveManager.on('quotaExceeded', () => {
      if (this.session !== session || session.leaving) return;
      session.textNotify?.('⚠️ Kuota gratis Gemini Live API lagi penuh/habis (429). Coba lagi sebentar lagi ya!').catch(() => {});
    });

    liveManager.on('error', (err) => {
      console.warn('[LiveSession] Error:', err?.message || err);
    });

    connection.receiver.speaking.on('start', (userId) => {
      if (this.session !== session || session.leaving) return;
      this.#handleSpeakingStart(session, userId);
    });
  }

  #handleSpeakingStart(session, userId) {
    if (session.mode === 'solo' && userId !== session.ownerId) {
      return;
    }

    if (session.mode === 'rame') {
      if (session.activeSpeakerId && session.activeSpeakerId !== userId) {
        return;
      }
      session.activeSpeakerId = userId;
    }

    const existingSub = session.connection.receiver.subscriptions?.get(userId);
    if (
      session.activeStreams.has(userId) ||
      (existingSub && !existingSub.destroyed && !existingSub.closed && !existingSub.writableEnded)
    ) {
      return;
    }

    let opusStream;
    let decoder;
    try {
      opusStream = session.connection.receiver.subscribe(userId, {
        end: {
          behavior: this.voiceDeps.EndBehaviorType.AfterSilence,
          duration: 700,
        },
      });
      decoder = this.voiceDeps.createDecoder();
    } catch (err) {
      console.warn('[VoiceReceiver] Gagal subscribe stream user:', err?.message || err);
      if (session.activeSpeakerId === userId) session.activeSpeakerId = null;
      return;
    }

    const downsampler = new Pcm48kStereoTo16kMono();
    let sentAnyAudio = false;
    let hadError = false;
    let bargeInFrames = 0;
    let bargeInUnlocked = false;
    let cleaned = false;

    const cleanup = ({ skipSilence = false } = {}) => {
      if (cleaned) return;
      cleaned = true;
      const currentEntry = session.activeStreams.get(userId);
      if (currentEntry?.opusStream === opusStream) {
        session.activeStreams.delete(userId);
      }
      if (session.activeSpeakerId === userId) {
        session.activeSpeakerId = null;
      }
      downsampler.reset();
      try {
        opusStream.destroy?.();
      } catch {
        // ignore
      }
      try {
        decoder.destroy?.();
      } catch {
        // ignore
      }

      if (!skipSilence && !hadError && sentAnyAudio && this.session === session && !session.leaving) {
        session.liveManager.sendAudio16k(createSilence16kMono(200));
        session.liveManager.sendAudioStreamEnd?.();
      }
    };

    session.activeStreams.set(userId, { opusStream, stop: cleanup });

    const onStreamError = (err) => {
      hadError = true;
      console.warn(`[VoiceStream:${userId}] Error dekripsi/decode tertangani:`, err?.message || err);
      cleanup();
    };

    opusStream.on('error', onStreamError);
    decoder.on('error', onStreamError);

    decoder.on('data', (pcm48k) => {
      if (cleaned || this.session !== session || session.leaving) return;
      if (session.mode === 'solo' && userId !== session.ownerId) return;
      const pcm16k = downsampler.push(pcm48k);
      if (pcm16k.length === 0) return;

      const botPlaying = session.player.state?.status === this.voiceDeps.AudioPlayerStatus.Playing;
      if (botPlaying && !bargeInUnlocked) {
        if (computeRmsInt16LE(pcm16k) > BARGE_IN_RMS_THRESHOLD) {
          bargeInFrames += 1;
          if (bargeInFrames < BARGE_IN_CONSECUTIVE_FRAMES) {
            return;
          }
          bargeInUnlocked = true;
        } else {
          bargeInFrames = 0;
          return;
        }
      }

      sentAnyAudio = true;
      session.liveManager.sendAudio16k(pcm16k);
    });

    opusStream.once('end', cleanup);
    opusStream.once('close', cleanup);
    decoder.once('end', cleanup);
    decoder.once('close', cleanup);

    opusStream.pipe(decoder);
  }

  #enqueueOutputPcm(session, pcm24k) {
    const pcm48k = session.upsampler.push(pcm24k);
    if (pcm48k.length === 0) return;

    if (!session.outputStream || session.outputStream.destroyed || session.outputStream.writableEnded) {
      const stream = new PassThrough();
      stream.on('error', () => {});
      session.outputStream = stream;
      const resource = this.voiceDeps.createAudioResource(stream, {
        inputType: this.voiceDeps.StreamType.Raw,
      });
      session.player.play(resource);
    }

    session.outputStream.write(pcm48k);
  }

  #closeOutputStreamOnly(session) {
    if (session.outputStream) {
      try {
        session.outputStream.destroy();
      } catch {
        // ignore
      }
      session.outputStream = null;
    }
  }

  #resetOutputPlayback(session) {
    this.#closeOutputStreamOnly(session);
    session.upsampler.reset();
    try {
      session.player?.stop(true);
    } catch {
      // ignore
    }
  }

  setMode(mode) {
    if (!this.session) return;
    const normalized = mode === 'rame' ? 'rame' : 'solo';
    if (this.session.mode === normalized) return;

    const flushed = this.session.liveManager.consumeTranscripts();
    if (this.session.mode === 'solo' && normalized === 'rame') {
      this.session.soloTranscripts.push(...flushed);
    }
    // Jika berpindah rame -> solo, flushed dibuang dan stream tamu langsung dihentikan.
    this.session.mode = normalized;
    this.session.activeSpeakerId = null;

    if (normalized === 'solo') {
      for (const [uid, entry] of [...this.session.activeStreams.entries()]) {
        if (uid !== this.session.ownerId) {
          entry.stop?.({ skipSilence: true });
        }
      }
    }
  }

  async setVoice(voiceName) {
    if (!this.session) return;
    const resolved = resolveVoiceName(voiceName);
    this.session.voiceName = resolved;
    this.#resetOutputPlayback(this.session);
    await this.session.liveManager.switchVoice(resolved);
  }

  handleVoiceStateUpdate(oldState, newState) {
    const session = this.session;
    if (!session || session.leaving) return;

    const botId =
      oldState?.guild?.members?.me?.id ||
      newState?.guild?.members?.me?.id ||
      oldState?.client?.user?.id ||
      newState?.client?.user?.id;
    const changedUserId = newState?.id || oldState?.id;
    const changedGuildId = newState?.guild?.id || oldState?.guild?.id;

    if (botId && changedUserId === botId && changedGuildId === session.guildId) {
      if (!newState?.channelId) {
        this.leave('external-disconnect').catch((err) => {
          console.warn('[VoiceSessionController] External disconnect cleanup error:', err?.message || err);
        });
        return;
      }
      if (newState.channelId !== session.channelId) {
        session.channelId = newState.channelId;
      }
    }

    const channel =
      oldState?.channelId === session.channelId
        ? oldState.channel
        : newState?.channelId === session.channelId
          ? newState.channel
          : null;

    if (!channel || !channel.members) return;

    const humanCount = Array.from(channel.members.values()).filter((m) => !m?.user?.bot).length;
    if (humanCount === 0) {
      if (!session.emptyTimer) {
        session.emptyTimer = setTimeout(() => {
          session.emptyTimer = null;
          this.leave('auto-empty').catch((err) => {
            console.warn('[VoiceSessionController] Auto-leave error:', err?.message || err);
          });
        }, this.emptyTimeoutMs);
        session.emptyTimer.unref?.();
      }
    } else if (session.emptyTimer) {
      clearTimeout(session.emptyTimer);
      session.emptyTimer = null;
    }
  }

  async leave(reason = 'manual') {
    const session = this.session;
    if (!session || session.leaving) return;

    session.leaving = true;
    this.session = null;

    if (session.emptyTimer) {
      clearTimeout(session.emptyTimer);
      session.emptyTimer = null;
    }

    this.#resetOutputPlayback(session);
    for (const entry of [...session.activeStreams.values()]) {
      entry.stop?.({ skipSilence: true });
    }

    const remaining = session.liveManager?.consumeTranscripts?.() || [];
    if (session.mode === 'solo') {
      session.soloTranscripts.push(...remaining);
    }

    try {
      await session.liveManager?.disconnect?.();
    } catch {
      // ignore
    }

    try {
      session.connection?.destroy?.();
    } catch {
      // ignore
    }

    if (session.soloTranscripts.length > 0) {
      await this.memoryStore.saveSoloSession(session.soloTranscripts);
    }

    if (reason === 'auto-empty') {
      await session.textNotify?.('Aku keluar dari voice channel dulu ya soalnya udah sendirian nih~ 👋').catch(() => {});
    }
  }
}
