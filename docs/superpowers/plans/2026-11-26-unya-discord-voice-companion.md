# Unya Discord Voice Companion Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Membangun bot Discord AI voice companion pribadi berbahasa Indonesia santai dengan suara imut (`Leda`/`Zephyr`) yang mendengar warna suara (*deep*) dan intonasi pengguna secara langsung via Gemini Live Native Audio dengan beban 0% GPU di Windows Node.js v24.

**Architecture:** Aplikasi Node.js v24 ESM satu sesi aktif yang menjembatani Discord Voice (`@discordjs/voice` + `@snazzah/davey` DAVE E2EE + `opusscript`) dengan WebSocket `@google/genai` Gemini Live API melalui konverter PCM *pure-JS* (48kHz stereo ↔ 16kHz/24kHz mono), dilengkapi *auto-reconnect* sesi panjang (`sessionResumption` + `contextWindowCompression`) dan penyimpanan memori lokal khusus mode solo (`data/memory.json`).

**Tech Stack:** Node.js v24.17.0 (ESM, built-in `node:test`), `discord.js@^14.28.1`, `@discordjs/voice@^0.19.2`, `@snazzah/davey@^0.2.0`, `prism-media@^1.3.5`, `opusscript@^0.1.1`, `libsodium-wrappers@^0.8.4`, `ffmpeg-static@^5.3.0`, `@google/genai@^3.6.1`, `dotenv@^16.4.7`.

**Spec:** `C:\Users\ACER\.gemini\antigravity\scratch\unya-discord-bot\docs\superpowers\specs\2026-11-26-unya-discord-voice-companion-design.md`

## Global Constraints

- Target perangkat: Windows (~8 GB RAM, NVIDIA MX350 2 GB VRAM), Node.js v24.17.0 terpasang; tidak ada `python` maupun `ffmpeg` di sistem `PATH` global.
- Paket bebas kompilasi C++ (`node-gyp`); pada PowerShell Windows wajib menjalankan perintah npm via `npm.cmd` karena `npm.ps1` terblokir `ExecutionPolicy`.
- Target beban: 0% penggunaan GPU lokal, RAM bot ~100–150 MB.
- Model Live API *default*: `gemini-3.8-live` via `.env`, dengan dukungan *fallback* ke `gemini-2.5-flash-native-audio-preview-12-2025` menggunakan endpoint `v1alpha` (`httpOptions: { apiVersion: "v1alpha" }`).
- Suara *default*: `Leda` (opsi: `Leda`, `Zephyr`, `Aoede`, `Laomedeia`).
- Sesi tunggal per instansi bot (1 VC aktif dalam satu waktu), auto-leave 30 detik jika VC kosong, dan hanya streaming audio saat ada pembicara aktif + jeda akhir kalimat singkat.
- Memori pribadi (`data/memory.json`) hanya diperbarui dari percakapan saat `/mode solo`; percakapan `/mode rame` tidak memperbarui fakta profil pemilik.
- Hak akses perintah: `/leave`, `/mode`, `/suara` dibatasi ke `OWNER_DISCORD_ID` (atau pemanggil `/join` sesi aktif / pemilik server jika kosong); `/reset-memori` wajib `OWNER_DISCORD_ID` atau izin `ManageGuild`.

## Review Focus

1. Potongan buffer PCM berukuran ganjil/tidak kelipatan *frame* (mis. 13 byte stereo 48kHz atau 5 byte mono 24kHz) tidak boleh merusak urutan *endianness* int16 menjadi suara kresek atau melempar `RangeError` → diuji di **Task 2 (`tests/pcmBridge.test.js`)**.
2. Penolakan WebSocket kode `1007` (*unknown field*) saat *endpoint*/model menolak flag eksperimental (`enableAffectiveDialog` / `proactivity`) wajib otomatis mencoba ulang koneksi dengan konfigurasi dasar tanpa menggagalkan `/join` → diuji di **Task 3 (`tests/liveSessionManager.test.js`)**.
3. Error kuota habis `429 RESOURCE_EXHAUSTED` pada Free Tier baik saat percakapan maupun saat meringkas memori tidak boleh membuat proses bot *crash* atau menimpa `data/memory.json` yang sudah ada → diuji di **Task 1 (`tests/memoryStore.test.js`)** & **Task 3 (`tests/liveSessionManager.test.js`)**.
4. Error transisi dekripsi DAVE E2EE (`DecryptionFailed(UnencryptedWhenPassthroughDisabled)`) pada `VoiceReceiver` / *stream* Opus wajib tertangkap *error guard* tanpa mematikan proses Node.js dan tetap memulihkan langganan audio berikutnya → diuji di **Task 4 (`tests/voiceSessionController.test.js`)**.
5. Anggota lain di server mencoba `/reset-memori` tanpa izin `ManageGuild` (ketika `OWNER_DISCORD_ID` kosong) atau memanggil `/join` dari VC berbeda saat sesi sedang aktif wajib ditolak dengan pesan sopan tanpa memutus obrolan pemilik → diuji di **Task 5 (`tests/commands.test.js`)**.

