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
  const input = Buffer.alloc(24);
  for (let i = 0; i < 6; i += 1) {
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
  for (let i = 0; i < 12; i += 1) {
    full24.writeInt16LE((i + 1) * 500, i * 2);
  }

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
  const upSplit = Buffer.concat([
    upB.push(mono6.subarray(0, 3)),
    upB.push(mono6.subarray(3, 6)),
  ]);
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
