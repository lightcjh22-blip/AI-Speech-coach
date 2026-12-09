/**
 * Honest local DSP fallback when Praat/Parselmouth are unavailable on the
 * publish host. Engine is always labeled `local_dsp` — never claim Praat.
 */

/**
 * Autocorrelation pitch estimate over a voiced window.
 * @param {Float32Array} samples
 * @param {number} sampleRate
 * @param {{ speechStart?: number|null, speechEnd?: number|null }} [span]
 */
export function measureLocalPitch(samples, sampleRate, span = {}) {
  const t0 = Number.isFinite(span.speechStart) ? span.speechStart : 0;
  const t1 = Number.isFinite(span.speechEnd)
    ? span.speechEnd
    : samples.length / sampleRate;
  const i0 = Math.max(0, Math.floor(t0 * sampleRate));
  const i1 = Math.min(samples.length, Math.ceil(t1 * sampleRate));
  if (i1 - i0 < sampleRate * 0.1) {
    return {
      status: "held",
      reason: "발화 구간이 너무 짧아 F0 추정 불가",
      unit: "Hz",
      engine: "local_dsp",
      spanSec: { start: t0, end: t1 },
    };
  }

  const minF = 75;
  const maxF = 400;
  const minLag = Math.floor(sampleRate / maxF);
  const maxLag = Math.floor(sampleRate / minF);
  const hop = Math.max(1, Math.floor(sampleRate * 0.01));
  const win = Math.floor(sampleRate * 0.04);
  const f0s = [];
  const times = [];

  for (let start = i0; start + win + maxLag < i1; start += hop) {
    let bestLag = 0;
    let bestCorr = 0;
    let energy = 0;
    for (let i = 0; i < win; i++) energy += samples[start + i] ** 2;
    if (energy < 1e-6) continue;
    for (let lag = minLag; lag <= maxLag; lag++) {
      let corr = 0;
      for (let i = 0; i < win; i++) {
        corr += samples[start + i] * samples[start + i + lag];
      }
      corr /= energy;
      if (corr > bestCorr) {
        bestCorr = corr;
        bestLag = lag;
      }
    }
    if (bestCorr > 0.3 && bestLag > 0) {
      f0s.push(sampleRate / bestLag);
      times.push(start / sampleRate);
    }
  }

  if (!f0s.length) {
    return {
      status: "held",
      reason: "유성 구간 F0 미검출 (local_dsp)",
      unit: "Hz",
      engine: "local_dsp",
      spanSec: { start: +t0.toFixed(3), end: +t1.toFixed(3) },
      f0: { mean: null, min: null, max: null, n: 0 },
    };
  }

  const mean = f0s.reduce((a, b) => a + b, 0) / f0s.length;
  const head = f0s.slice(0, Math.max(1, Math.floor(f0s.length / 5)));
  const tail = f0s.slice(-Math.max(1, Math.floor(f0s.length / 5)));
  const f0Start = head.reduce((a, b) => a + b, 0) / head.length;
  const f0End = tail.reduce((a, b) => a + b, 0) / tail.length;

  return {
    status: "valid",
    unit: "Hz",
    engine: "local_dsp",
    spanSec: { start: +t0.toFixed(3), end: +t1.toFixed(3) },
    f0: {
      mean: +mean.toFixed(2),
      min: +Math.min(...f0s).toFixed(2),
      max: +Math.max(...f0s).toFixed(2),
      n: f0s.length,
    },
    f0StartHz: +f0Start.toFixed(2),
    f0EndHz: +f0End.toFixed(2),
    endDeltaHz: +(f0End - f0Start).toFixed(2),
    reason: null,
    note: "autocorrelation estimate — not Praat/Parselmouth",
  };
}

/**
 * Mean intensity in dBFS-ish relative scale from PCM RMS.
 * @param {Float32Array} samples
 * @param {number} sampleRate
 * @param {{ speechStart?: number|null, speechEnd?: number|null }} [span]
 */
export function measureLocalIntensity(samples, sampleRate, span = {}) {
  const t0 = Number.isFinite(span.speechStart) ? span.speechStart : 0;
  const t1 = Number.isFinite(span.speechEnd)
    ? span.speechEnd
    : samples.length / sampleRate;
  const i0 = Math.max(0, Math.floor(t0 * sampleRate));
  const i1 = Math.min(samples.length, Math.ceil(t1 * sampleRate));
  if (i1 <= i0) {
    return {
      status: "held",
      reason: "세기 측정 구간 없음",
      unit: "dBFS",
      engine: "local_dsp",
    };
  }
  let sum = 0;
  for (let i = i0; i < i1; i++) sum += samples[i] * samples[i];
  const rms = Math.sqrt(sum / (i1 - i0));
  const db = rms > 0 ? 20 * Math.log10(rms) : -120;
  return {
    status: "valid",
    unit: "dBFS",
    engine: "local_dsp",
    spanSec: { start: +t0.toFixed(3), end: +t1.toFixed(3) },
    intensity: { mean: +db.toFixed(2), min: null, max: null, n: i1 - i0 },
    reason: null,
    note: "PCM RMS dBFS — not Praat intensity",
  };
}