## File Structure

- `package.json`, `.gitignore`, `.env.example`, `persona.md` — Konfigurasi proyek Node ESM, dependensi bebas kompilasi, template token, dan prompt kepribadian Unya berbahasa Indonesia.
- `src/config.js` — Memuat dan memvalidasi variabel lingkungan (`loadConfig`) serta menyusun instruksi sistem lengkap (`buildSystemInstruction`).
- `src/memory/memoryStore.js` — Mengelola baca/tulis atomik `data/memory.json`, pemformatan prompt memori, dan pemadatan ringkasan sesi solo.
- `src/audio/pcmBridge.js` — Resampler & konverter PCM *pure-JS* (48kHz stereo ↔ 16kHz/24kHz mono) tahan *chunk* ganjil, penghitung RMS suara, dan generator hening 16kHz.
- `src/gemini/liveSessionManager.js` — Wrapper `@google/genai` Live API (`connect`, `sendAudio16k`, `switchVoice`, `sessionResumption`, `contextWindowCompression`, fallback `1007`, handling `429`).
- `src/voice/voiceSessionController.js` — Pengendali sesi Discord VC tunggal (DAVE E2EE `selfDeaf: false`, mode `solo`/`rame` *turn-gating*, *barge-in*, *auto-leave* 30s, proteksi memori solo, error guard DAVE).
- `src/discord/commands.js` — Definisi 5 *slash commands* (`/join`, `/leave`, `/mode`, `/suara`, `/reset-memori`) dan *handler* validasi hak aksesnya.
- `src/registerCommands.js` — Skrip pendaftaran *slash commands* ke Discord REST API.
- `src/index.js` — Titik masuk aplikasi (`Client`, listener `interactionCreate`, `voiceStateUpdate`, `SIGINT`/`SIGTERM` graceful shutdown).
- `README.md` — Panduan langkah demi langkah berbahasa Indonesia dari nol hingga bot aktif di Discord.
- `tests/*.test.js` — Rangkaian pengujian otomatis berbasis `node:test`.

---

### Task 1: Inisialisasi Proyek, Konfigurasi, Persona, & Memory Store

**Files:**
- Create: `C:\Users\ACER\.gemini\antigravity\scratch\unya-discord-bot\package.json`
- Create: `C:\Users\ACER\.gemini\antigravity\scratch\unya-discord-bot\.gitignore`
- Create: `C:\Users\ACER\.gemini\antigravity\scratch\unya-discord-bot\.env.example`
- Create: `C:\Users\ACER\.gemini\antigravity\scratch\unya-discord-bot\persona.md`
- Create: `C:\Users\ACER\.gemini\antigravity\scratch\unya-discord-bot\src\config.js`
- Create: `C:\Users\ACER\.gemini\antigravity\scratch\unya-discord-bot\src\memory\memoryStore.js`
- Test: `C:\Users\ACER\.gemini\antigravity\scratch\unya-discord-bot\tests\config.test.js`
- Test: `C:\Users\ACER\.gemini\antigravity\scratch\unya-discord-bot\tests\memoryStore.test.js`

**Interfaces:**
- Consumes: none (lapisan fondasi).
- Produces:
  - `loadConfig(env = process.env): AppConfig` — mengembalikan `{ discordToken, discordClientId, geminiApiKey, ownerDiscordId, liveModel, summaryModel, defaultVoice, personaPath, memoryPath }`; melempar `Error` jika `DISCORD_BOT_TOKEN`, `DISCORD_CLIENT_ID`, atau `GEMINI_API_KEY` kosong.
  - `buildSystemInstruction({ personaText, memoryData, mode }): string` — menggabungkan `personaText`, ringkasan `memoryData`, aturan sensitivitas warna suara/intonasi, dan aturan nimbrung khusus `mode === 'rame'`.
  - `class MemoryStore` dengan `constructor({ filePath, summarizer })`, `async load(): Promise<MemoryData>`, `async reset(): Promise<void>`, `formatForPrompt(data): string`, `async saveSoloSession(transcriptEntries): Promise<MemoryData>` (`MemoryData = { facts: string[], lastSummary: string, updatedAt: string | null }`).

