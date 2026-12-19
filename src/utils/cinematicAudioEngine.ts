/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type { CinematicAudioMood, CinematicVideoAudioCue, CinematicVideoAudioPlan } from "../types";

const SAMPLE_RATE = 48000;

function createPinkNoiseBuffer(ctx: BaseAudioContext, durationSec: number): AudioBuffer {
  const length = Math.ceil(SAMPLE_RATE * durationSec);
  const buffer = ctx.createBuffer(2, length, SAMPLE_RATE);
  for (let ch = 0; ch < 2; ch++) {
    const out = buffer.getChannelData(ch);
    let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
    for (let i = 0; i < length; i++) {
      const white = Math.random() * 2 - 1;
      b0 = 0.99886 * b0 + white * 0.0555179;
      b1 = 0.99332 * b1 + white * 0.0750759;
      b2 = 0.96900 * b2 + white * 0.1538520;
      b3 = 0.86650 * b3 + white * 0.3104856;
      b4 = 0.55000 * b4 + white * 0.5329522;
      b5 = -0.7616 * b5 - white * 0.0168980;
      out[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.045;
      b6 = white * 0.115926;
    }
  }
  return buffer;
}

function scheduleAmbientBed(
  ctx: OfflineAudioContext,
  dest: AudioNode,
  mood: CinematicAudioMood,
  durationSec: number
) {
  if (mood === "silence") return;

  const noiseBuf = createPinkNoiseBuffer(ctx, durationSec);

  if (mood === "mountain_wind" || mood === "forest_breeze") {
    const src = ctx.createBufferSource();
    src.buffer = noiseBuf;
    const filter = ctx.createBiquadFilter();
    filter.type = "bandpass";
    filter.frequency.value = mood === "mountain_wind" ? 360 : 620;
    filter.Q.value = mood === "mountain_wind" ? 2.4 : 1.5;

    // Gentle wind gust sweep
    const lfo = ctx.createOscillator();
    const lfoGain = ctx.createGain();
    lfo.frequency.value = mood === "mountain_wind" ? 0.16 : 0.24;
    lfoGain.gain.value = mood === "mountain_wind" ? 190 : 240;
    lfo.connect(lfoGain);
    lfoGain.connect(filter.frequency);
    lfo.start(0);
    lfo.stop(durationSec);

    const bedGain = ctx.createGain();
    bedGain.gain.value = mood === "mountain_wind" ? 0.58 : 0.42;
    src.connect(filter);
    filter.connect(bedGain);
    bedGain.connect(dest);
    src.start(0);

    // Subtle warm airy drone underneath
    const osc = ctx.createOscillator();
    osc.type = "sine";
    osc.frequency.value = mood === "mountain_wind" ? 130.81 : 174.61;
    const padGain = ctx.createGain();
    padGain.gain.value = 0.045;
    osc.connect(padGain);
    padGain.connect(dest);
    osc.start(0);
    osc.stop(durationSec);
    return;
  }

  if (mood === "soft_rain") {
    const src = ctx.createBufferSource();
    src.buffer = noiseBuf;
    const hp = ctx.createBiquadFilter();
    hp.type = "highpass";
    hp.frequency.value = 950;
    const lp = ctx.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.value = 5400;
    const rainGain = ctx.createGain();
    rainGain.gain.value = 0.52;
    src.connect(hp);
    hp.connect(lp);
    lp.connect(rainGain);
    rainGain.connect(dest);
    src.start(0);

    // Soft distant atmospheric body
    const lowSrc = ctx.createBufferSource();
    lowSrc.buffer = noiseBuf;
    const lowLp = ctx.createBiquadFilter();
    lowLp.type = "lowpass";
    lowLp.frequency.value = 260;
    const lowGain = ctx.createGain();
    lowGain.gain.value = 0.34;
    lowSrc.connect(lowLp);
    lowLp.connect(lowGain);
    lowGain.connect(dest);
    lowSrc.start(0);
    return;
  }

  if (mood === "ocean_waves") {
    const src = ctx.createBufferSource();
    src.buffer = noiseBuf;
    const lp = ctx.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.value = 480;

    const waveGain = ctx.createGain();
    waveGain.gain.value = 0.38;
    const lfo = ctx.createOscillator();
    const lfoAmp = ctx.createGain();
    lfo.frequency.value = 0.14;
    lfoAmp.gain.value = 0.25;
    lfo.connect(lfoAmp);
    lfoAmp.connect(waveGain.gain);
    lfo.start(0);
    lfo.stop(durationSec);

    src.connect(lp);
    lp.connect(waveGain);
    waveGain.connect(dest);
    src.start(0);
    return;
  }

  if (mood === "night_city") {
    const src = ctx.createBufferSource();
    src.buffer = noiseBuf;
    const lp = ctx.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.value = 290;
    const cityGain = ctx.createGain();
    cityGain.gain.value = 0.55;
    src.connect(lp);
    lp.connect(cityGain);
    cityGain.connect(dest);
    src.start(0);

    // Moody dusk fifth pad
    [110, 164.81, 220].forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      osc.type = idx === 0 ? "triangle" : "sine";
      osc.frequency.value = freq;
      osc.detune.value = (idx - 1) * 4;
      const g = ctx.createGain();
      g.gain.value = idx === 0 ? 0.04 : 0.025;
      const f = ctx.createBiquadFilter();
      f.type = "lowpass";
      f.frequency.value = 520;
      osc.connect(f);
      f.connect(g);
      g.connect(dest);
      osc.start(0);
      osc.stop(durationSec);
    });
    return;
  }

  // Default: warm golden cinematic pad
  [146.83, 220, 277.18, 329.63].forEach((freq, idx) => {
    const osc = ctx.createOscillator();
    osc.type = idx === 0 ? "triangle" : "sine";
    osc.frequency.value = freq;
    osc.detune.value = (idx % 2 === 0 ? -1 : 1) * 5;
    const g = ctx.createGain();
    g.gain.value = idx === 0 ? 0.048 : 0.028;
    const f = ctx.createBiquadFilter();
    f.type = "lowpass";
    f.frequency.value = 680;
    osc.connect(f);
    f.connect(g);
    g.connect(dest);
    osc.start(0);
    osc.stop(durationSec);
  });
}

