import { EventEmitter } from 'node:events';
import { GoogleGenAI, Modality } from '@google/genai';

export const VALID_VOICES = ['Leda', 'Zephyr', 'Aoede', 'Laomedeia'];

/**
 * Mengembalikan nama suara bawaan Gemini yang valid (default: Leda).
 * @param {string} [name]
 * @returns {string}
 */
export function resolveVoiceName(name) {
  if (typeof name !== 'string') return 'Leda';
  const normalized = name.trim().toLowerCase();
  const match = VALID_VOICES.find((v) => v.toLowerCase() === normalized);
  return match || 'Leda';
}

function isInvalidFieldError(errOrEvent) {
  const code = errOrEvent?.code ?? errOrEvent?.status;
  if (code === 1007) return true;
  const msg = String(errOrEvent?.message || errOrEvent?.reason || '');
  return /1007|Unknown name|Invalid JSON payload/i.test(msg);
}

function isQuotaError(errOrEvent) {
  const code = errOrEvent?.status ?? errOrEvent?.code;
  if (code === 429) return true;
  const msg = String(errOrEvent?.message || errOrEvent?.reason || '');
  return /429|RESOURCE_EXHAUSTED|quota/i.test(msg);
}

/**
 * Mengelola koneksi WebSocket Gemini Live API dengan auto-resume, kompresi konteks,
 * fallback field eksperimental (1007), dan penanganan kuota 429.
 */
export class LiveSessionManager extends EventEmitter {
  /**
   * @param {{
   *   apiKey: string,
   *   model: string,
   *   voiceName?: string,
   *   getSystemInstruction: () => string,
   *   clientFactory?: (opts: object) => any
   * }} options
   */
  constructor({ apiKey, model, voiceName = 'Leda', getSystemInstruction, clientFactory, reconnectBaseMs = 5, maxReconnectAttempts = 5 }) {
    super();
    this.apiKey = apiKey;
    this.model = model;
    this.voiceName = resolveVoiceName(voiceName);
    this.getSystemInstruction = getSystemInstruction;
    this.clientFactory = clientFactory || ((opts) => new GoogleGenAI(opts));
    this.reconnectBaseMs = reconnectBaseMs;
    this.maxReconnectAttempts = maxReconnectAttempts;

    this.session = null;
    this.sessionRef = null;
    this.currentAttempt = null;
    this.resumptionHandle = null;
    this.disableExperimentalFlags = false;
    this.isClosingIntentionally = false;
    this.reconnecting = false;
    this.reconnectAttempts = 0;
    this.reconnectTimer = null;

    this.transcripts = [];
    this.pendingUserText = '';
    this.pendingModelText = '';
  }