- [ ] **Step 1: Inisialisasi repositori git dan file dasar proyek (`package.json`, `.gitignore`, `.env.example`, `persona.md`)**

Buat `package.json` (`"type": "module"`, scripts `start`, `register`, `test: "node --test"`), `.gitignore` (`node_modules/`, `.env`, `data/*.json`, `data/*.tmp`), `.env.example` (`DISCORD_BOT_TOKEN`, `DISCORD_CLIENT_ID`, `GEMINI_API_KEY`, `OWNER_DISCORD_ID=`, `GEMINI_LIVE_MODEL=gemini-3.8-live`, `GEMINI_SUMMARY_MODEL=gemini-2.5-flash`, `BOT_VOICE=Leda`), dan `persona.md` (instruksi kepribadian Unya Bahasa Indonesia kasual yang ceria, imut, peka terhadap nada/warna suara seperti *deep* atau capek tanpa mengulang komentar canggung, serta tahu kapan diam saat `rame`).

- [ ] **Step 2: Pasang dependensi menggunakan `npm.cmd` dan pastikan instalasi bebas C++ build error**

Run:
```powershell
Set-Location 'C:\Users\ACER\.gemini\antigravity\scratch\unya-discord-bot'
git init
npm.cmd install discord.js@^14.28.1 @discordjs/voice@^0.19.2 @snazzah/davey@^0.2.0 prism-media@^1.3.5 opusscript@^0.1.1 libsodium-wrappers@^0.8.4 ffmpeg-static@^5.3.0 @google/genai@^3.6.1 dotenv@^16.4.7
```
Expected: Exit code `0`, `node_modules/@snazzah/davey` dan `node_modules/opusscript` terpasang tanpa error `node-gyp`.

- [ ] **Step 3: Tulis failing tests di `tests/config.test.js` dan `tests/memoryStore.test.js`**

```js
// tests/config.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadConfig, buildSystemInstruction } from '../src/config.js';

test('loadConfig sets safe defaults and validates required tokens', () => {
  assert.throws(() => loadConfig({}), /DISCORD_BOT_TOKEN/);
  const cfg = loadConfig({
    DISCORD_BOT_TOKEN: 't1',
    DISCORD_CLIENT_ID: 'c1',
    GEMINI_API_KEY: 'g1',
  });
  assert.equal(cfg.liveModel, 'gemini-3.8-live');
  assert.equal(cfg.defaultVoice, 'Leda');
  assert.equal(cfg.ownerDiscordId, '');
});

test('buildSystemInstruction embeds memory prompt and rame mode guidance', () => {
  const prompt = buildSystemInstruction({
    personaText: 'Kamu adalah Unya.',
    memoryData: { facts: ['Suka kopi susu'], lastSummary: 'Kemarin main game.', updatedAt: null },
    mode: 'rame',
  });
  assert.match(prompt, /Kamu adalah Unya/);
  assert.match(prompt, /Suka kopi susu/);
  assert.match(prompt, /rame/i);
});
```

```js
// tests/memoryStore.test.js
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
      summarizer: async () => ({ facts: ['Punya suara deep', 'Tinggal di Jakarta'], summary: 'Ngobrol santai soal musik.' }),
    });
    const initial = await store.load();
    assert.deepEqual(initial, { facts: [], lastSummary: '', updatedAt: null });

    const saved = await store.saveSoloSession([{ role: 'user', text: 'Halo Unya' }]);
    assert.deepEqual(saved.facts, ['Punya suara deep', 'Tinggal di Jakarta']);
    assert.equal(saved.lastSummary, 'Ngobrol santai soal musik.');
    assert.ok(saved.updatedAt);

    await store.reset();
    const afterReset = await store.load();
    assert.deepEqual(afterReset.facts, []);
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
    const raw = JSON.parse(await readFile(filePath, 'utf8'));
    assert.equal(raw.lastSummary, 'Ringkasan lama');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
```

- [ ] **Step 4: Jalankan test untuk memverifikasi status FAIL awal**

Run: `node --test tests/config.test.js tests/memoryStore.test.js`
Expected: FAIL (`Cannot find module '../src/config.js'`).

- [ ] **Step 5: Implementasikan `src/config.js` dan `src/memory/memoryStore.js`**

