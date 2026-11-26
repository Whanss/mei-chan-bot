function clampInt16(value) {
  if (value > 32767) return 32767;
  if (value < -32768) return -32768;
  return value;
}

/**
 * Mengonversi audio Discord PCM 48kHz stereo 16-bit LE menjadi 16kHz mono 16-bit LE untuk Gemini Live.
 * Tahan terhadap potongan chunk dengan ukuran byte ganjil atau tidak kelipatan 12 byte.
 */
export class Pcm48kStereoTo16kMono {
  constructor() {
    this.remainder = Buffer.alloc(0);
  }

  reset() {
    this.remainder = Buffer.alloc(0);
  }

  /**
   * @param {Buffer} chunk
   * @returns {Buffer}
   */
  push(chunk) {
    if (!chunk || chunk.length === 0) return Buffer.alloc(0);

    const combined = this.remainder.length > 0 ? Buffer.concat([this.remainder, chunk]) : chunk;
    const frameCount = Math.floor(combined.length / 12);
    const consumableBytes = frameCount * 12;
    this.remainder = combined.subarray(consumableBytes);

    if (frameCount === 0) return Buffer.alloc(0);

    const out = Buffer.allocUnsafe(frameCount * 2);
    for (let i = 0; i < frameCount; i += 1) {
      const offset = i * 12;
      let sum = 0;
      for (let j = 0; j < 6; j += 1) {
        sum += combined.readInt16LE(offset + j * 2);
      }
      out.writeInt16LE(clampInt16(Math.round(sum / 6)), i * 2);
    }
    return out;
  }
}

/**
 * Mengonversi audio balasan Gemini Live PCM 24kHz mono 16-bit LE menjadi 48kHz stereo 16-bit LE untuk Discord.
 * Tahan terhadap potongan chunk berjumlah byte ganjil.
 */
export class Pcm24kMonoTo48kStereo {
  constructor() {
    this.remainder = Buffer.alloc(0);
    this.prevSample = 0;
    this.hasPrev = false;
  }

  reset() {
    this.remainder = Buffer.alloc(0);
    this.prevSample = 0;
    this.hasPrev = false;
  }

  /**
   * @param {Buffer} chunk
   * @returns {Buffer}
   */
  push(chunk) {
    if (!chunk || chunk.length === 0) return Buffer.alloc(0);

    const combined = this.remainder.length > 0 ? Buffer.concat([this.remainder, chunk]) : chunk;
    const sampleCount = Math.floor(combined.length / 2);
    const consumableBytes = sampleCount * 2;
    this.remainder = combined.subarray(consumableBytes);

    if (sampleCount === 0) return Buffer.alloc(0);

    const out = Buffer.allocUnsafe(sampleCount * 8);
    for (let i = 0; i < sampleCount; i += 1) {
      const curr = combined.readInt16LE(i * 2);
      const mid = this.hasPrev ? clampInt16(Math.round((this.prevSample + curr) / 2)) : curr;
      const outOffset = i * 8;
      out.writeInt16LE(mid, outOffset);
      out.writeInt16LE(mid, outOffset + 2);
      out.writeInt16LE(curr, outOffset + 4);
      out.writeInt16LE(curr, outOffset + 6);
      this.prevSample = curr;
      this.hasPrev = true;
    }
    return out;
  }
}

/**
 * Menghitung energi suara RMS dari buffer PCM 16-bit signed little-endian.
 * @param {Buffer} pcmBuffer
 * @returns {number}
 */
export function computeRmsInt16LE(pcmBuffer) {
  if (!pcmBuffer || pcmBuffer.length < 2) return 0;
  const sampleCount = Math.floor(pcmBuffer.length / 2);
  let sumSq = 0;
  for (let i = 0; i < sampleCount; i += 1) {
    const sample = pcmBuffer.readInt16LE(i * 2);
    sumSq += sample * sample;
  }
  return Math.sqrt(sumSq / sampleCount);
}

/**
 * Membuat buffer hening PCM 16kHz mono 16-bit untuk membantu VAD menutup giliran bicara.
 * @param {number} durationMs
 * @returns {Buffer}
 */
export function createSilence16kMono(durationMs) {
  const sampleCount = Math.max(0, Math.round(16000 * (durationMs / 1000)));
  return Buffer.alloc(sampleCount * 2);
}
