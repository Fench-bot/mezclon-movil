// Análisis de un tema (worker): BPM, grilla de beats, tonalidad, energía y tramo útil. Port simplificado del análisis de Mezclón (PC).
const SR = 11025, NF = 1024, HOP = 256;

function fft(re, im) {                       // FFT radix-2 en el lugar
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = -2 * Math.PI / len, wr = Math.cos(ang), wi = Math.sin(ang), h = len >> 1;
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let k = 0; k < h; k++) {
        const a = i + k, b = a + h;
        const xr = re[b] * cr - im[b] * ci, xi = re[b] * ci + im[b] * cr;
        re[b] = re[a] - xr; im[b] = im[a] - xi; re[a] += xr; im[a] += xi;
        const t = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = t;
      }
    }
  }
}
const hann = n => Float32Array.from({ length: n }, (_, i) => 0.5 - 0.5 * Math.cos(2 * Math.PI * i / (n - 1)));

function onsetEnv(y) {
  const w = hann(NF), re = new Float32Array(NF), im = new Float32Array(NF);
  const nfr = Math.max(0, 1 + Math.floor((y.length - NF) / HOP));
  const env = new Float32Array(nfr), rms = new Float32Array(nfr);
  const kmax = Math.floor(4000 / (SR / NF));
  let prev = new Float32Array(kmax);
  for (let f = 0; f < nfr; f++) {
    const o = f * HOP; let e = 0;
    for (let i = 0; i < NF; i++) { const v = y[o + i]; re[i] = v * w[i]; im[i] = 0; e += v * v; }
    rms[f] = Math.sqrt(e / NF);
    fft(re, im);
    let fl = 0;
    for (let k = 1; k < kmax; k++) {
      const m = Math.log1p(10 * Math.hypot(re[k], im[k]));
      const d = m - prev[k]; if (d > 0) fl += d; prev[k] = m;
    }
    env[f] = fl;
  }
  return { env, rms, fps: SR / HOP };
}

function tempo(env, fps) {
  const a = Math.floor(env.length * 0.15), b = Math.min(env.length, a + Math.floor(fps * 100));
  const x = env.slice(a, b); let mean = 0; for (const v of x) mean += v; mean /= x.length;
  for (let i = 0; i < x.length; i++) x[i] -= mean;
  const lagMin = Math.floor(fps * 60 / 200), lagMax = Math.ceil(fps * 60 / 60);
  const ac = new Float32Array(lagMax + 2);
  for (let l = lagMin - 1; l <= lagMax + 1; l++) { let s = 0; for (let i = 0; i + l < x.length; i++) s += x[i] * x[i + l]; ac[l] = s / (x.length - l); }
  let best = -1e9, bl = lagMin, tot = 0, cnt = 0;
  for (let l = lagMin; l <= lagMax; l++) {
    const bpm = 60 * fps / l, prior = Math.exp(-0.5 * Math.pow(Math.log2(bpm / 118) / 0.9, 2));
    const s = ac[l] * (0.5 + prior) + 0.5 * (ac[2 * l] || 0) * prior;
    if (ac[l] > ac[l - 1] && ac[l] >= ac[l + 1] && s > best) { best = s; bl = l; }
    tot += Math.abs(ac[l]); cnt++;
  }
  const y0 = ac[bl - 1], y1 = ac[bl], y2 = ac[bl + 1], den = y0 - 2 * y1 + y2;
  const lag = bl + (den ? 0.5 * (y0 - y2) / den : 0);
  const conf = Math.max(0, Math.min(1, ac[bl] / (tot / cnt + 1e-9) / 6));
  return { period: lag / fps, conf };
}

function phase(env, fps, P) {                // en qué punto de la grilla caen los beats
  const Pf = P * fps; let bestS = -1, bestO = 0;
  for (let o = 0; o < Pf; o += 0.5) {
    let s = 0, n = 0;
    for (let t = o; t < env.length - 1; t += Pf) { const i = Math.floor(t); s += env[i] * (1 - (t - i)) + env[i + 1] * (t - i); n++; }
    s /= n; if (s > bestS) { bestS = s; bestO = o; }
  }
  return bestO / fps;
}