- Di `src/config.js`, implementasikan `loadConfig(env)` dan `buildSystemInstruction({ personaText, memoryData, mode })` (mendukung default `gemini-3.8-live`, `gemini-2.5-flash`, `Leda`, path relatif ke `process.cwd()`).
- Di `src/memory/memoryStore.js`, implementasikan `MemoryStore` dengan penulisan atomik (`writeFile(filePath + '.tmp')` lalu `rename`), deduplikasi fakta maksimal 20 item terbaru, dan `try/catch` pada `summarizer` agar error jaringan atau `429` tidak melempar unhandled exception atau menimpa data lama. Sertakan helper `createGeminiSummarizer({ apiKey, model })` untuk panggilan teks `@google/genai` saat dipakai di produksi.

- [ ] **Step 6: Jalankan test untuk memastikan semuanya PASS dan lakukan commit**

Run: `node --test tests/config.test.js tests/memoryStore.test.js`
Expected: PASS (semua test hijau).

```powershell
git add package.json package-lock.json .gitignore .env.example persona.md src/config.js src/memory/memoryStore.js tests/config.test.js tests/memoryStore.test.js
git commit -m "feat: initialize project config, persona, and atomic memory store"
```

---

### Task 2: Jembatan Audio PCM Pure-JS & Helper VAD

**Files:**
- Create: `C:\Users\ACER\.gemini\antigravity\scratch\unya-discord-bot\src\audio\pcmBridge.js`
- Test: `C:\Users\ACER\.gemini\antigravity\scratch\unya-discord-bot\tests\pcmBridge.test.js`

**Interfaces:**
- Consumes: none.
- Produces:
  - `class Pcm48kStereoTo16kMono` dengan `push(chunk: Buffer): Buffer` dan `reset(): void` (mengonsumsi kelipatan 12 byte = 3 frame stereo 48kHz, memadukan L+R lalu merata-ratakan 3 frame berurutan menjadi 1 sampel mono 16kHz 2 byte int16LE; sisa byte ditahan di buffer internal hingga `push` berikutnya).
  - `class Pcm24kMonoTo48kStereo` dengan `push(chunk: Buffer): Buffer` dan `reset(): void` (mengonsumsi kelipatan 2 byte = 1 sampel mono 24kHz int16LE, menginterpolasi linier terhadap sampel sebelumnya menjadi 2 frame stereo 48kHz = 8 byte; sisa 1 byte ganjil ditahan aman).
  - `computeRmsInt16LE(pcmBuffer: Buffer): number` (menghitung Root Mean Square dalam skala `0`–`32768`).
  - `createSilence16kMono(durationMs: number): Buffer` (menghasilkan `Buffer.alloc(Math.round(16000 * (durationMs / 1000)) * 2)`).

- [ ] **Step 1: Tulis failing tests di `tests/pcmBridge.test.js`**

```js
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  Pcm48kStereoTo16kMono,
  Pcm24kMonoTo48kStereo,
  computeRmsInt16LE,
  createSilence16kMono,
} from '../src/audio/pcmBridge.js';

test('Pcm48kStereoTo16kMono downsamples 3 stereo frames (12B) into 1 mono sample (2B)', () => {
  const conv = new Pcm48kStereoTo16kMono();
  const input = Buffer.alloc(24); // 6 stereo frames (2 output samples)
  for (let i = 0; i < 6; i++) {
    const val = i < 3 ? 6000 : -3000;
    input.writeInt16LE(val, i * 4);
    input.writeInt16LE(val, i * 4 + 2);
  }
  const out = conv.push(input);
  assert.equal(out.length, 4);
  assert.equal(out.readInt16LE(0), 6000);
  assert.equal(out.readInt16LE(2), -3000);
});

test('Pcm48kStereoTo16kMono and Pcm24kMonoTo48kStereo handle odd-sized byte chunks safely', () => {
  const downA = new Pcm48kStereoTo16kMono();
  const downB = new Pcm48kStereoTo16kMono();
  const full24 = Buffer.alloc(24);
  for (let i = 0; i < 12; i++) full24.writeInt16LE((i + 1) * 500, i * 2);

  const whole = downA.push(full24);
  const split = Buffer.concat([
    downB.push(full24.subarray(0, 5)),
    downB.push(full24.subarray(5, 12)),
    downB.push(full24.subarray(12, 24)),
  ]);
  assert.deepEqual(split, whole);

  const upA = new Pcm24kMonoTo48kStereo();
  const upB = new Pcm24kMonoTo48kStereo();
  const mono6 = Buffer.alloc(6);
  mono6.writeInt16LE(1000, 0);
  mono6.writeInt16LE(2000, 2);
  mono6.writeInt16LE(3000, 4);
  const upWhole = upA.push(mono6);
  const upSplit = Buffer.concat([upB.push(mono6.subarray(0, 3)), upB.push(mono6.subarray(3, 6))]);
  assert.equal(upWhole.length, 24);
  assert.deepEqual(upSplit, upWhole);
});

test('computeRmsInt16LE and createSilence16kMono measure energy and silence accurately', () => {
  const silence = createSilence16kMono(200);
  assert.equal(silence.length, 6400);
  assert.equal(computeRmsInt16LE(silence), 0);

  const loud = Buffer.alloc(4);
  loud.writeInt16LE(1000, 0);
  loud.writeInt16LE(-1000, 2);
  assert.equal(Math.round(computeRmsInt16LE(loud)), 1000);
});
```