  #clearReconnectTimer() {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.reconnecting = false;
  }

  async connect() {
    this.#clearReconnectTimer();
    this.isClosingIntentionally = false;
    const useExperimental = !this.disableExperimentalFlags && /2\.5|preview/i.test(this.model);

    try {
      await this.#openSession({ useExperimental });
    } catch (err) {
      if (useExperimental && isInvalidFieldError(err)) {
        this.disableExperimentalFlags = true;
        await this.#openSession({ useExperimental: false });
        return;
      }
      if (isQuotaError(err) && !this.currentAttempt?.quotaEmitted) {
        if (this.currentAttempt) this.currentAttempt.quotaEmitted = true;
        this.emit('quotaExceeded', err);
      }
      throw err;
    }
  }

  async #openSession({ useExperimental }) {
    const clientOpts = useExperimental
      ? { apiKey: this.apiKey, httpOptions: { apiVersion: 'v1alpha' } }
      : { apiKey: this.apiKey };

    const ai = this.clientFactory(clientOpts);
    const systemText = typeof this.getSystemInstruction === 'function' ? this.getSystemInstruction() : '';

    const config = {
      responseModalities: [Modality.AUDIO],
      speechConfig: {
        voiceConfig: {
          prebuiltVoiceConfig: {
            voiceName: this.voiceName,
          },
        },
      },
      contextWindowCompression: {
        slidingWindow: {},
      },
      sessionResumption: this.resumptionHandle ? { handle: this.resumptionHandle } : {},
      inputAudioTranscription: {},
      outputAudioTranscription: {},
    };

    if (systemText) {
      config.systemInstruction = { parts: [{ text: systemText }] };
    }

    if (useExperimental) {
      config.enableAffectiveDialog = true;
      config.proactivity = { proactiveAudio: true };
    }

    if (this.currentAttempt) {
      this.currentAttempt.closedByUs = true;
    }
    const attempt = { settled: false, closedByUs: false, quotaEmitted: false, session: null };
    this.currentAttempt = attempt;

    const session = await ai.live.connect({
      model: this.model,
      config,
      callbacks: {
        onopen: () => {
          if (attempt.closedByUs || this.isClosingIntentionally) return;
          this.emit('open');
        },
        onmessage: (message) => {
          if (attempt.closedByUs || this.isClosingIntentionally) return;
          this.#handleServerMessage(message);
        },
        onerror: (err) => {
          if (attempt.closedByUs || this.isClosingIntentionally) return;
          if (isQuotaError(err)) {
            if (!attempt.quotaEmitted) {
              attempt.quotaEmitted = true;
              this.emit('quotaExceeded', err);
            }
            return;
          }
          if (!attempt.settled) return;
          this.#safeEmitError(err instanceof Error ? err : new Error(String(err?.message || err)));
        },
        onclose: (event) => {
          if (attempt.session && this.session === attempt.session) {
            this.session = null;
          }
          if (attempt.closedByUs || this.isClosingIntentionally) return;
          if (isQuotaError(event)) {
            if (!attempt.quotaEmitted) {
              attempt.quotaEmitted = true;
              this.emit('quotaExceeded', new Error(String(event?.reason || '429 RESOURCE_EXHAUSTED')));
            }
            return;
          }
          if (useExperimental && isInvalidFieldError(event)) {
            this.disableExperimentalFlags = true;
          }
          if (!attempt.settled) {
            // Penolakan saat handshake ditangani langsung oleh catch di connect() tanpa timer paralel.
            return;
          }
          this.#scheduleReconnect('onclose');
        },
      },
    });

    attempt.settled = true;
    attempt.session = session;
    this.reconnecting = false;
    this.reconnectAttempts = 0;

    const sessionRef = {
      close: () => {
        attempt.closedByUs = true;
        try {
          session?.close?.();
        } catch {
          // Abaikan error saat menutup socket lama
        }
      },
    };

    this.sessionRef = sessionRef;
    this.session = session;
  }

  #handleServerMessage(message) {
    if (!message || typeof message !== 'object') return;

    if (message.sessionResumptionUpdate?.resumable && message.sessionResumptionUpdate?.newHandle) {
      this.resumptionHandle = message.sessionResumptionUpdate.newHandle;
    }

    const sc = message.serverContent;
    if (sc) {
      if (sc.interrupted) {
        this.emit('interrupted');
      }

      if (sc.inputTranscription?.text) {
        this.#flushModelPending();
        this.pendingUserText += sc.inputTranscription.text;
      }

      if (sc.outputTranscription?.text) {
        this.#flushUserPending();
        this.pendingModelText += sc.outputTranscription.text;
      }

      if (sc.modelTurn?.parts) {
        for (const part of sc.modelTurn.parts) {
          if (part?.inlineData?.data) {
            const buf = Buffer.from(part.inlineData.data, 'base64');
            if (buf.length > 0) {
              this.emit('audio', buf);
            }
          }
        }
      }

      if (sc.turnComplete || sc.interrupted) {
        this.#flushPendingTranscripts();
      }
    }

    if (message.goAway) {
      this.#scheduleReconnect('goAway');
    }
  }

  #flushUserPending() {
    const text = this.pendingUserText.trim();
    if (text) {
      this.transcripts.push({ role: 'user', text });
    }
    this.pendingUserText = '';
  }

  #flushModelPending() {
    const text = this.pendingModelText.trim();
    if (text) {
      this.transcripts.push({ role: 'model', text });
    }
    this.pendingModelText = '';
  }

  #flushPendingTranscripts() {
    this.#flushUserPending();
    this.#flushModelPending();
  }

  #scheduleReconnect(reason) {
    if (this.isClosingIntentionally || this.reconnecting) return;
    if (this.reconnectAttempts >= this.maxReconnectAttempts) {
      this.#safeEmitError(new Error(`Gagal menyambung ulang ke Gemini Live setelah ${this.maxReconnectAttempts} percobaan.`));
      return;
    }

    const delayMs = Math.min(5000, this.reconnectBaseMs * (4 ** this.reconnectAttempts));
    this.reconnectAttempts += 1;
    this.reconnecting = true;
    this.emit('reconnecting', { reason, attempt: this.reconnectAttempts });

    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
    }
    this.reconnectTimer = setTimeout(async () => {
      this.reconnectTimer = null;
      if (this.isClosingIntentionally) {
        this.reconnecting = false;
        return;
      }
      this.#closeCurrentSessionOnly();
      try {
        await this.connect();
      } catch (err) {
        this.reconnecting = false;
        if (!isQuotaError(err)) {
          this.#safeEmitError(err);
        }
      }
    }, delayMs);
    this.reconnectTimer.unref?.();
  }

  #closeCurrentSessionOnly() {
    if (this.sessionRef) {
      this.sessionRef.close?.();
      this.sessionRef = null;
    }
    this.session = null;
  }

  #safeEmitError(err) {
    if (this.listenerCount('error') > 0) {
      this.emit('error', err);
    } else {
      console.warn('[LiveSessionManager]', err?.message || err);
    }
  }

  /**
   * Mengirim chunk PCM 16kHz mono ke Gemini Live.
   * @param {Buffer} pcm16kMono
   */
  sendAudio16k(pcm16kMono) {
    if (!this.session || !pcm16kMono || pcm16kMono.length === 0) return;
    try {
      this.session.sendRealtimeInput({
        audio: {
          data: pcm16kMono.toString('base64'),
          mimeType: 'audio/pcm;rate=16000',
        },
      });
    } catch (err) {
      this.#safeEmitError(err);
    }
  }

  /**
   * Memberi tahu VAD server bahwa pengguna berhenti berbicara sementara.
   */
  sendAudioStreamEnd() {
    if (!this.session) return;
    try {
      this.session.sendRealtimeInput({ audioStreamEnd: true });
    } catch {
      // Abaikan jika socket sedang berpindah sesi
    }
  }

  /**
   * Memicu sapaan awal atau pengingat konteks singkat via clientContent.
   * @param {string} [text]
   */
  sendGreetingPrompt(text = 'Halo! Aku baru masuk voice channel nih, sapa aku dengan hangat dan singkat ya!') {
    if (!this.session) return;
    try {
      this.session.sendClientContent({
        turns: [{ role: 'user', parts: [{ text }] }],
        turnComplete: true,
      });
    } catch (err) {
      this.#safeEmitError(err);
    }
  }

  /**
   * Mengganti suara aktif dengan membuka ulang sesi menggunakan resumptionHandle terakhir.
   * @param {string} newVoice
   */
  async switchVoice(newVoice) {
    this.#clearReconnectTimer();
    this.voiceName = resolveVoiceName(newVoice);
    this.#closeCurrentSessionOnly();
    await this.connect();
  }

  /**
   * Mengambil salinan transkrip terkumpul lalu mengosongkan buffer transkrip internal.
   * @returns {Array<{ role: 'user' | 'model', text: string }>}
   */
  consumeTranscripts() {
    this.#flushPendingTranscripts();
    const copy = this.transcripts.slice();
    this.transcripts = [];
    return copy;
  }

  async disconnect() {
    this.isClosingIntentionally = true;
    this.reconnecting = false;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.#closeCurrentSessionOnly();
  }
}