const KMAJ = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
const KMIN = [6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];
function corr(a, b) { let ma = 0, mb = 0; for (let i = 0; i < 12; i++) { ma += a[i]; mb += b[i]; } ma /= 12; mb /= 12; let n = 0, da = 0, db = 0; for (let i = 0; i < 12; i++) { n += (a[i] - ma) * (b[i] - mb); da += (a[i] - ma) ** 2; db += (b[i] - mb) ** 2; } return n / Math.sqrt(da * db + 1e-12); }
function camelot(pc, minor) { const mp = minor ? (pc + 3) % 12 : pc; return (((mp * 7) % 12 + 7) % 12 + 1) + (minor ? "A" : "B"); }
function detectKey(y, a, b) {
  let s = Math.floor(a * SR), e = Math.floor(b * SR);
  if (e - s > 60 * SR) { const m = (s + e) >> 1; s = m - 30 * SR; e = m + 30 * SR; }
  const N = 4096, H = 4096, w = hann(N), re = new Float32Array(N), im = new Float32Array(N), mag = new Float32Array(N / 2);
  let nf = 0;
  for (let o = s; o + N <= e; o += H, nf++) { for (let i = 0; i < N; i++) { re[i] = y[o + i] * w[i]; im[i] = 0; } fft(re, im); for (let k = 0; k < N / 2; k++) mag[k] += Math.sqrt(Math.hypot(re[k], im[k])); }
  if (nf < 4) return [null, 0];
  const ch = new Array(12).fill(0);
  for (let k = 1; k < N / 2; k++) { const f = k * SR / N; if (f < 65 || f > 2100) continue; ch[((Math.round(12 * Math.log2(f / 440) + 69) % 12) + 12) % 12] += mag[k]; }
  let best = [-2, 0, false];
  for (let k = 0; k < 12; k++) {
    const rj = KMAJ.map((_, i) => KMAJ[(i - k + 12) % 12]), rn = KMIN.map((_, i) => KMIN[(i - k + 12) % 12]);
    const c1 = corr(rj, ch), c2 = corr(rn, ch);
    if (c1 > best[0]) best = [c1, k, false]; if (c2 > best[0]) best = [c2, k, true];
  }
  return [camelot(best[1], best[2]), best[0]];
}

self.onmessage = ev => {
  const { id, y, dur } = ev.data;
  try {
    const { env, rms, fps } = onsetEnv(y);
    let mx = 0; for (const v of rms) if (v > mx) mx = v;
    const thr = mx * 0.04; let f0 = 0, f1 = rms.length - 1;
    while (f0 < rms.length && rms[f0] < thr) f0++;
    while (f1 > f0 && rms[f1] < thr) f1--;
    const activeStart = f0 * HOP / SR, playEnd = Math.min(dur, (f1 * HOP + NF) / SR);
    let { period, conf } = tempo(env, fps);
    let bpm = 60 / period;
    while (bpm < 80) { bpm *= 2; period /= 2; } while (bpm > 170) { bpm /= 2; period *= 2; }
    const ph = phase(env, fps, period);
    let cue = ph; while (cue < activeStart) cue += period;
    const [key, kc] = detectKey(y, activeStart, playEnd);
    let en = 0; for (let i = f0; i <= f1; i++) en += env[i]; en /= Math.max(1, f1 - f0 + 1);
    let ss = 0, n = 0; for (let i = f0; i <= f1; i++) { ss += rms[i] * rms[i]; n++; }
    const loud = 20 * Math.log10(Math.sqrt(ss / Math.max(n, 1)) + 1e-9);
    self.postMessage({ id, info: { bpm, period, conf, phase: ph, cue, activeStart, playEnd, key, keyConf: kc, energy: en, loud, dur } });
  } catch (e) { self.postMessage({ id, error: String(e) }); }
};