- [ ] **Step 2: Jalankan test untuk memverifikasi status FAIL**

Run: `node --test tests/pcmBridge.test.js`
Expected: FAIL (`Cannot find module '../src/audio/pcmBridge.js'`).

- [ ] **Step 3: Implementasikan `src/audio/pcmBridge.js`**

Pastikan sisa byte di setiap `push()` digabungkan via `Buffer.concat([this.remainder, chunk])`, hanya memproses kelipatan 12 byte (downsampler) atau 2 byte (upsampler), dan meng-clamp hasil `int16` di `[-32768, 32767]`.

- [ ] **Step 4: Jalankan test untuk memverifikasi PASS dan commit**

Run: `node --test tests/pcmBridge.test.js`
Expected: PASS.

```powershell
git add src/audio/pcmBridge.js tests/pcmBridge.test.js
git commit -m "feat: add odd-chunk-safe pure-JS PCM bridge and VAD energy helpers"
```

---

### Task 3: Manajer Sesi Gemini Live Tahan Banting

**Files:**
- Create: `C:\Users\ACER\.gemini\antigravity\scratch\unya-discord-bot\src\gemini\liveSessionManager.js`
- Test: `C:\Users\ACER\.gemini\antigravity\scratch\unya-discord-bot\tests\liveSessionManager.test.js`

**Interfaces:**
- Consumes: `@google/genai` (`GoogleGenAI`, `Modality`).
- Produces:
  - `VALID_VOICES = ['Leda', 'Zephyr', 'Aoede', 'Laomedeia']`
  - `resolveVoiceName(name?: string): string`
  - `class LiveSessionManager extends EventEmitter`
    - `constructor({ apiKey, model, voiceName, getSystemInstruction, clientFactory })`
    - `async connect(): Promise<void>` — menggunakan `apiVersion: 'v1alpha'` saat `model` adalah seri preview `2.5` (dengan `enableAffectiveDialog: true` dan `proactivity: { proactiveAudio: true }`), atau konfigurasi standar untuk `gemini-3.8-live`; selalu memasang `contextWindowCompression: { slidingWindow: {} }`, `sessionResumption`, `inputAudioTranscription: {}`, `outputAudioTranscription: {}`, dan `speechConfig.voiceConfig.prebuiltVoiceConfig.voiceName`. Jika `live.connect` menolak dengan error `1007` (*unknown field*), otomatis mencoba ulang sekali tanpa properti eksperimental tersebut.
    - `sendAudio16k(pcm16kMono: Buffer): void` — mengirim via `session.sendRealtimeInput({ audio: { data: pcm16kMono.toString('base64'), mimeType: 'audio/pcm;rate=16000' } })`.
    - `sendGreetingPrompt(text?: string): void` — mengirim pemicu sapaan singkat via `session.sendClientContent` saat `/join`.
    - `async switchVoice(newVoice: string): Promise<void>` — memperbarui suara aktif lalu menyambung ulang memakai `sessionResumption` handle terakhir.
    - `consumeTranscripts(): Array<{ role: 'user' | 'model', text: string }>` — mengembalikan salinan transkrip yang terkumpul lalu mengosongkan buffer transkrip internal.
    - `async disconnect(): Promise<void>` — menutup sesi secara bersih tanpa memicu auto-reconnect.
    - Events: `'audio'` (`Buffer` 24kHz mono PCM), `'interrupted'`, `'quotaExceeded'` (`Error`), `'reconnecting'`, `'error'`.

- [ ] **Step 1: Tulis failing tests di `tests/liveSessionManager.test.js`**