function scheduleSfxCue(
  ctx: OfflineAudioContext,
  dest: AudioNode,
  cue: CinematicVideoAudioCue,
  durationSec: number
) {
  const t0 = Math.max(0, Math.min(durationSec - 0.15, cue.tSec));
  const amp = Math.max(0.05, Math.min(1, cue.intensity));

  if (cue.type === "whoosh") {
    const dur = 0.75;
    const buf = createPinkNoiseBuffer(ctx, dur);
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const filter = ctx.createBiquadFilter();
    filter.type = "bandpass";
    filter.Q.value = 2.0;
    filter.frequency.setValueAtTime(180, t0);
    filter.frequency.exponentialRampToValueAtTime(1150, t0 + dur * 0.45);
    filter.frequency.exponentialRampToValueAtTime(220, t0 + dur);

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.001, t0);
    g.gain.linearRampToValueAtTime(amp * 0.42, t0 + dur * 0.42);
    g.gain.exponentialRampToValueAtTime(0.001, t0 + dur);

    src.connect(filter);
    filter.connect(g);
    g.connect(dest);
    src.start(t0);
    return;
  }

  if (cue.type === "swell") {
    const dur = Math.min(2.2, durationSec * 0.35);
    const osc = ctx.createOscillator();
    osc.type = "sine";
    osc.frequency.setValueAtTime(196, t0);
    osc.frequency.exponentialRampToValueAtTime(293.66, t0 + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.001, t0);
    g.gain.linearRampToValueAtTime(amp * 0.08, t0 + dur * 0.65);
    g.gain.exponentialRampToValueAtTime(0.001, t0 + dur);
    osc.connect(g);
    g.connect(dest);
    osc.start(t0);
    osc.stop(t0 + dur + 0.05);
    return;
  }

  if (cue.type === "soft_chime") {
    const dur = 1.6;
    [523.25, 783.99].forEach((freq, i) => {
      const osc = ctx.createOscillator();
      osc.type = "sine";
      osc.frequency.value = freq;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.001, t0);
      g.gain.linearRampToValueAtTime((amp * 0.055) / (i + 1), t0 + 0.03);
      g.gain.exponentialRampToValueAtTime(0.001, t0 + dur);
      osc.connect(g);
      g.connect(dest);
      osc.start(t0);
      osc.stop(t0 + dur + 0.05);
    });
    return;
  }

  if (cue.type === "thunder_soft") {
    const dur = 1.8;
    const buf = createPinkNoiseBuffer(ctx, dur);
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const lp = ctx.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.setValueAtTime(240, t0);
    lp.frequency.exponentialRampToValueAtTime(75, t0 + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.001, t0);
    g.gain.linearRampToValueAtTime(amp * 0.55, t0 + 0.14);
    g.gain.exponentialRampToValueAtTime(0.001, t0 + dur);
    src.connect(lp);
    lp.connect(g);
    g.connect(dest);
    src.start(t0);
  }
}

/**
 * Renders a stereo 48kHz AudioBuffer containing ambient soundscape + beat-aligned SFX.
 * Returns null if audio is disabled or set to "silence".
 */
export async function synthesizeCinematicAudioBuffer(
  audioPlan: CinematicVideoAudioPlan,
  durationSec: number
): Promise<AudioBuffer | null> {
  if (!audioPlan.enabled || audioPlan.mood === "silence" || audioPlan.volume <= 0.01) {
    return null;
  }

  const OfflineCtx =
    window.OfflineAudioContext ||
    (window as unknown as { webkitOfflineAudioContext: typeof OfflineAudioContext })
      .webkitOfflineAudioContext;
  if (!OfflineCtx) return null;

  const totalFrames = Math.ceil(SAMPLE_RATE * durationSec);
  const ctx = new OfflineCtx(2, totalFrames, SAMPLE_RATE);

  const masterGain = ctx.createGain();
  const vol = Math.max(0.05, Math.min(1, audioPlan.volume));
  // Smooth fade-in and fade-out to eliminate pops/clicks
  masterGain.gain.setValueAtTime(0.0001, 0);
  masterGain.gain.linearRampToValueAtTime(vol, Math.min(0.45, durationSec * 0.15));
  masterGain.gain.setValueAtTime(vol, Math.max(0.5, durationSec - 0.65));
  masterGain.gain.linearRampToValueAtTime(0.0001, durationSec);
  masterGain.connect(ctx.destination);

  scheduleAmbientBed(ctx, masterGain, audioPlan.mood, durationSec);
  for (const cue of audioPlan.cues || []) {
    scheduleSfxCue(ctx, masterGain, cue, durationSec);
  }

  return await ctx.startRendering();
}