```js
import test from 'node:test';
import assert from 'node:assert/strict';
import { LiveSessionManager } from '../src/gemini/liveSessionManager.js';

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
  mgr.on('interrupted', () => { interrupted += 1; });

  await mgr.connect();
  assert.equal(calls[0].params.config.speechConfig.voiceConfig.prebuiltVoiceConfig.voiceName, 'Leda');
  assert.ok(calls[0].params.config.contextWindowCompression.slidingWindow);

  // Simulasi audio masuk + transkrip + interupsi + sessionResumptionUpdate + goAway
  const pcmOut = Buffer.from([1, 2, 3, 4]);
  calls[0].params.callbacks.onmessage({
    serverContent: {
      interrupted: true,
      inputTranscription: { text: 'Halo Unya' },
      outputTranscription: { text: 'Hai juga!' },
      modelTurn: { parts: [{ inlineData: { data: pcmOut.toString('base64') } }] },
    },
    sessionResumptionUpdate: { resumable: true, newHandle: 'handle-abc' },
  });
  assert.equal(interrupted, 1);
  assert.deepEqual(audios[0], pcmOut);
  assert.equal(mgr.consumeTranscripts().length, 2);

  calls[0].params.callbacks.onmessage({ goAway: { timeLeft: '5s' } });
  await new Promise((r) => setTimeout(r, 20));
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
  mgr.on('quotaExceeded', () => { quotaHits += 1; });
  await assert.rejects(() => mgr.switchVoice('Aoede'), /429/);
  assert.equal(quotaHits, 1);
  await mgr.disconnect();
});
```

- [ ] **Step 2: Jalankan test untuk memverifikasi status FAIL**

Run: `node --test tests/liveSessionManager.test.js`
Expected: FAIL (`Cannot find module '../src/gemini/liveSessionManager.js'`).

- [ ] **Step 3: Implementasikan `src/gemini/liveSessionManager.js`**

Sertakan penjaga agar event `onclose` saat reconnect sengaja (`disconnect()` atau `switchVoice()`) tidak memicu loop reconnect ganda, deteksi error `1007` (kode/pesan) untuk retry konfigurasi bersih, serta deteksi `429` / `RESOURCE_EXHAUSTED` (baik saat `connect()` maupun di `onerror`/`onclose`) untuk memancarkan `'quotaExceeded'`.

- [ ] **Step 4: Jalankan test untuk memverifikasi PASS dan commit**

Run: `node --test tests/liveSessionManager.test.js`
Expected: PASS.

```powershell
git add src/gemini/liveSessionManager.js tests/liveSessionManager.test.js
git commit -m "feat: add resilient Gemini Live session manager with resumption and 1007/429 handling"
```

---

### Task 4: Pengendali Sesi Suara Discord (`VoiceSessionController`)

**Files:**
- Create: `C:\Users\ACER\.gemini\antigravity\scratch\unya-discord-bot\src\voice\voiceSessionController.js`
- Test: `C:\Users\ACER\.gemini\antigravity\scratch\unya-discord-bot\tests\voiceSessionController.test.js`

**Interfaces:**
- Consumes: `Pcm48kStereoTo16kMono`, `Pcm24kMonoTo48kStereo`, `computeRmsInt16LE`, `createSilence16kMono` (`src/audio/pcmBridge.js`), `LiveSessionManager` (`src/gemini/liveSessionManager.js`), `MemoryStore` (`src/memory/memoryStore.js`), `buildSystemInstruction` (`src/config.js`).
- Produces:
  - `class VoiceSessionController`
    - `constructor({ config, memoryStore, createLiveManager, voiceDeps, readPersona, emptyTimeoutMs = 30000 })`
    - `getActiveSession(): { guildId: string, channelId: string, ownerId: string, mode: 'solo'|'rame', voiceName: string } | null`
    - `canControlSession(userId: string, isServerOwner?: boolean): boolean`
    - `canResetMemory(userId: string, hasManageGuild: boolean): boolean`
    - `async join({ guildId, channelId, adapterCreator, callerId, isServerOwner, textNotify }): Promise<{ ok: boolean, message: string }>`
    - `async leave(reason?: string): Promise<void>`
    - `setMode(mode: 'solo' | 'rame'): void` (saat beralih dari `solo` ke `rame`, menyisihkan/menyimpan transkrip solo sejauh itu agar memori solo tetap tersimpan tanpa tercampur obrolan rame)
    - `async setVoice(voiceName: string): Promise<void>`
    - `handleVoiceStateUpdate(oldState, newState): void` (memulai timer 30s `emptyTimeoutMs` jika hanya tersisa bot di VC, dan membatalkannya jika ada manusia kembali)

- [ ] **Step 1: Tulis failing tests di `tests/voiceSessionController.test.js`**

Sertakan pengujian menggunakan mock `voiceDeps` (`joinVoiceChannel`, `createAudioPlayer`, `createAudioResource`, `EndBehaviorType`, `createDecoder`) untuk skenario berikut:
1. `join()` memanggil `joinVoiceChannel` dengan `selfDeaf: false`, mengirim sapaan awal (`sendGreetingPrompt`), dan menolak `/join` ke VC lain oleh non-owner saat sesi aktif.
2. Pada `mode === 'solo'`, audio dari user lain diabaikan; pada `mode === 'rame'`, hanya 1 pembicara aktif (*turn-gating*) yang diteruskan sampai selesai bicara lalu dikirim padding hening `createSilence16kMono(200)`.
3. Event `'interrupted'` dari Live Manager langsung memanggil `player.stop(true)` dan membuang antrean audio yang belum diputar.
4. `leave()` menyimpan memori via `memoryStore.saveSoloSession` **hanya** untuk segmen percakapan saat `solo`, dan tidak menyimpan fakta pribadi jika seluruh sesi berlangsung dalam `rame`.
5. `handleVoiceStateUpdate` memicu `leave('auto-empty')` setelah `emptyTimeoutMs` (uji dengan `emptyTimeoutMs: 40`) ketika manusia keluar dari VC.
6. **Review Focus #4 (DAVE E2EE error resilience):** Ketika stream Opus/decoder atau `receiver` melempar error `DecryptionFailed(UnencryptedWhenPassthroughDisabled)`, controller menangkap error secara aman (tidak *unhandled crash*) dan langganan `speaking.start` berikutnya tetap mengalirkan PCM 16kHz ke Gemini.

- [ ] **Step 2: Jalankan test untuk memverifikasi status FAIL**

Run: `node --test tests/voiceSessionController.test.js`
Expected: FAIL (`Cannot find module '../src/voice/voiceSessionController.js'`).

- [ ] **Step 3: Implementasikan `src/voice/voiceSessionController.js`**

Gunakan `PassThrough` stream ber-`StreamType.Raw` ke `AudioPlayer` (diciptakan per giliran bicara bot dan langsung di-`destroy`/`stop(true)` saat `interrupted`), ambang RMS suara minimal (mis. `rms > 180` pada beberapa frame berturut-turut) agar klik *keyboard* atau napas pendek tidak memicu *barge-in* palsu saat bot bicara, serta `error` listener defensif pada `connection`, `receiver`, `opusStream`, `decoder`, dan `player`. Pada `setMode(newMode)`, jika berpindah `solo -> rame` simpan hasil `liveManager.consumeTranscripts()` ke `soloTranscripts`, sedangkan jika berpindah `rame -> solo` buang `liveManager.consumeTranscripts()` agar segmen `rame` tidak masuk ke `saveSoloSession` saat `leave()`.

- [ ] **Step 4: Jalankan test untuk memverifikasi PASS dan commit**

Run: `node --test tests/voiceSessionController.test.js`
Expected: PASS.

```powershell
git add src/voice/voiceSessionController.js tests/voiceSessionController.test.js
git commit -m "feat: add VoiceSessionController with turn-gating, solo memory guard, and DAVE error resilience"
```

---

### Task 5: Slash Commands, Entrypoint Bot, & Panduan `README.md`

**Files:**
- Create: `C:\Users\ACER\.gemini\antigravity\scratch\unya-discord-bot\src\discord\commands.js`
- Create: `C:\Users\ACER\.gemini\antigravity\scratch\unya-discord-bot\src\registerCommands.js`
- Create: `C:\Users\ACER\.gemini\antigravity\scratch\unya-discord-bot\src\index.js`
- Create: `C:\Users\ACER\.gemini\antigravity\scratch\unya-discord-bot\README.md`
- Test: `C:\Users\ACER\.gemini\antigravity\scratch\unya-discord-bot\tests\commands.test.js`

**Interfaces:**
- Consumes: `VoiceSessionController` (`src/voice/voiceSessionController.js`), `MemoryStore` (`src/memory/memoryStore.js`), `VALID_VOICES` (`src/gemini/liveSessionManager.js`), `loadConfig` (`src/config.js`).
- Produces:
  - `createCommandDefinitions(): object[]` — JSON builders untuk `/join`, `/leave`, `/mode [solo|rame]`, `/suara [leda|zephyr|aoede|laomedeia]`, `/reset-memori`.
  - `handleCommandInteraction(interaction, { controller, memoryStore }): Promise<void>` — menangani seluruh 5 perintah beserta verifikasi `canControlSession` dan `canResetMemory`.

- [ ] **Step 1: Tulis failing tests di `tests/commands.test.js`**

```js
import test from 'node:test';
import assert from 'node:assert/strict';
import { PermissionsBitField } from 'discord.js';
import { createCommandDefinitions, handleCommandInteraction } from '../src/discord/commands.js';

function makeInteraction({ commandName, userId = 'u1', voiceChannelId = 'vc1', guildId = 'g1', options = {}, hasManageGuild = false }) {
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
    options: { getString: (k) => options[k] ?? null },
    deferred: false,
    replied: false,
    deferReply: async function () { this.deferred = true; },
    editReply: async function (msg) { replies.push(msg); },
    reply: async function (msg) { this.replied = true; replies.push(msg); },
  };
}

test('createCommandDefinitions exposes the 5 slash commands', () => {
  const names = createCommandDefinitions().map((c) => c.name);
  assert.deepEqual(names, ['join', 'leave', 'mode', 'suara', 'reset-memori']);
});

test('blocks non-owner without ManageGuild from /reset-memori and blocks /join to a different VC while busy', async () => {
  let resetCalled = 0;
  const controller = {
    getActiveSession: () => ({ guildId: 'g1', channelId: 'vc1', ownerId: 'u1', mode: 'solo', voiceName: 'Leda' }),
    canControlSession: (uid) => uid === 'u1',
    canResetMemory: (uid, hasManage) => uid === 'u1' && hasManage,
    join: async () => ({ ok: false, message: 'Lagi sibuk di channel lain sama pemilik.' }),
  };
  const memoryStore = { reset: async () => { resetCalled += 1; } };

  const guestReset = makeInteraction({ commandName: 'reset-memori', userId: 'guest', hasManageGuild: false });
  await handleCommandInteraction(guestReset, { controller, memoryStore });
  assert.equal(resetCalled, 0);
  assert.match(JSON.stringify(guestReset.replies[0]), /izin|pemilik/i);

  const guestJoinOtherVc = makeInteraction({ commandName: 'join', userId: 'guest', voiceChannelId: 'vc2' });
  await handleCommandInteraction(guestJoinOtherVc, { controller, memoryStore });
  assert.match(JSON.stringify(guestJoinOtherVc.replies[0]), /sibuk/i);
});
```

- [ ] **Step 2: Jalankan test untuk memverifikasi status FAIL**

Run: `node --test tests/commands.test.js`
Expected: FAIL (`Cannot find module '../src/discord/commands.js'`).

- [ ] **Step 3: Implementasikan `src/discord/commands.js`, `src/registerCommands.js`, `src/index.js`, dan `README.md`**

- `src/discord/commands.js`: definisi `SlashCommandBuilder` untuk 5 perintah dan `handleCommandInteraction` dengan balasan berbahasa Indonesia yang ramah dan *ephemeral* untuk pesan error/izin.
- `src/registerCommands.js`: skrip CLI mandiri (`dotenv/config`) untuk mendaftarkan slash command via Discord `REST` (`Routes.applicationCommands`).
- `src/index.js`: inisialisasi `Client` (`GatewayIntentBits.Guilds`, `GatewayIntentBits.GuildVoiceStates`), wiring `VoiceSessionController`, penanganan `SIGINT`/`SIGTERM` untuk menyimpan memori solo sebelum keluar.
- `README.md`: panduan praktis langkah demi langkah berbahasa Indonesia (buat Bot di Discord Developer Portal + invite dengan izin `Connect`, `Speak`, `Use Application Commands`; buat `GEMINI_API_KEY` gratis di Google AI Studio; salin `.env.example` → `.env`; jalankan `npm.cmd install`, `npm.cmd run register`, `npm.cmd start`; catatan edit `persona.md` & daftar perintah).

- [ ] **Step 4: Jalankan seluruh test suite proyek (`node --test`) dan commit**

Run: `node --test`
Expected: Seluruh test di `tests/*.test.js` PASS (0 fail, 0 skip).

```powershell
git add src/discord/commands.js src/registerCommands.js src/index.js README.md tests/commands.test.js
git commit -m "feat: add slash commands, bot entrypoint, and Indonesian setup README"
```
